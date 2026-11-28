"""Resolução da playlist HLS de cada plataforma (D61): do canal/vídeo até a URL da media playlist de maior qualidade.

As URLs devolvidas são assinadas: nunca vão para log, banco ou mensagem de erro. Só o `Fluxo` em memória as guarda.
"""

from __future__ import annotations

import asyncio
import json
import random
import re
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlencode

import httpx

from worker_monitor.hls import Variante, melhor_variante, parse_master

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/131.0.0.0 Safari/537.36"
)
TWITCH_GQL_URL = "https://gql.twitch.tv/gql"
TWITCH_CLIENT_ID = "kimne78kx3ncx6brgo4mv6wki5h1ko"  # público: o mesmo que o site da Twitch usa no GQL
TWITCH_USHER = "https://usher.ttvnw.net/api/channel/hls/{login}.m3u8"
KICK_API = "https://kick.com/api/v2/channels/{slug}"
TWITCH_QUERY = (
    "query PlaybackAccessToken_Template($login: String!, $isLive: Boolean!, $vodID: ID!, $isVod: Boolean!, $playerType: String!) {"
    ' streamPlaybackAccessToken(channelName: $login, params: {platform: "web", playerBackend: "mediaplayer", playerType: $playerType})'
    " @include(if: $isLive) { value signature __typename }"
    ' videoPlaybackAccessToken(id: $vodID, params: {platform: "web", playerBackend: "mediaplayer", playerType: $playerType})'
    " @include(if: $isVod) { value signature __typename } }"
)
MAX_IDADE_FLUXO = 20 * 60  # Twitch e Kick: sem campo de validade, resolve de novo a cada 20 min
RENOVAR_ANTES = 300  # YouTube: resolve de novo 5 min antes do `expire` da URL

_LOGIN_RE = re.compile(r"^[a-z0-9_-]{1,100}$")
_VIDEO_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")
_HANDLE_RE = re.compile(r"^@[A-Za-z0-9._-]{1,100}$")
_CANAL_RE = re.compile(r"^UC[0-9A-Za-z_-]{22}$")
_EXPIRE_RE = re.compile(r"[/?&]expire[/=](\d{9,11})")
_FORA_DO_AR_RE = re.compile(r"not currently live|will begin in|is offline|has ended|no longer live|not live", re.I)


class ResolucaoErro(Exception):
    """Falha ao resolver a playlist. ``offline`` = a plataforma diz que a live não está no ar (vira sem sinal, não sem dados)."""

    def __init__(self, motivo: str, offline: bool = False) -> None:
        super().__init__(motivo)
        self.motivo = motivo
        self.offline = offline


@dataclass(frozen=True)
class Fluxo:
    media_url: str
    nominal_kbps: int | None
    res: str | None
    fps: float | None
    resolvido_em: float
    expira_em: float | None  # epoch; None = vale por `MAX_IDADE_FLUXO`

    def vencido(self, agora: float) -> bool:
        """Já passou da validade (o fluxo não serve mais, mesmo que a renovação adiantada tenha falhado)."""
        limite = self.expira_em if self.expira_em is not None else self.resolvido_em + MAX_IDADE_FLUXO
        return agora >= limite

    def renovar(self, agora: float) -> bool:
        """Hora de tentar resolver de novo (a URL antiga continua em uso até vencer)."""
        if self.expira_em is not None:
            return agora >= self.expira_em - RENOVAR_ANTES
        return agora >= self.resolvido_em + MAX_IDADE_FLUXO - RENOVAR_ANTES


def expira_da_url(url: str) -> float | None:
    achado = _EXPIRE_RE.search(url)
    return float(achado.group(1)) if achado else None


def _res_texto(largura: Any, altura: Any) -> str | None:
    if isinstance(largura, int) and isinstance(altura, int) and largura > 0 and altura > 0:
        return f"{largura}x{altura}"
    if isinstance(altura, int) and altura > 0:
        return f"{altura}p"
    return None


# ---------------------------------------------------------------------------- YouTube


def link_por_canal(platform: str, ref: str) -> bool:
    """O link do conjunto é POR CANAL (a live ativa do canal) e não de uma live específica? Twitch e Kick: sempre;
    YouTube: @handle ou id de canal UC...; id de vídeo (11 caracteres) é a live exata (D59). Decisão única (D65)."""
    if platform in ("twitch", "kick"):
        return True
    if platform == "youtube":
        return not _VIDEO_RE.match(ref) and bool(_HANDLE_RE.match(ref) or _CANAL_RE.match(ref))
    return False


