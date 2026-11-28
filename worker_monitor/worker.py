"""Ciclo do worker-monitor (ARCHITECTURE.md D61; mesmo desenho do worker-lives, D39/D42).

Um laço assíncrono (httpx) mantém UMA sonda por (plataforma, referência) distinta entre as lives `ao_vivo` de todos os
conjuntos, até `max_probes` ao mesmo tempo. Cada sonda mede sozinha, no seu ritmo; o resultado de cada passo é avaliado por
live (limiares do conjunto) e gravado no SQLite pela mesma thread do laço (uma conexão, com autorizador).
Nenhuma URL assinada, token ou mensagem de biblioteca vai para log ou banco.
"""

from __future__ import annotations

import asyncio
import logging
import sqlite3
import time
from collections.abc import Awaitable, Callable
from contextlib import suppress

import httpx

from worker_monitor import __version__, db, memoria
from worker_monitor.avaliador import Avaliador, Limiares, Observacao
from worker_monitor.config import REQUEST_TIMEOUT, SAMPLE_SECONDS, Config
from worker_monitor.fontes import USER_AGENT, Fluxo, Resolvedor
from worker_monitor.medidor import Sonda
from worker_monitor.telegram import Telegram

log = logging.getLogger("worker_monitor")

SYNC_SECONDS = 2.0  # relê as lives ao vivo: uma live nova ganha sonda em até 2 s
HEARTBEAT_SECONDS = 5.0
CLEANUP_SECONDS = 60.0
SCHEMA_RETRY_SECONDS = 5.0
Chave = tuple[str, str]
Resolver = Callable[[str, str], Awaitable[Fluxo]]


def chave_da_live(live: db.LiveRow) -> Chave:
    """Twitch e Kick não diferenciam maiúsculas; o YouTube sim (ID do vídeo)."""
    return (live.platform, live.ref if live.platform == "youtube" else live.ref.lower())


