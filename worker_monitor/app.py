"""Ponto de entrada: `python -m worker_monitor`."""

from __future__ import annotations

import asyncio
import logging
import os
import signal
import sys

from worker_monitor.config import Config, ConfigError
from worker_monitor.worker import Worker

log = logging.getLogger("worker_monitor")


def configure_logging() -> None:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(message)s",
        datefmt="%H:%M:%S",
        stream=sys.stderr,
    )
    # Os registros das bibliotecas HTTP trazem a URL da API do Telegram (com o token); não queremos nenhum.
    for nome in ("httpx", "httpcore", "hpack"):
        logging.getLogger(nome).setLevel(logging.CRITICAL)


async def _executar(config: Config) -> None:
    stop = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sinal in (signal.SIGTERM, signal.SIGINT):
        loop.add_signal_handler(sinal, stop.set)
    await Worker(config).run(stop)


def main() -> int:
    configure_logging()
    try:
        config = Config.from_env(os.environ)
    except ConfigError as exc:
        log.error("Configuração inválida: %s", exc)
        return 2
    os.umask(0o007)  # D1: arquivos do SQLite legíveis só por dono e grupo
    asyncio.run(_executar(config))
    return 0
