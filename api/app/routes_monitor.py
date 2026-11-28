"""Monitor de sinal (D61): ``/api/monitor/{conjunto}/...``. So leitura dos dados gravados pelo worker-monitor.

Mesma regra das demais rotas de admin: sessao obrigatoria (``require_session``) e isolamento por dono (D50): conjunto ou live de
outro usuario responde 404 (nunca 403); o mestre enxerga qualquer um. ``{conjunto}`` e o id do conjunto.
"""

from __future__ import annotations

import sqlite3
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Path, Query

from . import avatar as avatars, db, history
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
from .routes_admin import _ID_MAX, _epoch_param, _scope
from .platforms import por_canal
from .routes_telegram import conversas_do_conjunto, teste_do_conjunto
from .schemas import MonitorLimiares, TelegramAlertas

router = APIRouter(prefix="/api/monitor", dependencies=[Depends(require_session), Depends(feature_gate("monitor"))])  # D63: recurso 'monitor'

DEFAULTS = {"bitrate_pct": 60, "bitrate_warn_pct": 80, "latency_s": 10, "latency_bad_s": 20, "no_signal_s": 8, "confirm_s": 10}  # iguais aos DEFAULT de monitor_config (D64)
STALE_SECONDS = 30  # estado do worker mais velho que isso = o monitor nao esta atualizando
DEFAULT_WINDOW = 3600
MAX_WINDOW = 30 * 86400
MAX_POINTS = 600
SAMPLE_STEP = 15  # intervalo das amostras do worker; janelas pequenas devolvem as amostras sem agrupar
EVENTS_DEFAULT, EVENTS_MAX = 50, 200
_SEVERITY = {"bom": 0, "sem_dados": 1, "atencao": 2, "ruim": 3, "sem_sinal": 4}


def _own_set(conn: sqlite3.Connection, ctx: Ctx, set_id: int) -> sqlite3.Row:
    owner = _scope(ctx)
    row = conn.execute(
        "SELECT id, name FROM sets WHERE id = ? AND (? IS NULL OR owner_id = ?)", (set_id, owner, owner)
    ).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Conjunto não encontrado")  # id de outro usuario = 404 (D50)
    return row


def _own_live(conn: sqlite3.Connection, set_id: int, live_id: int) -> None:
    if conn.execute("SELECT 1 FROM lives WHERE id = ? AND set_id = ?", (live_id, set_id)).fetchone() is None:
        raise HTTPException(status_code=404, detail="Live não encontrada")


def _limiares(conn: sqlite3.Connection, set_id: int) -> dict[str, Any]:
    row = conn.execute(
        "SELECT bitrate_pct, bitrate_warn_pct, latency_s, latency_bad_s, no_signal_s, confirm_s FROM monitor_config WHERE set_id = ?", (set_id,)
    ).fetchone()
    if row is None:
        return {**DEFAULTS, "padrao": True}
    return {**{k: row[k] for k in DEFAULTS}, "padrao": False}


def _window(desde: str | None, ate: str | None, now: float) -> tuple[int, int]:
    end = _epoch_param(ate, "ate")
    start = _epoch_param(desde, "desde")
    end = int(now) if end is None else end
    start = end - DEFAULT_WINDOW if start is None else start
    if start >= end:
        raise ValidationFailed([{"loc": ["query", "desde"], "msg": "O início precisa ser antes do fim", "type": "value_error"}])
    if end - start > MAX_WINDOW:
        raise ValidationFailed([{"loc": ["query", "ate"], "msg": "O período máximo é de 30 dias", "type": "value_error"}])
    return start, end


