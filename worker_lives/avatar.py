"""Foto (avatar) do canal de cada live (D68): busca, valida e devolve uma copia pequena.

O navegador de quem abre o painel NUNCA fala com as plataformas: quem busca a foto e este worker (o que já fala com
elas), guarda no banco e a api serve do próprio LiveStats. Por isso a busca é fechada:

* a imagem só vem de CDNs da lista abaixo, por HTTPS, sem credenciais e sem porta diferente da 443;
* redirecionamento é seguido na mão, no máximo 3 saltos, e CADA salto precisa cair na lista (anti-SSRF);
* 10 s de limite, no máximo 64 KiB, `Content-Type` image/jpeg|png|webp e bytes mágicos conferidos com o tipo declarado.

Nenhuma exceção, corpo ou URL entra em log: cada falha vira `AvatarErro` com mensagem fixa. A falha NUNCA derruba
a leitura das lives (o worker chama isto numa thread à parte) e nunca apaga a foto anterior.
"""

from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass
from typing import Any
from urllib.parse import urljoin, urlsplit

import httpx

from worker_lives import leitores
from worker_lives.leitores import LeituraErro, NavegadorKick, _achar, _extrair_json

AVATAR_TIMEOUT = 10.0
AVATAR_MAX_BYTES = 64 * 1024
AVATAR_MAX_SALTOS = 3
RENOVAR_SEGUNDOS = 24 * 3600  # uma busca por canal por dia (a URL da foto pode mudar; a busca pega a nova)
REPETIR_SEGUNDOS = 3600  # depois de uma falha, tenta de novo em 1 h (a foto anterior continua valendo)
AVATAR_PIXELS = 88  # YouTube: o URL aceita `=s88`; o círculo do painel tem ~30 px (2x)

# Hosts de CDN aceitos (comparação exata ou por sufixo de domínio): Twitch, Kick e YouTube.
HOSTS_EXATOS = frozenset({"static-cdn.jtvnw.net", "yt3.ggpht.com", "yt3.googleusercontent.com", "kick.com"})
SUFIXOS = (".kick.com",)
TIPOS = {"image/jpeg": b"\xff\xd8\xff", "image/png": b"\x89PNG\r\n\x1a\n", "image/webp": b"RIFF"}

TWITCH_AVATAR_QUERY = "query($login:String!){user(login:$login){profileImageURL(width: 70)}}"
_OG_IMAGE_RE = re.compile(r"<meta\s[^>]*?property=[\"']og:image[\"'][^>]*?content=[\"']([^\"']+)[\"']", re.IGNORECASE)
_OG_IMAGE_INV_RE = re.compile(r"<meta\s[^>]*?content=[\"']([^\"']+)[\"'][^>]*?property=[\"']og:image[\"']", re.IGNORECASE)
_TAMANHO_RE = re.compile(r"=s\d+")


class AvatarErro(Exception):
    """Falha ao buscar a foto. Mensagem fixa e curta; nada do site entra nela."""


@dataclass(frozen=True)
class Foto:
    mime: str
    dados: bytes

    @property
    def sha256(self) -> str:
        return hashlib.sha256(self.dados).hexdigest()


def url_permitida(url: str) -> bool:
    """HTTPS, host da lista, sem credenciais e sem porta fora da 443."""
    try:
        partes = urlsplit(url)
        host = (partes.hostname or "").lower()
        porta = partes.port
    except ValueError:
        return False
    if partes.scheme != "https" or partes.username or partes.password or porta not in (None, 443):
        return False
    return host in HOSTS_EXATOS or any(host.endswith(sufixo) for sufixo in SUFIXOS)


def _tipo_pelos_bytes(dados: bytes) -> str | None:
    if dados.startswith(TIPOS["image/jpeg"]):
        return "image/jpeg"
    if dados.startswith(TIPOS["image/png"]):
        return "image/png"
    if dados[:4] == TIPOS["image/webp"] and dados[8:12] == b"WEBP":
        return "image/webp"
    return None


