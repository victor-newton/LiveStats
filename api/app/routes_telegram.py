"""Alertas por Telegram (D62): ``/api/telegram``. A api NUNCA fala com o Telegram (nao tem internet e nao conhece o token).

Ela grava pedidos no SQLite (codigo de ligacao, mensagem de teste) e le o que o worker-monitor escreveu (estado do bot, conversas
ligadas, resultado do teste). Sessao obrigatoria. D66: TODA ligacao e POR CONJUNTO: o codigo, o desligar e o teste sao do conjunto da
URL (``/api/telegram/{conjunto}/...``); conjunto de outro usuario = 404 (D50). A lista de conversas ligadas a um conjunto sai em
``GET /api/monitor/{conjunto}/alertas`` (``conversas`` e ``teste``).
"""

from __future__ import annotations

import hashlib
import secrets
import sqlite3
import string
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Path

from . import db
from .auth import Ctx
from .deps import AppState, feature_gate, get_state, parse_json, read_body, require_csrf, require_session, validate_body
from .routes_admin import _ID_MAX, _scope
from .schemas import TelegramTeste

router = APIRouter(prefix="/api/telegram", dependencies=[Depends(require_session), Depends(feature_gate("telegram"))])  # D63

CODE_TTL_S = 600
CODE_ALPHABET = "".join(c for c in string.ascii_uppercase + string.digits if c not in "0O1I")  # sem 0/O/1/I: o codigo e lido em voz alta
BOT_STALE_S = 120  # o worker renova a linha do bot a cada 30 s; mais velha que isso = worker parado
TEST_SPACING_S = 10
TEST_TEXT = "✅ Teste do LiveStats: se você está lendo isto, os alertas do conjunto {conjunto} chegam nesta conversa."


def hash_codigo(codigo: str) -> str:
    """sha256 do codigo normalizado (maiusculas); o worker-monitor usa a mesma regra."""
    return hashlib.sha256(codigo.strip().upper().encode("utf-8")).hexdigest()


def _bot(conn: sqlite3.Connection, now: int) -> dict[str, Any]:
    row = conn.execute("SELECT estado, username, updated_at FROM telegram_bot WHERE id = 1").fetchone()
    if row is None or now - row["updated_at"] > BOT_STALE_S:
        return {"estado": "indisponivel", "configurado": False, "usuario": None}  # o monitor nao esta rodando (ou nao escreveu ainda)
    return {"estado": row["estado"], "configurado": row["estado"] == "ativo", "usuario": row["username"]}


def _exigir_bot(conn: sqlite3.Connection, now: int) -> dict[str, Any]:
    bot = _bot(conn, now)
    if not bot["configurado"]:
        raise HTTPException(status_code=409, detail="O bot do Telegram não está configurado ou disponível neste servidor")
    return bot


def own_set(conn: sqlite3.Connection, ctx: Ctx, set_id: int) -> sqlite3.Row:
    """O conjunto da URL, se for do usuario da sessao (o mestre enxerga qualquer um); outro dono = 404 (D50)."""
    owner = _scope(ctx)
    row = conn.execute(
        "SELECT id, name, owner_id FROM sets WHERE id = ? AND (? IS NULL OR owner_id = ?)", (set_id, owner, owner)
    ).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Conjunto não encontrado")
    return row


def conversas_do_conjunto(conn: sqlite3.Connection, set_id: int) -> list[dict[str, Any]]:
    """Conversas (privadas ou grupos) ligadas A ESTE conjunto."""
    rows = conn.execute(
        "SELECT id, chat_tipo, nome, created_at FROM telegram_links WHERE set_id = ? ORDER BY id", (set_id,)
    ).fetchall()
    return [{"id": r["id"], "tipo": r["chat_tipo"], "nome": r["nome"], "criado_em": r["created_at"]} for r in rows]


def teste_do_conjunto(conn: sqlite3.Connection, set_id: int) -> dict[str, Any] | None:
    teste = conn.execute(
        "SELECT estado, created_at, sent_at FROM telegram_outbox WHERE set_id = ? AND kind = 'teste' ORDER BY id DESC LIMIT 1",
        (set_id,),
    ).fetchone()
    return None if teste is None else {"estado": teste["estado"], "em": teste["sent_at"] or teste["created_at"]}