@router.get("/{conjunto}/resumo")
def get_resumo(
    conjunto: int = Path(ge=1, le=_ID_MAX), ctx: Ctx = Depends(require_session), state: AppState = Depends(get_state)
) -> dict[str, Any]:
    now = int(state.clock.now())
    with db.connection(db.open_shared, state.settings.db_path) as conn:
        found = _own_set(conn, ctx, conjunto)
        rows = conn.execute(
            "SELECT l.id, l.platform, l.ref, l.label, s.status AS live_status, s.title,"
            " l.ui_pos, m.estado, m.bitrate_kbps, m.bitrate_avg_kbps, m.nominal_kbps, m.latency_s, m.fps, m.res, m.detalhe, m.updated_at, m.renovada_em"
            " FROM lives l LEFT JOIN live_stats s ON s.live_id = l.id LEFT JOIN monitor_live m ON m.live_id = l.id"
            " WHERE l.set_id = ? ORDER BY l.ui_pos, l.id",  # D67: ordem do painel
            (conjunto,),
        ).fetchall()
        beat = conn.execute("SELECT last_heartbeat_at FROM worker_status WHERE worker = 'monitor'").fetchone()
        limiares = _limiares(conn, conjunto)
        fotos = avatars.versions(conn)  # D68: foto do canal (so a versao; a imagem vem de /api/admin/lives/{id}/avatar)
    lives = []
    for r in rows:
        detalhe = r["detalhe"] or ""
        if r["live_status"] != "ao_vivo":
            estado, detalhe = "inativa", "a live não está ao vivo"
        elif r["estado"] is None:
            estado, detalhe = "sem_dados", "aguardando a primeira medição"
        elif now - r["updated_at"] > STALE_SECONDS:
            estado, detalhe = "sem_dados", "o monitor não está atualizando"
        else:
            estado = r["estado"]
        medido = estado in ("bom", "atencao", "ruim", "sem_sinal")  # inativa/sem dados nao mostram numeros velhos
        lives.append(
            {
                "live_id": r["id"],
                "pos": r["ui_pos"],
                "nome": history.display_name(r["platform"], r["ref"], r["label"], r["title"]),
                "plataforma": r["platform"],
                "avatar_v": fotos.get((r["platform"], r["ref"])),
                "estado": estado,
                "detalhe": detalhe,
                "bitrate_kbps": r["bitrate_kbps"] if medido else None,
                "bitrate_medio_kbps": r["bitrate_avg_kbps"] if medido else None,
                "nominal_kbps": r["nominal_kbps"] if medido else None,
                "latencia_s": r["latency_s"] if medido else None,
                "fps": r["fps"] if medido else None,
                "res": r["res"] if medido else None,
                "atualizado_em": r["updated_at"] if medido else None,
                "por_canal": por_canal(r["platform"], r["ref"]),
                "renovada_em": r["renovada_em"] if r["live_status"] == "ao_vivo" else None,
            }
        )
    active = beat is not None and now - beat["last_heartbeat_at"] <= STALE_SECONDS
    return {
        "conjunto": {"id": found["id"], "nome": found["name"]},
        "limiares": limiares,
        "servico": {"estado": "ok" if active else "parado", "atualizado_em": beat["last_heartbeat_at"] if beat else None},
        "lives": lives,
    }


