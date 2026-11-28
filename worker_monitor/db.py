"""Acesso ao SQLite compartilhado (`/data/livestats.db`) pelo worker-monitor (D61).

Como o worker-lives: o banco é aberto com `mode=rw` (nunca cria o arquivo; só a api aplica `db/schema.sql`) e toda conexão
instala `set_authorizer` com as permissões por tabela. Este worker LÊ `lives`, `live_stats` (para saber o que está ao vivo)
e `monitor_config`; ESCREVE `monitor_live`, `monitor_samples`, `monitor_events` e `worker_status`. Nunca faz DDL.
"""

from __future__ import annotations

import sqlite3
from collections.abc import Collection
from dataclasses import dataclass
from pathlib import Path

from worker_monitor.avaliador import Limiares, Observacao

_TELEGRAM_LER = {"telegram_bot", "telegram_links", "telegram_codes", "telegram_config", "telegram_live_mute", "telegram_state", "telegram_outbox"}
READ_TABLES = frozenset(
    {"lives", "live_stats", "monitor_config", "schema_meta", "monitor_live", "monitor_samples", "monitor_events"} | _TELEGRAM_LER
)
# D62: o modulo telegram grava o estado do bot, as conversas ligadas, o uso dos codigos, o estado dos avisos e a fila; as regras
# (telegram_config, telegram_live_mute) so a api escreve.
WRITE_TABLES = frozenset(
    {"monitor_live", "monitor_samples", "monitor_events", "worker_status", "telegram_bot", "telegram_links", "telegram_codes", "telegram_state", "telegram_outbox"}
)
EVENTS_KEEP_PER_LIVE = 1000

_ALLOWED_ACTIONS = frozenset({sqlite3.SQLITE_SELECT, sqlite3.SQLITE_TRANSACTION, sqlite3.SQLITE_SAVEPOINT, sqlite3.SQLITE_RECURSIVE})
_WRITE_ACTIONS = frozenset({sqlite3.SQLITE_INSERT, sqlite3.SQLITE_UPDATE, sqlite3.SQLITE_DELETE})
# As FKs fazem o SQLite ler a chave do pai ao gravar: só essas colunas ficam legíveis (a tabela `sets` inteira não).
# D62: do dono e do nome do conjunto o /status e os alertas precisam; `users` so a chave (FK de telegram_links) e, D63, as chaves de funcionalidade do dono (monitor/telegram).
_READ_COLUMNS = {"sets": frozenset({"id", "owner_id", "name"}), "users": frozenset({"id", "feat_monitor", "feat_telegram"})}


def make_authorizer(read_tables: Collection[str], write_tables: Collection[str]):
    def authorizer(action, arg1, arg2, dbname, source):  # noqa: ARG001 - assinatura do SQLite
        if action == sqlite3.SQLITE_READ:
            if arg1 in _READ_COLUMNS:
                return sqlite3.SQLITE_OK if arg2 in _READ_COLUMNS[arg1] else sqlite3.SQLITE_DENY
            return sqlite3.SQLITE_OK if arg1 in read_tables else sqlite3.SQLITE_DENY
        if action in _WRITE_ACTIONS:
            return sqlite3.SQLITE_OK if arg1 in write_tables else sqlite3.SQLITE_DENY
        if action == sqlite3.SQLITE_FUNCTION:
            return sqlite3.SQLITE_DENY if arg2 == "load_extension" else sqlite3.SQLITE_OK
        if action in _ALLOWED_ACTIONS:
            return sqlite3.SQLITE_OK
        return sqlite3.SQLITE_DENY

    return authorizer


def connect(
    db_path: str,
    *,
    read_tables: Collection[str] = READ_TABLES,
    write_tables: Collection[str] = WRITE_TABLES,
    read_only: bool = False,
) -> sqlite3.Connection:
    mode = "ro" if read_only else "rw"
    uri = Path(db_path).resolve().as_uri() + f"?mode={mode}"
    conn = sqlite3.connect(uri, uri=True, isolation_level=None, timeout=5.0)
    try:
        conn.execute("PRAGMA foreign_keys=ON")
        conn.execute("PRAGMA busy_timeout=5000")
        conn.set_authorizer(make_authorizer(read_tables, write_tables))
    except Exception:
        conn.close()
        raise
    return conn


def schema_ready(db_path: str) -> bool:
    """Verdadeiro se a api já aplicou o esquema v11 (existe `monitor_live`)."""
    try:
        conn = connect(db_path)
    except sqlite3.OperationalError:
        return False
    try:
        row = conn.execute("SELECT value FROM schema_meta WHERE key = 'schema_version'").fetchone()
        conn.execute("SELECT 1 FROM monitor_live LIMIT 1")
    except sqlite3.OperationalError:
        return False
    finally:
        conn.close()
    return row is not None


@dataclass(frozen=True)
class LiveRow:
    id: int
    platform: str
    ref: str
    set_id: int
    label: str


def read_active(conn: sqlite3.Connection) -> list[LiveRow]:
    """Lives que o worker-lives vê `ao_vivo` agora, na ordem do id. D63: só as de dono com o recurso `monitor` (sem ele não mede nem alerta)."""
    rows = conn.execute(
        "SELECT l.id, l.platform, l.ref, l.set_id, l.label FROM lives l JOIN live_stats s ON s.live_id = l.id"
        " JOIN sets st ON st.id = l.set_id JOIN users u ON u.id = st.owner_id"
        " WHERE s.status = 'ao_vivo' AND u.feat_monitor = 1 ORDER BY l.id"
    ).fetchall()
    return [LiveRow(int(i), str(p), str(r), int(s), str(lb)) for i, p, r, s, lb in rows]


