"""Acesso ao SQLite: criacao dos esquemas, conexoes e autorizador.

Dois bancos (D2): ``livestats.db`` (compartilhado com os workers) e ``admin.db`` (sessoes e tentativas
de login; volume exclusivo da api). O ``set_authorizer`` abaixo e uma DEFESA CONTRA BUG no proprio codigo
(ex.: SQL injection, query na tabela errada); a protecao contra processo comprometido e o isolamento por
volume e a criptografia dos cookies .
"""

from __future__ import annotations

import re
import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

# Tabelas que a api pode ler (e, em alguns casos, escrever) em livestats.db.
_SHARED_READ = {
    "schema_meta", "sets", "lives", "live_stats", "channel_info",
    # v18, D68: foto do canal de cada live (o worker-lives grava; a api so le)
    "channel_avatar",
    "subscriber_reading", "worker_status", "cookie_sets",
    # v8, D48-D52: usuarios, contadores, estado por contador (escrito pelo worker) e trilha de auditoria
    "users", "counters", "counter_status", "audit_log",
    # v10, D57: configuracao do chat por conjunto (a api escreve; o worker-chat so le)
    "set_chat",
    # v6, D43: a api le tudo do historico e da saude
    "live_samples", "set_peaks", "subscriber_samples", "live_reads", "health_minutes", "events",
    # v11, D61: limiares do monitor por conjunto (a api grava); v21 (D74): as tabelas monitor_live/samples/events sairam
    "monitor_config",
    # v20, D74: monitor do encoder (a api escreve pin/aparelho/leitura; so o worker-monitor escreve estado/amostras/eventos)
    "encoder_pin", "encoder", "encoder_reading", "encoder_state", "encoder_samples", "encoder_events",
    # v12, D62: alertas por Telegram (o worker-monitor entrega; a api le o estado e grava codigos, regras e pedidos de teste)
    "telegram_bot", "telegram_links", "telegram_codes", "telegram_config", "telegram_outbox",
}
_SHARED_WRITE = {
    # tabela -> acoes permitidas
    "sets": {sqlite3.SQLITE_INSERT, sqlite3.SQLITE_UPDATE, sqlite3.SQLITE_DELETE},
    "lives": {sqlite3.SQLITE_INSERT, sqlite3.SQLITE_UPDATE, sqlite3.SQLITE_DELETE},
    "set_chat": {sqlite3.SQLITE_INSERT, sqlite3.SQLITE_UPDATE, sqlite3.SQLITE_DELETE},  # DELETE: CASCADE ao apagar o conjunto
    "live_stats": {sqlite3.SQLITE_DELETE},  # so apaga (URL da live mudou); quem grava e o worker-lives
    "users": {sqlite3.SQLITE_INSERT, sqlite3.SQLITE_UPDATE, sqlite3.SQLITE_DELETE},
    "counters": {sqlite3.SQLITE_INSERT, sqlite3.SQLITE_UPDATE, sqlite3.SQLITE_DELETE},
    "audit_log": {sqlite3.SQLITE_INSERT, sqlite3.SQLITE_DELETE},  # poda das 5000 mais recentes
    # apagar/limpar um usuario leva junto, em CASCADE, o que o contador dele gravou (o SQLite exige DELETE autorizado)
    "channel_info": {sqlite3.SQLITE_DELETE},
    "subscriber_reading": {sqlite3.SQLITE_DELETE},
    "subscriber_samples": {sqlite3.SQLITE_DELETE},
    "counter_status": {sqlite3.SQLITE_DELETE},
    "cookie_sets": {sqlite3.SQLITE_INSERT, sqlite3.SQLITE_DELETE},
    # D43: apagar uma live/conjunto leva junto, em CASCADE, as amostras, leituras e picos (o SQLite exige DELETE autorizado nelas)
    "live_samples": {sqlite3.SQLITE_DELETE},
    "live_reads": {sqlite3.SQLITE_DELETE},
    "set_peaks": {sqlite3.SQLITE_DELETE},
    "events": {sqlite3.SQLITE_INSERT, sqlite3.SQLITE_DELETE},  # D43: so eventos source='api' (a poda dos 500 e feita com WHERE source='api')
    # D61: limiares por conjunto (escritos pela api)
    "monitor_config": {sqlite3.SQLITE_INSERT, sqlite3.SQLITE_UPDATE, sqlite3.SQLITE_DELETE},
    # D74: a api cuida do PIN, dos aparelhos e da ultima leitura; estado, amostras e eventos so sao apagados em CASCADE
    "encoder_pin": {sqlite3.SQLITE_INSERT, sqlite3.SQLITE_UPDATE, sqlite3.SQLITE_DELETE},
    "encoder": {sqlite3.SQLITE_INSERT, sqlite3.SQLITE_UPDATE, sqlite3.SQLITE_DELETE},
    "encoder_reading": {sqlite3.SQLITE_INSERT, sqlite3.SQLITE_UPDATE, sqlite3.SQLITE_DELETE},
    "encoder_state": {sqlite3.SQLITE_DELETE},
    "encoder_samples": {sqlite3.SQLITE_DELETE},
    "encoder_events": {sqlite3.SQLITE_DELETE},
    # D62: a api grava codigos, regras e pedidos de teste; desliga conversas; o resto so e apagado em CASCADE
    "telegram_links": {sqlite3.SQLITE_DELETE},
    "telegram_codes": {sqlite3.SQLITE_INSERT, sqlite3.SQLITE_DELETE},
    "telegram_config": {sqlite3.SQLITE_INSERT, sqlite3.SQLITE_UPDATE, sqlite3.SQLITE_DELETE},
    "telegram_outbox": {sqlite3.SQLITE_INSERT, sqlite3.SQLITE_DELETE},
}
# A api so GRAVA o texto cifrado; nunca le de volta.
_DENIED_COLUMNS = {("cookie_sets", "ciphertext")}