def baixar(client: httpx.Client, url: str) -> Foto:
    """Baixa a imagem com todas as travas; levanta `AvatarErro` se qualquer uma falhar."""
    atual = url
    for _ in range(AVATAR_MAX_SALTOS + 1):
        if not url_permitida(atual):
            raise AvatarErro("Endereço da foto fora da lista permitida")
        try:
            with client.stream(
                "GET", atual, headers={"Accept": "image/webp,image/png,image/jpeg,*/*;q=0.5"},
                follow_redirects=False, timeout=AVATAR_TIMEOUT,
            ) as resposta:
                if resposta.status_code in (301, 302, 303, 307, 308):
                    destino = resposta.headers.get("location", "")
                    if not destino:
                        raise AvatarErro("Redirecionamento sem destino")
                    atual = urljoin(atual, destino)
                    continue
                if resposta.status_code != 200:
                    raise AvatarErro("A foto não pôde ser baixada")
                declarado = resposta.headers.get("content-type", "").split(";")[0].strip().lower()
                if declarado not in TIPOS:
                    raise AvatarErro("Tipo de imagem não aceito")
                tamanho = resposta.headers.get("content-length", "")
                if tamanho.isdigit() and int(tamanho) > AVATAR_MAX_BYTES:
                    raise AvatarErro("Foto grande demais")
                dados = bytearray()
                for pedaco in resposta.iter_bytes():
                    dados += pedaco
                    if len(dados) > AVATAR_MAX_BYTES:
                        raise AvatarErro("Foto grande demais")
        except httpx.HTTPError:
            raise AvatarErro("Falha de rede ao baixar a foto") from None
        dados_b = bytes(dados)
        if not dados_b or _tipo_pelos_bytes(dados_b) != declarado:
            raise AvatarErro("Os bytes não são do tipo de imagem declarado")
        return Foto(declarado, dados_b)
    raise AvatarErro("Redirecionamentos demais")


# ---------------------------------------------------------------------------- onde está a URL da foto, por plataforma


def _redimensionar(url: str) -> str:
    """YouTube: troca o `=s900…` do URL por `=s88…` (a foto pequena basta e cabe nos 64 KiB)."""
    return _TAMANHO_RE.sub(f"=s{AVATAR_PIXELS}", url, count=1)


def url_twitch(payload: Any) -> str | None:
    dados = payload.get("data") if isinstance(payload, dict) else None
    usuario = dados.get("user") if isinstance(dados, dict) else None
    url = usuario.get("profileImageURL") if isinstance(usuario, dict) else None
    return url if isinstance(url, str) and url else None


def url_kick(payload: Any) -> str | None:
    usuario = payload.get("user") if isinstance(payload, dict) else None
    url = usuario.get("profile_pic") if isinstance(usuario, dict) else None
    return url if isinstance(url, str) and url else None


def url_youtube_canal(html: str) -> str | None:
    """Foto na página do canal: `og:image`; reserva, o avatar de `ytInitialData`."""
    for padrao in (_OG_IMAGE_RE, _OG_IMAGE_INV_RE):
        achado = padrao.search(html)
        if achado:
            return _redimensionar(achado.group(1).replace("&amp;", "&"))
    dados = _extrair_json(html, "ytInitialData")
    for avatar in _achar(dados, "avatar"):
        fontes = avatar.get("thumbnails") if isinstance(avatar, dict) else None
        if not isinstance(fontes, list):
            for imagem in _achar(avatar, "image"):
                fontes = imagem.get("sources") if isinstance(imagem, dict) else None
                if isinstance(fontes, list):
                    break
        if isinstance(fontes, list):
            for fonte in reversed(fontes):
                url = fonte.get("url") if isinstance(fonte, dict) else None
                if isinstance(url, str) and url:
                    return _redimensionar(url)
    return None


def id_do_canal_do_video(html: str) -> str | None:
    """`videoDetails.channelId` da página de um vídeo (o que o worker já lê)."""
    player = _extrair_json(html, "ytInitialPlayerResponse")
    detalhes = player.get("videoDetails") if isinstance(player, dict) else None
    canal = detalhes.get("channelId") if isinstance(detalhes, dict) else None
    return canal if isinstance(canal, str) and leitores._CHANNEL_ID_RE.match(canal) else None


# ---------------------------------------------------------------------------- busca por plataforma