def url_youtube(ref: str) -> str:
    if _VIDEO_RE.match(ref):
        return f"https://www.youtube.com/watch?v={ref}"
    if _HANDLE_RE.match(ref):
        return f"https://www.youtube.com/{ref}/live"
    if _CANAL_RE.match(ref):
        return f"https://www.youtube.com/channel/{ref}/live"
    raise ResolucaoErro("referência do YouTube inválida")


def extrair_yt_dlp(url: str, local_address: str | None) -> dict[str, Any]:
    """Chamada BLOQUEANTE ao yt-dlp (rodar em thread). Só os clientes android/ios/tv trazem o HLS aberto; a página web não."""
    from yt_dlp import YoutubeDL  # import tardio: os testes e as demais plataformas não precisam dele

    opcoes: dict[str, Any] = {
        "quiet": True,
        "no_warnings": True,
        "noprogress": True,
        "cachedir": False,
        "socket_timeout": 15,
        "extractor_args": {"youtube": {"player_client": ["android", "ios", "tv"]}},
    }
    if local_address:
        opcoes["source_address"] = local_address
    with YoutubeDL(opcoes) as ydl:
        return ydl.extract_info(url, download=False)  # type: ignore[no-any-return]


def fluxo_youtube(info: dict[str, Any], agora: float) -> Fluxo:
    formatos = [
        f for f in (info.get("formats") or [])
        if "m3u8" in str(f.get("protocol", "")) and isinstance(f.get("height"), int) and f.get("url")
    ]
    if not formatos:
        raise ResolucaoErro("o YouTube não devolveu uma playlist HLS")
    melhor = max(formatos, key=lambda f: (f["height"], f.get("fps") or 0, f.get("tbr") or 0))
    tbr = melhor.get("tbr")
    fps = melhor.get("fps")
    return Fluxo(
        media_url=str(melhor["url"]),
        nominal_kbps=int(tbr) if isinstance(tbr, (int, float)) and tbr > 0 else None,
        res=_res_texto(melhor.get("width"), melhor.get("height")),
        fps=float(fps) if isinstance(fps, (int, float)) and fps > 0 else None,
        resolvido_em=agora,
        expira_em=expira_da_url(str(melhor["url"])),
    )


async def resolver_youtube(
    ref: str,
    agora: float,
    local_address: str | None = None,
    extrair: Callable[[str, str | None], dict[str, Any]] = extrair_yt_dlp,
) -> Fluxo:
    url = url_youtube(ref)
    try:
        info = await asyncio.to_thread(extrair, url, local_address)
    except ResolucaoErro:
        raise
    except Exception as exc:  # noqa: BLE001 - qualquer falha do yt-dlp vira "sem dados" (a mensagem pode trazer a URL: não é repassada)
        texto = str(exc)
        if _FORA_DO_AR_RE.search(texto):
            raise ResolucaoErro("o YouTube informa que a live não está no ar", offline=True) from None
        raise ResolucaoErro(f"falha do yt-dlp ({type(exc).__name__})") from None
    if not isinstance(info, dict) or info.get("is_live") is False:
        raise ResolucaoErro("o YouTube informa que a live não está no ar", offline=True)
    return fluxo_youtube(info, agora)


# ---------------------------------------------------------------------------- Twitch e Kick


def _fluxo_de_master(texto: str, base: str, agora: float) -> Fluxo:
    melhor: Variante | None = melhor_variante(parse_master(texto, base))
    if melhor is None:
        raise ResolucaoErro("playlist mestra sem variantes")
    return Fluxo(
        media_url=melhor.url,
        nominal_kbps=round(melhor.bandwidth / 1000) if melhor.bandwidth else None,
        res=melhor.res,
        fps=melhor.fps,
        resolvido_em=agora,
        expira_em=None,
    )