_ADMIN_TABLES = {"admin_sessions", "login_attempts", "credentials", "coord_links"}  # coord_links: D70
_ADMIN_READ = _ADMIN_TABLES | {"schema_meta"}

_ALWAYS_OK = {
    sqlite3.SQLITE_SELECT,
    sqlite3.SQLITE_FUNCTION,
    sqlite3.SQLITE_RECURSIVE,
    sqlite3.SQLITE_TRANSACTION,
    sqlite3.SQLITE_SAVEPOINT,
}
_WRITE_ACTIONS = {sqlite3.SQLITE_INSERT, sqlite3.SQLITE_UPDATE, sqlite3.SQLITE_DELETE}
_OK = sqlite3.SQLITE_OK
_DENY = sqlite3.SQLITE_DENY


def _shared_authorizer(action, arg1, arg2, dbname, source):  # noqa: ARG001
    if action in _ALWAYS_OK:
        return _OK
    if action == sqlite3.SQLITE_READ:
        if arg1 not in _SHARED_READ or (arg1, arg2) in _DENIED_COLUMNS:
            return _DENY
        return _OK
    if action in _WRITE_ACTIONS:
        if action == sqlite3.SQLITE_UPDATE and arg1 == "sqlite_sequence":
            return _OK
        return _OK if action in _SHARED_WRITE.get(arg1, ()) else _DENY
    return _DENY


def _admin_authorizer(action, arg1, arg2, dbname, source):  # noqa: ARG001
    if action in _ALWAYS_OK:
        return _OK
    if action == sqlite3.SQLITE_READ:
        return _OK if arg1 in _ADMIN_READ or arg1 == "sqlite_sequence" else _DENY
    if action in _WRITE_ACTIONS:
        return _OK if arg1 in _ADMIN_TABLES or arg1 == "sqlite_sequence" else _DENY
    return _DENY


def _connect(path: str, authorizer) -> sqlite3.Connection:
    # mode=rw: nunca cria um banco vazio por engano (o esquema e criado so em bootstrap_*).
    uri = Path(path).resolve().as_uri() + "?mode=rw"
    conn = sqlite3.connect(uri, uri=True, timeout=5.0, isolation_level=None, check_same_thread=True)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON")
    conn.execute("PRAGMA busy_timeout=5000")
    conn.set_authorizer(authorizer)
    return conn


def open_shared(path: str) -> sqlite3.Connection:
    """Conexao da api a ``livestats.db`` com as permissoes de ``data-model.md`` 2.1."""
    return _connect(path, _shared_authorizer)


def open_admin(path: str) -> sqlite3.Connection:
    """Conexao da api a ``admin.db`` (acesso total as duas tabelas de admin)."""
    return _connect(path, _admin_authorizer)


@contextmanager
def transaction(conn: sqlite3.Connection, immediate: bool = False) -> Iterator[sqlite3.Connection]:
    """Transacao curta: COMMIT se o bloco termina, ROLLBACK se levanta."""
    conn.execute("BEGIN IMMEDIATE" if immediate else "BEGIN")
    try:
        yield conn
    except BaseException:
        conn.execute("ROLLBACK")
        raise
    conn.execute("COMMIT")


@contextmanager
def connection(opener, path: str) -> Iterator[sqlite3.Connection]:
    conn = opener(path)
    try:
        yield conn
    finally:
        conn.close()


# Colunas acrescentadas ao esquema compartilhado nas versoes 2 (D34) e 3 (D35) de ``slots``. Usadas so para levar
# um banco v1/v2/v3 ate a v4 antes da v5 (a tabela slots some na v5). Devem ser identicas as do esquema original.
_HEX_CHECK = "length({c}) = 7 AND {c} GLOB '#[0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F]'"
_SLOTS_ADDED_COLUMNS = (
    ("goal", "INTEGER CHECK (goal IS NULL OR goal BETWEEN 1 AND 1000000000)"),
    ("color", "TEXT NOT NULL DEFAULT '#FF0033' CHECK (" + _HEX_CHECK.format(c="color") + ")"),
    ("font", "TEXT NOT NULL DEFAULT 'Roboto' CHECK (length(font) BETWEEN 1 AND 40)"),
    ("text_color", "TEXT NOT NULL DEFAULT '#FFFFFF' CHECK (" + _HEX_CHECK.format(c="text_color") + ")"),
)
_COOKIE_SETS_ADDED_COLUMNS = (  # versao 4 (D37)
    ("source", "TEXT NOT NULL DEFAULT 'admin' CHECK (source IN ('admin', 'worker'))"),
    ("renewed_from", "INTEGER CHECK (renewed_from IS NULL OR renewed_from >= 1)"),
)
SCHEMA_VERSION = "21"
_MODEL_LIKES_DDL = "TEXT NOT NULL DEFAULT 'padrao' CHECK (model_likes IN ('padrao', 'placa', 'linha', 'divisor', 'capsula', 'anel', 'vidro', 'placar'))"
_MODEL_VIEWS_DDL = (
    "TEXT NOT NULL DEFAULT 'padrao' CHECK (model_views IN "
    "('padrao', 'placa', 'aba', 'plataformas', 'linha', 'divisor', 'capsula', 'vidro', 'placar'))"
)
_VISUAL_ADDED_COLUMNS = (  # v19 (D72): sets e lives
    ("model_likes", _MODEL_LIKES_DDL),
    ("model_views", _MODEL_VIEWS_DDL),
    ("goal_name", "TEXT NOT NULL DEFAULT '' CHECK (length(goal_name) <= 40)"),
)
_VISUAL_COUNTER_COLUMNS = (  # v19 (D72): counters
    ("model", "TEXT NOT NULL DEFAULT 'padrao' CHECK (model IN ('padrao', 'placa', 'marco', 'anel', 'linha', 'divisor', 'capsula', 'vidro'))"),
    (
        "color",
        "TEXT NOT NULL DEFAULT '#FF0033' "
        "CHECK (length(color) = 7 AND color GLOB '#[0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F]')",
    ),
)



