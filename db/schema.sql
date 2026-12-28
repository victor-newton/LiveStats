-- LiveStats - esquema SQLite COMPARTILHADO (versao 21)
-- Contrato T1 (revisado no V0, correcao C1; versao 2 = D34/C10: slots ganha goal e color; versao 3 = D35/C11: tabela settings e slots ganha font e text_color; versao 4 = D37/C14: cookie_sets ganha source e renewed_from; versao 5 = D38/D40: sets/lives/channel_info no lugar de slots, live_stats por live, settings sem channel_id, worker_status com blocked/parse_error/not_found; versao 6 = D43/D44: historico, saude e eventos, e position das lives 1..n). Somente leitura para T2-T7: qualquer mudanca passa por nova versao do contrato.
-- Arquivo: /data/livestats.db (modo WAL), no volume livestats-data, montado em api, worker-lives e worker-inscritos.
-- Este arquivo NAO contem estado de admin: sessoes e tentativas de login ficam em outro banco
-- (db/admin_schema.sql -> /admin-state/admin.db), em volume montado SOMENTE na api.
-- Quem aplica este arquivo: SOMENTE o container api, na subida, de forma idempotente
-- (CREATE ... IF NOT EXISTS / INSERT OR IGNORE). Bancos criados na versao 1 sao migrados pela api na subida
-- (api/app/db.py: ALTER TABLE so se a coluna faltar; schema_version 1/2/3 -> 4 -> 5 -> 6 -> 7 -> 8 (D48-D51: usuarios, donos, contador por usuario) -> 9 (D54: counters.channel_override) -> 10 (D57: chat unificado: lives.chat_enabled, set_chat e worker_status aceita 'chat') -> 11 (D61: monitor de sinal: monitor_config/live/samples/events e worker_status aceita 'monitor') -> 12 (D62: alertas por Telegram: telegram_bot/links/codes/config/live_mute/state/outbox) -> 13 (D63: funcionalidades por usuario: users.feat_chat/feat_monitor/feat_telegram; quem ja existia fica com tudo ligado) -> 14 (D64: monitor_config.bitrate_warn_pct/latency_bad_s e telegram_config.on_warn/on_bad: limites de Atencao e Ruim num lugar so, e o Telegram escolhe so o que avisa) -> 15 (D65: monitor_live.renovada_em: quando o canal passou a medir uma live nova) -> 16 (D66: Telegram por CONJUNTO: telegram_links(chat_id, set_id) e telegram_codes.set_id; conversa privada vira uma ligacao por conjunto do dono, grupo e removido); -> 17 (D67: ordem das lives so no painel) -> 18 (D68: channel_avatar) -> 19 (D72: visual de cada overlay guardado: modelos e nome da meta em sets/lives, modelo e cor em counters, chat com 16 temas e fonte/cores/hora); -> 20 (D74: monitor do encoder: encoder_pin/encoder/encoder_reading escritas pela api; encoder_state/samples/events so pelo worker-monitor; monitor_config.lost_warn_pct/lost_bad_pct) -> 21 (D74: a medicao por plataforma foi removida; saem monitor_live/samples/events, telegram_live_mute/state e as colunas monitor_config.latency_s/latency_bad_s; no_signal_s passa a ter padrao e minimo 15); slots com URL viram o conjunto Principal; settings e worker_status sao reconstruidas; nada se perde). Os workers esperam a tabela schema_meta existir
-- e nunca criam nem alteram tabelas.
-- Colunas e tabelas em ingles; os nomes dos campos do JSON publico (portugues) sao os de /inscritos.json.

PRAGMA journal_mode = WAL;      -- persistente no arquivo
PRAGMA synchronous = NORMAL;    -- seguro com WAL
PRAGMA foreign_keys = ON;       -- por conexao: cada processo deve repetir
PRAGMA busy_timeout = 5000;     -- por conexao: cada processo deve repetir

------------------------------------------------------------------------
-- Metadados do esquema
------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS schema_meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
) STRICT;

INSERT OR IGNORE INTO schema_meta (key, value) VALUES ('schema_version', '21');

------------------------------------------------------------------------
-- v8 (D48/D50/D51): usuarios, donos e contador por usuario. A SENHA nao fica aqui (admin.db, credentials).
-- O mestre (id 1) e o contador 1 existem sempre; a api ajusta o username do mestre a ADMIN_USERNAME.
------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    username     TEXT    NOT NULL UNIQUE CHECK (length(username) BETWEEN 3 AND 32),
    display_name TEXT    NOT NULL DEFAULT '' CHECK (length(display_name) <= 60),
    role         TEXT    NOT NULL DEFAULT 'user' CHECK (role IN ('master', 'user')),
    status       TEXT    NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
    has_counter  INTEGER NOT NULL DEFAULT 1 CHECK (has_counter IN (0, 1)),
    max_sets     INTEGER NOT NULL DEFAULT 5 CHECK (max_sets BETWEEN 0 AND 1000),
    max_lives    INTEGER NOT NULL DEFAULT 20 CHECK (max_lives BETWEEN 0 AND 10000),
    created_at   INTEGER NOT NULL,
    last_login_at INTEGER,
    last_seen_at  INTEGER,
    -- v13 (D63): funcionalidades por usuario ('contador' continua sendo has_counter). Padrao de quem nasce DEPOIS = so o basico (desligado);
    -- a migracao v12 -> v13 liga as tres para todos os que ja existiam. O mestre ignora as chaves (sempre tem tudo).
    feat_chat     INTEGER NOT NULL DEFAULT 0 CHECK (feat_chat IN (0, 1)),
    feat_monitor  INTEGER NOT NULL DEFAULT 0 CHECK (feat_monitor IN (0, 1)),
    feat_telegram INTEGER NOT NULL DEFAULT 0 CHECK (feat_telegram IN (0, 1))
) STRICT;
INSERT OR IGNORE INTO users (id, username, role, feat_chat, feat_monitor, feat_telegram, created_at) VALUES (1, 'admin', 'master', 1, 1, 1, 0);

