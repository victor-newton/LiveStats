"""Alertas por Telegram e comando /status (ARCHITECTURE.md D62), dentro do worker-monitor.

UM bot do servidor. O token vem de um Docker secret (arquivo) e vive só na memória deste processo: nunca vai para log, erro,
banco ou resposta de API (os erros do httpx trazem a URL, que contém o token; por isso só o TIPO do erro é registrado e as
exceções são re-levantadas ``from None``). Sem o arquivo (ou vazio) o recurso fica ``desligado``: o worker só avisa isso no
banco e o resto do monitor segue normal.

Rede: só ``https://api.telegram.org`` (constante abaixo; não há outra URL no módulo). A api não fala com o Telegram: ela grava
pedidos no SQLite (código de ligação, teste) e este módulo os executa.

Privacidade (D66): TODA ligacao e POR CONJUNTO (``telegram_links`` = conversa + conjunto). O codigo gerado na tela de um conjunto liga
SO aquele conjunto; as ligacoes de uma conversa se somam; ``/status``, ``/conjuntos`` e os alertas so tocam o que esta ligado a
conversa (nunca um conjunto nao ligado, nem do mesmo dono).

Fluxo: ``getUpdates`` (long polling, ``allowed_updates=["message"]``) -> comandos ``/start CODIGO``, ``/status``, ``/conjuntos``, ``/parar``;
a cada 5 s ``alertas()`` olha os eventos novos de ``monitor_events`` (aviso só em transição confirmada) e enfileira em
``telegram_outbox``; ``entregar()`` envia a fila com limite de ritmo e espera quando o Telegram pede (429).
"""

from __future__ import annotations

import asyncio
import hashlib
import logging
import re
import sqlite3
import time
from collections import deque
from collections.abc import Awaitable, Callable
from contextlib import suppress
from pathlib import Path

import httpx

from worker_monitor import db
from worker_monitor.config import Config

log = logging.getLogger("worker_monitor.telegram")
# O httpx registra cada requisição com a URL completa, e a URL do Telegram leva o token: nunca deixa isso sair (defesa em
# profundidade; o app.py já faz o mesmo na subida).
for _nome in ("httpx", "httpcore"):
    logging.getLogger(_nome).setLevel(logging.CRITICAL)

API_BASE = "https://api.telegram.org"
TOKEN_RE = re.compile(r"[0-9]{5,15}:[A-Za-z0-9_-]{30,60}")
USERNAME_RE = re.compile(r"[A-Za-z0-9_]{3,64}")
POLL_TIMEOUT_S = 25  # long polling do getUpdates
HTTP_TIMEOUT_S = 40.0
SEND_TIMEOUT_S = 15.0
HEARTBEAT_S = 30.0
ALERT_TICK_S = 5.0
DELIVER_TICK_S = 2.0
CLEANUP_S = 60.0
CHAT_LIMIT = (6, 60.0)  # no máximo 6 mensagens tratadas por conversa a cada 60 s; o resto é ignorado em silêncio
CODE_FAIL_LIMIT = (20, 600.0)  # no máximo 20 códigos errados em 10 min no total (contra adivinhação)
MAX_ATTEMPTS = 5
ESTADOS_RUINS = ("atencao", "ruim", "sem_sinal")
EMOJI = {"bom": "🟢", "atencao": "🟡", "ruim": "🔴", "sem_sinal": "⚫", "sem_dados": "⚪"}
PLATAFORMA = {"youtube": "YouTube", "twitch": "Twitch", "kick": "Kick"}
STALE_S = 30  # medição mais velha que isso = "sem dados" no /status (mesma regra do painel)

AJUDA = (
    "Comandos do LiveStats:\n"
    "/start CÓDIGO: ligar um conjunto a esta conversa (o código está na tela Alertas por Telegram daquele conjunto)\n"
    "/status: como estão as lives dos conjuntos ligados a esta conversa\n"
    "/conjuntos: quais conjuntos estão ligados a esta conversa\n"
    "/parar: escolher quais conjuntos desligar (/parar 2, /parar todos)"
)
AJUDA_LIGAR = (
    "Olá! Este é o bot de alertas do LiveStats. Esta conversa ainda não tem nenhum conjunto ligado.\n"
    "Para ligar, abra o painel, entre no conjunto (Monitor > Alertas por Telegram), gere o código e envie aqui: /start CÓDIGO\n"
    "Cada conjunto tem o seu código."
)
AJUDA_PARAR = (
    "Para desligar, escolha:\n"
    "/parar 2: pelo número da lista (vários: /parar 1 3 ou /parar 1,3)\n"
    "/parar NOME-DO-CONJUNTO: pelo nome\n"
    "/parar todos: desliga todos"
)