def _ddl_from_schema(schema_sql: str, table: str) -> str:
    """O ``CREATE TABLE`` de ``table`` como escrito em db/schema.sql (fonte unica), sem o ``IF NOT EXISTS``."""
    match = re.search(rf"CREATE TABLE IF NOT EXISTS {table} \(.*?\) STRICT(?:, WITHOUT ROWID)?;", schema_sql, re.DOTALL)
    if match is None:
        raise RuntimeError(f"tabela {table} nao encontrada no esquema")
    return match.group(0).replace("IF NOT EXISTS ", "", 1).rstrip(";")


_NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')"


def _table_sql(conn: sqlite3.Connection, name: str) -> str | None:
    row = conn.execute("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?", (name,)).fetchone()
    return row[0] if row else None


def _rebuild(conn: sqlite3.Connection, name: str, ddl: str, columns: str, where: str = "") -> None:
    """Recria a tabela ``name`` com o DDL novo preservando as linhas (``columns`` = colunas copiadas)."""
    conn.execute(f"ALTER TABLE {name} RENAME TO {name}_old")  # noqa: S608 (constantes)
    conn.execute(ddl)
    conn.execute(f"INSERT INTO {name} ({columns}) SELECT {columns} FROM {name}_old {where}")  # noqa: S608
    conn.execute(f"DROP TABLE {name}_old")  # noqa: S608


def _migrate_slots_to_sets(conn: sqlite3.Connection) -> None:
    """Slots com URL -> conjunto "Principal" (meta, cor e fonte do slot 1) com uma live por slot; remove ``slots``."""
    from .platforms import extract_youtube_video_id  # import tardio: so a migracao usa

    slots = conn.execute("SELECT slot, url, goal, color, font, text_color FROM slots ORDER BY slot").fetchall()
    with_url = []
    for row in slots:
        video_id = extract_youtube_video_id(row[1]) if row[1] else None
        if video_id is not None:
            with_url.append((row, video_id))
    if with_url:
        first = next((r for r in slots if r[0] == 1), slots[0])
        cur = conn.execute(
            "INSERT INTO sets (name, goal, color, font, text_color, position, created_at) "  # noqa: S608
            f"VALUES ('Principal', ?, ?, ?, ?, 0, {_NOW})",
            (first[2], first[3], first[4], first[5]),
        )
        set_id = cur.lastrowid
        for row, video_id in with_url:
            url = row[1].strip()
            if url == video_id:  # o formato anterior aceitava so o ID: guarda a URL canonica
                url = f"https://www.youtube.com/watch?v={video_id}"
            conn.execute(
                "INSERT INTO lives (set_id, url, platform, ref, label, goal, color, font, text_color, position, created_at) "  # noqa: S608
                f"VALUES (?, ?, 'youtube', ?, '', ?, ?, ?, ?, ?, {_NOW})",
                (set_id, url[:2048], video_id, row[2], row[3], row[4], row[5], row[0]),
            )
    conn.execute("DROP TABLE slots")


def compact_live_positions(conn: sqlite3.Connection, set_id: int | None = None) -> None:
    """D44: ``lives.position`` vira 1..n sem buracos dentro de cada conjunto (ordem atual; empate pelo id). Idempotente."""
    conn.execute(
        "UPDATE lives SET position = (SELECT count(*) FROM lives o WHERE o.set_id = lives.set_id "
        "AND (o.position < lives.position OR (o.position = lives.position AND o.id <= lives.id))) "
        "WHERE (:sid IS NULL OR set_id = :sid)",
        {"sid": set_id},
    )


def _columns(conn: sqlite3.Connection, table: str) -> set[str]:
    return {row[1] for row in conn.execute(f"PRAGMA table_info({table})")}  # noqa: S608 (nome fixo)


def _pre_migrate_v8(conn: sqlite3.Connection) -> None:
    """Antes de aplicar o esquema v8: ``sets`` antigo ganha ``owner_id`` (o indice novo depende dele).

    Roda com as chaves estrangeiras DESLIGADAS (``users`` ainda nao existe): o SQLite so aceita ``ADD COLUMN ... REFERENCES``
    com default nao nulo nesse modo. Tudo que existe passa a ser do mestre (id 1).
    """
    cols = _columns(conn, "sets")
    if cols and "owner_id" not in cols:
        conn.execute(
            "ALTER TABLE sets ADD COLUMN owner_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id) ON DELETE CASCADE"
        )


