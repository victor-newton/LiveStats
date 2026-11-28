"""Leitura de playlists HLS (master e media) e latência, sem decodificar vídeo (D61). Funções puras."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import datetime, timezone
from urllib.parse import urljoin

_ATTR_RE = re.compile(r'([A-Z0-9-]+)=("[^"]*"|[^,]*)')


@dataclass(frozen=True)
class Variante:
    url: str
    bandwidth: int  # bit/s declarados na master
    res: str | None  # "1920x1080"
    fps: float | None


@dataclass(frozen=True)
class Segmento:
    url: str
    dur: float


@dataclass(frozen=True)
class Playlist:
    seq: int | None  # EXT-X-MEDIA-SEQUENCE
    target: float | None
    segs: list[Segmento] = field(default_factory=list)
    pdt: float | None = None  # PROGRAM-DATE-TIME do primeiro segmento (epoch s)
    fim: bool = False  # EXT-X-ENDLIST


class PlaylistInvalida(ValueError):
    pass


def atributos(linha: str) -> dict[str, str]:
    return {k: v.strip('"') for k, v in _ATTR_RE.findall(linha)}


def epoch_pdt(texto: str) -> float | None:
    try:
        momento = datetime.fromisoformat(texto.strip().replace("Z", "+00:00"))
    except ValueError:
        return None
    if momento.tzinfo is None:
        momento = momento.replace(tzinfo=timezone.utc)
    return momento.timestamp()


def parse_master(texto: str, base: str) -> list[Variante]:
    """Variantes de uma master playlist. Playlist que já é uma media playlist devolve uma variante com a própria URL."""
    if "#EXT-X-STREAM-INF" not in texto:
        return [Variante(base, 0, None, None)] if "#EXTINF" in texto else []
    linhas = texto.splitlines()
    saida: list[Variante] = []
    for i, linha in enumerate(linhas):
        if not linha.startswith("#EXT-X-STREAM-INF:"):
            continue
        a = atributos(linha.split(":", 1)[1])
        destino = next((x.strip() for x in linhas[i + 1 :] if x.strip() and not x.startswith("#")), None)
        if destino is None:
            continue
        try:
            banda = int(a.get("BANDWIDTH") or a.get("AVERAGE-BANDWIDTH") or 0)
        except ValueError:
            banda = 0
        try:
            fps = float(a["FRAME-RATE"]) if "FRAME-RATE" in a else None
        except ValueError:
            fps = None
        saida.append(Variante(urljoin(base, destino), banda, a.get("RESOLUTION"), fps))
    return saida


def melhor_variante(variantes: list[Variante]) -> Variante | None:
    """Maior banda entre as que têm vídeo (RESOLUTION); sem nenhuma, a maior de todas."""
    if not variantes:
        return None
    com_video = [v for v in variantes if v.res] or variantes
    return max(com_video, key=lambda v: v.bandwidth)


def parse_media(texto: str, base: str) -> Playlist:
    if "#EXTM3U" not in texto:
        raise PlaylistInvalida("não é uma playlist HLS")
    seq = target = pdt = None
    fim = False
    dur: float | None = None
    segs: list[Segmento] = []
    for linha in texto.splitlines():
        linha = linha.strip()
        if linha.startswith("#EXT-X-MEDIA-SEQUENCE:"):
            try:
                seq = int(linha.split(":", 1)[1])
            except ValueError:
                seq = None
        elif linha.startswith("#EXT-X-TARGETDURATION:"):
            try:
                target = float(linha.split(":", 1)[1])
            except ValueError:
                target = None
        elif linha.startswith("#EXT-X-PROGRAM-DATE-TIME:"):
            if pdt is None and not segs:  # só a marca do primeiro segmento entra na conta
                pdt = epoch_pdt(linha.split(":", 1)[1])
        elif linha.startswith("#EXTINF:"):
            try:
                dur = float(linha.split(":", 1)[1].split(",")[0])
            except ValueError:
                dur = None
        elif linha.startswith("#EXT-X-ENDLIST"):
            fim = True
        elif linha and not linha.startswith("#") and dur is not None:
            segs.append(Segmento(urljoin(base, linha), dur))
            dur = None
    return Playlist(seq, target, segs, pdt, fim)


def latencia(playlist: Playlist, agora: float) -> float | None:
    """Latência = agora - (PDT do primeiro segmento + soma das EXTINF, exceto o último), ou seja, o começo do segmento mais novo.

    Vale como VARIAÇÃO, não como valor absoluto: a Twitch publica o PDT 2 a 4 s adiantado do relógio. Valores fora de
    [-30 s, 3600 s] indicam relógio/marca errados e viram None.
    """
    if playlist.pdt is None or not playlist.segs:
        return None
    inicio_ultimo = playlist.pdt + sum(s.dur for s in playlist.segs[:-1])
    valor = agora - inicio_ultimo
    if valor < -30 or valor > 3600:
        return None
    return max(valor, 0.0)
