"""Sonda de UMA live (D61): lê a media playlist a cada ~4 s, baixa 1 segmento a cada ~15 s e mede, sem decodificar vídeo.

Uma sonda por (plataforma, referência) distinta; a mesma live em vários conjuntos é medida uma vez só. A sonda guarda o estado
da medição e devolve uma `Observacao` por passo; quem avalia o estado e grava no banco é o `Worker`.
"""

from __future__ import annotations

import asyncio
import statistics
from collections import deque
from collections.abc import Awaitable, Callable

import httpx

from worker_monitor.avaliador import Observacao
from worker_monitor.config import POLL_SECONDS, SEGMENT_SECONDS
from worker_monitor.fontes import Fluxo, ResolucaoErro, link_por_canal
from worker_monitor.hls import Playlist, PlaylistInvalida, Segmento, latencia, parse_media

TENTATIVAS_SEGMENTO = 2  # um segmento vazio/incompleto é descartado e tentado de novo (1 s depois)
TAMANHO_MINIMO = 1024  # abaixo disso (bytes) não é um trecho de vídeo: descartado
JANELA_SUAVIZADA = 4  # média móvel dos últimos 4 trechos
JANELA_MEDIANA = 20  # ~5 min de trechos de 15 s
STATUS_EXPIRADOS = (401, 403, 404, 410)  # a URL assinada não vale mais: resolve de novo
PARADO_REVERIFICAR_S = 12.0  # playlist sem andar (ou encerrada): o canal pode ter começado OUTRA live, então olha de novo
REVERIFICAR_A_CADA_S = 15.0  # no máximo uma nova resolução forçada a cada 15 s por live

Resolver = Callable[[str, str], Awaitable[Fluxo]]


class SegmentoInvalido(Exception):
    """Segmento vazio, incompleto ou com HTTP de erro (descartado: nunca entra na média)."""


def segmento_completo(corpo: bytes, content_length: str | None) -> bool:
    """Descarta o que não é um segmento inteiro: vazio, pequeno demais, menor que o Content-Length ou MPEG-TS cortado."""
    if len(corpo) < TAMANHO_MINIMO:
        return False
    if content_length and content_length.isdigit() and int(content_length) != len(corpo):
        return False
    if corpo[:1] == b"\x47" and len(corpo) % 188 != 0:  # MPEG-TS: pacotes de 188 bytes
        return False
    return True