async def resolver_twitch(client: httpx.AsyncClient, ref: str, agora: float) -> Fluxo:
    login = ref.lower()
    if not _LOGIN_RE.match(login):
        raise ResolucaoErro("login da Twitch inválido")
    corpo = {
        "operationName": "PlaybackAccessToken_Template",
        "query": TWITCH_QUERY,
        "variables": {"isLive": True, "login": login, "isVod": False, "vodID": "", "playerType": "site"},
    }
    try:
        resposta = await client.post(TWITCH_GQL_URL, headers={"Client-ID": TWITCH_CLIENT_ID}, json=corpo)
        if resposta.status_code != 200:
            raise ResolucaoErro(f"GQL da Twitch respondeu HTTP {resposta.status_code}")
        token = json.loads(resposta.content)["data"]["streamPlaybackAccessToken"]
    except httpx.HTTPError:
        raise ResolucaoErro("falha de rede ao falar com a Twitch") from None
    except (ValueError, KeyError, TypeError):
        raise ResolucaoErro("resposta inesperada da Twitch") from None
    if not token:
        raise ResolucaoErro("a Twitch informa que o canal não está no ar", offline=True)
    consulta = urlencode(
        {
            "sig": token["signature"],
            "token": token["value"],
            "allow_source": "true",
            "allow_audio_only": "true",
            "player": "twitchweb",
            "playlist_include_framerate": "true",
            "type": "any",
            "p": random.randint(100000, 999999),
        }
    )
    url = f"{TWITCH_USHER.format(login=login)}?{consulta}"
    try:
        master = await client.get(url)
    except httpx.HTTPError:
        raise ResolucaoErro("falha de rede ao falar com a Twitch") from None
    if master.status_code == 404:
        raise ResolucaoErro("a Twitch informa que o canal não está no ar", offline=True)
    if master.status_code in (401, 403):
        raise ResolucaoErro("a Twitch pede login para este canal (conteúdo restrito, por exemplo por idade)")
    if master.status_code != 200:
        raise ResolucaoErro(f"usher da Twitch respondeu HTTP {master.status_code}")
    return _fluxo_de_master(master.text, url, agora)


async def resolver_kick(client: httpx.AsyncClient, ref: str, agora: float) -> Fluxo:
    slug = ref.lower()
    if not _LOGIN_RE.match(slug):
        raise ResolucaoErro("slug do Kick inválido")
    try:
        resposta = await client.get(KICK_API.format(slug=slug), headers={"Accept": "application/json"})
        if resposta.status_code == 404:
            raise ResolucaoErro("canal do Kick não encontrado", offline=True)
        if resposta.status_code != 200:
            raise ResolucaoErro(f"API do Kick respondeu HTTP {resposta.status_code}")
        dados = json.loads(resposta.content)
        ao_vivo = dados.get("livestream")
        playback = dados.get("playback_url")
    except httpx.HTTPError:
        raise ResolucaoErro("falha de rede ao falar com o Kick") from None
    except (ValueError, AttributeError):
        raise ResolucaoErro("resposta inesperada do Kick") from None
    if not ao_vivo or not isinstance(playback, str) or not playback.startswith("https://"):
        raise ResolucaoErro("o Kick informa que o canal não está no ar", offline=True)
    try:
        master = await client.get(playback)
    except httpx.HTTPError:
        raise ResolucaoErro("falha de rede ao falar com o Kick") from None
    if master.status_code != 200:
        raise ResolucaoErro(f"playlist do Kick respondeu HTTP {master.status_code}")
    return _fluxo_de_master(master.text, playback, agora)


class Resolvedor:
    """Escolhe a fonte pela plataforma. ``extrair`` e o relógio são injetáveis (testes)."""

    def __init__(
        self,
        client: httpx.AsyncClient,
        local_address: str | None = None,
        extrair: Callable[[str, str | None], dict[str, Any]] = extrair_yt_dlp,
        agora: Callable[[], float] = time.time,
        limite_yt: int = 2,
    ) -> None:
        self._client = client
        self._local = local_address
        self._extrair = extrair
        self._agora = agora
        self._yt = asyncio.Semaphore(limite_yt)  # poucas resoluções do yt-dlp ao mesmo tempo (cada uma é pesada)

    async def __call__(self, platform: str, ref: str) -> Fluxo:
        agora = self._agora()
        if platform == "youtube":
            async with self._yt:
                return await resolver_youtube(ref, self._agora(), self._local, self._extrair)
        if platform == "twitch":
            return await resolver_twitch(self._client, ref, agora)
        if platform == "kick":
            return await resolver_kick(self._client, ref, agora)
        raise ResolucaoErro("plataforma desconhecida")
