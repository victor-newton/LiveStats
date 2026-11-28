# LiveStats - imagem do worker-monitor (monitor de sinal: HLS publico de YouTube/Twitch/Kick, D61). Contexto de build: raiz do repositorio (D22).
#
# Base: python:3.12-slim (Debian 13 "trixie"), fixada por digest do indice multi-arquitetura (o mesmo da api e do worker-lives).
# Sem navegador, sem ffmpeg e sem segredo algum: so httpx (mede o HLS) e yt-dlp (so resolve a URL da playlist do YouTube).
# O yt-dlp e fixado em worker_monitor/requirements.txt: o YouTube muda com frequencia; para atualizar, ver guia/manutencao.md.

# ---------------------------------------------------------------- estagio 1: dependencias
FROM python:3.12-slim@sha256:b18b261e1b4974b4f321451ad5251ded85abb22c2b8b262da527dda1d031ab30 AS builder
ENV PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1
RUN python -m venv /opt/venv
# requirements.txt tem versoes exatas e hashes (T4); --require-hashes recusa qualquer pacote sem hash.
COPY worker_monitor/requirements.txt /build/requirements.txt
RUN grep -Eiq '^yt-dlp==[0-9]' /build/requirements.txt \
 && /opt/venv/bin/pip install --require-hashes -r /build/requirements.txt

# ---------------------------------------------------------------- estagio final
FROM python:3.12-slim@sha256:b18b261e1b4974b4f321451ad5251ded85abb22c2b8b262da527dda1d031ab30 AS runtime
ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PATH="/opt/venv/bin:${PATH}"

# Correcoes de seguranca do Debian publicadas depois da imagem base (o apt/libapt da base tinha CVE HIGH).
RUN apt-get update \
 && apt-get upgrade -y --no-install-recommends \
 && rm -rf /var/lib/apt/lists/*

# Usuario sem privilegios 10001:10001 e /data root:10001 modo 2770 (D1). Este container NAO tem /admin-state.
RUN groupadd --gid 10001 app \
 && useradd --uid 10001 --gid 10001 --create-home --home-dir /home/app --shell /usr/sbin/nologin app \
 && mkdir /data \
 && chown root:10001 /data \
 && chmod 2770 /data

COPY --from=builder /opt/venv /opt/venv

WORKDIR /srv/livestats
COPY worker_monitor ./worker_monitor

USER 10001:10001

# Mesmo teste do healthcheck do docker-compose.yml.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
    CMD ["python", "-m", "worker_monitor.healthcheck"]

# Nenhuma porta: o worker so sai para a internet e escreve no SQLite de /data.
CMD ["python", "-m", "worker_monitor"]