def _migrate_counter_tables(conn: sqlite3.Connection, schema_sql: str) -> None:
    """v7 -> v8 (D51): channel_info, subscriber_reading, subscriber_samples e cookie_sets passam a ser por ``counter_id`` (tudo no contador 1)."""
    if _columns(conn, "channel_info") and "counter_id" not in _columns(conn, "channel_info"):
        conn.execute("ALTER TABLE channel_info RENAME TO channel_info_v7")
        conn.execute(_ddl_from_schema(schema_sql, "channel_info"))
        conn.execute(
            "INSERT INTO channel_info (counter_id, channel_id, channel_name, detected_at) "
            "SELECT 1, channel_id, channel_name, detected_at FROM channel_info_v7"
        )
        conn.execute("DROP TABLE channel_info_v7")
    if _columns(conn, "subscriber_reading") and "counter_id" not in _columns(conn, "subscriber_reading"):
        conn.execute("ALTER TABLE subscriber_reading RENAME TO subscriber_reading_v7")
        conn.execute(_ddl_from_schema(schema_sql, "subscriber_reading"))
        conn.execute(
            "INSERT INTO subscriber_reading (counter_id, value, raw, read_at) SELECT 1, value, raw, read_at FROM subscriber_reading_v7"
        )
        conn.execute("DROP TABLE subscriber_reading_v7")
    sample_columns = _columns(conn, "subscriber_samples")
    if sample_columns and "counter_id" not in sample_columns:
        conn.execute("ALTER TABLE subscriber_samples RENAME TO subscriber_samples_old")
        conn.execute(_ddl_from_schema(schema_sql, "subscriber_samples"))
        if "channel_id" in sample_columns:  # v7
            conn.execute(
                "INSERT OR IGNORE INTO subscriber_samples (counter_id, channel_id, at, value) "
                "SELECT 1, channel_id, at, value FROM subscriber_samples_old"
            )
        else:  # v6: sem canal; usa o canal detectado (ou 'sem-canal') e alinha ao minuto
            conn.execute(
                "INSERT OR IGNORE INTO subscriber_samples (counter_id, channel_id, at, value) "
                "SELECT 1, COALESCE((SELECT channel_id FROM channel_info WHERE counter_id = 1), 'sem-canal'), "
                "(at / 60) * 60, value FROM subscriber_samples_old ORDER BY at"
            )
        conn.execute("DROP TABLE subscriber_samples_old")
    if _columns(conn, "cookie_sets") and "counter_id" not in _columns(conn, "cookie_sets"):
        conn.execute("ALTER TABLE cookie_sets RENAME TO cookie_sets_v7")
        conn.execute(_ddl_from_schema(schema_sql, "cookie_sets"))
        conn.execute(
            "INSERT INTO cookie_sets (id, counter_id, ciphertext, key_id, cookie_count, uploaded_by, created_at, source, renewed_from) "
            "SELECT id, 1, ciphertext, key_id, cookie_count, uploaded_by, created_at, source, renewed_from FROM cookie_sets_v7"
        )
        conn.execute("DROP TABLE cookie_sets_v7")


_HEX_RE = re.compile(r"#[0-9A-F]{6}")


_CHANNEL_OVERRIDE_DDL = (
    "channel_override TEXT CHECK (channel_override IS NULL OR ("
    "length(channel_override) = 24 AND channel_override GLOB 'UC*' AND channel_override NOT GLOB '*[^A-Za-z0-9_-]*'))"
)


def _migrate_channel_override(conn: sqlite3.Connection) -> None:
    """v8 -> v9 (D54): ``counters`` ganha ``channel_override`` (ALTER TABLE ADD COLUMN so se a coluna faltar; idempotente)."""
    cols = _columns(conn, "counters")
    if cols and "channel_override" not in cols:
        conn.execute(f"ALTER TABLE counters ADD COLUMN {_CHANNEL_OVERRIDE_DDL}")  # noqa: S608 (constante)


def _migrate_worker_memory(conn: sqlite3.Connection) -> None:
    """v8 -> v9 (D56): ``worker_status`` ganha ``mem_bytes`` (ALTER TABLE ADD COLUMN so se a coluna faltar; idempotente)."""
    cols = _columns(conn, "worker_status")
    if cols and "mem_bytes" not in cols:
        conn.execute("ALTER TABLE worker_status ADD COLUMN mem_bytes INTEGER CHECK (mem_bytes IS NULL OR mem_bytes >= 0)")