@router.get("")
def get_telegram(state: AppState = Depends(get_state)) -> dict[str, Any]:
    """So o estado do bot (configurado? qual @username?). As conversas ligadas sao de cada conjunto."""
    with db.connection(db.open_shared, state.settings.db_path) as conn:
        return {"bot": _bot(conn, int(state.clock.now()))}


@router.post("/{conjunto}/codigo")
def post_codigo(
    conjunto: int = Path(ge=1, le=_ID_MAX), ctx: Ctx = Depends(require_csrf), state: AppState = Depends(get_state)
) -> dict[str, Any]:
    now = int(state.clock.now())
    with db.connection(db.open_shared, state.settings.db_path) as conn:
        found = own_set(conn, ctx, conjunto)
        bot = _exigir_bot(conn, now)
        for _ in range(8):
            codigo = "LS-" + "".join(secrets.choice(CODE_ALPHABET) for _ in range(4))
            try:
                with db.transaction(conn, immediate=True):
                    conn.execute("DELETE FROM telegram_codes WHERE set_id = ?", (conjunto,))  # um codigo por vez por conjunto
                    conn.execute(
                        "INSERT INTO telegram_codes (code_hash, owner_id, set_id, expires_at) VALUES (?, ?, ?, ?)",
                        (hash_codigo(codigo), found["owner_id"], conjunto, now + CODE_TTL_S),
                    )
                break
            except sqlite3.IntegrityError:
                continue  # colisao com o codigo de outro conjunto: sorteia outro
        else:
            raise HTTPException(status_code=503, detail="Não foi possível gerar o código agora")
    usuario = bot["usuario"]
    return {
        "codigo": codigo,
        "conjunto": {"id": found["id"], "nome": found["name"]},
        "expira_em": now + CODE_TTL_S,
        "validade_s": CODE_TTL_S,
        "link": f"https://t.me/{usuario}?start={codigo}" if usuario else None,
    }


@router.delete("/{conjunto}/links/{link_id}")
def delete_link(
    conjunto: int = Path(ge=1, le=_ID_MAX),
    link_id: int = Path(ge=1, le=_ID_MAX),
    ctx: Ctx = Depends(require_csrf),
    state: AppState = Depends(get_state),
) -> dict[str, Any]:
    """Desliga UMA conversa DESTE conjunto; as ligacoes dela com outros conjuntos continuam."""
    with db.connection(db.open_shared, state.settings.db_path) as conn:
        own_set(conn, ctx, conjunto)
        with db.transaction(conn, immediate=True):
            cur = conn.execute("DELETE FROM telegram_links WHERE id = ? AND set_id = ?", (link_id, conjunto))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Conversa não encontrada")
    return {"ok": True}


@router.post("/{conjunto}/teste")
def post_teste(
    conjunto: int = Path(ge=1, le=_ID_MAX),
    ctx: Ctx = Depends(require_csrf),
    raw: bytes = Depends(read_body),
    state: AppState = Depends(get_state),
) -> dict[str, Any]:
    body = validate_body(TelegramTeste, parse_json(raw)) if raw.strip() else TelegramTeste()
    now = int(state.clock.now())
    with db.connection(db.open_shared, state.settings.db_path) as conn:
        found = own_set(conn, ctx, conjunto)
        _exigir_bot(conn, now)
        with db.transaction(conn, immediate=True):
            links = conn.execute(
                "SELECT id, chat_id FROM telegram_links WHERE set_id = ? AND (? IS NULL OR id = ?)",
                (conjunto, body.conversa, body.conversa),
            ).fetchall()
            if not links:
                raise HTTPException(status_code=409 if body.conversa is None else 404, detail="Nenhuma conversa ligada")
            recente = conn.execute(
                "SELECT 1 FROM telegram_outbox WHERE set_id = ? AND kind = 'teste' AND created_at > ?",
                (conjunto, now - TEST_SPACING_S),
            ).fetchone()
            if recente is not None:
                raise HTTPException(status_code=429, detail="Aguarde alguns segundos antes de enviar outro teste")
            texto = TEST_TEXT.format(conjunto=str(found["name"])[:60])
            conn.executemany(
                "INSERT INTO telegram_outbox (owner_id, chat_id, set_id, kind, texto, created_at) VALUES (?, ?, ?, 'teste', ?, ?)",
                [(found["owner_id"], r["chat_id"], conjunto, texto, now) for r in links],
            )
    return {"ok": True, "enviados": len(links)}
