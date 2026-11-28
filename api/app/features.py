"""Funcionalidades por usuario (D63): o MESTRE liga e desliga recursos de cada conta.

Chaves fixas: ``contador`` (a coluna ``users.has_counter`` ja existente), ``chat``, ``monitor`` e ``telegram`` (``feat_*``).
Regras: ``telegram`` depende de ``monitor``; desligar NAO apaga dados; o mestre sempre tem tudo; contas novas nascem com
``DEFAULT_FEATURES`` (so o basico) e as que ja existiam na migracao v12 -> v13 ficam com tudo ligado.
"""

from __future__ import annotations

FEATURES = ("contador", "chat", "monitor", "telegram")
# Padrao de quem nasce DEPOIS da v13 (constante unica: a UI do Mestre le daqui via GET /api/admin/master/users).
DEFAULT_FEATURES: dict[str, bool] = {"contador": True, "chat": False, "monitor": False, "telegram": False}
COLUMN = {"contador": "has_counter", "chat": "feat_chat", "monitor": "feat_monitor", "telegram": "feat_telegram"}
DISABLED_MESSAGE = "Este recurso não está liberado para a sua conta."
DISABLED_CODE = "feature_disabled"
LABEL = {"contador": "contador", "chat": "chat", "monitor": "monitor", "telegram": "telegram"}


def from_row(row, is_master: bool) -> dict[str, bool]:
    """Funcionalidades EFETIVAS (mestre = tudo; telegram so vale com monitor)."""
    if is_master:
        return dict.fromkeys(FEATURES, True)
    on = {key: bool(row[COLUMN[key]]) for key in FEATURES}
    on["telegram"] = on["telegram"] and on["monitor"]
    return on
