"""Janela de confirmação do estado de saúde (D61, reduzido pelo D74): a regra de cada aparelho está em `encoder.py`.

Estados: ``bom``, ``atencao``, ``ruim``, ``sem_sinal`` e ``sem_dados`` (não foi possível medir; NÃO é "sem sinal").
Qualquer mudança para ``atencao``/``ruim`` e a volta ao ``bom`` só valem depois de ``confirm_s`` segundos seguidos com o mesmo
candidato, para um pico isolado não virar alerta (D64: a janela vale para o ESTADO; o Telegram só decide se avisa).
``sem_sinal`` e ``sem_dados`` valem na hora. A medição por plataforma (D43/D73) foi removida pelo D74.
"""

from __future__ import annotations

from dataclasses import dataclass

ESTADOS = ("bom", "atencao", "ruim", "sem_sinal", "sem_dados")
PIORES = ("atencao", "ruim", "sem_sinal")


@dataclass(frozen=True)
class Transicao:
    de: str | None
    para: str
    ts: int
    detalhe: str


class Avaliador:
    """Mantém o estado confirmado de UM aparelho (D74) e devolve as transições; a subclasse define `classificar`."""

    IMEDIATOS = ("sem_sinal", "sem_dados")  # estados que valem na hora, sem a janela de confirmação
    SILENCIOSOS = ("bom", "sem_dados")  # primeira leitura nesses estados: sem evento

    def __init__(self) -> None:
        self.estado: str | None = None
        self.detalhe = ""
        self._pendente: tuple[str, float] | None = None

    @property
    def piorando(self) -> bool:
        """Estado pior que bom, confirmado ou prestes a confirmar."""
        return self.estado in PIORES or (self._pendente is not None and self._pendente[0] in PIORES)

    @staticmethod
    def classificar(obs, lim) -> tuple[str, str]:
        raise NotImplementedError

    def atualizar(self, obs, lim) -> Transicao | None:
        candidato, motivo = self.classificar(obs, lim)
        if candidato == self.estado:
            self._pendente = None
            self.detalhe = motivo
            return None
        imediato = self.estado is None or candidato in self.IMEDIATOS
        if not imediato:
            if self._pendente is None or self._pendente[0] != candidato:
                self._pendente = (candidato, obs.t)
            if obs.t - self._pendente[1] < lim.confirm_s:
                return None
        anterior = self.estado
        self.estado, self.detalhe, self._pendente = candidato, motivo, None
        ts = int(obs.t)
        if anterior is None and candidato in self.SILENCIOSOS:
            return None  # primeira leitura normal: sem evento
        texto = f"de {anterior or 'início'} para {candidato}" + (f": {motivo}" if motivo else "")
        return Transicao(anterior, candidato, ts, texto[:200])