def hash_codigo(codigo: str) -> str:
    """sha256 do código normalizado (maiúsculas); a api usa a mesma regra (``routes_telegram.hash_codigo``)."""
    return hashlib.sha256(codigo.strip().upper().encode("utf-8")).hexdigest()


def ler_token(caminho: str) -> str | None:
    """Conteúdo do secret sem espaços; ``None`` se o arquivo não existe ou está vazio (recurso desligado)."""
    try:
        texto = Path(caminho).read_text(encoding="utf-8").strip()
    except (OSError, UnicodeDecodeError):
        return None
    return texto or None


class ErroTelegram(Exception):
    """Falha de uma chamada. ``status`` 0 = rede. Nunca carrega URL, token nem a descrição do Telegram."""

    def __init__(self, status: int, retry_after: int = 0) -> None:
        super().__init__(f"telegram status {status}")
        self.status = status
        self.retry_after = retry_after


class Bot:
    def __init__(self, token: str, client: httpx.AsyncClient, base: str = API_BASE) -> None:
        self._token = token
        self._client = client
        self._base = base

    def __repr__(self) -> str:
        return "Bot(...)"

    async def chamar(self, metodo: str, dados: dict, timeout: float) -> object:
        url = f"{self._base}/bot{self._token}/{metodo}"
        try:
            resp = await self._client.post(url, json=dados, timeout=timeout)
        except httpx.HTTPError:
            raise ErroTelegram(0) from None  # a mensagem do httpx pode trazer a URL (com o token)
        try:
            corpo = resp.json()
        except ValueError:
            corpo = {}
        if resp.status_code == 200 and isinstance(corpo, dict) and corpo.get("ok") is True:
            return corpo.get("result")
        params = corpo.get("parameters") if isinstance(corpo, dict) else None
        espera = params.get("retry_after") if isinstance(params, dict) else 0
        raise ErroTelegram(resp.status_code, espera if isinstance(espera, int) else 0)


# ---------------------------------------------------------------------------------------------- textos
def formatar_bitrate(kbps: int | None) -> str:
    if kbps is None:
        return "?"
    return f"{kbps / 1000:.1f} Mbps".replace(".", ",") if kbps >= 1000 else f"{kbps} kbps"


def nome_da_live(platform: str, ref: str, label: str, title: str | None) -> str:
    if label:
        return label
    if platform == "youtube" and title and title.strip():
        return title.strip()[:40]
    return ref


def hora(t: int, deslocamento_min: int, segundos: bool = False) -> str:
    return time.strftime("%H:%M:%S" if segundos else "%H:%M", time.gmtime(t + deslocamento_min * 60))


def texto_alerta(tipo: str, plataforma: str, nome: str, conjunto: str, motivo: str, desde: str) -> str:
    titulo = {"atencao": "Atenção", "ruim": "Sinal ruim", "sem_sinal": "Sem sinal"}[tipo]
    linhas = [f"{EMOJI[tipo]} {titulo} — {PLATAFORMA.get(plataforma, plataforma)} · {nome}", f"Conjunto: {conjunto}"]
    if motivo:
        linhas.append(motivo)
    linhas.append(f"Desde {desde}")
    return "\n".join(linhas)


def texto_recuperacao(tipo: str, plataforma: str, nome: str, segundos: int) -> str:
    minutos = segundos // 60
    dur = f"{minutos} min" if minutos >= 1 else "menos de 1 min"
    como = {"sem_sinal": "sem sinal", "ruim": "com o sinal ruim", "atencao": "com o sinal em atenção"}[tipo]
    return f"🟢 {PLATAFORMA.get(plataforma, plataforma)} · {nome}: sinal normal de novo\nFicou {dur} {como}."


def _limpar(texto: str, limite: int) -> str:
    return "".join(c for c in texto if c.isprintable())[:limite].strip()