class Worker:
    def __init__(
        self,
        config: Config,
        *,
        client: httpx.AsyncClient | None = None,
        resolver: Resolver | None = None,
        now: Callable[[], float] = time.time,
        dormir: Callable[[float], Awaitable[None]] = asyncio.sleep,
    ) -> None:
        self.config = config
        self.now = now
        self._dormir = dormir
        self._client = client
        self._resolver = resolver
        self._own_client = client is None
        self.conn: sqlite3.Connection | None = None
        self.sondas: dict[Chave, Sonda] = {}
        self.tarefas: dict[Chave, asyncio.Task[None]] = {}
        self.assinantes: dict[Chave, list[db.LiveRow]] = {}
        self.avaliadores: dict[int, Avaliador] = {}
        self.ultima_amostra: dict[int, float] = {}
        self.limiares: dict[int, Limiares] = {}
        self.falhas_db = 0
        self.ultimo_ok: int | None = None
        self.autonomo = True  # False (testes): `sincronizar` nao cria tarefas, quem chama dirige as sondas

    # ------------------------------------------------------------------ abertura
    def abrir(self) -> None:
        """Conexão com o banco e cliente HTTP (já dentro do laço de eventos)."""
        self.conn = db.connect(self.config.db_path)
        if self._client is None:
            transporte = httpx.AsyncHTTPTransport(
                local_address=self.config.local_address, limits=httpx.Limits(max_connections=64)
            )
            self._client = httpx.AsyncClient(
                transport=transporte,
                timeout=REQUEST_TIMEOUT,
                follow_redirects=True,
                headers={"User-Agent": USER_AGENT, "Accept-Language": "pt-BR,pt;q=0.9,en;q=0.8"},
            )
        if self._resolver is None:
            self._resolver = Resolvedor(self._client, self.config.local_address, agora=self.now)

    async def fechar(self) -> None:
        for tarefa in self.tarefas.values():
            tarefa.cancel()
        for tarefa in self.tarefas.values():
            with suppress(asyncio.CancelledError, Exception):
                await tarefa
        self.tarefas.clear()
        if self._client is not None and self._own_client:
            await self._client.aclose()
        if self.conn is not None:
            self.conn.close()
            self.conn = None

    # ------------------------------------------------------------------ sincronização das sondas
    def sincronizar(self) -> None:
        """Decide quais sondas existem agora (uma por live distinta, até `max_probes`) e grava `sem_dados` para as que ficaram de fora."""
        assert self.conn is not None
        t = int(self.now())
        ativas = db.read_active(self.conn)
        self.limiares = db.read_limiares(self.conn)
        grupos: dict[Chave, list[db.LiveRow]] = {}
        for live in ativas:  # ordem do id: as lives mais antigas têm prioridade quando passa do limite
            grupos.setdefault(chave_da_live(live), []).append(live)
        escolhidas = dict(list(grupos.items())[: self.config.max_probes])
        excedentes = [lv for k, g in grupos.items() if k not in escolhidas for lv in g]
        for chave in list(self.sondas):
            if chave not in escolhidas:
                self.sondas.pop(chave)
                if chave in self.tarefas:
                    self.tarefas.pop(chave).cancel()
        self.assinantes = escolhidas
        for chave in escolhidas:
            if chave not in self.sondas:
                self.sondas[chave] = self.criar_sonda(*chave)
            if self.autonomo and chave not in self.tarefas:
                self.tarefas[chave] = asyncio.get_running_loop().create_task(self._laco(chave))
        vivas = {lv.id for g in grupos.values() for lv in g}
        for live_id in list(self.avaliadores):
            if live_id not in vivas:
                self.avaliadores.pop(live_id, None)
                self.ultima_amostra.pop(live_id, None)
        try:
            db.drop_inactive(self.conn, sorted(vivas))
            for live in excedentes:
                self._limite(live, t)
        except sqlite3.Error as exc:
            self._falha_db(exc)

    def criar_sonda(self, platform: str, ref: str) -> Sonda:
        assert self._client is not None and self._resolver is not None
        return Sonda(platform, ref, self._client, self._resolver, self.now, self._dormir)

    def _limite(self, live: db.LiveRow, t: int) -> None:
        assert self.conn is not None
        av = self.avaliadores.setdefault(live.id, Avaliador())
        obs = Observacao(t=float(t), dados=False, motivo=f"limite de {self.config.max_probes} sondas simultâneas")
        self._gravar(live, av, obs, t)

    # ------------------------------------------------------------------ laço de cada sonda
    async def _laco(self, chave: Chave) -> None:
        sonda = self.sondas[chave]
        while True:
            try:
                obs = await sonda.passo()
                self.aplicar(chave, obs)
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # noqa: BLE001 - uma sonda com defeito não derruba as outras (e a mensagem pode ter URL)
                log.warning("sonda %s falhou (%s)", chave[0], type(exc).__name__)
                sonda.proximo_em = self.now() + 5
            await self._dormir(max(0.2, sonda.proximo_em - self.now()))

    # ------------------------------------------------------------------ avaliação e gravação
    def aplicar(self, chave: Chave, obs: Observacao) -> None:
        """Avalia a observação para cada live que usa esta sonda (limiares do conjunto) e grava estado, amostra e evento."""
        assert self.conn is not None
        t = int(obs.t)
        try:
            self.conn.execute("BEGIN IMMEDIATE")
            try:
                for live in self.assinantes.get(chave, []):
                    av = self.avaliadores.setdefault(live.id, Avaliador())
                    self._gravar(live, av, obs, t)
            except BaseException:
                self.conn.execute("ROLLBACK")
                raise
            self.conn.execute("COMMIT")
            self.falhas_db = 0
            self.ultimo_ok = t
        except sqlite3.Error as exc:
            self._falha_db(exc)

    def _gravar(self, live: db.LiveRow, av: Avaliador, obs: Observacao, t: int) -> None:
        assert self.conn is not None
        transicao = av.atualizar(obs, self.limiares.get(live.set_id, Limiares()))
        estado = av.estado or "sem_dados"
        medido = obs if obs.dados else None
        db.write_live(self.conn, live.id, estado, av.detalhe, medido, t)
        if transicao is not None:
            db.write_event(self.conn, live.id, transicao.ts, transicao.para, transicao.detalhe)
            log.info("live %d: %s", live.id, transicao.para)
        anterior = self.ultima_amostra.get(live.id)
        if anterior is None or obs.t - anterior >= SAMPLE_SECONDS - 0.5:
            db.write_sample(self.conn, live.id, t, estado, medido)
            self.ultima_amostra[live.id] = obs.t

    def _falha_db(self, exc: sqlite3.Error) -> None:
        self.falhas_db += 1
        log.error("banco indisponível (%s)", type(exc).__name__)  # só o tipo: a mensagem do SQLite não leva dados de live

    # ------------------------------------------------------------------ batimento e limpeza
    def batimento(self) -> None:
        assert self.conn is not None
        t = int(self.now())
        estado = "ok" if self.falhas_db == 0 else "error"
        try:
            db.write_status(
                self.conn,
                db.StatusRow(
                    state=estado,
                    last_heartbeat_at=t,
                    last_success_at=self.ultimo_ok or t,
                    consecutive_failures=self.falhas_db,
                    interval_seconds=int(SYNC_SECONDS) + 2,
                    next_attempt_at=None,
                    last_error_code="db_error" if self.falhas_db else None,
                    last_error_message="banco de dados indisponível" if self.falhas_db else None,
                    version=__version__,
                    mem_bytes=memoria.container_memory_bytes(),
                ),
            )
        except sqlite3.Error as exc:
            self._falha_db(exc)

    def limpar(self) -> None:
        assert self.conn is not None
        try:
            db.cleanup(self.conn, int(self.now()), self.config.retention_days)
        except sqlite3.Error as exc:
            self._falha_db(exc)

    async def _telegram(self, stop: asyncio.Event) -> None:
        """Alertas por Telegram (D62): um defeito ali nunca derruba o monitor; tenta de novo em 30 s."""
        while not stop.is_set():
            try:
                await Telegram(self.config, now=self.now).run(stop)
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # noqa: BLE001 - so o tipo vai para o log (a mensagem do httpx pode ter o token)
                log.error("telegram parou (%s); nova tentativa em 30 s", type(exc).__name__)
            with suppress(asyncio.TimeoutError):
                await asyncio.wait_for(stop.wait(), 30)

    # ------------------------------------------------------------------ laço principal
    async def run(self, stop: asyncio.Event) -> None:
        while not stop.is_set() and not db.schema_ready(self.config.db_path):
            log.info("aguardando a api aplicar o esquema do banco")
            with suppress(asyncio.TimeoutError):
                await asyncio.wait_for(stop.wait(), SCHEMA_RETRY_SECONDS)
        if stop.is_set():
            return
        self.abrir()
        log.info("worker-monitor %s iniciado (até %d sondas)", __version__, self.config.max_probes)
        proximo_bat = proximo_limpeza = 0.0
        telegram = asyncio.get_running_loop().create_task(self._telegram(stop))  # D62
        try:
            while not stop.is_set():
                agora = time.monotonic()
                self.sincronizar()
                if agora >= proximo_bat:
                    self.batimento()
                    proximo_bat = agora + HEARTBEAT_SECONDS
                if agora >= proximo_limpeza:
                    self.limpar()
                    proximo_limpeza = agora + CLEANUP_SECONDS
                with suppress(asyncio.TimeoutError):
                    await asyncio.wait_for(stop.wait(), SYNC_SECONDS)
        finally:
            telegram.cancel()
            with suppress(asyncio.CancelledError, Exception):
                await telegram
            await self.fechar()
            with suppress(Exception):
                parada = db.connect(self.config.db_path)
                try:
                    db.write_status(
                        parada,
                        db.StatusRow("stopped", int(self.now()), self.ultimo_ok, 0, int(SYNC_SECONDS) + 2, None, None, None, __version__),
                    )
                finally:
                    parada.close()
