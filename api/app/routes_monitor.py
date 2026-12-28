"""Monitor de sinal (D61): ``/api/monitor/{conjunto}/...``. So leitura dos dados gravados pelo worker-monitor.

Mesma regra das demais rotas de admin: sessao obrigatoria (``require_session``) e isolamento por dono (D50): conjunto ou live de
outro usuario responde 404 (nunca 403); o mestre enxerga qualquer um. ``{conjunto}`` e o id do conjunto.
"""

from __future__ import annotations

import sqlite3
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Path

from . import db
from .auth import Ctx
from .deps import (
    AppState,
    ValidationFailed,
    get_state,
    parse_json,
    read_body,
    feature_gate,
    require_csrf,
    require_session,
    validate_body,
)
from .routes_admin import _ID_MAX, _scope
from .routes_telegram import conversas_do_conjunto, teste_do_conjunto
from .schemas import MonitorLimiares, TelegramAlertas

router = APIRouter(prefix="/api/monitor", dependencies=[Depends(require_session), Depends(feature_gate("monitor"))])  # D63: recurso 'monitor'

DEFAULTS = {"bitrate_pct": 60, "bitrate_warn_pct": 80, "no_signal_s": 15, "confirm_s": 10, "lost_warn_pct": 1, "lost_bad_pct": 5}  # iguais aos DEFAULT de monitor_config (D64, D74)
STALE_SECONDS = 30  # estado do worker mais velho que isso = o monitor nao esta atualizando


def _own_set(conn: sqlite3.Connection, ctx: Ctx, set_id: int) -> sqlite3.Row:
    owner = _scope(ctx)
    row = conn.execute(
        "SELECT id, name FROM sets WHERE id = ? AND (? IS NULL OR owner_id = ?)", (set_id, owner, owner)
    ).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Conjunto não encontrado")  # id de outro usuario = 404 (D50)
    return row


def _limiares(conn: sqlite3.Connection, set_id: int) -> dict[str, Any]:
    """Limiares do conjunto (bitrate, sem sinal, confirmacao e frames perdidos em %); sem linha, os padroes."""
    row = conn.execute(
        "SELECT bitrate_pct, bitrate_warn_pct, no_signal_s, confirm_s, lost_warn_pct, lost_bad_pct FROM monitor_config WHERE set_id = ?",
        (set_id,),
    ).fetchone()
    if row is None:
        return {**DEFAULTS, "padrao": True}
    return {**{k: row[k] for k in DEFAULTS}, "padrao": False}


@router.put("/{conjunto}/limiares")
def put_limiares(
    conjunto: int = Path(ge=1, le=_ID_MAX),
    ctx: Ctx = Depends(require_csrf),
    raw: bytes = Depends(read_body),
    state: AppState = Depends(get_state),
) -> dict[str, Any]:
    body = validate_body(MonitorLimiares, parse_json(raw))
    with db.connection(db.open_shared, state.settings.db_path) as conn:
        _own_set(conn, ctx, conjunto)
        atual = _limiares(conn, conjunto)  # o campo de perda que nao veio mantem o valor gravado (ou o padrao)
        lost_warn = atual["lost_warn_pct"] if body.lost_warn_pct is None else body.lost_warn_pct
        lost_bad = atual["lost_bad_pct"] if body.lost_bad_pct is None else body.lost_bad_pct
        if lost_bad <= lost_warn:
            raise ValidationFailed([{"loc": ["body", "lost_bad_pct"], "msg": "Nos frames perdidos, o limite de Ruim precisa ser maior que o de Atenção", "type": "value_error"}])
        with db.transaction(conn, immediate=True):
            conn.execute(
                "INSERT INTO monitor_config (set_id, bitrate_pct, bitrate_warn_pct, no_signal_s, confirm_s, updated_at,"
                " lost_warn_pct, lost_bad_pct) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
                " ON CONFLICT(set_id) DO UPDATE SET bitrate_pct = excluded.bitrate_pct, bitrate_warn_pct = excluded.bitrate_warn_pct,"
                " no_signal_s = excluded.no_signal_s, confirm_s = excluded.confirm_s, updated_at = excluded.updated_at,"
                " lost_warn_pct = excluded.lost_warn_pct, lost_bad_pct = excluded.lost_bad_pct",
                (conjunto, body.bitrate_pct, body.bitrate_warn_pct, body.no_signal_s, body.confirm_s,
                 int(state.clock.now()), lost_warn, lost_bad),
            )
        return {"ok": True, "limiares": _limiares(conn, conjunto)}