class Sonda:
    def __init__(
        self,
        platform: str,
        ref: str,
        client: httpx.AsyncClient,
        resolver: Resolver,
        agora: Callable[[], float],
        dormir: Callable[[float], Awaitable[None]] = asyncio.sleep,
    ) -> None:
        self.platform = platform
        self.ref = ref
        self._client = client
        self._resolver = resolver
        self._agora = agora
        self._dormir = dormir
        self.fluxo: Fluxo | None = None
        self.proximo_em = 0.0  # instante (relógio da sonda) do próximo passo
        self._seq: int | None = None
        self._ultimo_avanco: float | None = None  # última vez que a media-sequence andou (ou o início da medição)
        self._ultimo_seg_t: float | None = None
        self._ultimo_seg_url: str | None = None
        self._brutos: deque[float] = deque(maxlen=JANELA_MEDIANA)
        self._falhas_seg = 0
        self._fim = False
        self._latencia: float | None = None
        self._tem_sinal = False  # já houve playlist válida: daí em diante "fora do ar" vira sem sinal
        self.falhas_resolucao = 0
        self._nao_resolver_antes = 0.0
        self._ultima_resolucao = 0.0
        self._motivo = ""
        self._renovada = False  # D65: a resolução deste passo trouxe uma live nova depois de a anterior acabar

    # ----------------------------------------------------------------- um passo
    async def passo(self) -> Observacao:
        t = self._agora()
        self._renovada = False
        await self._garantir_fluxo(t)
        if self.fluxo is None:
            self.proximo_em = max(self._nao_resolver_antes, t + POLL_SECONDS)
            return self._sem_dados(t)
        fluxo = self.fluxo
        playlist = await self._ler_playlist(t)
        medida_nova = False
        if playlist is not None and playlist.segs:
            medida_nova = await self._medir_segmento(t, playlist)
        self.proximo_em = t + self._intervalo(playlist)
        return self._observacao(t, medida_nova, fluxo)

    async def _garantir_fluxo(self, t: float) -> None:
        fluxo = self.fluxo
        reverificar = self._deve_reverificar(t)
        if fluxo is not None and not fluxo.renovar(t) and not reverificar:
            return  # a URL vale e ainda não está perto do vencimento
        if t < self._nao_resolver_antes:
            return  # a última tentativa falhou há pouco: segue com a URL antiga (se ainda vale), sem martelar a plataforma
        fim_anterior = self._fim
        self._ultima_resolucao = t
        try:
            novo = await self._resolver(self.platform, self.ref)
        except ResolucaoErro as exc:
            self._resolucao_falhou(t, exc.motivo, exc.offline)
            return
        except Exception:  # noqa: BLE001 - nunca derruba o laço; a mensagem pode ter URL
            self._resolucao_falhou(t, "falha inesperada ao resolver a playlist", False)
            return
        self.fluxo = novo
        self.falhas_resolucao = 0
        self._nao_resolver_antes = 0.0
        self._motivo = ""
        self._fim = False
        if fim_anterior:  # a live anterior tinha acabado: o que vier agora é outra live, sem misturar as medidas
            self._brutos.clear()
            self._seq = None
            self._ultimo_seg_url = None
            self._ultimo_seg_t = None
            self._falhas_seg = 0
            self._ultimo_avanco = t
            self._renovada = link_por_canal(self.platform, self.ref)
        if self._ultimo_avanco is None:
            self._ultimo_avanco = t

    def _deve_reverificar(self, t: float) -> bool:
        """Playlist encerrada ou parada há alguns segundos: o canal pode ter começado outra live (URL nova). Limitado
        a uma tentativa a cada 15 s; o backoff de falhas de resolução continua valendo."""
        if t - self._ultima_resolucao < REVERIFICAR_A_CADA_S:
            return False
        if self._fim:
            return True
        return self._ultimo_avanco is not None and t - self._ultimo_avanco > PARADO_REVERIFICAR_S

    def _resolucao_falhou(self, t: float, motivo: str, offline: bool) -> None:
        self.falhas_resolucao += 1
        self._motivo = motivo
        self._nao_resolver_antes = t + min(POLL_SECONDS * 2 ** min(self.falhas_resolucao, 4), 60.0)  # backoff: 8, 16, 32, 60 s
        if offline and self._tem_sinal:
            self._fim = True
        if self.fluxo is not None and self.fluxo.vencido(t):
            self.fluxo = None

    async def _ler_playlist(self, t: float) -> Playlist | None:
        assert self.fluxo is not None
        try:
            resposta = await self._client.get(self.fluxo.media_url)
        except httpx.HTTPError:
            return None  # rede: a media-sequence para de avançar e o tempo parado decide
        if resposta.status_code in STATUS_EXPIRADOS:
            self.fluxo = None  # a URL assinada não vale mais: resolve de novo no próximo passo
            return None
        if resposta.status_code != 200:
            return None
        try:
            playlist = parse_media(resposta.text, self.fluxo.media_url)
        except PlaylistInvalida:
            return None
        if not playlist.segs:
            return playlist
        self._tem_sinal = True
        if self._ultimo_avanco is None:
            self._ultimo_avanco = t
        if playlist.seq is not None and playlist.seq + len(playlist.segs) != self._seq:
            # O avanço é a PONTA da playlist (sequência + segmentos): a Twitch às vezes faz a janela CRESCER com a
            # MEDIA-SEQUENCE parada por 10 s ou mais, e isso é sinal normal (olhar só a sequência dava "sem sinal" falso).
            self._seq = playlist.seq + len(playlist.segs)
            self._ultimo_avanco = t
        elif playlist.seq is None:  # sem MEDIA-SEQUENCE: o último segmento novo faz o papel
            ultimo = playlist.segs[-1].url
            if ultimo != self._ultimo_seg_url:
                self._ultimo_avanco = t
        self._fim = playlist.fim
        self._latencia = latencia(playlist, t)
        return playlist

    async def _medir_segmento(self, t: float, playlist: Playlist) -> bool:
        if self._ultimo_seg_t is not None and t - self._ultimo_seg_t < SEGMENT_SECONDS:
            return False
        segmento = playlist.segs[-2] if len(playlist.segs) >= 2 else playlist.segs[-1]
        if segmento.url == self._ultimo_seg_url:
            return False
        self._ultimo_seg_t = t
        for tentativa in range(TENTATIVAS_SEGMENTO):
            try:
                kbps = await self._baixar(segmento)
            except SegmentoInvalido:
                if tentativa + 1 < TENTATIVAS_SEGMENTO:
                    await self._dormir(1.0)
                continue
            self._falhas_seg = 0
            self._ultimo_seg_url = segmento.url
            self._brutos.append(kbps)
            return True
        self._falhas_seg += 1
        self._ultimo_seg_t = t - SEGMENT_SECONDS + POLL_SECONDS  # tenta de novo no próximo ciclo, não em 15 s
        return False

    async def _baixar(self, segmento: Segmento) -> float:
        try:
            resposta = await self._client.get(segmento.url)
        except httpx.HTTPError:
            raise SegmentoInvalido from None
        if resposta.status_code != 200 or segmento.dur <= 0:
            raise SegmentoInvalido
        if not segmento_completo(resposta.content, resposta.headers.get("content-length")):
            raise SegmentoInvalido
        return len(resposta.content) * 8 / segmento.dur / 1000

    def _intervalo(self, playlist: Playlist | None) -> float:
        """Ritmo ajustado à duração do segmento: de 2 a 4 s (nunca mais de 4 s entre duas leituras da playlist)."""
        if playlist is not None and playlist.segs:
            return min(POLL_SECONDS, max(2.0, playlist.segs[-1].dur))
        return POLL_SECONDS

    # ----------------------------------------------------------------- resultado
    def _sem_dados(self, t: float) -> Observacao:
        if self._fim:  # a plataforma disse que a live acabou depois de já termos visto sinal
            return Observacao(t=t, fim=True, motivo=self._motivo or "a live saiu do ar")
        return Observacao(t=t, dados=False, motivo=self._motivo or "não foi possível resolver a playlist")

    def _observacao(self, t: float, medida_nova: bool, fluxo: Fluxo) -> Observacao:
        brutos = list(self._brutos)
        medio = round(statistics.fmean(brutos[-JANELA_SUAVIZADA:])) if brutos else None
        mediana = round(statistics.median(brutos)) if len(brutos) >= 5 else None
        parado = t - self._ultimo_avanco if self._ultimo_avanco is not None else 0.0
        return Observacao(
            t=t,
            parado_s=max(parado, 0.0),
            fim=self._fim,
            falhas_segmento=self._falhas_seg,
            latencia_s=round(self._latencia, 2) if self._latencia is not None else None,
            bitrate_kbps=round(brutos[-1]) if brutos else None,
            bitrate_medio_kbps=medio,
            mediana_kbps=mediana,
            nominal_kbps=fluxo.nominal_kbps,
            fps=fluxo.fps,
            res=fluxo.res,
            medida_nova=medida_nova,
            renovada=self._renovada,
            motivo=self._motivo,
        )
