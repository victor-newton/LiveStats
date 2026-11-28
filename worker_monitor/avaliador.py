"""Estado de saúde do sinal de uma live (D61): regras puras, sem rede nem banco.

Estados: ``bom``, ``atencao``, ``ruim``, ``sem_sinal`` e ``sem_dados`` (não foi possível medir; NÃO é "sem sinal").

Regras, com os limiares do conjunto (padrões entre parênteses):
* ``sem_sinal``: a media-sequence parou de avançar por mais de ``no_signal_s`` (8 s), a playlist acabou (ENDLIST / live fora
  do ar) ou o segmento falhou 3 ciclos seguidos. Vale na hora, sem janela de confirmação (a espera já é o limiar).
* ``ruim``: bitrate suavizado abaixo de ``bitrate_pct`` % (60) da mediana recente OU latência acima de ``latency_bad_s`` (20 s).
* ``atencao``: bitrate suavizado abaixo de ``bitrate_warn_pct`` % (80) da mediana OU latência acima de ``latency_s`` (10 s).
* ``bom``: nenhuma das anteriores.
Qualquer mudança para ``atencao``/``ruim`` e a volta ao ``bom`` só valem depois de ``confirm_s`` (10 s) seguidos com o mesmo
candidato, para um pico isolado não virar alerta (D64: a janela vale para o ESTADO; o Telegram só decide se avisa).
"""

from __future__ import annotations

from dataclasses import dataclass

ESTADOS = ("bom", "atencao", "ruim", "sem_sinal", "sem_dados")
FALHAS_SEGMENTO_MAX = 3
MIN_MEDIDAS_MEDIANA = 5  # sem histórico suficiente só a latência e o sem sinal valem


@dataclass(frozen=True)
class Limiares:
    bitrate_pct: int = 60
    latency_s: float = 10.0
    no_signal_s: float = 8.0
    confirm_s: float = 10.0
    bitrate_warn_pct: int = 80  # D64: Atenção abaixo disto (> bitrate_pct); bitrate_pct passou a ser o limite de Ruim
    latency_bad_s: float = 20.0  # D64: Ruim acima disto (> latency_s, que é o limite de Atenção)


@dataclass(frozen=True)
class Observacao:
    """Uma leitura da sonda (ver `medidor.Sonda.passo`)."""

    t: float
    dados: bool = True  # False = a sonda não conseguiu resolver/medir (sem_dados)
    parado_s: float = 0.0  # tempo sem a media-sequence avançar
    fim: bool = False  # playlist com ENDLIST ou live fora do ar na resolução
    falhas_segmento: int = 0
    latencia_s: float | None = None
    bitrate_kbps: int | None = None  # última medida (um segmento)
    bitrate_medio_kbps: int | None = None  # média móvel dos últimos 4 trechos
    mediana_kbps: int | None = None  # mediana recente (referência)
    nominal_kbps: int | None = None
    fps: float | None = None
    res: str | None = None
    medida_nova: bool = False
    renovada: bool = False  # D65: neste passo o canal passou a medir uma live NOVA (só link por canal)
    motivo: str = ""


@dataclass(frozen=True)
class Transicao:
    de: str | None
    para: str
    ts: int
    detalhe: str


def classificar(obs: Observacao, lim: Limiares) -> tuple[str, str]:
    """(estado candidato, motivo curto) de uma observação."""
    if not obs.dados:
        return "sem_dados", obs.motivo or "não foi possível medir o sinal"
    if obs.fim:
        return "sem_sinal", obs.motivo or "a live saiu do ar"
    if obs.parado_s > lim.no_signal_s:
        return "sem_sinal", f"sem segmento novo há {obs.parado_s:.0f} s"
    if obs.falhas_segmento >= FALHAS_SEGMENTO_MAX:
        return "sem_sinal", f"segmento falhou {obs.falhas_segmento} vezes seguidas"
    razao = None
    if obs.bitrate_medio_kbps is not None and obs.mediana_kbps:
        razao = obs.bitrate_medio_kbps / obs.mediana_kbps * 100
    if razao is not None and razao < lim.bitrate_pct:
        return "ruim", f"bitrate em {razao:.0f}% da mediana recente"
    if obs.latencia_s is not None and obs.latencia_s > lim.latency_bad_s:
        return "ruim", f"latência de {obs.latencia_s:.1f} s"
    if obs.latencia_s is not None and obs.latencia_s > lim.latency_s:
        return "atencao", f"latência de {obs.latencia_s:.1f} s"
    if razao is not None and razao < lim.bitrate_warn_pct:
        return "atencao", f"bitrate em {razao:.0f}% da mediana recente"
    return "bom", ""


class Avaliador:
    """Mantém o estado confirmado de UMA live e devolve as transições."""

    def __init__(self) -> None:
        self.estado: str | None = None
        self.detalhe = ""
        self._pendente: tuple[str, float] | None = None

    def atualizar(self, obs: Observacao, lim: Limiares) -> Transicao | None:
        candidato, motivo = classificar(obs, lim)
        if candidato == self.estado:
            self._pendente = None
            self.detalhe = motivo
            return None
        imediato = self.estado is None or candidato in ("sem_sinal", "sem_dados")
        if not imediato:
            if self._pendente is None or self._pendente[0] != candidato:
                self._pendente = (candidato, obs.t)
            if obs.t - self._pendente[1] < lim.confirm_s:
                return None
        anterior = self.estado
        self.estado, self.detalhe, self._pendente = candidato, motivo, None
        ts = int(obs.t)
        if anterior is None and candidato in ("bom", "sem_dados"):
            return None  # primeira leitura normal: sem evento
        texto = f"de {anterior or 'início'} para {candidato}" + (f": {motivo}" if motivo else "")
        return Transicao(anterior, candidato, ts, texto[:200])