# ---------------------------------------------------------------------------- alertas por Telegram (D62)
ALERTAS_PADRAO = {"ativo": False, "avisar_atencao": False, "avisar_ruim": True, "avisar_sem_sinal": True, "avisar_recuperacao": True,
                  "confirmar_s": 10, "repetir_min": 5}


def _alertas(conn: sqlite3.Connection, set_id: int) -> dict[str, Any]:
    row = conn.execute(
        "SELECT enabled, on_warn, on_bad, on_nosignal, on_recovery, confirm_s, cooldown_min FROM telegram_config WHERE set_id = ?",
        (set_id,),
    ).fetchone()
    if row is None:
        regras = dict(ALERTAS_PADRAO)
    else:
        regras = {
            "ativo": bool(row["enabled"]), "avisar_atencao": bool(row["on_warn"]), "avisar_ruim": bool(row["on_bad"]),
            "avisar_sem_sinal": bool(row["on_nosignal"]), "avisar_recuperacao": bool(row["on_recovery"]),
            "confirmar_s": row["confirm_s"], "repetir_min": row["cooldown_min"],
        }
    return {"regras": {**regras, "padrao": row is None}}


@router.get("/{conjunto}/alertas")
def get_alertas(
    conjunto: int = Path(ge=1, le=_ID_MAX), ctx: Ctx = Depends(feature_gate("telegram")), state: AppState = Depends(get_state)
) -> dict[str, Any]:
    with db.connection(db.open_shared, state.settings.db_path) as conn:
        found = _own_set(conn, ctx, conjunto)
        return {
            "conjunto": {"id": found["id"], "nome": found["name"]}, **_alertas(conn, conjunto), "limiares": _limiares(conn, conjunto),
            "conversas": conversas_do_conjunto(conn, conjunto), "teste": teste_do_conjunto(conn, conjunto),  # D66: ligacao por conjunto
        }


@router.put("/{conjunto}/alertas")
def put_alertas(
    conjunto: int = Path(ge=1, le=_ID_MAX),
    _gate: Ctx = Depends(feature_gate("telegram")),  # D63: regras de alerta = recurso 'telegram' (alem de 'monitor', do roteador)
    ctx: Ctx = Depends(require_csrf),
    raw: bytes = Depends(read_body),
    state: AppState = Depends(get_state),
) -> dict[str, Any]:
    body = validate_body(TelegramAlertas, parse_json(raw))
    with db.connection(db.open_shared, state.settings.db_path) as conn:
        found = _own_set(conn, ctx, conjunto)
        with db.transaction(conn, immediate=True):
            conn.execute(
                "INSERT INTO telegram_config (set_id, enabled, on_warn, on_bad, on_nosignal, on_recovery, confirm_s, cooldown_min, updated_at)"
                " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
                " ON CONFLICT(set_id) DO UPDATE SET enabled = excluded.enabled, on_warn = excluded.on_warn,"
                " on_bad = excluded.on_bad, on_nosignal = excluded.on_nosignal, on_recovery = excluded.on_recovery,"
                " confirm_s = excluded.confirm_s, cooldown_min = excluded.cooldown_min, updated_at = excluded.updated_at",
                (conjunto, int(body.ativo), int(body.avisar_atencao), int(body.avisar_ruim), int(body.avisar_sem_sinal),
                 int(body.avisar_recuperacao), body.confirmar_s, body.repetir_min, int(state.clock.now())),
            )
        return {"ok": True, "conjunto": {"id": found["id"], "nome": found["name"]}, **_alertas(conn, conjunto)}