def _get(client: httpx.Client, url: str, **kwargs: Any) -> httpx.Response:
    try:
        resposta = leitores._requisitar(client, "GET", url, timeout=AVATAR_TIMEOUT, **kwargs)
        # O YouTube redireciona alguns handles (ex.: /@Gaules -> /gaules, HTTP 303). Segue no máximo 2 vezes e SÓ
        # dentro de https://www.youtube.com (nunca para outro host).
        for _ in range(2):
            destino = resposta.headers.get("location", "") if resposta.status_code in (301, 302, 303, 307, 308) else ""
            if not destino:
                break
            destino = urljoin(url, destino)
            if not destino.startswith(leitores.YOUTUBE_BASE + "/"):
                raise AvatarErro("O canal não respondeu")
            url = destino
            resposta = leitores._requisitar(client, "GET", url, timeout=AVATAR_TIMEOUT, **kwargs)
    except LeituraErro:
        raise AvatarErro("Falha de rede ao consultar o canal") from None
    if resposta.status_code != 200:
        raise AvatarErro("O canal não respondeu")
    return resposta


def url_da_foto(client: httpx.Client, platform: str, ref: str, kick: NavegadorKick | None = None) -> str:
    """Pergunta à plataforma (a mesma consulta pública que a leitura das lives usa) qual é a URL da foto do canal."""
    if platform == "twitch":
        login = ref.lower()
        if not leitores._LOGIN_RE.match(login):
            raise AvatarErro("Login da Twitch inválido")
        try:
            resposta = leitores._requisitar(
                client, "POST", leitores.TWITCH_GQL_URL, timeout=AVATAR_TIMEOUT,
                headers={"Client-ID": leitores.TWITCH_CLIENT_ID, "Accept": "application/json"},
                json={"query": TWITCH_AVATAR_QUERY, "variables": {"login": login}},
            )
            if resposta.status_code != 200:
                raise AvatarErro("A Twitch não respondeu")
            url = url_twitch(resposta.json())
        except (LeituraErro, ValueError):
            raise AvatarErro("Falha ao consultar a Twitch") from None
    elif platform == "kick":
        slug = ref.lower()
        if not leitores._LOGIN_RE.match(slug):
            raise AvatarErro("Canal do Kick inválido")
        try:
            resposta = leitores._requisitar(
                client, "GET", f"{leitores.KICK_API}/{slug}", timeout=AVATAR_TIMEOUT, headers={"Accept": "application/json"}
            )
            if leitores._bloqueio_kick(resposta):
                if kick is None:
                    raise AvatarErro("O Kick bloqueou a consulta")
                payload = kick.buscar_json(slug)
            elif resposta.status_code != 200:
                raise AvatarErro("O Kick não respondeu")
            else:
                payload = resposta.json()
        except (LeituraErro, ValueError):
            raise AvatarErro("Falha ao consultar o Kick") from None
        url = url_kick(payload)
    elif platform == "youtube":
        url = _url_youtube(client, ref)
    else:
        raise AvatarErro("Plataforma desconhecida")
    if not url:
        raise AvatarErro("A plataforma não informou a foto do canal")
    return url


def _url_youtube(client: httpx.Client, ref: str) -> str | None:
    base = leitores.YOUTUBE_BASE
    if leitores._CHANNEL_ID_RE.match(ref):
        pagina = f"{base}/channel/{ref}"
    elif leitores._HANDLE_RE.match(ref):
        pagina = f"{base}/{ref}"
    elif leitores._VIDEO_ID_RE.match(ref):  # vídeo: descobre o canal pelo channelId da própria página
        canal = id_do_canal_do_video(_get(client, f"{base}/watch?v={ref}").text)
        if canal is None:
            raise AvatarErro("Não foi possível descobrir o canal do vídeo")
        pagina = f"{base}/channel/{canal}"
    else:
        raise AvatarErro("Referência do YouTube inválida")
    return url_youtube_canal(_get(client, pagina).text)


def buscar(client: httpx.Client, platform: str, ref: str, kick: NavegadorKick | None = None) -> Foto:
    """Foto do canal da live: descobre a URL na plataforma e baixa com as travas. Levanta `AvatarErro`."""
    return baixar(client, url_da_foto(client, platform, ref, kick))