CREATE TABLE IF NOT EXISTS counters (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id   INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    font       TEXT    NOT NULL DEFAULT 'Roboto' CHECK (length(font) BETWEEN 1 AND 40),
    text_color TEXT    NOT NULL DEFAULT '#FFFFFF'
        CHECK (length(text_color) = 7 AND text_color GLOB '#[0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F]'),
    created_at INTEGER NOT NULL,
    -- v9 (D54): canal que o worker deve ler no lugar do detectado pelos cookies. Escrito SO pela api; o worker le.
    channel_override TEXT CHECK (channel_override IS NULL OR (
        length(channel_override) = 24 AND channel_override GLOB 'UC*' AND channel_override NOT GLOB '*[^A-Za-z0-9_-]*')),
    -- v19 (D72): visual do overlay do contador guardado (modelo e cor de destaque); font/text_color valem para todos os modelos
    model TEXT NOT NULL DEFAULT 'padrao' CHECK (model IN ('padrao', 'placa', 'marco', 'anel', 'linha', 'divisor', 'capsula', 'vidro')),
    color TEXT NOT NULL DEFAULT '#FF0033'
        CHECK (length(color) = 7 AND color GLOB '#[0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F]')
) STRICT;
INSERT OR IGNORE INTO counters (id, owner_id, created_at) VALUES (1, 1, 0);

-- escrito SO pelo worker-inscritos; a api le
CREATE TABLE IF NOT EXISTS counter_status (
    counter_id           INTEGER PRIMARY KEY REFERENCES counters(id) ON DELETE CASCADE,
    state                TEXT NOT NULL CHECK (state IN ('starting', 'ok', 'degraded', 'error', 'paused')),
    auth_state           TEXT CHECK (auth_state IS NULL OR auth_state IN ('unknown', 'ok', 'login_required', 'no_cookies', 'decrypt_failed')),
    last_success_at      INTEGER,
    last_attempt_at      INTEGER,
    next_read_at         INTEGER,
    consecutive_failures INTEGER NOT NULL DEFAULT 0 CHECK (consecutive_failures >= 0),
    last_error_code      TEXT CHECK (last_error_code IS NULL OR length(last_error_code) <= 40),
    last_error_message   TEXT CHECK (last_error_message IS NULL OR length(last_error_message) <= 200),
    cookies_applied_id   INTEGER,
    loads_last_hour      INTEGER NOT NULL DEFAULT 0 CHECK (loads_last_hour >= 0)
) STRICT;

-- escrito SO pela api; mantem as 5000 linhas mais recentes
CREATE TABLE IF NOT EXISTS audit_log (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    at         INTEGER NOT NULL,
    actor_id   INTEGER,
    actor_name TEXT    NOT NULL DEFAULT '' CHECK (length(actor_name) <= 64),
    action     TEXT    NOT NULL CHECK (length(action) <= 40),
    target     TEXT    NOT NULL DEFAULT '' CHECK (length(target) <= 80),
    detail     TEXT    NOT NULL DEFAULT '' CHECK (length(detail) <= 200)
) STRICT;
CREATE INDEX IF NOT EXISTS audit_log_at_idx ON audit_log(at);