@router.get("/{conjunto}/series")
def get_series(
    conjunto: int = Path(ge=1, le=_ID_MAX),
    live: int = Query(ge=1, le=_ID_MAX),
    desde: str | None = Query(default=None, max_length=12),
    ate: str | None = Query(default=None, max_length=12),
    ctx: Ctx = Depends(require_session),
    state: AppState = Depends(get_state),
) -> dict[str, Any]:
    start, end = _window(desde, ate, state.clock.now())
    with db.connection(db.open_shared, state.settings.db_path) as conn:
        _own_set(conn, ctx, conjunto)
        _own_live(conn, conjunto, live)
        rows = conn.execute(
            "SELECT ts, bitrate_kbps, latency_s, fps, res, estado FROM monitor_samples WHERE live_id = ? AND ts >= ? AND ts <= ? ORDER BY ts",
            (live, start, end),
        ).fetchall()
    step = max(SAMPLE_STEP, -(-(end - start) // MAX_POINTS))  # teto de ~600 pontos: janela maior e agrupada em baldes de `step` s
    buckets: dict[int, list[sqlite3.Row]] = {}
    for r in rows:
        buckets.setdefault(r["ts"] if step == SAMPLE_STEP else r["ts"] // step * step, []).append(r)
    points = []
    for ts, group in buckets.items():
        points.append(
            {
                "ts": ts,
                "bitrate_kbps": _avg(group, "bitrate_kbps", 0),
                "latencia_s": _avg(group, "latency_s", 2),
                "fps": _avg(group, "fps", 1),
                "res": next((g["res"] for g in reversed(group) if g["res"]), None),
                "estado": max((g["estado"] for g in group), key=_SEVERITY.__getitem__),  # pior estado do balde
            }
        )
    return {"live": live, "desde": start, "ate": end, "passo_s": step, "pontos": points}


def _avg(group: list[sqlite3.Row], column: str, digits: int) -> float | int | None:
    values = [g[column] for g in group if g[column] is not None]
    if not values:
        return None
    mean = sum(values) / len(values)
    return round(mean) if digits == 0 else round(mean, digits)


@router.get("/{conjunto}/eventos")
def get_eventos(
    conjunto: int = Path(ge=1, le=_ID_MAX),
    live: int | None = Query(default=None, ge=1, le=_ID_MAX),
    desde: str | None = Query(default=None, max_length=12),
    ate: str | None = Query(default=None, max_length=12),
    limite: int = Query(default=EVENTS_DEFAULT, ge=1, le=EVENTS_MAX),
    ctx: Ctx = Depends(require_session),
    state: AppState = Depends(get_state),
) -> dict[str, Any]:
    start, end = _window(desde, ate, state.clock.now()) if (desde or ate) else (0, int(state.clock.now()) + 1)
    with db.connection(db.open_shared, state.settings.db_path) as conn:
        _own_set(conn, ctx, conjunto)
        if live is not None:
            _own_live(conn, conjunto, live)
        rows = conn.execute(
            "SELECT e.id, e.live_id, e.ts, e.tipo, e.detalhe FROM monitor_events e JOIN lives l ON l.id = e.live_id"
            " WHERE l.set_id = ? AND (? IS NULL OR e.live_id = ?) AND e.ts >= ? AND e.ts <= ? ORDER BY e.ts DESC, e.id DESC LIMIT ?",
            (conjunto, live, live, start, end, limite),
        ).fetchall()
    return {"eventos": [{"id": r["id"], "live_id": r["live_id"], "ts": r["ts"], "tipo": r["tipo"], "detalhe": r["detalhe"]} for r in rows]}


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
        with db.transaction(conn, immediate=True):
            conn.execute(
                "INSERT INTO monitor_config (set_id, bitrate_pct, bitrate_warn_pct, latency_s, latency_bad_s, no_signal_s, confirm_s, updated_at)"
                " VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
                " ON CONFLICT(set_id) DO UPDATE SET bitrate_pct = excluded.bitrate_pct, bitrate_warn_pct = excluded.bitrate_warn_pct,"
                " latency_s = excluded.latency_s, latency_bad_s = excluded.latency_bad_s,"
                " no_signal_s = excluded.no_signal_s, confirm_s = excluded.confirm_s, updated_at = excluded.updated_at",
                (conjunto, body.bitrate_pct, body.bitrate_warn_pct, body.latency_s, body.latency_bad_s, body.no_signal_s, body.confirm_s,
                 int(state.clock.now())),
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
    lives = conn.execute(
        "SELECT l.id, l.platform, l.ref, l.label, s.title, (m.live_id IS NOT NULL) AS muda FROM lives l"
        " LEFT JOIN live_stats s ON s.live_id = l.id LEFT JOIN telegram_live_mute m ON m.live_id = l.id"
        " WHERE l.set_id = ? ORDER BY l.ui_pos, l.id",  # D67: ordem do painel
        (set_id,),
    ).fetchall()
    return {
        "regras": {**regras, "padrao": row is None},
        "lives": [
            {"live_id": r["id"], "nome": history.display_name(r["platform"], r["ref"], r["label"], r["title"]),
             "plataforma": r["platform"], "avisar": not r["muda"]}
            for r in lives
        ],
    }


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
        mudas = sorted(set(body.lives_mudas))
        for live_id in mudas:
            _own_live(conn, conjunto, live_id)  # live de outro conjunto (ou de outro dono) = 404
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
            conn.execute("DELETE FROM telegram_live_mute WHERE live_id IN (SELECT id FROM lives WHERE set_id = ?)", (conjunto,))
            conn.executemany("INSERT INTO telegram_live_mute (live_id) VALUES (?)", [(i,) for i in mudas])
        return {"ok": True, "conjunto": {"id": found["id"], "nome": found["name"]}, **_alertas(conn, conjunto)}