def _migrate_chat(conn: sqlite3.Connection, schema_sql: str) -> None:
    """v9 -> v10 (D57): ``lives.chat_enabled`` (ADD COLUMN so se faltar) e ``worker_status`` reconstruida para aceitar o worker 'chat'.

    ``set_chat`` ja veio do esquema (``CREATE TABLE IF NOT EXISTS``). A reconstrucao copia todas as linhas e colunas existentes
    e so acontece se o CHECK ainda nao conhece 'chat' (idempotente). Roda dentro da transacao de ``_migrate_shared``.
    """
    if "chat_enabled" not in _columns(conn, "lives"):
        conn.execute("ALTER TABLE lives ADD COLUMN chat_enabled INTEGER NOT NULL DEFAULT 0 CHECK (chat_enabled IN (0, 1))")
    if "'chat'" not in (_table_sql(conn, "worker_status") or ""):
        current = _columns(conn, "worker_status")
        wanted = (
            "worker, state, last_heartbeat_at, last_success_at, consecutive_failures, interval_seconds, "
            "next_attempt_at, last_error_code, last_error_message, auth_state, cookies_applied_id, version, mem_bytes"
        )
        copied = ", ".join(c for c in wanted.split(", ") if c in current)
        _rebuild(conn, "worker_status", _ddl_from_schema(schema_sql, "worker_status"), copied)


def _migrate_monitor(conn: sqlite3.Connection, schema_sql: str) -> None:
    """v10 -> v11 (D61): ``worker_status`` reconstruida para aceitar o worker 'monitor' (so se o CHECK ainda nao o conhece; idempotente).

    As tabelas ``monitor_*`` ja vieram do esquema (``CREATE TABLE IF NOT EXISTS``). Roda dentro da transacao de ``_migrate_shared``.
    """
    if "'monitor'" not in (_table_sql(conn, "worker_status") or ""):
        current = _columns(conn, "worker_status")
        wanted = (
            "worker, state, last_heartbeat_at, last_success_at, consecutive_failures, interval_seconds, "
            "next_attempt_at, last_error_code, last_error_message, auth_state, cookies_applied_id, version, mem_bytes"
        )
        copied = ", ".join(c for c in wanted.split(", ") if c in current)
        _rebuild(conn, "worker_status", _ddl_from_schema(schema_sql, "worker_status"), copied)


_FEATURE_COLUMNS = ("feat_chat", "feat_monitor", "feat_telegram")


def _pre_migrate_features(conn: sqlite3.Connection) -> None:
    """v12 -> v13 (D63), ANTES de aplicar o esquema: ``users`` ganha ``feat_chat/feat_monitor/feat_telegram``. Quem JA existe fica com
    tudo LIGADO (preserva o comportamento de hoje); so as contas criadas depois nascem com o padrao basico (features.DEFAULT_FEATURES).

    Atomico (colunas + UPDATE na mesma transacao) e idempotente: o UPDATE so roda na passada em que uma coluna e adicionada; depois
    disso nunca mais religa o que o mestre desligou. Banco sem ``users`` (novo ou admin.db): nada a fazer (o esquema ja traz as colunas).
    """
    present = _columns(conn, "users")
    missing = [name for name in _FEATURE_COLUMNS if name not in present]
    if not present or not missing:
        return
    conn.execute("BEGIN IMMEDIATE")
    try:
        for name in missing:
            conn.execute(f"ALTER TABLE users ADD COLUMN {name} INTEGER NOT NULL DEFAULT 0 CHECK ({name} IN (0, 1))")  # noqa: S608 (constantes)
        conn.execute("UPDATE users SET feat_chat = 1, feat_monitor = 1, feat_telegram = 1")
    except BaseException:
        conn.execute("ROLLBACK")
        raise
    conn.execute("COMMIT")


def _pre_migrate_telegram(conn: sqlite3.Connection, schema_sql: str) -> None:
    """v15 -> v16 (D66), ANTES de aplicar o esquema: a ligacao do Telegram passa a ser por CONJUNTO. Atomico e idempotente.

    * ``telegram_codes`` ganha ``set_id``: os codigos pendentes (de dono, sem conjunto) sao descartados.
    * ``telegram_links`` passa a ser unica por (chat_id, set_id): conversa PRIVADA ja ligada vira uma linha por conjunto do dono
      (preserva o que ela recebia); conversa de GRUPO ja ligada e REMOVIDA (um grupo via os conjuntos de todos os clientes do
      dono; precisa religar por conjunto). ``owner_id``, tipo, nome e criado_em se mantem.
    * ``telegram_outbox`` ganha ``set_id`` (NULL nas antigas); alertas antigos ainda na fila sao descartados (sem conjunto, nao ha
      como saber para quem podem ir).
    O estado de aviso/cooldown por live (``telegram_state``) saiu na v21 (D74).
    """
    links = _columns(conn, "telegram_links")
    codes = _columns(conn, "telegram_codes")
    outbox = _columns(conn, "telegram_outbox")
    if (not links or "set_id" in links) and (not codes or "set_id" in codes) and (not outbox or "set_id" in outbox):
        return
    conn.execute("BEGIN IMMEDIATE")
    try:
        if codes and "set_id" not in codes:
            conn.execute("DROP TABLE telegram_codes")
            conn.execute(_ddl_from_schema(schema_sql, "telegram_codes"))
        if links and "set_id" not in links:
            conn.execute("ALTER TABLE telegram_links RENAME TO telegram_links_old")
            conn.execute(_ddl_from_schema(schema_sql, "telegram_links"))
            conn.execute(
                "INSERT INTO telegram_links (owner_id, set_id, chat_id, chat_tipo, nome, created_at)"
                " SELECT k.owner_id, s.id, k.chat_id, k.chat_tipo, k.nome, k.created_at"
                " FROM telegram_links_old k JOIN sets s ON s.owner_id = k.owner_id WHERE k.chat_tipo = 'privado' ORDER BY k.id, s.id"
            )
            conn.execute("DROP TABLE telegram_links_old")
        if outbox and "set_id" not in outbox:
            conn.execute("ALTER TABLE telegram_outbox ADD COLUMN set_id INTEGER REFERENCES sets(id) ON DELETE CASCADE")
            conn.execute("DELETE FROM telegram_outbox WHERE kind = 'alerta'")
    except BaseException:
        conn.execute("ROLLBACK")
        raise
    conn.execute("COMMIT")


