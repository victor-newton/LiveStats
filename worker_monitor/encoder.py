"""Avaliação dos aparelhos (encoders) do monitor D74: regras puras, sem rede nem banco.

O programa Windows envia leituras (``encoder_reading``); a cada 2 s o worker avalia a mais nova de cada aparelho:

* ``situacao = parado`` -> ``inativa`` (sem alerta); ``conectando`` -> ``atencao``; ``interrompido`` -> ``ruim``.
* ``senha_recusada | ws_desligado | inacessivel`` -> ``sem_dados`` (o programa não consegue ler o aparelho; NÃO é falha do encoder).
* Sem leitura nova há mais de ``no_signal_s`` (no mínimo 15 s): ``sem_sinal`` se a última era ``transmitindo``; senão ``inativa``.
* ``transmitindo``: ``ruim`` se o bitrate < ``bitrate_pct`` % da MEDIANA dos últimos ~10 min (exige 5 amostras), a perda (já medida
  pelo programa numa janela de 30 s, nunca acumulada) > ``lost_bad_pct`` ou o cache > 80 %; ``atencao`` se a perda > ``lost_warn_pct``,
  o cache > 40 % ou (bitrate < ``bitrate_warn_pct`` % da mediana E (congestionamento > 10 % OU cache > 20 %)); senão ``bom``.
  vMix (sem números): ``transmitindo`` = ``bom``.
A janela de confirmação (``confirm_s``) é a do ``Avaliador`` (janela genérica); ``sem_sinal``, ``sem_dados`` e ``inativa`` valem na hora.
"""

from __future__ import annotations

import statistics
from collections import deque
from dataclasses import dataclass

from worker_monitor.avaliador import Avaliador

NO_SIGNAL_MIN_S = 15.0  # contrato D74: o programa envia a cada 2 s; abaixo disto o aparelho não vira "mudo"
JANELA_MEDIANA_S = 600.0
MIN_AMOSTRAS_MEDIANA = 5
CACHE_ATENCAO, CACHE_RUIM, CACHE_CORROBORA = 40.0, 80.0, 20.0
CONGESTAO_CORROBORA = 10.0
SITUACAO_SEM_LEITURA = ("senha_recusada", "ws_desligado", "inacessivel")
MOTIVO_SEM_LEITURA = {
    "senha_recusada": "senha recusada",
    "ws_desligado": "o servidor WebSocket do OBS está desligado",
    "inacessivel": "aparelho inacessível na rede",
}
MENSAGEM_MUDO = "o programa parou de enviar dados"


@dataclass(frozen=True)
class LimiaresEncoder:
    bitrate_pct: int = 60
    bitrate_warn_pct: int = 80
    no_signal_s: float = NO_SIGNAL_MIN_S
    confirm_s: float = 10.0
    lost_warn_pct: float = 1.0
    lost_bad_pct: float = 5.0

    @classmethod
    def da_linha(cls, linha: tuple[int, int, int, int, float, float] | None) -> "LimiaresEncoder":
        if linha is None:
            return cls()
        pct, warn, sem, conf, lw, lb = linha
        return cls(pct, warn, max(float(sem), NO_SIGNAL_MIN_S), float(conf), lw, lb)


@dataclass(frozen=True)
class ObsEncoder:
    """Uma avaliação: a leitura mais nova do aparelho e o que o servidor sabe dela."""

    t: float  # relógio do servidor
    idade_s: float | None  # segundos desde que o servidor recebeu a leitura (None = nunca)
    situacao: str | None = None
    bitrate_kbps: int | None = None
    lost_pct: float | None = None
    congestion_pct: float | None = None
    fps: float | None = None
    cache_pct: float | None = None
    mediana_kbps: float | None = None
    detalhe: str = ""


def mediana(valores: list[int]) -> float | None:
    return float(statistics.median(valores)) if len(valores) >= MIN_AMOSTRAS_MEDIANA else None


