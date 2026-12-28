"""Ciclo do worker-monitor (ARCHITECTURE.md D61, reduzido pelo D74).

A medição por plataforma (sondas HLS, yt-dlp, consenso) foi removida: o worker só avalia os aparelhos (programa do encoder,
D74). A cada ciclo lê a última leitura de cada aparelho, avalia com os limiares do conjunto (janela de confirmação) e grava
estado, amostra e transições no SQLite pela mesma thread do laço (uma conexão, com autorizador). Os alertas e comandos do
Telegram (D62) rodam numa tarefa à parte. Nenhum PIN, token ou mensagem de biblioteca vai para log ou banco.
"""

from __future__ import annotations

import asyncio
import logging
import sqlite3
import time
from collections.abc import Callable
from contextlib import suppress

from worker_monitor import __version__, db, memoria
from worker_monitor.config import SAMPLE_SECONDS, Config
from worker_monitor.encoder import AvaliadorEncoder, Historico, LimiaresEncoder, ObsEncoder, JANELA_MEDIANA_S
from worker_monitor.telegram import Telegram

log = logging.getLogger("worker_monitor")

SYNC_SECONDS = 2.0  # relê os aparelhos: uma leitura nova é avaliada em até 2 s
HEARTBEAT_SECONDS = 5.0
CLEANUP_SECONDS = 60.0
SCHEMA_RETRY_SECONDS = 5.0


class Worker:
    def __init__(self, config: Config, *, now: Callable[[], float] = time.time) -> None:
        self.config = config
        self.now = now
        self.conn: sqlite3.Connection | None = None
        self.enc_avaliadores: dict[int, AvaliadorEncoder] = {}  # um por aparelho
        self.enc_historicos: dict[int, Historico] = {}
        self.enc_ultima_amostra: dict[int, float] = {}
        self.falhas_db = 0
        self.ultimo_ok: int | None = None

    # ------------------------------------------------------------------ abertura
    def abrir(self) -> None:
        """Conexão com o banco (já dentro do laço de eventos)."""
        self.conn = db.connect(self.config.db_path)

    async def fechar(self) -> None:
        if self.conn is not None:
            self.conn.close()
            self.conn = None

    # ------------------------------------------------------------------ aparelhos (D74)
    def avaliar_encoders(self) -> None:
        """Avalia a leitura mais nova de cada aparelho (a cada ciclo) e grava estado, amostra (15 s) e transições."""
        assert self.conn is not None
        t = int(self.now())
        try:
            aparelhos = db.read_encoders(self.conn)
            limites = db.read_limiares_encoder(self.conn)
            self.conn.execute("BEGIN IMMEDIATE")
            try:
                for r in aparelhos:
                    self._avaliar_encoder(r, LimiaresEncoder.da_linha(limites.get(r.set_id)), t)
                vivos = {r.id for r in aparelhos}
                for i in [i for i in self.enc_avaliadores if i not in vivos]:
                    self.enc_avaliadores.pop(i)
                    self.enc_historicos.pop(i, None)
                    self.enc_ultima_amostra.pop(i, None)
            except BaseException:
                self.conn.execute("ROLLBACK")
                raise
            self.conn.execute("COMMIT")
            self.falhas_db = 0
            self.ultimo_ok = t
        except sqlite3.Error as exc:
            self._falha_db(exc)

    def _avaliar_encoder(self, r: db.EncoderRow, lim: LimiaresEncoder, t: int) -> None:
        assert self.conn is not None
        av = self.enc_avaliadores.setdefault(r.id, AvaliadorEncoder())
        hist = self.enc_historicos.get(r.id)
        if hist is None:
            hist = self.enc_historicos[r.id] = Historico()
            hist.semear(db.read_bitrates_recentes(self.conn, r.id, t - int(JANELA_MEDIANA_S)))
        idade = None if r.recebida_em is None else float(t - r.recebida_em)
        obs = ObsEncoder(
            t=float(t), idade_s=idade, situacao=r.situacao, bitrate_kbps=r.bitrate_kbps, lost_pct=r.lost_pct,
            congestion_pct=r.congestion_pct, fps=r.fps, cache_pct=r.cache_pct, mediana_kbps=hist.mediana(float(t)), detalhe=r.detalhe,
        )
        transicao = av.atualizar(obs, lim)  # type: ignore[arg-type]  # (o avaliador do aparelho recebe os limiares do aparelho)
        if r.situacao == "transmitindo" and idade is not None and idade <= lim.no_signal_s:
            hist.guardar(float(t), r.ts, r.bitrate_kbps)  # depois de avaliar: a mediana nunca inclui a leitura que esta sendo julgada
        estado = av.estado or "sem_dados"
        db.write_encoder_state(self.conn, r.id, estado, av.detalhe, t)
        if transicao is not None:
            db.write_encoder_event(self.conn, r.id, transicao.ts, transicao.para, transicao.detalhe)
            log.info("aparelho %d: %s", r.id, transicao.para)
        anterior = self.enc_ultima_amostra.get(r.id)
        if anterior is None or t - anterior >= SAMPLE_SECONDS - 0.5:
            fresca = r if idade is not None and idade <= lim.no_signal_s else None
            db.write_encoder_sample(self.conn, r.id, t, estado, fresca)
            self.enc_ultima_amostra[r.id] = float(t)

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
        log.info("worker-monitor %s iniciado", __version__)
        proximo_bat = proximo_limpeza = 0.0
        telegram = asyncio.get_running_loop().create_task(self._telegram(stop))  # D62
        try:
            while not stop.is_set():
                agora = time.monotonic()
                self.avaliar_encoders()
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