def _migrate_features(conn: sqlite3.Connection) -> None:
    """D63: o mestre sempre tem tudo (os workers leem as colunas sem conhecer o papel). Idempotente; roda dentro da transacao de ``_migrate_shared``."""
    conn.execute("UPDATE users SET feat_chat = 1, feat_monitor = 1, feat_telegram = 1 WHERE role = 'master'")


def _migrate_limites(conn: sqlite3.Connection) -> None:
    """v13 -> v14 (D64): limites do monitor num lugar so, com Atencao e Ruim; o Telegram so escolhe o que avisa. Idempotente.

    * ``monitor_config`` ganha ``bitrate_warn_pct``. Quem ja tinha linha recebe o que o comportamento antigo fazia
      (Atencao = Ruim + 20 pontos), para nada mudar de uma hora para outra. (``latency_bad_s`` saiu na v21, D74: nao e mais criada.)
    * ``telegram_config`` ganha ``on_warn`` e ``on_bad``: ``on_bad`` herda ``on_bitrate OR on_latency`` e ``on_warn`` nasce desligado.
      ``on_bitrate``/``on_latency`` ficam na tabela, sem uso.
    Os valores de compatibilidade so sao gravados na passada em que a coluna e adicionada (nunca religa o que o usuario desligou depois).
    """
    mon = _columns(conn, "monitor_config")
    if mon and "bitrate_warn_pct" not in mon:
        conn.execute("ALTER TABLE monitor_config ADD COLUMN bitrate_warn_pct INTEGER NOT NULL DEFAULT 80 CHECK (bitrate_warn_pct BETWEEN 10 AND 100)")
        conn.execute("UPDATE monitor_config SET bitrate_warn_pct = MIN(100, bitrate_pct + 20)")
    tel = _columns(conn, "telegram_config")
    if tel and "on_warn" not in tel:
        conn.execute("ALTER TABLE telegram_config ADD COLUMN on_warn INTEGER NOT NULL DEFAULT 0 CHECK (on_warn IN (0, 1))")
    if tel and "on_bad" not in tel:
        conn.execute("ALTER TABLE telegram_config ADD COLUMN on_bad INTEGER NOT NULL DEFAULT 1 CHECK (on_bad IN (0, 1))")
        if "on_bitrate" in tel and "on_latency" in tel:
            conn.execute("UPDATE telegram_config SET on_bad = CASE WHEN on_bitrate = 1 OR on_latency = 1 THEN 1 ELSE 0 END")


def _migrate_ui_pos(conn: sqlite3.Connection) -> None:
    """v16 -> v17 (D67): ``lives.ui_pos`` e a ordem das lives so no painel (por conjunto). Idempotente.

    A coluna e preenchida UMA vez, na passada em que e adicionada, com a ordem que o painel ja mostrava
    (``position``, empate pelo id), para nada mudar de lugar na migracao. Novas lives entram no fim.
    """
    cols = _columns(conn, "lives")
    if cols and "ui_pos" not in cols:
        conn.execute("ALTER TABLE lives ADD COLUMN ui_pos INTEGER NOT NULL DEFAULT 0")
        conn.execute(
            "UPDATE lives SET ui_pos = (SELECT count(*) FROM lives o WHERE o.set_id = lives.set_id "
            "AND (o.position < lives.position OR (o.position = lives.position AND o.id < lives.id)))"
        )


def compact_ui_pos(conn: sqlite3.Connection, set_id: int) -> None:
    """D67: ``lives.ui_pos`` volta a 0..n-1 sem buracos no conjunto (depois de apagar uma live). Mantem a ordem atual."""
    conn.execute(
        "UPDATE lives SET ui_pos = (SELECT count(*) FROM lives o WHERE o.set_id = lives.set_id "
        "AND (o.ui_pos < lives.ui_pos OR (o.ui_pos = lives.ui_pos AND o.id < lives.id))) WHERE set_id = ?",
        (set_id,),
    )


def _migrate_visual(conn: sqlite3.Connection, schema_sql: str) -> None:
    """v18 -> v19 (D72): o visual de cada overlay fica guardado. Idempotente (so mexe no que falta).

    ``sets``/``lives`` ganham ``model_likes``, ``model_views`` e ``goal_name``; ``counters`` ganha ``model`` e ``color``;
    ``set_chat`` e reconstruida (o CHECK de ``theme`` passa a ter 16 temas) copiando todas as linhas, e ganha ``font``,
    ``color``, ``text_color`` e ``show_time``. As definicoes repetem as de db/schema.sql.
    """
    for table in ("sets", "lives"):
        cols = _columns(conn, table)
        if not cols:
            continue
        for name, definition in _VISUAL_ADDED_COLUMNS:
            if name not in cols:
                conn.execute(f"ALTER TABLE {table} ADD COLUMN {name} {definition}")  # noqa: S608 (constantes)
    cols = _columns(conn, "counters")
    for name, definition in _VISUAL_COUNTER_COLUMNS:
        if cols and name not in cols:
            conn.execute(f"ALTER TABLE counters ADD COLUMN {name} {definition}")  # noqa: S608 (constantes)
    if _table_sql(conn, "set_chat") is not None and "'coluna'" not in (_table_sql(conn, "set_chat") or ""):
        current = _columns(conn, "set_chat")
        wanted = (
            "set_id, enabled, theme, font_size, logo_style, name_color, lifetime_s, show_roles, hide_commands, "
            "ignored_users, max_rate, updated_at"
        )
        copied = ", ".join(c for c in wanted.split(", ") if c in current)
        _rebuild(conn, "set_chat", _ddl_from_schema(schema_sql, "set_chat"), copied)


