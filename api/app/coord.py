"""D70: links da coordenacao de transmissao.

O dono de um conjunto gera um link (``/coordenacao#<codigo>``) e o envia a quem coordena a transmissao. Quem abre o link
edita SO a meta de likes (e, se o dono liberou, cores e fonte) dos overlays daquele conjunto e ve a previa com os numeros
ao vivo. Nao ha conta nem sessao: o codigo e a credencial.

Seguranca:
- o codigo tem 192 bits aleatorios; ``admin.db`` guarda so o SHA-256 (como as sessoes);
- o codigo vai no FRAGMENTO da URL (``#``): o navegador nunca o envia ao servidor nem como Referer; a pagina o manda no
  cabecalho ``X-Coord-Token``. Logs de acesso do Nginx nunca o veem;
- todo uso confere: link nao cancelado, dentro da validade, conjunto existente e do mesmo dono, dono ativo;
- escrita: limite por link (``WRITES_PER_MIN``), validacao estrita (a mesma do painel) e auditoria com o nome do link;
- link invalido, expirado, cancelado ou de conjunto apagado = o MESMO 404 (nada vaza).
"""

from __future__ import annotations

import hashlib
import secrets
import sqlite3
import threading
from collections import deque
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Path, Response
from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt, StrictStr, model_validator

from . import audit, db
from .auth import Ctx
from .deps import AppState, ValidationFailed, get_state, parse_json, read_body, require_csrf, require_session, validate_body
from .formato_publico import dumps
from .fonts import FONTS
from .schemas import Color, Font, Goal, _check_text

TOKEN_BYTES = 24  # 192 bits -> 32 caracteres base64url
MAX_ACTIVE_PER_SET = 10
WRITES_PER_MIN = 30
SEEN_EVERY_S = 30  # last_seen_at e gravado no maximo a cada 30 s
VALIDITY_S: dict[str, int | None] = {"12h": 12 * 3600, "24h": 24 * 3600, "7d": 7 * 86400, "never": None}
INVALID = "Link inválido ou expirado"
_ID_MAX = 2_147_483_647

admin_router = APIRouter(prefix="/api/admin", dependencies=[Depends(require_session)])
public_router = APIRouter()


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("ascii")).hexdigest()


def new_token() -> str:
    return secrets.token_urlsafe(TOKEN_BYTES)


def link_path(token: str) -> str:
    """Caminho relativo do link (o painel soma ``PUBLIC_BASE_URL``). O codigo vai no fragmento."""
    return f"/coordenacao#{token}"