------------------------------------------------------------------------
-- Conjuntos e lives (v5, D40; substituem a tabela slots). Escrita SOMENTE pela api (admin).
-- sets : agrupa lives; meta de likes (goal) e aparencia do overlay do conjunto.
-- lives: url digitada no painel; platform e ref sao detectados pela api ao salvar
--        (youtube: ID de 11 chars do video, ou @handle / UC... quando a URL e de canal; twitch: login minusculo; kick: slug minusculo).
-- color / text_color: '#RRGGBB' em MAIUSCULAS (GLOB e sensivel a caixa). font: lista fechada de api/app/fonts.py.
-- Limites de protecao (aplicados pela api): 50 conjuntos e 200 lives no total.
-- position das lives (v6, D44): 1..n sem buracos dentro do conjunto (a api recompacta ao apagar).
-- IMPORTANTE: a migracao em api/app/db.py repete estas definicoes; mantenha-as iguais.
------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sets (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id   INTEGER NOT NULL DEFAULT 1 REFERENCES users(id) ON DELETE CASCADE,
    name       TEXT    NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
    goal       INTEGER CHECK (goal IS NULL OR goal BETWEEN 1 AND 1000000000),
    color      TEXT    NOT NULL DEFAULT '#FF0033'
        CHECK (length(color) = 7 AND color GLOB '#[0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F]'),
    font       TEXT    NOT NULL DEFAULT 'Roboto' CHECK (length(font) BETWEEN 1 AND 40),
    text_color TEXT    NOT NULL DEFAULT '#FFFFFF'
        CHECK (length(text_color) = 7 AND text_color GLOB '#[0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F]'),
    position   INTEGER NOT NULL DEFAULT 0,
    created_at TEXT    NOT NULL
        CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T*Z'),
    -- v19 (D72): visual guardado do overlay (modelo de likes e de views, nome da meta); '' em goal_name = sem nome
    model_likes TEXT NOT NULL DEFAULT 'padrao' CHECK (model_likes IN ('padrao', 'placa', 'linha', 'divisor', 'capsula', 'anel', 'vidro', 'placar')),
    model_views TEXT NOT NULL DEFAULT 'padrao' CHECK (model_views IN ('padrao', 'placa', 'aba', 'plataformas', 'linha', 'divisor', 'capsula', 'vidro', 'placar')),
    goal_name   TEXT NOT NULL DEFAULT '' CHECK (length(goal_name) <= 40)
) STRICT;

CREATE TABLE IF NOT EXISTS lives (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    set_id     INTEGER NOT NULL REFERENCES sets(id) ON DELETE CASCADE,
    url        TEXT    NOT NULL CHECK (length(url) BETWEEN 1 AND 2048),
    platform   TEXT    NOT NULL CHECK (platform IN ('youtube', 'twitch', 'kick')),
    ref        TEXT    NOT NULL CHECK (length(ref) BETWEEN 1 AND 100),
    label      TEXT    NOT NULL DEFAULT '' CHECK (length(label) <= 60),
    goal       INTEGER CHECK (goal IS NULL OR goal BETWEEN 1 AND 1000000000),
    color      TEXT    NOT NULL DEFAULT '#FF0033'
        CHECK (length(color) = 7 AND color GLOB '#[0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F]'),
    font       TEXT    NOT NULL DEFAULT 'Roboto' CHECK (length(font) BETWEEN 1 AND 40),
    text_color TEXT    NOT NULL DEFAULT '#FFFFFF'
        CHECK (length(text_color) = 7 AND text_color GLOB '#[0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F]'),
    position   INTEGER NOT NULL DEFAULT 0,
    created_at TEXT    NOT NULL
        CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T*Z'),
    -- v10 (D57): interruptor "entra no chat" da live (a migracao faz ADD COLUMN idempotente)
    chat_enabled INTEGER NOT NULL DEFAULT 0 CHECK (chat_enabled IN (0, 1)),
    -- v17 (D67): ordem das lives SO no painel (0..n-1 por conjunto). JSON publico, overlays e workers seguem a ordem de criacao (id).
    ui_pos INTEGER NOT NULL DEFAULT 0,
    -- v19 (D72): visual guardado do overlay da live (nao herda do conjunto)
    model_likes TEXT NOT NULL DEFAULT 'padrao' CHECK (model_likes IN ('padrao', 'placa', 'linha', 'divisor', 'capsula', 'anel', 'vidro', 'placar')),
    model_views TEXT NOT NULL DEFAULT 'padrao' CHECK (model_views IN ('padrao', 'placa', 'aba', 'plataformas', 'linha', 'divisor', 'capsula', 'vidro', 'placar')),
    goal_name   TEXT NOT NULL DEFAULT '' CHECK (length(goal_name) <= 40)
) STRICT;
CREATE INDEX IF NOT EXISTS lives_set_idx ON lives(set_id, position);
CREATE INDEX IF NOT EXISTS sets_owner_idx ON sets(owner_id, position);

------------------------------------------------------------------------
-- v18 (D68): foto (avatar) do canal de cada live, para os cartoes do painel. Escrita SOMENTE pelo worker-lives, que busca a
-- imagem (allowlist de CDNs, https, <= 64 KiB, tipo e bytes magicos conferidos) e guarda uma copia pequena; a api so LE e serve a
-- imagem em GET /api/admin/lives/{id}/avatar. Chave = o que identifica o canal da live (plataforma + referencia).
------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS channel_avatar (
    platform   TEXT    NOT NULL CHECK (platform IN ('youtube', 'twitch', 'kick')),
    ref        TEXT    NOT NULL CHECK (length(ref) BETWEEN 1 AND 100),
    mime       TEXT    NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
    bytes      BLOB    NOT NULL CHECK (length(bytes) BETWEEN 1 AND 65536),
    sha256     TEXT    NOT NULL CHECK (length(sha256) = 64),
    fetched_at INTEGER NOT NULL,
    PRIMARY KEY (platform, ref)
) STRICT;