def _migrate_encoder(conn: sqlite3.Connection) -> None:
    """v19 -> v20 (D74): ``monitor_config`` ganha ``lost_warn_pct`` (1) e ``lost_bad_pct`` (5); as tabelas ``encoder_*`` vem do esquema. Idempotente."""
    mon = _columns(conn, "monitor_config")
    if mon and "lost_warn_pct" not in mon:
        conn.execute("ALTER TABLE monitor_config ADD COLUMN lost_warn_pct REAL NOT NULL DEFAULT 1 CHECK (lost_warn_pct BETWEEN 0 AND 100)")
    if mon and "lost_bad_pct" not in mon:
        conn.execute("ALTER TABLE monitor_config ADD COLUMN lost_bad_pct REAL NOT NULL DEFAULT 5 CHECK (lost_bad_pct BETWEEN 0 AND 100)")


def _migrate_sem_plataforma(conn: sqlite3.Connection, schema_sql: str) -> None:
    """v20 -> v21 (D74): a medicao por plataforma foi removida. Apaga as tabelas por live que ficaram sem uso (``monitor_live``,
    ``monitor_samples``, ``monitor_events``, ``telegram_live_mute``, ``telegram_state``; o historico delas nao e usado por nada) e
    recria ``monitor_config`` sem as colunas de latencia e com ``no_signal_s`` de padrao e minimo 15 (valores menores sobem para 15;
    as demais colunas sao preservadas). Mantem ``encoder_*``.
    Idempotente; roda dentro da transacao de ``_migrate_shared``. ``telegram_config.on_bitrate/on_latency`` (sem uso desde a v14) ficam.
    """
    for tabela in ("telegram_state", "telegram_live_mute", "monitor_events", "monitor_samples", "monitor_live"):
        conn.execute(f"DROP TABLE IF EXISTS {tabela}")  # noqa: S608 (constantes)
    atual = _table_sql(conn, "monitor_config")
    antigas = _columns(conn, "monitor_config") & {"latency_s", "latency_bad_s"}
    if atual is not None and (antigas or "BETWEEN 15 AND 120" not in atual):
        # o CHECK novo recusa valores < 15: sobem ainda na tabela antiga (que aceita 15), antes da copia
        conn.execute("UPDATE monitor_config SET no_signal_s = 15 WHERE no_signal_s < 15")
        _rebuild(
            conn,
            "monitor_config",
            _ddl_from_schema(schema_sql, "monitor_config"),
            "set_id, bitrate_pct, no_signal_s, confirm_s, updated_at, bitrate_warn_pct, lost_warn_pct, lost_bad_pct",
        )


def _migrate_settings_to_counter(conn: sqlite3.Connection) -> None:
    """A aparencia do contador (``settings.subs_font/subs_text_color``) vai para ``counters(1)``; ``settings`` deixa de existir."""
    if _table_sql(conn, "settings") is None:
        return
    stored = {row[0]: row[1] for row in conn.execute("SELECT key, value FROM settings")}
    font, color = stored.get("subs_font"), stored.get("subs_text_color")
    if font and 1 <= len(font) <= 40:
        conn.execute("UPDATE counters SET font = ? WHERE id = 1", (font,))
    if color and _HEX_RE.fullmatch(color):
        conn.execute("UPDATE counters SET text_color = ? WHERE id = 1", (color,))
    conn.execute("DROP TABLE settings")