# ---------------------------------------------------------------------------------------------- limite de escrita
class _Limiter:
    """Janela deslizante de 60 s por link (memoria do processo: a api roda um so processo)."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._hits: dict[str, deque[float]] = {}

    def allow(self, key: str, now: float, limit: int = WRITES_PER_MIN) -> bool:
        with self._lock:
            q = self._hits.setdefault(key, deque())
            while q and q[0] <= now - 60:
                q.popleft()
            if len(q) >= limit:
                return False
            q.append(now)
            return True


limiter = _Limiter()


# ---------------------------------------------------------------------------------------------- modelos
def _check_link_label(value: str) -> str:
    text = _check_text(value)
    if len(text) > 40:
        raise ValueError("Use no maximo 40 caracteres")
    return text


class CoordLinkCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: Annotated[StrictStr, Field(max_length=200)] = ""
    colors: StrictBool = False
    font: StrictBool = False
    validity: Literal["12h", "24h", "7d", "never"] = "24h"

    @model_validator(mode="after")
    def _label(self) -> "CoordLinkCreate":
        self.label = _check_link_label(self.label)
        return self


class CoordUpdate(BaseModel):
    """Uma mudanca num overlay. ``target`` = "set" (overlays do conjunto) ou o id de uma live do conjunto."""

    model_config = ConfigDict(extra="forbid")

    target: Literal["set"] | Annotated[StrictInt, Field(ge=1, le=_ID_MAX)]
    goal: Goal = None
    color: Color = None  # type: ignore[assignment]
    text_color: Color = None  # type: ignore[assignment]
    font: Font = None  # type: ignore[assignment]

    @model_validator(mode="after")
    def _at_least_one(self) -> "CoordUpdate":
        if not ({"goal", "color", "text_color", "font"} & self.model_fields_set):
            raise ValueError("Informe ao menos um campo")
        return self


# ---------------------------------------------------------------------------------------------- painel (dono)
def _own_set(conn: sqlite3.Connection, ctx: Ctx, set_id: int) -> sqlite3.Row:
    owner = None if ctx.is_master else ctx.user.id
    row = conn.execute("SELECT id, name, owner_id FROM sets WHERE id = ? AND (? IS NULL OR owner_id = ?)", (set_id, owner, owner)).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Conjunto não encontrado")
    return row


def _link_public(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "label": row["label"],
        "colors": bool(row["perm_colors"]),
        "font": bool(row["perm_font"]),
        "created_at": row["created_at"],
        "expires_at": row["expires_at"],
        "last_seen_at": row["last_seen_at"],
    }


def _active_rows(admin: sqlite3.Connection, set_id: int, now: int) -> list[sqlite3.Row]:
    return admin.execute(
        "SELECT * FROM coord_links WHERE set_id = ? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?) ORDER BY id DESC",
        (set_id, now),
    ).fetchall()


@admin_router.get("/sets/{set_id}/coord-links")
def list_links(
    set_id: int = Path(ge=1, le=_ID_MAX), ctx: Ctx = Depends(require_session), state: AppState = Depends(get_state)
) -> dict[str, Any]:
    with db.connection(db.open_shared, state.settings.db_path) as conn:
        _own_set(conn, ctx, set_id)
    now = int(state.clock.now())
    with db.connection(db.open_admin, state.settings.admin_db_path) as admin:
        rows = _active_rows(admin, set_id, now)
    return {"links": [_link_public(r) for r in rows]}


@admin_router.post("/sets/{set_id}/coord-links", status_code=201)
def create_link(
    set_id: int = Path(ge=1, le=_ID_MAX),
    ctx: Ctx = Depends(require_csrf),
    raw: bytes = Depends(read_body),
    state: AppState = Depends(get_state),
) -> dict[str, Any]:
    body = validate_body(CoordLinkCreate, parse_json(raw))
    now = int(state.clock.now())
    with db.connection(db.open_shared, state.settings.db_path) as conn:
        found = _own_set(conn, ctx, set_id)
        token = new_token()
        ttl = VALIDITY_S[body.validity]
        with db.connection(db.open_admin, state.settings.admin_db_path) as admin:
            with db.transaction(admin, immediate=True):
                if len(_active_rows(admin, set_id, now)) >= MAX_ACTIVE_PER_SET:
                    raise ValidationFailed([{"loc": ["body"], "msg": f"Limite de {MAX_ACTIVE_PER_SET} links ativos por conjunto: cancele um antes", "type": "limit"}])
                cur = admin.execute(
                    "INSERT INTO coord_links (token_hash, user_id, set_id, label, perm_colors, perm_font, created_at, expires_at) "
                    "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    (hash_token(token), found["owner_id"], set_id, body.label, int(body.colors), int(body.font), now, None if ttl is None else now + ttl),
                )
                row = admin.execute("SELECT * FROM coord_links WHERE id = ?", (cur.lastrowid,)).fetchone()
        audit.record_now(conn, now, ctx.user.id, ctx.user.username, "coord_link_created", found["name"], f"link {row['id']} {body.label}")
    return {"ok": True, "link": {**_link_public(row), "path": link_path(token)}}


@admin_router.delete("/coord-links/{link_id}")
def revoke_link(
    link_id: int = Path(ge=1, le=_ID_MAX), ctx: Ctx = Depends(require_csrf), state: AppState = Depends(get_state)
) -> dict[str, Any]:
    now = int(state.clock.now())
    with db.connection(db.open_admin, state.settings.admin_db_path) as admin:
        row = admin.execute("SELECT id, user_id, set_id, label FROM coord_links WHERE id = ? AND revoked_at IS NULL", (link_id,)).fetchone()
        if row is None or (not ctx.is_master and row["user_id"] != ctx.user.id):
            raise HTTPException(status_code=404, detail="Link não encontrado")
        with db.transaction(admin, immediate=True):
            admin.execute("UPDATE coord_links SET revoked_at = ? WHERE id = ?", (now, link_id))
    with db.connection(db.open_shared, state.settings.db_path) as conn:
        audit.record_now(conn, now, ctx.user.id, ctx.user.username, "coord_link_revoked", f"conjunto {row['set_id']}", f"link {link_id} {row['label']}")
    return {"ok": True}


# ---------------------------------------------------------------------------------------------- publico (coordenacao)
def _resolve(state: AppState, token: str | None, now: int) -> tuple[sqlite3.Row, sqlite3.Row]:
    """(link, conjunto) validos para o codigo ou 404. Grava ``last_seen_at`` (no maximo a cada 30 s)."""
    if not token or len(token) > 64 or not token.isascii():
        raise HTTPException(status_code=404, detail=INVALID)
    with db.connection(db.open_admin, state.settings.admin_db_path) as admin:
        link = admin.execute(
            "SELECT * FROM coord_links WHERE token_hash = ? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?)",
            (hash_token(token), now),
        ).fetchone()
        if link is None:
            raise HTTPException(status_code=404, detail=INVALID)
        with db.connection(db.open_shared, state.settings.db_path) as conn:
            parent = conn.execute(
                "SELECT s.id, s.name, s.goal, s.color, s.font, s.text_color FROM sets s JOIN users u ON u.id = s.owner_id "
                "WHERE s.id = ? AND s.owner_id = ? AND u.status = 'active'",
                (link["set_id"], link["user_id"]),
            ).fetchone()
        if parent is None:
            raise HTTPException(status_code=404, detail=INVALID)
        if link["last_seen_at"] is None or now - link["last_seen_at"] >= SEEN_EVERY_S:
            with db.transaction(admin, immediate=True):
                admin.execute("UPDATE coord_links SET last_seen_at = ? WHERE id = ?", (now, link["id"]))
    return link, parent


def _state_body(state: AppState, link: sqlite3.Row, parent: sqlite3.Row) -> dict[str, Any]:
    with db.connection(db.open_shared, state.settings.db_path) as conn:
        parent = conn.execute(  # le de novo: depois de um PUT a aparencia ja e a nova
            "SELECT id, name, goal, color, font, text_color FROM sets WHERE id = ?", (parent["id"],)
        ).fetchone()
        rows = conn.execute(
            "SELECT l.id, l.platform, l.label, l.goal, l.color, l.font, l.text_color, "
            "COALESCE(s.title, '') AS title, s.status, s.viewers, s.likes, s.updated_at "
            "FROM lives l LEFT JOIN live_stats s ON s.live_id = l.id WHERE l.set_id = ? ORDER BY l.ui_pos, l.id",
            (parent["id"],),
        ).fetchall()
    likes = [r["likes"] for r in rows if r["likes"] is not None]
    viewers = [r["viewers"] for r in rows if r["viewers"] is not None]
    stamps = [r["updated_at"] for r in rows if r["updated_at"] is not None]
    look = ("goal", "color", "font", "text_color")
    return {
        "set": {
            "id": parent["id"],
            "name": parent["name"],
            **{k: parent[k] for k in look},
            "likes_total": sum(likes) if likes else None,
            "viewers_total": sum(viewers),
        },
        # so as lives do YouTube tem likes (e meta); as outras entram so na soma de espectadores
        "lives": [
            {"id": r["id"], "platform": r["platform"], "label": r["label"] or r["title"] or f"Live {r['id']}",
             "status": r["status"], "likes": r["likes"], "viewers": r["viewers"], **{k: r[k] for k in look}}
            for r in rows if r["platform"] == "youtube"
        ],
        "perms": {"goal": True, "colors": bool(link["perm_colors"]), "font": bool(link["perm_font"])},
        "fonts": list(FONTS) if link["perm_font"] else [],
        "expires_at": link["expires_at"],
        "updated_at": max(stamps) if stamps else None,
    }


def _json(obj: Any) -> Response:
    return Response(content=dumps(obj), media_type="application/json", headers={"Cache-Control": "no-store"})


@public_router.get("/api/coord")
def coord_state(x_coord_token: str | None = Header(default=None), state: AppState = Depends(get_state)) -> Response:
    link, parent = _resolve(state, x_coord_token, int(state.clock.now()))
    return _json(_state_body(state, link, parent))


@public_router.put("/api/coord")
def coord_update(
    x_coord_token: str | None = Header(default=None),
    raw: bytes = Depends(read_body),
    state: AppState = Depends(get_state),
) -> Response:
    now = int(state.clock.now())
    link, parent = _resolve(state, x_coord_token, now)
    body = validate_body(CoordUpdate, parse_json(raw))
    sent = [k for k in ("goal", "color", "text_color", "font") if k in body.model_fields_set]
    if ({"color", "text_color"} & set(sent)) and not link["perm_colors"] or "font" in sent and not link["perm_font"]:
        raise HTTPException(status_code=403, detail="Este link não pode mudar isso")
    if not limiter.allow(link["token_hash"], now):  # pelo resumo do codigo: unico mesmo entre bancos recriados
        raise HTTPException(status_code=429, detail="Muitas mudanças em pouco tempo: espere um minuto")
    values = [getattr(body, k) for k in sent]
    sets_sql = ", ".join(f"{k} = ?" for k in sent)
    with db.connection(db.open_shared, state.settings.db_path) as conn:
        with db.transaction(conn, immediate=True):
            if body.target == "set":
                conn.execute(f"UPDATE sets SET {sets_sql} WHERE id = ?", (*values, parent["id"]))  # noqa: S608 (colunas fixas)
                alvo = parent["name"]
            else:
                cur = conn.execute(  # noqa: S608 (colunas fixas)
                    f"UPDATE lives SET {sets_sql} WHERE id = ? AND set_id = ? AND platform = 'youtube'", (*values, body.target, parent["id"])
                )
                if cur.rowcount == 0:
                    raise HTTPException(status_code=404, detail="Live não encontrada")
                alvo = f"{parent['name']} / live {body.target}"
            detalhe = ", ".join(f"{k}={'—' if v is None else v}" for k, v in zip(sent, values))
            audit.record(conn, now, link["user_id"], f"coordenacao: {link['label'] or link['id']}"[:64], "coord_update", alvo, detalhe)
    return _json({"ok": True, **_state_body(state, link, parent)})