def _kbps(v: float) -> str:
    return f"{v:.0f} kbps"


def classificar_encoder(obs: ObsEncoder, lim: LimiaresEncoder) -> tuple[str, str]:
    """(estado candidato, motivo curto)."""
    if obs.situacao is None or obs.idade_s is None:
        return "sem_dados", "aguardando a primeira leitura"
    if obs.idade_s > lim.no_signal_s:
        if obs.situacao == "transmitindo":
            return "sem_sinal", MENSAGEM_MUDO
        return "inativa", "desconectado"
    if obs.situacao in SITUACAO_SEM_LEITURA:
        return "sem_dados", f"o programa não consegue ler este aparelho: {MOTIVO_SEM_LEITURA[obs.situacao]}"
    if obs.situacao == "parado":
        return "inativa", "o aparelho não está transmitindo"
    if obs.situacao == "conectando":
        return "atencao", "conectando"
    if obs.situacao == "interrompido":
        return "ruim", "transmissão interrompida (reconectando)"
    razao = None
    if obs.bitrate_kbps is not None and obs.mediana_kbps:
        razao = obs.bitrate_kbps / obs.mediana_kbps * 100
    lost, cache, cong = obs.lost_pct, obs.cache_pct, obs.congestion_pct
    ruins: list[str] = []
    if razao is not None and razao < lim.bitrate_pct:
        ruins.append(f"bitrate {_kbps(obs.bitrate_kbps)} (normal {_kbps(obs.mediana_kbps)})")
    if lost is not None and lost > lim.lost_bad_pct:
        ruins.append(f"frames perdidos {lost:g}%")
    if cache is not None and cache > CACHE_RUIM:
        ruins.append(f"cache {cache:g}%")
    if ruins:
        return "ruim", " · ".join(ruins)
    avisos: list[str] = []
    if lost is not None and lost > lim.lost_warn_pct:
        avisos.append(f"frames perdidos {lost:g}%")
    if cache is not None and cache > CACHE_ATENCAO:
        avisos.append(f"cache {cache:g}%")
    if razao is not None and razao < lim.bitrate_warn_pct and (
        (cong is not None and cong > CONGESTAO_CORROBORA) or (cache is not None and cache > CACHE_CORROBORA)
    ):
        avisos.append(f"bitrate {_kbps(obs.bitrate_kbps)} (normal {_kbps(obs.mediana_kbps)}) com congestionamento")
    if avisos:
        return "atencao", " · ".join(avisos)
    return "bom", ""


class AvaliadorEncoder(Avaliador):
    """O `Avaliador` (janela `confirm_s`), com as regras do aparelho; `inativa` também vale na hora e sem evento na estreia."""

    IMEDIATOS = ("sem_sinal", "sem_dados", "inativa")
    SILENCIOSOS = ("bom", "sem_dados", "inativa")

    @staticmethod
    def classificar(obs, lim) -> tuple[str, str]:
        return classificar_encoder(obs, lim)


class Historico:
    """Bitrates dos últimos ~10 min de UM aparelho (a mediana de referência)."""

    def __init__(self) -> None:
        self._itens: deque[tuple[float, int]] = deque()
        self.ultimo_ts: int | None = None  # ts da última leitura já guardada (não repete a mesma leitura a cada ciclo)

    def semear(self, amostras: list[tuple[int, int]]) -> None:
        for ts, kbps in amostras:
            self._itens.append((float(ts), kbps))

    def mediana(self, t: float) -> float | None:
        while self._itens and self._itens[0][0] < t - JANELA_MEDIANA_S:
            self._itens.popleft()
        return mediana([k for _, k in self._itens])

    def guardar(self, t: float, ts: int | None, kbps: int | None) -> None:
        if kbps is None or ts is None or ts == self.ultimo_ts:
            return
        self.ultimo_ts = ts
        self._itens.append((t, kbps))