def read_limiares(conn: sqlite3.Connection) -> dict[int, Limiares]:
    """Limiares configurados por conjunto; quem não tem linha usa os padrões (`Limiares()`)."""
    return {
        int(s): Limiares(int(pct), float(lat), float(sem), float(conf), int(warn), float(bad))
        for s, pct, lat, sem, conf, warn, bad in conn.execute(
            "SELECT set_id, bitrate_pct, latency_s, no_signal_s, confirm_s, bitrate_warn_pct, latency_bad_s FROM monitor_config"
        )
    }


def write_live(conn: sqlite3.Connection, live_id: int, estado: str, detalhe: str, obs: Observacao | None, now: int) -> None:
    """UPSERT do estado atual da live (live apagada no meio: a FK falha e é ignorada). D65: `renovada_em` só é gravado
    quando a observação marca renovação; as demais gravações preservam o valor (nunca apaga sozinho)."""
    renovada_em = now if obs is not None and obs.renovada else None
    try:
        conn.execute(
            "INSERT INTO monitor_live (live_id, estado, bitrate_kbps, bitrate_avg_kbps, nominal_kbps, latency_s, fps, res, detalhe, updated_at, renovada_em)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
            " ON CONFLICT(live_id) DO UPDATE SET estado = excluded.estado, bitrate_kbps = excluded.bitrate_kbps,"
            " bitrate_avg_kbps = excluded.bitrate_avg_kbps, nominal_kbps = excluded.nominal_kbps, latency_s = excluded.latency_s,"
            " fps = excluded.fps, res = excluded.res, detalhe = excluded.detalhe, updated_at = excluded.updated_at,"
            " renovada_em = COALESCE(excluded.renovada_em, renovada_em)",
            (
                live_id, estado,
                obs.bitrate_kbps if obs else None, obs.bitrate_medio_kbps if obs else None, obs.nominal_kbps if obs else None,
                obs.latencia_s if obs else None, obs.fps if obs else None, obs.res if obs else None,
                detalhe[:200], now, renovada_em,
            ),
        )
    except sqlite3.IntegrityError:
        pass


def write_sample(conn: sqlite3.Connection, live_id: int, ts: int, estado: str, obs: Observacao | None) -> None:
    try:
        conn.execute(
            "INSERT OR REPLACE INTO monitor_samples (live_id, ts, bitrate_kbps, latency_s, fps, res, estado) VALUES (?, ?, ?, ?, ?, ?, ?)",
            (
                live_id, ts,
                obs.bitrate_medio_kbps if obs else None, obs.latencia_s if obs else None,
                obs.fps if obs else None, obs.res if obs else None, estado,
            ),
        )
    except sqlite3.IntegrityError:
        pass


def write_event(conn: sqlite3.Connection, live_id: int, ts: int, tipo: str, detalhe: str) -> None:
    """Transição de estado; mantém no máximo 1000 eventos por live."""
    try:
        conn.execute("INSERT INTO monitor_events (live_id, ts, tipo, detalhe) VALUES (?, ?, ?, ?)", (live_id, ts, tipo, detalhe[:200]))
    except sqlite3.IntegrityError:
        return
    conn.execute(
        "DELETE FROM monitor_events WHERE live_id = ? AND id <= (SELECT id FROM monitor_events WHERE live_id = ? ORDER BY id DESC LIMIT 1 OFFSET ?)",
        (live_id, live_id, EVENTS_KEEP_PER_LIVE),
    )


def drop_inactive(conn: sqlite3.Connection, active_ids: list[int]) -> None:
    """Apaga o estado atual das lives que deixaram de estar ao vivo (as amostras e os eventos ficam para o histórico)."""
    marks = ",".join("?" * len(active_ids))
    conn.execute(f"DELETE FROM monitor_live WHERE live_id NOT IN ({marks})", active_ids)  # noqa: S608 (só "?" montados)


def cleanup(conn: sqlite3.Connection, now: int, retention_days: int) -> None:
    """Retenção (D61): amostras e eventos mais velhos que `retention_days` saem; roda a cada minuto."""
    cut = now - retention_days * 86400
    conn.execute("DELETE FROM monitor_samples WHERE ts < ?", (cut,))
    conn.execute("DELETE FROM monitor_events WHERE ts < ?", (cut,))


@dataclass(frozen=True)
class StatusRow:
    state: str
    last_heartbeat_at: int
    last_success_at: int | None
    consecutive_failures: int
    interval_seconds: int
    next_attempt_at: int | None
    last_error_code: str | None
    last_error_message: str | None
    version: str
    mem_bytes: int | None = None


_UPSERT_STATUS = (
    "INSERT OR REPLACE INTO worker_status (worker, state, last_heartbeat_at, last_success_at,"
    " consecutive_failures, interval_seconds, next_attempt_at, last_error_code,"
    " last_error_message, auth_state, cookies_applied_id, version, mem_bytes)"
    " VALUES ('monitor', ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)"
)


def write_status(conn: sqlite3.Connection, status: StatusRow) -> None:
    conn.execute("BEGIN IMMEDIATE")
    try:
        conn.execute(
            _UPSERT_STATUS,
            (
                status.state, status.last_heartbeat_at, status.last_success_at, status.consecutive_failures,
                status.interval_seconds, status.next_attempt_at, status.last_error_code,
                status.last_error_message, status.version, status.mem_bytes,
            ),
        )
    except BaseException:
        conn.execute("ROLLBACK")
        raise
    conn.execute("COMMIT")