def _migrate_shared(conn: sqlite3.Connection, schema_sql: str) -> None:
    """Leva um banco compartilhado v1..v18 a v19 (v19/D72: visual guardado dos overlays, ver ``_migrate_visual``; v18/D68: tabela channel_avatar, vinda do esquema; v17/D67: lives.ui_pos, ordem so do painel; v16/D66: Telegram por conjunto, migrado antes do esquema em ``_pre_migrate_telegram``; v15/D65: monitor_live.renovada_em; v14/D64: limites de Atencao/Ruim e avisos por nivel; v12/D62: so tabelas novas, vindas do esquema; v13/D63: colunas de funcionalidades em users) (idempotente; nada se perde). Roda so no banco compartilhado.

    As tabelas novas (sets, lives, channel_info; v6: historico, saude e eventos; v8: users, counters, counter_status, audit_log) ja foram
    criadas por ``CREATE TABLE IF NOT EXISTS`` no esquema. O ``live_stats`` de formato anterior (coluna ``slot``) bloqueou o
    ``IF NOT EXISTS``: e apagado aqui e recriado no formato novo. As tabelas do contador de formato v7 sao reconstruidas por ``counter_id``.
    """
    if _table_sql(conn, "schema_meta") is None or _table_sql(conn, "worker_status") is None:
        return  # banco que nao e o compartilhado (admin.db)
    conn.execute("BEGIN IMMEDIATE")
    try:
        if _table_sql(conn, "slots") is not None:
            present = {row[1] for row in conn.execute("PRAGMA table_info(slots)")}
            for name, definition in _SLOTS_ADDED_COLUMNS:
                if name not in present:
                    conn.execute(f"ALTER TABLE slots ADD COLUMN {name} {definition}")  # noqa: S608 (constantes)
            _migrate_slots_to_sets(conn)
        present = {row[1] for row in conn.execute("PRAGMA table_info(cookie_sets)")}
        for name, definition in _COOKIE_SETS_ADDED_COLUMNS:
            if name not in present:
                conn.execute(f"ALTER TABLE cookie_sets ADD COLUMN {name} {definition}")  # noqa: S608 (constantes)
        if "slot" in {row[1] for row in conn.execute("PRAGMA table_info(live_stats)")}:
            conn.execute("DROP TABLE live_stats")
            conn.execute(_ddl_from_schema(schema_sql, "live_stats"))
        if "'blocked'" not in (_table_sql(conn, "worker_status") or ""):
            _rebuild(
                conn,
                "worker_status",
                _ddl_from_schema(schema_sql, "worker_status"),
                "worker, state, last_heartbeat_at, last_success_at, consecutive_failures, interval_seconds, "
                "next_attempt_at, last_error_code, last_error_message, auth_state, cookies_applied_id, version",
            )
        _migrate_counter_tables(conn, schema_sql)
        _migrate_channel_override(conn)
        _migrate_worker_memory(conn)
        _migrate_chat(conn, schema_sql)
        _migrate_monitor(conn, schema_sql)
        _migrate_features(conn)
        _migrate_limites(conn)
        _migrate_ui_pos(conn)
        _migrate_visual(conn, schema_sql)
        _migrate_encoder(conn)
        _migrate_sem_plataforma(conn, schema_sql)
        _migrate_settings_to_counter(conn)
        version = conn.execute("SELECT value FROM schema_meta WHERE key = 'schema_version'").fetchone()
        if version is not None and version[0] != SCHEMA_VERSION:
            compact_live_positions(conn)  # D44: so na passagem de versao
        conn.execute(
            "UPDATE schema_meta SET value = ? WHERE key = 'schema_version' AND value <> ?",
            (SCHEMA_VERSION, SCHEMA_VERSION),
        )
    except BaseException:
        conn.execute("ROLLBACK")
        raise
    conn.execute("COMMIT")


def _migrate_admin(conn: sqlite3.Connection) -> None:
    """admin.db v1 -> v8 (D48): ``admin_sessions`` ganha ``user_id`` e as sessoes abertas sao apagadas. ``credentials`` vem do esquema."""
    cols = _columns(conn, "admin_sessions")
    if cols and "user_id" not in cols:
        conn.execute("BEGIN IMMEDIATE")
        try:
            conn.execute("ALTER TABLE admin_sessions ADD COLUMN user_id INTEGER NOT NULL DEFAULT 1")
            conn.execute("DELETE FROM admin_sessions")
        except BaseException:
            conn.execute("ROLLBACK")
            raise
        conn.execute("COMMIT")


def bootstrap_schema(db_path: str, schema_file: str) -> None:
    """Aplica o esquema (idempotente) e migra bancos de versoes anteriores. Quem cria os bancos e SOMENTE a api, na subida."""
    sql = Path(schema_file).read_text(encoding="utf-8")
    conn = sqlite3.connect(db_path, timeout=5.0, isolation_level=None)
    try:
        conn.execute("PRAGMA foreign_keys=OFF")  # so durante a pre-migracao; o esquema liga de novo
        _pre_migrate_v8(conn)
        _pre_migrate_features(conn)
        _pre_migrate_telegram(conn, sql)
        conn.executescript(sql)
        conn.execute("PRAGMA foreign_keys=ON")
        _migrate_shared(conn, sql)
        _migrate_admin(conn)
    finally:
        conn.close()


_USERNAME_RE = re.compile(r"[a-z0-9._-]{3,32}")


def valid_username(value: str) -> bool:
    return _USERNAME_RE.fullmatch(value) is not None


def bootstrap_master(db_path: str, admin_db_path: str, username: str, password_hash: str, now: int) -> None:
    """D48: o mestre (id 1) recebe ``ADMIN_USERNAME`` (minusculo) e, so se ainda nao houver credencial, o hash do secret como semente."""
    shared = sqlite3.connect(db_path, timeout=5.0, isolation_level=None)
    try:
        shared.execute("PRAGMA foreign_keys=ON")
        current = shared.execute("SELECT username FROM users WHERE id = 1").fetchone()
        if current is not None and current[0] != username:
            shared.execute("UPDATE users SET username = ? WHERE id = 1", (username,))
    finally:
        shared.close()
    admin = sqlite3.connect(admin_db_path, timeout=5.0, isolation_level=None)
    try:
        admin.execute(
            "INSERT OR IGNORE INTO credentials (user_id, password_hash, must_change, updated_at) VALUES (1, ?, 0, ?)",
            (password_hash, now),
        )
    finally:
        admin.close()
