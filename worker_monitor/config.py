"""Configuração do worker-monitor, lida do ambiente (D61). Nenhum segredo: só o caminho do banco e limites."""

from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass

DEFAULT_DB_PATH = "/data/livestats.db"
DEFAULT_TELEGRAM_TOKEN_FILE = "/run/secrets/telegram_bot_token"
DEFAULT_RETENTION_DAYS = 7  # D61: amostras de ~15 s por 7 dias (~40 mil linhas por live)
MAX_RETENTION_DAYS = 30
DEFAULT_MAX_PROBES = 16
MAX_PROBES_LIMIT = 32
POLL_SECONDS = 4.0  # no mínimo 1 requisição de playlist por live a cada 4 s
SEGMENT_SECONDS = 15.0  # no máximo 1 segmento baixado por live a cada 15 s
SAMPLE_SECONDS = 15.0  # uma amostra gravada por live a cada 15 s
REQUEST_TIMEOUT = 15.0


class ConfigError(Exception):
    """Configuração inválida."""


@dataclass(frozen=True)
class Config:
    db_path: str
    retention_days: int = DEFAULT_RETENTION_DAYS
    max_probes: int = DEFAULT_MAX_PROBES
    telegram_token_file: str = DEFAULT_TELEGRAM_TOKEN_FILE  # D62: Docker secret (vazio ou ausente = alertas por Telegram desligados)
    telegram_bot_username: str = ""  # D62: opcional; usado no link t.me/<bot> se o getMe nao trouxer o username
    utc_offset_min: int = -180  # D62: fuso das horas nas mensagens do Telegram (minutos em relacao ao UTC; padrao Brasilia)
    ip_family: str = "4"  # "4", "6" ou "auto": a URL do YouTube é presa ao IP/família, então resolver e medir usam a mesma

    @classmethod
    def from_env(cls, environ: Mapping[str, str]) -> Config:
        return cls(
            db_path=environ.get("DB_PATH") or DEFAULT_DB_PATH,
            retention_days=_inteiro(environ.get("MONITOR_RETENTION_DAYS"), "MONITOR_RETENTION_DAYS", DEFAULT_RETENTION_DAYS, 1, MAX_RETENTION_DAYS),
            max_probes=_inteiro(environ.get("MONITOR_MAX_PROBES"), "MONITOR_MAX_PROBES", DEFAULT_MAX_PROBES, 1, MAX_PROBES_LIMIT),
            ip_family=_familia(environ.get("MONITOR_IP_FAMILY")),
            telegram_token_file=environ.get("TELEGRAM_BOT_TOKEN_FILE") or DEFAULT_TELEGRAM_TOKEN_FILE,
            telegram_bot_username=_username(environ.get("TELEGRAM_BOT_USERNAME")),
            utc_offset_min=_inteiro(environ.get("TELEGRAM_UTC_OFFSET_MIN"), "TELEGRAM_UTC_OFFSET_MIN", -180, -720, 840),
        )

    @property
    def local_address(self) -> str | None:
        """Endereço local que fixa a família IP do httpx e do yt-dlp (``None`` = automático)."""
        return {"4": "0.0.0.0", "6": "::"}.get(self.ip_family)


def _inteiro(raw: str | None, nome: str, padrao: int, minimo: int, maximo: int) -> int:
    if raw is None or raw.strip() == "":
        return padrao
    try:
        valor = int(raw.strip())
    except ValueError:
        raise ConfigError(f"{nome} deve ser um número inteiro") from None
    if valor < minimo or valor > maximo:
        raise ConfigError(f"{nome}={valor} é inválido: use de {minimo} a {maximo} (padrão {padrao})")
    return valor


def _familia(raw: str | None) -> str:
    if raw is None or raw.strip() == "":
        return "4"
    valor = raw.strip().lower()
    if valor not in ("4", "6", "auto"):
        raise ConfigError("MONITOR_IP_FAMILY deve ser 4, 6 ou auto")
    return valor


def _username(raw: str | None) -> str:
    if raw is None or raw.strip() == "":
        return ""
    valor = raw.strip().lstrip("@")
    if not re.fullmatch(r"[A-Za-z0-9_]{3,64}", valor):
        raise ConfigError("TELEGRAM_BOT_USERNAME deve ser o @usuario do bot (letras, números e _)")
    return valor
