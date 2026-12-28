"""Acesso ao SQLite compartilhado (`/data/livestats.db`) pelo worker-monitor (D61, reduzido pelo D74).

Como o worker-lives: o banco é aberto com `mode=rw` (nunca cria o arquivo; só a api aplica `db/schema.sql`) e toda conexão
instala `set_authorizer` com as permissões por tabela. Este worker LÊ `monitor_config`, os aparelhos e a última leitura de
cada um (escritas pela api) e as regras/ligações do Telegram; ESCREVE `encoder_state`, `encoder_samples`, `encoder_events`,
`worker_status` e o estado do bot. Nunca faz DDL.
"""

from __future__ import annotations

import sqlite3
from collections.abc import Collection
from dataclasses import dataclass
from pathlib import Path

# D74: o worker le o aparelho e a ultima leitura (escritas pela api) e o que ele proprio grava; o PIN (encoder_pin) nunca e legivel aqui.
_ENCODER_LER = {"encoder", "encoder_reading", "encoder_state", "encoder_samples", "encoder_events"}
_TELEGRAM_LER = {"telegram_bot", "telegram_links", "telegram_codes", "telegram_config", "telegram_outbox"}
READ_TABLES = frozenset({"monitor_config", "schema_meta"} | _TELEGRAM_LER | _ENCODER_LER)
# D62: o modulo telegram grava o estado do bot, as conversas ligadas, o uso dos codigos e a fila; as regras (telegram_config) so a api escreve.
WRITE_TABLES = frozenset(
    {"worker_status", "telegram_bot", "telegram_links", "telegram_codes", "telegram_outbox", "encoder_state", "encoder_samples", "encoder_events"}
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
    """Verdadeiro se a api já aplicou o esquema v21 (D74: sem as tabelas por live; existe `encoder_state`)."""
    try:
        conn = connect(db_path)
    except sqlite3.OperationalError:
        return False
    try:
        row = conn.execute("SELECT value FROM schema_meta WHERE key = 'schema_version'").fetchone()
        conn.execute("SELECT 1 FROM encoder_state LIMIT 1")
    except sqlite3.OperationalError:
        return False
    finally:
        conn.close()
    return row is not None and str(row[0]).isdigit() and int(row[0]) >= 21


def cleanup(conn: sqlite3.Connection, now: int, retention_days: int) -> None:
    """Retenção (D61/D74): amostras e eventos dos aparelhos mais velhos que `retention_days` saem; roda a cada minuto."""
    cut = now - retention_days * 86400
    conn.execute("DELETE FROM encoder_samples WHERE ts < ?", (cut,))
    conn.execute("DELETE FROM encoder_events WHERE ts < ?", (cut,))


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


# ---------------------------------------------------------------------------------------------- D74: aparelhos (encoders)
@dataclass(frozen=True)
class EncoderRow:
    id: int
    set_id: int
    nome: str
    conjunto: str
    ts: int | None  # ts da ultima leitura (relogio do programa)
    recebida_em: int | None  # quando o servidor a recebeu (relogio do servidor: o que vale para "parou de enviar")
    situacao: str | None
    bitrate_kbps: int | None
    lost_pct: float | None
    congestion_pct: float | None
    fps: float | None
    cache_pct: float | None
    detalhe: str


def read_encoders(conn: sqlite3.Connection) -> list[EncoderRow]:
    """Aparelhos de donos com o recurso `monitor` (D63), com a ultima leitura crua de cada um."""
    rows = conn.execute(
        "SELECT e.id, e.set_id, e.name, s.name, r.ts, r.received_at, r.situacao, r.bitrate_kbps, r.lost_pct, r.congestion_pct,"
        " r.fps, r.cache_pct, r.detalhe FROM encoder e JOIN sets s ON s.id = e.set_id JOIN users u ON u.id = s.owner_id"
        " LEFT JOIN encoder_reading r ON r.encoder_id = e.id WHERE u.feat_monitor = 1 ORDER BY e.id"
    ).fetchall()
    return [EncoderRow(int(r[0]), int(r[1]), str(r[2]), str(r[3]), r[4], r[5], r[6], r[7], r[8], r[9], r[10], r[11], r[12] or "") for r in rows]


def read_limiares_encoder(conn: sqlite3.Connection) -> dict[int, tuple[int, int, int, int, float, float]]:
    """(bitrate_pct, bitrate_warn_pct, no_signal_s, confirm_s, lost_warn_pct, lost_bad_pct) por conjunto com linha em monitor_config."""
    return {
        int(r[0]): (int(r[1]), int(r[2]), int(r[3]), int(r[4]), float(r[5]), float(r[6]))
        for r in conn.execute(
            "SELECT set_id, bitrate_pct, bitrate_warn_pct, no_signal_s, confirm_s, lost_warn_pct, lost_bad_pct FROM monitor_config"
        )
    }


def read_bitrates_recentes(conn: sqlite3.Connection, encoder_id: int, desde: int) -> list[tuple[int, int]]:
    """Bitrates das amostras medidas (para reconstruir a mediana depois de reiniciar o worker)."""
    return [
        (int(r[0]), int(r[1]))
        for r in conn.execute(
            "SELECT ts, bitrate_kbps FROM encoder_samples WHERE encoder_id = ? AND ts >= ? AND bitrate_kbps IS NOT NULL"
            " AND estado IN ('bom', 'atencao', 'ruim') ORDER BY ts",
            (encoder_id, desde),
        )
    ]


def write_encoder_state(conn: sqlite3.Connection, encoder_id: int, estado: str, detalhe: str, now: int) -> None:
    """UPSERT do estado atual; as colunas do aviso por Telegram nunca sao tocadas aqui. Aparelho apagado no meio: a FK falha e e ignorada."""
    try:
        conn.execute(
            "INSERT INTO encoder_state (encoder_id, estado, detalhe, updated_at) VALUES (?, ?, ?, ?)"
            " ON CONFLICT(encoder_id) DO UPDATE SET estado = excluded.estado, detalhe = excluded.detalhe, updated_at = excluded.updated_at",
            (encoder_id, estado, detalhe[:200], now),
        )
    except sqlite3.IntegrityError:
        pass


def write_encoder_sample(conn: sqlite3.Connection, encoder_id: int, ts: int, estado: str, r: EncoderRow | None) -> None:
    try:
        conn.execute(
            "INSERT OR REPLACE INTO encoder_samples (encoder_id, ts, estado, bitrate_kbps, lost_pct, congestion_pct, fps, cache_pct)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (encoder_id, ts, estado, *((r.bitrate_kbps, r.lost_pct, r.congestion_pct, r.fps, r.cache_pct) if r else (None,) * 5)),
        )
    except sqlite3.IntegrityError:
        pass


def write_encoder_event(conn: sqlite3.Connection, encoder_id: int, ts: int, tipo: str, detalhe: str) -> None:
    """Transição de estado do aparelho; no máximo 1000 por aparelho."""
    try:
        conn.execute("INSERT INTO encoder_events (encoder_id, ts, tipo, detalhe) VALUES (?, ?, ?, ?)", (encoder_id, ts, tipo, detalhe[:200]))
    except sqlite3.IntegrityError:
        return
    conn.execute(
        "DELETE FROM encoder_events WHERE encoder_id = ? AND id <= (SELECT id FROM encoder_events WHERE encoder_id = ? ORDER BY id DESC LIMIT 1 OFFSET ?)",
        (encoder_id, encoder_id, EVENTS_KEEP_PER_LIVE),
    )