# ---------------------------------------------------------------------------------------------- serviço
class Telegram:
    def __init__(
        self,
        config: Config,
        *,
        client: httpx.AsyncClient | None = None,
        now: Callable[[], float] = time.time,
        dormir: Callable[[float], Awaitable[None]] = asyncio.sleep,
    ) -> None:
        self.config = config
        self.now = now
        self._dormir = dormir
        self._client = client
        self._own_client = client is None
        self.conn: sqlite3.Connection | None = None
        self.bot: Bot | None = None
        self.username: str | None = None
        self.estado = "desligado"
        self.offset = 0
        self._limites: dict[int, deque[float]] = {}
        self._falhas_codigo: deque[float] = deque()
        self._falhas_poll = 0

    # ------------------------------------------------------------------ abertura e estado do bot
    def abrir(self) -> None:
        self.conn = db.connect(self.config.db_path)
        if self._client is None:
            transporte = httpx.AsyncHTTPTransport(local_address=self.config.local_address)
            self._client = httpx.AsyncClient(transport=transporte, timeout=HTTP_TIMEOUT_S, follow_redirects=False)
        row = self.conn.execute("SELECT update_offset FROM telegram_bot WHERE id = 1").fetchone()
        self.offset = int(row[0]) if row else 0

    async def fechar(self) -> None:
        if self._client is not None and self._own_client:
            await self._client.aclose()
        if self.conn is not None:
            self.conn.close()
            self.conn = None

    def _gravar_estado(self, estado: str) -> None:
        assert self.conn is not None
        self.estado = estado
        self.conn.execute(
            "INSERT INTO telegram_bot (id, estado, username, update_offset, updated_at) VALUES (1, ?, ?, ?, ?)"
            " ON CONFLICT(id) DO UPDATE SET estado = excluded.estado, username = excluded.username, updated_at = excluded.updated_at",
            (estado, self.username if estado == "ativo" else None, self.offset, int(self.now())),
        )

    def _gravar_offset(self) -> None:
        assert self.conn is not None
        self.conn.execute("UPDATE telegram_bot SET update_offset = ? WHERE id = 1", (self.offset,))

    async def preparar(self) -> bool:
        """Lê o token e confirma com getMe. Grava o estado (`ativo`, `desligado` sem token, `erro`). Devolve se o bot está ativo."""
        token = ler_token(self.config.telegram_token_file)
        self.bot = None
        if token is None:
            self._gravar_estado("desligado")
            return False
        if TOKEN_RE.fullmatch(token) is None:
            log.error("telegram: o token do secret tem formato inválido")
            self._gravar_estado("erro")
            return False
        assert self._client is not None
        bot = Bot(token, self._client)
        try:
            eu = await bot.chamar("getMe", {}, SEND_TIMEOUT_S)
        except ErroTelegram as exc:
            log.warning("telegram: getMe falhou (status %d)", exc.status)
            self._gravar_estado("erro")
            return False
        usuario = eu.get("username") if isinstance(eu, dict) else None
        self.username = usuario if isinstance(usuario, str) and USERNAME_RE.fullmatch(usuario) else (self.config.telegram_bot_username or None)
        self.bot = bot
        self._gravar_estado("ativo")
        log.info("telegram: bot ativo")
        return True

    # ------------------------------------------------------------------ recebimento (long polling)
    async def passo_updates(self) -> float:
        """Um ciclo de getUpdates. Devolve quantos segundos esperar antes do próximo (0 = já)."""
        if self.bot is None:
            ok = await self.preparar()
            return 0.0 if ok else (30.0 if self.estado == "desligado" else 60.0)
        try:
            ups = await self.bot.chamar(
                "getUpdates", {"offset": self.offset, "timeout": POLL_TIMEOUT_S, "allowed_updates": ["message"]}, HTTP_TIMEOUT_S
            )
        except ErroTelegram as exc:
            log.warning("telegram: getUpdates falhou (status %d)", exc.status)
            if exc.status in (401, 404):  # token recusado: volta a ler o secret em 5 min
                self.bot = None
                self._gravar_estado("erro")
                return 300.0
            self._falhas_poll += 1
            return min(60.0, 2.0 ** min(self._falhas_poll, 6))
        self._falhas_poll = 0
        if self.estado != "ativo":
            self._gravar_estado("ativo")
        for up in ups if isinstance(ups, list) else []:
            if not isinstance(up, dict) or not isinstance(up.get("update_id"), int):
                continue
            try:
                await self.processar(up)
            except Exception as exc:  # noqa: BLE001 - uma mensagem defeituosa não derruba o ciclo
                log.warning("telegram: falha ao tratar uma mensagem (%s)", type(exc).__name__)
            self.offset = max(self.offset, up["update_id"] + 1)
        if ups:
            self._gravar_offset()
        return 0.0

    def _permitido(self, chat_id: int) -> bool:
        t = self.now()
        fila = self._limites.setdefault(chat_id, deque())
        while fila and t - fila[0] > CHAT_LIMIT[1]:
            fila.popleft()
        if len(fila) >= CHAT_LIMIT[0]:
            return False
        fila.append(t)
        if len(self._limites) > 2000:  # poda de conversas antigas
            for k in [k for k, v in self._limites.items() if not v or t - v[-1] > CHAT_LIMIT[1]]:
                self._limites.pop(k, None)
        return True

    def _ligacoes(self, chat_id: int) -> list[tuple[int, int, str]]:
        """Conjuntos ligados a ESTA conversa: ``[(id da ligacao, set_id, nome)]`` na ordem da ligacao (a mesma numeracao do /conjuntos e do
        /parar). D63: so conjuntos de dono com monitor + telegram (desligar o recurso nao apaga a ligacao; religar restaura)."""
        assert self.conn is not None
        return [
            (int(r[0]), int(r[1]), _limpar(r[2], 60))
            for r in self.conn.execute(
                "SELECT k.id, k.set_id, s.name FROM telegram_links k JOIN sets s ON s.id = k.set_id JOIN users u ON u.id = s.owner_id"
                " WHERE k.chat_id = ? AND u.feat_telegram = 1 AND u.feat_monitor = 1 ORDER BY k.id",
                (chat_id,),
            )
        ]

    @staticmethod
    def _lista_numerada(ligacoes: list[tuple[int, int, str]]) -> str:
        return "\n".join(f"{i}. {nome}" for i, (_, _, nome) in enumerate(ligacoes, 1))

    async def responder(self, chat_id: int, texto: str) -> None:
        assert self.bot is not None
        try:
            await self.bot.chamar("sendMessage", {"chat_id": chat_id, "text": texto[:3900], "disable_web_page_preview": True}, SEND_TIMEOUT_S)
        except ErroTelegram as exc:
            log.warning("telegram: resposta não enviada (status %d)", exc.status)

    async def processar(self, up: dict) -> None:
        msg = up.get("message")
        chat = msg.get("chat") if isinstance(msg, dict) else None
        if not isinstance(chat, dict):
            return
        chat_id, ctipo, texto = chat.get("id"), chat.get("type"), msg.get("text")
        if not isinstance(chat_id, int) or isinstance(chat_id, bool) or ctipo not in ("private", "group", "supergroup"):
            return
        if not isinstance(texto, str) or (isinstance(msg.get("from"), dict) and msg["from"].get("is_bot") is True):
            return
        texto = texto.strip()[:300]
        if not texto or not self._permitido(chat_id):
            return
        cmd, _, resto = texto.partition(" ")
        cmd = cmd.lower()
        eh_comando = cmd.startswith("/")
        if eh_comando:
            cmd, _, alvo = cmd.partition("@")
            if alvo and self.username and alvo != self.username.lower():
                return  # comando dirigido a outro bot do grupo
        ligacoes = self._ligacoes(chat_id)
        if cmd == "/start":
            await self._start(chat, ctipo, resto.strip(), ligacoes)
        elif cmd not in ("/status", "/conjuntos", "/parar"):
            if ligacoes and (eh_comando or ctipo == "private"):  # conversa sem ligacao nao responde a texto solto (nem a comando alheio)
                await self.responder(chat_id, AJUDA)
        elif not ligacoes:
            await self.responder(chat_id, AJUDA_LIGAR)  # conversa sem ligacao: so a ajuda, nenhum dado
        elif cmd == "/status":
            await self.responder(chat_id, self.montar_status([sid for _, sid, _ in ligacoes], int(self.now())))
        elif cmd == "/conjuntos":
            await self.responder(chat_id, "Conjuntos ligados a esta conversa:\n" + self._lista_numerada(ligacoes))
        else:
            await self._parar(chat_id, resto.strip(), ligacoes)

    async def _parar(self, chat_id: int, args: str, ligacoes: list[tuple[int, int, str]]) -> None:
        """``/parar`` sem argumento SO lista; ``/parar 2``, ``/parar 1 3``, ``/parar 1,3``, ``/parar NOME`` e ``/parar todos`` removem SO o escolhido."""
        assert self.conn is not None
        lista = self._lista_numerada(ligacoes)
        if not args:
            await self.responder(chat_id, "Conjuntos ligados a esta conversa:\n" + lista + "\n\n" + AJUDA_PARAR)
            return
        escolhidas: list[tuple[int, int, str]] | None = None
        if args.lower() == "todos":
            escolhidas = list(ligacoes)
        else:
            tokens = [x for x in re.split(r"[\s,]+", args) if x]
            if tokens and all(x.isascii() and x.isdigit() for x in tokens):
                indices = {int(x) for x in tokens}
                if all(1 <= i <= len(ligacoes) for i in indices):
                    escolhidas = [lig for i, lig in enumerate(ligacoes, 1) if i in indices]
            if escolhidas is None:
                por_nome = [lig for lig in ligacoes if lig[2].casefold() == args.casefold()]
                if len(por_nome) == 1:
                    escolhidas = por_nome
        if not escolhidas:
            await self.responder(chat_id, "Não encontrei esse conjunto. Nada foi desligado.\n\nLigados a esta conversa:\n" + lista + "\n\n" + AJUDA_PARAR)
            return
        self.conn.executemany("DELETE FROM telegram_links WHERE id = ? AND chat_id = ?", [(lig[0], chat_id) for lig in escolhidas])
        ids = {lig[0] for lig in escolhidas}
        restam = [lig for lig in ligacoes if lig[0] not in ids]
        texto = "Desligado: " + ", ".join(lig[2] for lig in escolhidas) + "."
        if restam:
            texto += "\nContinuam ligados:\n" + self._lista_numerada(restam)
        else:
            texto += "\nEsta conversa não recebe mais avisos do LiveStats. Para ligar de novo, gere um código no conjunto desejado."
        await self.responder(chat_id, texto)

    async def _start(self, chat: dict, ctipo: str, resto: str, ligacoes: list[tuple[int, int, str]]) -> None:
        assert self.conn is not None
        chat_id = chat["id"]
        partes = resto.split()
        if not partes:
            await self.responder(chat_id, AJUDA if ligacoes else AJUDA_LIGAR)
            return
        t = int(self.now())
        while self._falhas_codigo and t - self._falhas_codigo[0] > CODE_FAIL_LIMIT[1]:
            self._falhas_codigo.popleft()
        if len(self._falhas_codigo) >= CODE_FAIL_LIMIT[0]:
            return  # muitas tentativas erradas seguidas: ignora até esfriar
        codigo = partes[0][:16]
        nome_conjunto = None
        novo = False
        h = hash_codigo(codigo)
        self.conn.execute("BEGIN IMMEDIATE")
        try:
            row = self.conn.execute(
                "SELECT c.owner_id, c.set_id, c.expires_at, c.used_at, s.name FROM telegram_codes c JOIN sets s ON s.id = c.set_id"
                " WHERE c.code_hash = ? AND s.owner_id = c.owner_id",
                (h,),
            ).fetchone()
            if row is not None and row[3] is None and row[2] >= t:
                usado = self.conn.execute("UPDATE telegram_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL", (t, h))
                if usado.rowcount == 1:
                    nome = _limpar(
                        chat.get("title") or " ".join(x for x in (chat.get("first_name"), chat.get("last_name")) if isinstance(x, str))
                        or chat.get("username") or "", 60,
                    ) or ("Conversa privada" if ctipo == "private" else "Grupo")
                    ins = self.conn.execute(
                        "INSERT OR IGNORE INTO telegram_links (owner_id, set_id, chat_id, chat_tipo, nome, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                        (row[0], row[1], chat_id, "privado" if ctipo == "private" else "grupo", nome, t),
                    )
                    novo = ins.rowcount == 1
                    nome_conjunto = _limpar(row[4], 60)
        except BaseException:
            self.conn.execute("ROLLBACK")
            raise
        self.conn.execute("COMMIT")
        if nome_conjunto is None:
            self._falhas_codigo.append(t)
            await self.responder(chat_id, "Esse código não existe, já foi usado ou venceu. Gere um novo na tela Alertas por Telegram do conjunto.")
            return
        total = len(self._ligacoes(chat_id))
        quantos = "1 conjunto ligado" if total == 1 else f"{total} conjuntos ligados"
        quando = "ligado a esta conversa" if novo else "já estava ligado a esta conversa"
        await self.responder(
            chat_id,
            f"Conjunto {nome_conjunto} {quando}.\nEsta conversa tem {quantos}. Use /status para ver as lives, /conjuntos para listar e /parar para desligar.",
        )

    # ------------------------------------------------------------------ /status
    def montar_status(self, set_ids: list[int], t: int) -> str:
        """Status SO dos conjuntos informados (os ligados a conversa que perguntou), agrupado por conjunto na ordem da ligacao."""
        assert self.conn is not None
        marcas = ",".join("?" * len(set_ids))
        rows = self.conn.execute(
            "SELECT s.id AS set_id, s.name, l.platform, l.ref, l.label, st.status, st.title, m.estado, m.bitrate_avg_kbps,"
            " m.latency_s, m.fps, m.detalhe, m.updated_at FROM lives l JOIN sets s ON s.id = l.set_id"  # noqa: S608 (só "?" montados)
            " LEFT JOIN live_stats st ON st.live_id = l.id LEFT JOIN monitor_live m ON m.live_id = l.id"
            f" WHERE s.id IN ({marcas}) ORDER BY s.id, l.position, l.id",
            set_ids,
        ).fetchall()
        conjuntos: dict[int, list] = {}
        for r in rows:
            conjuntos.setdefault(r[0], []).append(r)
        linhas: list[str] = []
        for lives in (conjuntos[i] for i in set_ids if i in conjuntos):
            no_ar = [r for r in lives if r[5] == "ao_vivo"]
            if not no_ar:
                continue
            linhas.append(f"{_limpar(lives[0][1], 60)} · {len(no_ar)} de {len(lives)} lives no ar")
            for r in no_ar[:40]:
                linhas.append(self._linha_status(r, t))
        if not linhas:
            linhas.append("Nenhuma live ao vivo agora.")
        linhas.append(f"Atualizado às {hora(t, self.config.utc_offset_min)}")
        return "\n".join(linhas)

    def _linha_status(self, r: sqlite3.Row | tuple, t: int) -> str:
        _, _, plataforma, ref, label, _, title, estado, bitrate, latencia, fps, detalhe, atualizado = r
        quem = f"{PLATAFORMA.get(plataforma, plataforma)} · {_limpar(nome_da_live(plataforma, ref, label, title), 40)}"
        if estado is None or t - atualizado > STALE_S or estado == "sem_dados":
            return f"{EMOJI['sem_dados']} {quem} — sem dados no momento"
        if estado == "sem_sinal":
            return f"{EMOJI['sem_sinal']} {quem} — sem sinal" + (f" ({detalhe})" if detalhe else "")
        partes = [formatar_bitrate(bitrate), f"{latencia:.1f} s".replace(".", ",") if latencia is not None else "?"]
        if fps is not None:
            partes.append(f"{round(fps)} fps")
        motivo = f" ({detalhe})" if detalhe and estado != "bom" else ""
        return f"{EMOJI[estado]} {quem} — {' · '.join(partes)}{motivo}"

    # ------------------------------------------------------------------ alertas (transição confirmada, cooldown, recuperação)
    def alertas(self) -> None:
        assert self.conn is not None
        t = int(self.now())
        self.conn.execute(
            "INSERT OR IGNORE INTO telegram_state (live_id, last_event_id)"
            " SELECT l.id, COALESCE((SELECT MAX(e.id) FROM monitor_events e WHERE e.live_id = l.id AND e.ts < ?), 0) FROM lives l",
            (t - 30,),  # lives que já tinham histórico antes de existir estado não reenviam o passado
        )
        rows = self.conn.execute(
            "SELECT l.id, l.platform, l.ref, l.label, s.name, s.owner_id, COALESCE(c.enabled, 0), COALESCE(c.on_warn, 0),"
            " COALESCE(c.on_bad, 1), COALESCE(c.on_nosignal, 1), COALESCE(c.on_recovery, 1), COALESCE(c.confirm_s, 10),"
            " COALESCE(c.cooldown_min, 5), (mu.live_id IS NOT NULL), st.last_event_id, st.alert_tipo, st.alert_since,"
            " st.notified_tipo, st.notified_at, ls.title, (u.feat_telegram = 1 AND u.feat_monitor = 1), l.set_id"
            " FROM lives l JOIN sets s ON s.id = l.set_id JOIN users u ON u.id = s.owner_id JOIN telegram_state st ON st.live_id = l.id"
            " LEFT JOIN telegram_config c ON c.set_id = l.set_id LEFT JOIN telegram_live_mute mu ON mu.live_id = l.id"
            " LEFT JOIN live_stats ls ON ls.live_id = l.id"
            " WHERE EXISTS (SELECT 1 FROM monitor_events e WHERE e.live_id = l.id AND e.id > st.last_event_id)"
        ).fetchall()
        for r in rows:
            try:
                self._tratar(r, t)
            except sqlite3.Error as exc:
                log.warning("telegram: falha ao tratar alertas (%s)", type(exc).__name__)

    def _tratar(self, r: tuple, t: int) -> None:
        assert self.conn is not None
        (live_id, plat, ref, label, conjunto, owner, ativo, on_warn, on_bad, on_sem, on_rec, confirmar, repetir, muda,
         ultimo, alert_tipo, alert_desde, notif_tipo, notif_em, title, liberado, set_id) = r
        eventos = self.conn.execute(
            "SELECT id, ts, tipo, detalhe FROM monitor_events WHERE live_id = ? AND id > ? ORDER BY id", (live_id, ultimo)
        ).fetchall()
        ev_id, ev_ts, tipo, detalhe = eventos[-1]  # os anteriores foram superados antes de valer (só o mais novo conta)
        nome = _limpar(nome_da_live(plat, ref, label, title), 40)
        # D66: so as conversas ligadas a ESTE conjunto
        links = [int(x[0]) for x in self.conn.execute("SELECT chat_id FROM telegram_links WHERE set_id = ? ORDER BY id", (set_id,))]
        novo = {"alert_tipo": alert_tipo, "alert_desde": alert_desde, "notif_tipo": notif_tipo, "notif_em": notif_em}
        mensagens: list[str] = []
        if not ativo or muda or not liberado:  # D63: dono sem o recurso = regra desligada (consome o evento, nao avisa)
            novo["alert_tipo"] = novo["alert_desde"] = None  # regra desligada: consome o evento e esquece o aviso em aberto
        elif tipo in ESTADOS_RUINS:
            if t < ev_ts + confirmar:
                return  # ainda dentro do tempo de confirmação: espera sem consumir o evento
            atual = self.conn.execute("SELECT estado FROM monitor_live WHERE live_id = ?", (live_id,)).fetchone()
            categoria = {"sem_sinal": on_sem, "ruim": on_bad, "atencao": on_warn}[tipo]  # D64: um interruptor por NIVEL
            em_cooldown = notif_tipo == tipo and notif_em is not None and t - notif_em < repetir * 60
            if atual is not None and atual[0] == tipo and categoria and links and not em_cooldown:
                motivo = detalhe.split(": ", 1)[1] if ": " in detalhe else ""
                mensagens.append(texto_alerta(tipo, plat, nome, _limpar(conjunto, 60), motivo, hora(ev_ts, self.config.utc_offset_min, True)))
                if novo["alert_tipo"] is None:
                    novo["alert_desde"] = ev_ts
                novo["alert_tipo"], novo["notif_tipo"], novo["notif_em"] = tipo, tipo, t
        elif tipo == "bom":
            if alert_tipo is not None and on_rec and links:
                mensagens.append(texto_recuperacao(alert_tipo, plat, nome, max(0, ev_ts - (alert_desde or ev_ts))))
            novo["alert_tipo"] = novo["alert_desde"] = None
        # 'sem_dados' não muda nada: só consome o evento
        self.conn.execute("BEGIN IMMEDIATE")
        try:
            for chat_id in links if mensagens else []:
                for texto in mensagens:
                    self.conn.execute(
                        "INSERT INTO telegram_outbox (owner_id, chat_id, set_id, kind, texto, created_at) VALUES (?, ?, ?, 'alerta', ?, ?)",
                        (owner, chat_id, set_id, texto, t),
                    )
            self.conn.execute(
                "UPDATE telegram_state SET last_event_id = ?, alert_tipo = ?, alert_since = ?, notified_tipo = ?, notified_at = ? WHERE live_id = ?",
                (ev_id, novo["alert_tipo"], novo["alert_desde"], novo["notif_tipo"], novo["notif_em"], live_id),
            )
        except BaseException:
            self.conn.execute("ROLLBACK")
            raise
        self.conn.execute("COMMIT")

    # ------------------------------------------------------------------ entrega da fila
    async def entregar(self) -> None:
        if self.bot is None or self.conn is None:
            return
        t = int(self.now())
        fila = self.conn.execute(
            "SELECT id, owner_id, chat_id, set_id, kind, texto, tentativas FROM telegram_outbox WHERE estado = 'pendente' AND proxima_em <= ?"
            " ORDER BY id LIMIT 10",
            (t,),
        ).fetchall()
        for id_, owner, chat_id, set_id, kind, texto, tentativas in fila:
            if self.conn.execute(
                "SELECT 1 FROM telegram_links k JOIN users u ON u.id = k.owner_id"
                " WHERE k.set_id = ? AND k.chat_id = ? AND u.feat_telegram = 1 AND u.feat_monitor = 1",
                (set_id, chat_id),
            ).fetchone() is None:
                self.conn.execute("DELETE FROM telegram_outbox WHERE id = ?", (id_,))  # conversa desligada DESTE conjunto, ou recurso desligado (D63), nesse meio tempo; sem conjunto (fila antiga) nunca envia
                continue
            try:
                await self.bot.chamar("sendMessage", {"chat_id": chat_id, "text": texto, "disable_web_page_preview": True}, SEND_TIMEOUT_S)
            except ErroTelegram as exc:
                self._falha_envio(id_, owner, chat_id, kind, tentativas, exc, t)
            else:
                if kind == "teste":
                    self.conn.execute("UPDATE telegram_outbox SET estado = 'enviado', sent_at = ? WHERE id = ?", (t, id_))
                else:
                    self.conn.execute("DELETE FROM telegram_outbox WHERE id = ?", (id_,))
            await self._dormir(1.0)  # ritmo: no máximo ~1 mensagem por segundo (o Telegram aceita 1/s por conversa)

    def _falha_envio(self, id_: int, owner: int, chat_id: int, kind: str, tentativas: int, exc: ErroTelegram, t: int) -> None:
        assert self.conn is not None
        log.warning("telegram: envio falhou (status %d)", exc.status)
        if exc.status == 429:
            self.conn.execute("UPDATE telegram_outbox SET proxima_em = ? WHERE id = ?", (t + min(max(exc.retry_after, 1), 300), id_))
            return
        definitivo = exc.status in (400, 403, 404) or tentativas + 1 >= MAX_ATTEMPTS
        if exc.status == 403:  # bot bloqueado ou removido da conversa: desliga todas as ligacoes dela
            self.conn.execute("DELETE FROM telegram_links WHERE chat_id = ?", (chat_id,))
        if not definitivo:
            self.conn.execute(
                "UPDATE telegram_outbox SET tentativas = tentativas + 1, proxima_em = ? WHERE id = ?",
                (t + min(60, 3 * 2 ** (tentativas + 1)), id_),
            )
        elif kind == "teste":
            self.conn.execute("UPDATE telegram_outbox SET estado = 'erro', tentativas = tentativas + 1 WHERE id = ?", (id_,))
        else:
            self.conn.execute("DELETE FROM telegram_outbox WHERE id = ?", (id_,))

    # ------------------------------------------------------------------ manutenção e laços
    def limpar(self) -> None:
        assert self.conn is not None
        t = int(self.now())
        self.conn.execute("DELETE FROM telegram_outbox WHERE created_at < ?", (t - 3600,))
        self.conn.execute("DELETE FROM telegram_codes WHERE expires_at < ? OR used_at IS NOT NULL AND used_at < ?", (t - 3600, t - 3600))

    async def laco_periodico(self, stop: asyncio.Event) -> None:
        proximo = {"alerta": 0.0, "bat": 0.0, "limpeza": 0.0}
        while not stop.is_set():
            agora = time.monotonic()
            try:
                if self.bot is not None:
                    await self.entregar()
                    if agora >= proximo["alerta"]:
                        self.alertas()
                        proximo["alerta"] = agora + ALERT_TICK_S
                if agora >= proximo["bat"]:
                    self._gravar_estado(self.estado)  # renova updated_at: a api sabe que o worker está vivo
                    proximo["bat"] = agora + HEARTBEAT_S
                if agora >= proximo["limpeza"]:
                    self.limpar()
                    proximo["limpeza"] = agora + CLEANUP_S
            except sqlite3.Error as exc:
                log.warning("telegram: banco indisponível (%s)", type(exc).__name__)
            with suppress(asyncio.TimeoutError):
                await asyncio.wait_for(stop.wait(), DELIVER_TICK_S)

    async def laco_updates(self, stop: asyncio.Event) -> None:
        while not stop.is_set():
            try:
                espera = await self.passo_updates()
            except sqlite3.Error as exc:
                log.warning("telegram: banco indisponível (%s)", type(exc).__name__)
                espera = 5.0
            if espera:
                with suppress(asyncio.TimeoutError):
                    await asyncio.wait_for(stop.wait(), espera)

    async def run(self, stop: asyncio.Event) -> None:
        self.abrir()
        try:
            await asyncio.gather(self.laco_updates(stop), self.laco_periodico(stop))
        finally:
            await self.fechar()