------------------------------------------------------------------------
-- Configuracoes do painel (v3, D35; v5 sem channel_id): chave/valor com chaves de lista fechada.
--   subs_font       : fonte do overlay do contador (lista fechada da api).
--   subs_text_color : cor do texto do overlay do contador (#RRGGBB maiusculas).
-- Escrita SOMENTE pela api (a validacao de formato e dela; o CHECK so garante o conjunto de chaves e o tamanho).
-- O canal do contador nao e mais configurado: o worker-inscritos o descobre pelos cookies (channel_info, D38).
------------------------------------------------------------------------
-- settings (subs_font, subs_text_color) deixou de existir na v8: a aparencia do contador vive em counters.

------------------------------------------------------------------------
-- Ultima leitura de cada live (v5, D40; substitui o live_stats de 4 linhas por slot)
-- Uma linha por live, escrita SOMENTE pelo worker-lives (UPSERT por live_id). A api so le
-- (e apaga a linha quando a URL da live muda). Lives apagadas: o CASCADE limpa.
-- likes e sempre NULL em twitch/kick. Sem linha = o worker ainda nao leu a live.
------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS live_stats (
    live_id    INTEGER PRIMARY KEY REFERENCES lives(id) ON DELETE CASCADE,
    status     TEXT    NOT NULL CHECK (status IN ('ao_vivo', 'agendada', 'encerrada', 'offline', 'erro')),
    title      TEXT    NOT NULL DEFAULT '' CHECK (length(title) <= 1000),
    viewers    INTEGER CHECK (viewers IS NULL OR viewers >= 0),
    likes      INTEGER CHECK (likes IS NULL OR likes >= 0),
    updated_at TEXT    NOT NULL
        CHECK (updated_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T*Z'),
    error_code TEXT    CHECK (error_code IS NULL OR error_code IN (
        'blocked', 'parse_error', 'not_found', 'http_error', 'network_error', 'rate_limited', 'invalid_response'))
) STRICT;

------------------------------------------------------------------------
-- Canal do YouTube descoberto pelos cookies (v5, D38). Linha unica (id = 1), escrita SOMENTE pelo worker-inscritos.
------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS channel_info (
    counter_id   INTEGER PRIMARY KEY REFERENCES counters(id) ON DELETE CASCADE,
    channel_id   TEXT NOT NULL CHECK (length(channel_id) = 24 AND channel_id GLOB 'UC*'),
    channel_name TEXT NOT NULL DEFAULT '' CHECK (length(channel_name) <= 200),
    detected_at  TEXT NOT NULL
        CHECK (detected_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T*Z')
) STRICT;

------------------------------------------------------------------------
-- Ultima leitura de inscritos (substitui inscritos.json)
-- Linha unica (id = 1), reescrita a CADA leitura valida (read_at sempre atualiza).
-- Escrita SOMENTE pelo worker-inscritos.
------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS subscriber_reading (
    counter_id INTEGER PRIMARY KEY REFERENCES counters(id) ON DELETE CASCADE,
    value   TEXT NOT NULL CHECK (length(value) BETWEEN 2 AND 32),   -- JSON publico: inscritos (string)
    raw     TEXT NOT NULL CHECK (length(raw) <= 256),               -- JSON publico: raw
    read_at TEXT NOT NULL                                           -- JSON publico: atualizado_em
        CHECK (read_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T*Z')
) STRICT;

------------------------------------------------------------------------
-- Cookies do YouTube Studio, CIFRADOS (substitui cookies.json)
-- ciphertext = PyNaCl SealedBox(chave PUBLICA) sobre o JSON normalizado do array de cookies.
-- NUNCA gravar texto puro, nomes ou valores de cookies em nenhuma coluna.
-- Inserida pela api (source='admin') e pelo worker-inscritos ao renovar a sessao (source='worker', D37);
-- lida e decifrada somente pelo worker-inscritos. Mantem-se apenas a ultima linha (quem insere apaga as
-- anteriores na mesma transacao do INSERT).
-- source       (v4): origem do conjunto: 'admin' (colado no painel, padrao) ou 'worker' (renovacao automatica).
-- renewed_from (v4): id do conjunto aplicado que o worker renovou; NULL quando source='admin'.
-- IMPORTANTE: a migracao em api/app/db.py repete as definicoes de coluna da versao 4; mantenha-as iguais.
------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cookie_sets (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    counter_id   INTEGER NOT NULL DEFAULT 1 REFERENCES counters(id) ON DELETE CASCADE,
    ciphertext   BLOB    NOT NULL CHECK (length(ciphertext) BETWEEN 49 AND 1048576),  -- SealedBox soma 48 bytes
    key_id       TEXT    NOT NULL CHECK (length(key_id) = 16),   -- 16 primeiros hex do SHA-256 da chave publica usada
    cookie_count INTEGER NOT NULL CHECK (cookie_count BETWEEN 1 AND 200),
    uploaded_by  TEXT    NOT NULL CHECK (length(uploaded_by) <= 64),
    created_at   TEXT    NOT NULL
        CHECK (created_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T*Z'),
    source       TEXT    NOT NULL DEFAULT 'admin' CHECK (source IN ('admin', 'worker')),
    renewed_from INTEGER CHECK (renewed_from IS NULL OR renewed_from >= 1)
) STRICT;

------------------------------------------------------------------------
-- Heartbeat/status dos workers. Uma linha por worker, escrita pelo proprio worker.
-- last_error_code e um enum fechado; last_error_message e curto e NAO pode conter segredos.
------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS worker_status (
    worker               TEXT PRIMARY KEY CHECK (worker IN ('lives', 'inscritos', 'chat', 'monitor')),
    state                TEXT NOT NULL CHECK (state IN ('starting', 'ok', 'degraded', 'error', 'stopped')),
    last_heartbeat_at    INTEGER NOT NULL,               -- epoch (s, UTC)
    last_success_at      INTEGER,
    consecutive_failures INTEGER NOT NULL DEFAULT 0 CHECK (consecutive_failures >= 0),
    interval_seconds     INTEGER NOT NULL CHECK (interval_seconds BETWEEN 1 AND 3600),
    next_attempt_at      INTEGER,                        -- epoch; preenchido durante backoff
    last_error_code      TEXT CHECK (last_error_code IS NULL OR last_error_code IN (
        'quota_exceeded', 'rate_limited', 'http_error', 'network_error', 'invalid_response',
        'login_required', 'counter_not_found', 'invalid_value', 'browser_error',
        'decrypt_failed', 'config_error', 'db_error', 'blocked', 'parse_error', 'not_found')),
    last_error_message   TEXT CHECK (last_error_message IS NULL OR length(last_error_message) <= 200),
    auth_state           TEXT CHECK (auth_state IS NULL OR auth_state IN (
        'unknown', 'ok', 'login_required', 'no_cookies', 'decrypt_failed')),  -- so o worker 'inscritos'
    cookies_applied_id   INTEGER,                        -- cookie_sets.id aplicado (so 'inscritos')
    version              TEXT NOT NULL DEFAULT '',
    -- v9 (D56): memoria em uso pelo container do worker no ultimo batimento (cgroup); escrita SO pelo worker, lida pela api
    mem_bytes            INTEGER CHECK (mem_bytes IS NULL OR mem_bytes >= 0)
) STRICT;

------------------------------------------------------------------------
-- v10 (D57): configuracao do chat unificado por conjunto. NENHUMA mensagem de chat e gravada. Escrita SOMENTE pela api;
-- o worker-chat so le. Sem linha = padroes (chat desligado). enabled e a chave "Chat do conjunto" do pop-up Configurar conjunto.
------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS set_chat (
    set_id        INTEGER PRIMARY KEY REFERENCES sets(id) ON DELETE CASCADE,
    enabled       INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
    theme         TEXT    NOT NULL DEFAULT 'classico' CHECK (theme IN (
        'cartoon', 'adesivo', 'pixel', 'postit', 'chiclete', 'classico', 'balao', 'vidro', 'minimal', 'terminal', 'rodape',
        'coluna', 'placas', 'linha', 'divisor', 'capsula')),
    font_size     INTEGER NOT NULL DEFAULT 18 CHECK (font_size BETWEEN 12 AND 40),
    logo_style    TEXT    NOT NULL DEFAULT 'cor' CHECK (logo_style IN ('cor', 'mono', 'sigla')),
    name_color    TEXT    NOT NULL DEFAULT 'usuario' CHECK (name_color IN ('usuario', 'plataforma', 'branco')),
    lifetime_s    INTEGER NOT NULL DEFAULT 0 CHECK (lifetime_s BETWEEN 0 AND 300),
    show_roles    INTEGER NOT NULL DEFAULT 1 CHECK (show_roles IN (0, 1)),
    hide_commands INTEGER NOT NULL DEFAULT 1 CHECK (hide_commands IN (0, 1)),
    ignored_users TEXT    NOT NULL DEFAULT 'nightbot,streamelements,moobot,streamlabs,botrix' CHECK (length(ignored_users) <= 500),
    max_rate      INTEGER NOT NULL DEFAULT 8 CHECK (max_rate BETWEEN 1 AND 50),
    updated_at    INTEGER NOT NULL,
    -- v19 (D72): fonte ('' = a do tema), cor de destaque e cor do texto ('' ou #RRGGBB maiusculo; '' = a do tema) e hora nas mensagens
    font          TEXT    NOT NULL DEFAULT '' CHECK (length(font) <= 40),
    color         TEXT    NOT NULL DEFAULT '' CHECK (color = '' OR (length(color) = 7 AND color GLOB '#[0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F]')),
    text_color    TEXT    NOT NULL DEFAULT '' CHECK (text_color = '' OR (length(text_color) = 7 AND text_color GLOB '#[0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F][0-9A-F]')),
    show_time     INTEGER NOT NULL DEFAULT 0 CHECK (show_time IN (0, 1))
) STRICT;

------------------------------------------------------------------------
-- Historico, saude e eventos (v6, D43). Datas em epoch segundos UTC. A api so le (e escreve events, source 'api').
-- live_samples      : uma linha por leitura OK de cada live (worker-lives); apaga > 7200 s.
-- set_peaks         : maior soma de espectadores do conjunto por dia (fuso America/Sao_Paulo); apaga > 30 dias.
-- subscriber_samples: uma amostra por minuto e canal (worker-inscritos); apaga > 8 dias.
-- live_reads        : ultima leitura (ok ou erro) de cada live, com latencia e proxima leitura agendada.
-- health_minutes    : agregado por minuto de cada worker; apaga > 2 h.
-- events            : so MUDANCAS; no maximo 500 linhas por origem.
------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS live_samples (
    live_id INTEGER NOT NULL REFERENCES lives(id) ON DELETE CASCADE,
    at      INTEGER NOT NULL,
    viewers INTEGER CHECK (viewers IS NULL OR viewers >= 0),
    likes   INTEGER CHECK (likes IS NULL OR likes >= 0),
    PRIMARY KEY (live_id, at)
) STRICT, WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS set_peaks (
    set_id  INTEGER NOT NULL REFERENCES sets(id) ON DELETE CASCADE,
    day     TEXT    NOT NULL CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
    viewers INTEGER NOT NULL CHECK (viewers >= 0),
    at      INTEGER NOT NULL,
    PRIMARY KEY (set_id, day)
) STRICT, WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS subscriber_samples (
    counter_id INTEGER NOT NULL REFERENCES counters(id) ON DELETE CASCADE,
    channel_id TEXT    NOT NULL,
    at         INTEGER NOT NULL,
    value      INTEGER NOT NULL CHECK (value >= 0),
    PRIMARY KEY (counter_id, channel_id, at)
) STRICT, WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS live_reads (
    live_id      INTEGER PRIMARY KEY REFERENCES lives(id) ON DELETE CASCADE,
    last_read_at INTEGER NOT NULL,
    next_read_at INTEGER NOT NULL,
    latency_ms   INTEGER CHECK (latency_ms IS NULL OR latency_ms >= 0),
    error_code   TEXT CHECK (error_code IS NULL OR error_code IN (
        'blocked', 'parse_error', 'not_found', 'http_error', 'network_error', 'rate_limited', 'invalid_response'))
) STRICT;

CREATE TABLE IF NOT EXISTS health_minutes (
    worker TEXT    NOT NULL CHECK (worker IN ('lives', 'inscritos')),
    minute INTEGER NOT NULL CHECK (minute % 60 = 0),
    avg_ms INTEGER NOT NULL CHECK (avg_ms >= 0),
    max_ms INTEGER NOT NULL CHECK (max_ms >= 0),
    ok     INTEGER NOT NULL CHECK (ok >= 0),
    errors INTEGER NOT NULL CHECK (errors >= 0),
    PRIMARY KEY (worker, minute)
) STRICT, WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS events (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    at      INTEGER NOT NULL,
    source  TEXT    NOT NULL CHECK (source IN ('lives', 'inscritos', 'api')),
    level   TEXT    NOT NULL CHECK (level IN ('info', 'ok', 'warn', 'bad')),
    code    TEXT    NOT NULL CHECK (length(code) BETWEEN 1 AND 40),
    message TEXT    NOT NULL CHECK (length(message) <= 200),
    live_id INTEGER
) STRICT;
CREATE INDEX IF NOT EXISTS events_at_idx ON events(at);

------------------------------------------------------------------------
-- v11 (D61), reduzido pelo D74 (v21): limiares do monitor por conjunto. A medicao por plataforma (monitor_live/samples/events e as
-- colunas de latencia) foi removida; hoje so o monitor do encoder (encoder_*, abaixo) usa estes limiares.
-- monitor_config : limiares por conjunto (escrita so pela api; sem linha = padroes: Ruim abaixo de 60 % e Atencao abaixo de 80 % do bitrate; sem sinal 15 s (minimo 15); confirmar 10 s; frames perdidos 1 % / 5 %).
-- Retencao das amostras e eventos dos aparelhos: MONITOR_RETENTION_DAYS (padrao 7 dias).
------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS monitor_config (
    set_id         INTEGER PRIMARY KEY REFERENCES sets(id) ON DELETE CASCADE,
    bitrate_pct    INTEGER NOT NULL DEFAULT 60 CHECK (bitrate_pct BETWEEN 10 AND 100),
    no_signal_s    INTEGER NOT NULL DEFAULT 15 CHECK (no_signal_s BETWEEN 15 AND 120),
    confirm_s      INTEGER NOT NULL DEFAULT 10 CHECK (confirm_s BETWEEN 0 AND 120),
    updated_at     INTEGER NOT NULL,
    bitrate_warn_pct INTEGER NOT NULL DEFAULT 80 CHECK (bitrate_warn_pct BETWEEN 10 AND 100),
    lost_warn_pct  REAL    NOT NULL DEFAULT 1 CHECK (lost_warn_pct BETWEEN 0 AND 100),   -- v20 (D74): frames perdidos acima disto = Atencao
    lost_bad_pct   REAL    NOT NULL DEFAULT 5 CHECK (lost_bad_pct BETWEEN 0 AND 100)     -- v20 (D74): acima disto = Ruim (maior que o de Atencao)
) STRICT;


------------------------------------------------------------------------
-- v12 (D62): alertas do monitor por Telegram e comando /status. UM bot do servidor; o token vive so no worker-monitor
-- (Docker secret). A api nunca fala com o Telegram: grava pedidos (codigo, mensagem de teste) e o worker-monitor entrega.
-- telegram_bot      : uma linha (id 1) escrita pelo worker: estado do bot ('ativo' | 'desligado' = sem token | 'erro'), @username
--                     (getMe) e o ultimo update_id confirmado (para nao reprocessar mensagens apos reiniciar). Nunca o token.
-- telegram_links    : conversa (privada ou grupo) ligada a UM CONJUNTO (D66); criada pelo worker ao receber `/start CODIGO` (o codigo
--                     e do conjunto), apagada pela api (desligar) ou pelo worker (`/parar`, ou o Telegram recusou). Unica por
--                     (chat_id, set_id); owner_id e o dono do conjunto (D50/D63).
-- telegram_codes    : so o hash (sha256) do codigo LS-XXXX, o dono, o CONJUNTO, a validade (10 min) e o uso (uso unico).
-- telegram_config   : regras por conjunto (escrita so pela api; sem linha = desligado).
-- (v21, D74: telegram_live_mute e telegram_state, por live, foram removidas; o estado dos avisos agora fica em encoder_state.)
-- telegram_outbox   : mensagens a entregar (alertas e testes). Linhas 'enviado'/'erro' de teste ficam 1 h para o painel ler.
------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS telegram_bot (
    id            INTEGER PRIMARY KEY CHECK (id = 1),
    estado        TEXT    NOT NULL CHECK (estado IN ('ativo', 'desligado', 'erro')),
    username      TEXT    CHECK (username IS NULL OR length(username) <= 64),
    update_offset INTEGER NOT NULL DEFAULT 0,
    updated_at    INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS telegram_links (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    set_id     INTEGER NOT NULL REFERENCES sets(id) ON DELETE CASCADE,
    chat_id    INTEGER NOT NULL,
    chat_tipo  TEXT    NOT NULL CHECK (chat_tipo IN ('privado', 'grupo')),
    nome       TEXT    NOT NULL DEFAULT '' CHECK (length(nome) <= 60),
    created_at INTEGER NOT NULL,
    UNIQUE (chat_id, set_id)
) STRICT;
CREATE INDEX IF NOT EXISTS telegram_links_chat_idx ON telegram_links(chat_id);

CREATE TABLE IF NOT EXISTS telegram_codes (
    code_hash  TEXT    PRIMARY KEY CHECK (length(code_hash) = 64),
    owner_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    set_id     INTEGER NOT NULL REFERENCES sets(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    used_at    INTEGER
) STRICT, WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS telegram_config (
    set_id      INTEGER PRIMARY KEY REFERENCES sets(id) ON DELETE CASCADE,
    enabled     INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
    on_bitrate  INTEGER NOT NULL DEFAULT 1 CHECK (on_bitrate IN (0, 1)),
    on_latency  INTEGER NOT NULL DEFAULT 1 CHECK (on_latency IN (0, 1)),
    on_nosignal INTEGER NOT NULL DEFAULT 1 CHECK (on_nosignal IN (0, 1)),
    on_recovery INTEGER NOT NULL DEFAULT 1 CHECK (on_recovery IN (0, 1)),
    confirm_s   INTEGER NOT NULL DEFAULT 10 CHECK (confirm_s BETWEEN 0 AND 300),
    cooldown_min INTEGER NOT NULL DEFAULT 5 CHECK (cooldown_min BETWEEN 0 AND 120),
    updated_at  INTEGER NOT NULL,
    on_warn     INTEGER NOT NULL DEFAULT 0 CHECK (on_warn IN (0, 1)),
    on_bad      INTEGER NOT NULL DEFAULT 1 CHECK (on_bad IN (0, 1))
) STRICT;

CREATE TABLE IF NOT EXISTS telegram_outbox (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    chat_id    INTEGER NOT NULL,
    kind       TEXT    NOT NULL CHECK (kind IN ('alerta', 'teste')),
    texto      TEXT    NOT NULL CHECK (length(texto) <= 1000),
    estado     TEXT    NOT NULL DEFAULT 'pendente' CHECK (estado IN ('pendente', 'enviado', 'erro')),
    tentativas INTEGER NOT NULL DEFAULT 0,
    proxima_em INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    sent_at    INTEGER,
    set_id     INTEGER REFERENCES sets(id) ON DELETE CASCADE
) STRICT;
CREATE INDEX IF NOT EXISTS telegram_outbox_estado_idx ON telegram_outbox(estado, proxima_em);

------------------------------------------------------------------------
-- v20 (D74): monitor do ENCODER. Um programa Windows consulta OBS/vMix/Blackmagic e envia leituras a api com o PIN do conjunto.
-- encoder_pin    : um PIN por conjunto; so o SHA-256 do PIN normalizado (escrita so pela api).
-- encoder        : aparelho (key estavel gerada pelo programa) dentro do conjunto; aparece na primeira leitura aceita (api).
-- encoder_reading: ultima leitura crua do aparelho (api).
-- encoder_state / encoder_samples / encoder_events: escritos SO pelo worker-monitor (avaliacao a cada 2 s). Em encoder_state ficam
--                  tambem as colunas do aviso por Telegram (ultimo evento tratado, aviso em aberto, ultimo aviso enviado).
-- Retencao igual a do monitor por plataforma (MONITOR_RETENTION_DAYS). Nada aqui guarda senha, chave de transmissao nem URL.
------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS encoder_pin (
    set_id     INTEGER PRIMARY KEY REFERENCES sets(id) ON DELETE CASCADE,
    pin_hash   TEXT    NOT NULL UNIQUE CHECK (length(pin_hash) = 64),
    created_at INTEGER NOT NULL,
    created_by INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS encoder (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    set_id          INTEGER NOT NULL REFERENCES sets(id) ON DELETE CASCADE,
    key             TEXT    NOT NULL CHECK (length(key) BETWEEN 8 AND 64),
    kind            TEXT    NOT NULL CHECK (kind IN ('obs', 'vmix', 'blackmagic')),
    name            TEXT    NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
    label           TEXT    NOT NULL DEFAULT '' CHECK (length(label) <= 60),
    program_version TEXT    NOT NULL DEFAULT '' CHECK (length(program_version) <= 32),
    created_at      INTEGER NOT NULL,
    last_seen_at    INTEGER NOT NULL,
    UNIQUE (set_id, key)
) STRICT;

CREATE TABLE IF NOT EXISTS encoder_reading (
    encoder_id     INTEGER PRIMARY KEY REFERENCES encoder(id) ON DELETE CASCADE,
    ts             INTEGER NOT NULL,
    situacao       TEXT    NOT NULL CHECK (situacao IN ('transmitindo', 'parado', 'conectando', 'interrompido', 'senha_recusada', 'ws_desligado', 'inacessivel')),
    bitrate_kbps   INTEGER CHECK (bitrate_kbps IS NULL OR bitrate_kbps BETWEEN 0 AND 200000),
    lost_pct       REAL    CHECK (lost_pct IS NULL OR lost_pct BETWEEN 0 AND 100),
    congestion_pct REAL    CHECK (congestion_pct IS NULL OR congestion_pct BETWEEN 0 AND 100),
    fps            REAL    CHECK (fps IS NULL OR fps BETWEEN 0 AND 240),
    cache_pct      REAL    CHECK (cache_pct IS NULL OR cache_pct BETWEEN 0 AND 100),
    detalhe        TEXT    NOT NULL DEFAULT '' CHECK (length(detalhe) <= 200),
    received_at    INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS encoder_state (
    encoder_id    INTEGER PRIMARY KEY REFERENCES encoder(id) ON DELETE CASCADE,
    estado        TEXT    NOT NULL CHECK (estado IN ('bom', 'atencao', 'ruim', 'sem_sinal', 'sem_dados', 'inativa')),
    detalhe       TEXT    NOT NULL DEFAULT '' CHECK (length(detalhe) <= 200),
    updated_at    INTEGER NOT NULL,
    last_event_id INTEGER NOT NULL DEFAULT 0,
    alert_tipo    TEXT    CHECK (alert_tipo IS NULL OR alert_tipo IN ('atencao', 'ruim', 'sem_sinal')),
    alert_since   INTEGER,
    notified_tipo TEXT,
    notified_at   INTEGER
) STRICT;

CREATE TABLE IF NOT EXISTS encoder_samples (
    encoder_id     INTEGER NOT NULL REFERENCES encoder(id) ON DELETE CASCADE,
    ts             INTEGER NOT NULL,
    estado         TEXT    NOT NULL CHECK (estado IN ('bom', 'atencao', 'ruim', 'sem_sinal', 'sem_dados', 'inativa')),
    bitrate_kbps   INTEGER CHECK (bitrate_kbps IS NULL OR bitrate_kbps >= 0),
    lost_pct       REAL,
    congestion_pct REAL,
    fps            REAL,
    cache_pct      REAL,
    PRIMARY KEY (encoder_id, ts)
) STRICT, WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS encoder_events (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    encoder_id INTEGER NOT NULL REFERENCES encoder(id) ON DELETE CASCADE,
    ts         INTEGER NOT NULL,
    tipo       TEXT    NOT NULL CHECK (tipo IN ('bom', 'atencao', 'ruim', 'sem_sinal', 'sem_dados', 'inativa')),
    detalhe    TEXT    NOT NULL DEFAULT '' CHECK (length(detalhe) <= 200)
) STRICT;
CREATE INDEX IF NOT EXISTS encoder_events_idx ON encoder_events(encoder_id, ts);
CREATE INDEX IF NOT EXISTS encoder_events_ts_idx ON encoder_events(ts);
