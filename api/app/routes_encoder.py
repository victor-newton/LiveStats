"""D74: monitor do encoder (OBS, vMix, Blackmagic).

Tres roteadores:

* ``agent_router``  - entrada PUBLICA (porta 8080, sem cookie): ``POST /api/agent/v1/readings`` com ``Authorization: Bearer <PIN>``.
  O PIN so ESCREVE: a resposta nunca devolve dados do conjunto alem de ``limite``. PIN inexistente, revogado ou em formato errado
  responde o MESMO ``401 {"detail":"pin_invalido"}``; falhas por IP sao limitadas (10/min, depois 429) e cada PIN aceita no maximo
  60 requisicoes por minuto (429). O PIN nunca e logado, gravado nem devolvido depois de gerado (so o SHA-256 fica no banco).
* ``admin_router`` - ``/api/admin/sets/{id}/encoders``: lista, gera PIN, renomeia e remove aparelhos (sessao + CSRF; dono ou mestre; alheio = 404).
* ``monitor_router`` - ``/api/monitor/{conjunto}/encoders``: resumo, series e eventos (leitura do que o worker-monitor grava).
"""

from __future__ import annotations

import hashlib
import hmac
import math
import secrets
import sqlite3
import threading
from collections import deque
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, StrictStr, model_validator

from . import audit, db
from .auth import Ctx
from .deps import AppState, ValidationFailed, client_ip, feature_gate, get_state, parse_json, require_csrf, require_session, validate_body
from .routes_admin import _ID_MAX
from .routes_monitor import STALE_SECONDS, _limiares, _own_set
from .schemas import _check_text

PIN_ALFABETO = "abcdefghjkmnpqrstuvwxyz23456789".upper()  # sem 0, O, 1, I, L
PIN_TAMANHO = 12
MAX_BODY = 64 * 1024
MAX_LEITURAS = 60
LEITURA_MAX_IDADE_S = 15 * 60
LEITURA_MAX_FUTURO_S = 60
FALHAS_POR_IP = 10  # por minuto; depois 429
REQUISICOES_POR_PIN = 60  # por minuto
KINDS = {"obs": "obs".upper(), "vmix": "vMix", "blackmagic": "Blackmagic"}
SITUACOES = ("transmitindo", "parado", "conectando", "interrompido", "senha_recusada", "ws_desligado", "inacessivel")
KEY_CHARS = frozenset("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-")
RANGES = {"15m": 900, "1h": 3600, "6h": 6 * 3600, "24h": 86400, "7d": 7 * 86400}
MAX_POINTS = 600
SAMPLE_STEP = 15
EVENTS_DEFAULT, EVENTS_MAX = 50, 200
_SEVERITY = {"inativa": 0, "bom": 0, "sem_dados": 1, "atencao": 2, "ruim": 3, "sem_sinal": 4}
_MEDIDO = ("bom", "atencao", "ruim")  # so estes mostram numeros (sem sinal/inativa/sem dados mostram traco)

agent_router = APIRouter()
admin_router = APIRouter(prefix="/api/admin/sets/{set_id}/encoders", dependencies=[Depends(require_session), Depends(feature_gate("monitor"))])
monitor_router = APIRouter(prefix="/api/monitor", dependencies=[Depends(require_session), Depends(feature_gate("monitor"))])


# ---------------------------------------------------------------------------------------------- PIN
def novo_pin() -> str:
    """``XXXX-XXXX-XXXX`` com 12 caracteres sorteados de ``secrets`` no alfabeto do contrato."""
    letras = "".join(secrets.choice(PIN_ALFABETO) for _ in range(PIN_TAMANHO))
    return f"{letras[:4]}-{letras[4:8]}-{letras[8:]}"


def normalizar_pin(texto: str) -> str | None:
    """Maiusculas e sem hifens; ``None`` se o formato nao e o de um PIN (12 caracteres do alfabeto)."""
    pin = texto.strip().upper().replace("-", "")
    if len(pin) != PIN_TAMANHO or any(c not in PIN_ALFABETO for c in pin):
        return None
    return pin


def hash_pin(pin_normalizado: str) -> str:
    return hashlib.sha256(pin_normalizado.encode("ascii")).hexdigest()


# ---------------------------------------------------------------------------------------------- limites (memoria do processo)
class _Janela:
    """Contagem numa janela deslizante de 60 s por chave."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._itens: dict[str, deque[float]] = {}

    def _podar(self, chave: str, agora: float) -> deque[float]:
        fila = self._itens.setdefault(chave, deque())
        while fila and fila[0] <= agora - 60:
            fila.popleft()
        if not fila:
            self._itens.pop(chave, None)
        return fila

    def total(self, chave: str, agora: float) -> int:
        with self._lock:
            return len(self._podar(chave, agora))

    def registrar(self, chave: str, agora: float) -> int:
        """Anota um evento e devolve quantos ha na janela (ja contando este)."""
        with self._lock:
            self._podar(chave, agora)
            fila = self._itens.setdefault(chave, deque())
            fila.append(agora)
            return len(fila)


falhas = _Janela()
requisicoes = _Janela()


def _pin_invalido() -> JSONResponse:
    return JSONResponse({"detail": "pin_invalido"}, status_code=401)


def _conjunto_do_pin(conn: sqlite3.Connection, pin: str | None) -> int | None:
    """Conjunto dono do PIN (dono ativo e com o recurso `monitor`) ou ``None``. A comparacao dos hashes e em tempo constante."""
    if pin is None:
        return None
    alvo = hash_pin(pin)
    achado = None
    for linha in conn.execute("SELECT set_id, pin_hash FROM encoder_pin").fetchall():  # um PIN por conjunto: poucas linhas
        if hmac.compare_digest(linha["pin_hash"], alvo):
            achado = int(linha["set_id"])
    if achado is None:
        return None
    ok = conn.execute(
        "SELECT 1 FROM sets s JOIN users u ON u.id = s.owner_id WHERE s.id = ? AND u.status = 'active' AND u.feat_monitor = 1", (achado,)
    ).fetchone()
    return achado if ok else None


# ---------------------------------------------------------------------------------------------- entrada publica
def _numero(valor: Any, minimo: float, maximo: float, inteiro: bool = False) -> tuple[bool, float | int | None]:
    """(valido, valor): ``None`` e permitido; bool, texto e fora da faixa sao invalidos."""
    if valor is None:
        return True, None
    if isinstance(valor, bool) or not isinstance(valor, (int, float)) or not math.isfinite(valor):
        return False, None
    if not minimo <= valor <= maximo:
        return False, None
    if inteiro:
        if valor != int(valor):
            return False, None
        return True, int(valor)
    return True, float(valor)


def _texto(valor: Any, maximo: int, obrigatorio: bool = False) -> tuple[bool, str]:
    if valor is None:
        return not obrigatorio, ""
    if not isinstance(valor, str):
        return False, ""
    limpo = "".join(c for c in valor if c.isprintable()).strip()
    if len(limpo) > maximo:
        return False, ""
    return (bool(limpo) or not obrigatorio), limpo


def validar_leitura(bruta: Any) -> dict[str, Any] | None:
    """Leitura normalizada ou ``None`` (invalida). ``key`` e ``ts`` sao conferidos aqui; a idade do ``ts`` fica para quem chama."""
    if not isinstance(bruta, dict):
        return None
    key = bruta.get("key")
    if not isinstance(key, str) or not 8 <= len(key) <= 64 or not set(key) <= KEY_CHARS:
        return None
    kind, situacao, ts = bruta.get("kind"), bruta.get("situacao"), bruta.get("ts")
    if kind not in KINDS or situacao not in SITUACOES or isinstance(ts, bool) or not isinstance(ts, int) or ts < 0 or ts > 2**40:
        return None
    ok_n, nome = _texto(bruta.get("name"), 60)
    ok_l, rotulo = _texto(bruta.get("label"), 60)
    ok_d, detalhe = _texto(bruta.get("detalhe"), 200)
    ok1, bitrate = _numero(bruta.get("bitrate_kbps"), 0, 200000, inteiro=True)
    ok2, perdidos = _numero(bruta.get("lost_pct"), 0, 100)
    ok3, congestao = _numero(bruta.get("congestion_pct"), 0, 100)
    ok4, fps = _numero(bruta.get("fps"), 0, 240)
    ok5, cache = _numero(bruta.get("cache_pct"), 0, 100)
    if not (ok_n and ok_l and ok_d and ok1 and ok2 and ok3 and ok4 and ok5):
        return None
    return {
        "key": key, "kind": kind, "name": nome, "label": rotulo, "ts": ts, "situacao": situacao, "bitrate_kbps": bitrate,
        "lost_pct": perdidos, "congestion_pct": congestao, "fps": fps, "cache_pct": cache, "detalhe": detalhe,
    }


def nome_padrao(kind: str, rotulo: str) -> str:
    return (f"{KINDS[kind]} · {rotulo}" if rotulo else KINDS[kind])[:60]


async def _ler_corpo(request: Request) -> bytes:
    declarado = request.headers.get("content-length")
    if declarado and declarado.isdigit() and int(declarado) > MAX_BODY:
        raise HTTPException(status_code=413, detail="Corpo da requisição grande demais")
    corpo = await request.body()
    if len(corpo) > MAX_BODY:
        raise HTTPException(status_code=413, detail="Corpo da requisição grande demais")
    return corpo


def _bearer(request: Request) -> str | None:
    cabecalho = request.headers.get("authorization", "")
    partes = cabecalho.split(None, 1)
    if len(partes) != 2 or partes[0].lower() != "bearer":
        return None
    return normalizar_pin(partes[1])


@agent_router.post("/api/agent/v1/readings")
def receber_leituras(request: Request, corpo: bytes = Depends(_ler_corpo), state: AppState = Depends(get_state)) -> JSONResponse:
    agora = state.clock.now()
    ip = client_ip(request)
    if falhas.total(f"ip:{ip}", agora) >= FALHAS_POR_IP:
        return JSONResponse({"detail": "muitas_tentativas"}, status_code=429, headers={"Retry-After": "60"})
    pin = _bearer(request)
    with db.connection(db.open_shared, state.settings.db_path) as conn:
        set_id = _conjunto_do_pin(conn, pin)
        if set_id is None:
            falhas.registrar(f"ip:{ip}", agora)
            return _pin_invalido()
        if requisicoes.registrar(f"pin:{hash_pin(pin or '')}", agora) > REQUISICOES_POR_PIN:
            return JSONResponse({"detail": "limite_de_requisicoes"}, status_code=429, headers={"Retry-After": "60"})
        dados = parse_json(corpo)
        leituras = dados.get("readings") if isinstance(dados, dict) else None
        if not isinstance(leituras, list) or len(leituras) > MAX_LEITURAS:
            raise ValidationFailed([{"loc": ["body", "readings"], "msg": f"Envie uma lista de até {MAX_LEITURAS} leituras", "type": "value_error"}])
        versao = dados.get("program_version")
        versao = "".join(c for c in versao if c.isprintable()).strip()[:32] if isinstance(versao, str) else ""
        resposta = _gravar(conn, state, set_id, leituras, versao, int(agora))
    return JSONResponse(resposta)


def _gravar(conn: sqlite3.Connection, state: AppState, set_id: int, brutas: list[Any], versao: str, agora: int) -> dict[str, Any]:
    limite = state.settings.max_encoders_per_set
    rejeitadas: list[dict[str, str]] = []
    por_key: dict[str, list[dict[str, Any]]] = {}
    for bruta in brutas:
        leitura = validar_leitura(bruta)
        if leitura is None:
            chave = bruta.get("key") if isinstance(bruta, dict) and isinstance(bruta.get("key"), str) else ""
            rejeitadas.append({"key": chave[:64], "reason": "invalido"})
            continue
        if agora - leitura["ts"] > LEITURA_MAX_IDADE_S or leitura["ts"] - agora > LEITURA_MAX_FUTURO_S:
            continue  # muito velha ou do futuro: ignorada (nem aceita nem rejeitada)
        por_key.setdefault(leitura["key"], []).append(leitura)
    aceitas = 0
    with db.transaction(conn, immediate=True):
        for key, lote in por_key.items():
            lote.sort(key=lambda x: x["ts"])
            ultima = lote[-1]
            existente = conn.execute("SELECT id FROM encoder WHERE set_id = ? AND key = ?", (set_id, key)).fetchone()
            if existente is None:
                if conn.execute("SELECT COUNT(*) FROM encoder WHERE set_id = ?", (set_id,)).fetchone()[0] >= limite:
                    rejeitadas.append({"key": key, "reason": "limite"})
                    continue
                nome = ultima["name"] or nome_padrao(ultima["kind"], ultima["label"])
                encoder_id = conn.execute(
                    "INSERT INTO encoder (set_id, key, kind, name, label, program_version, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    (set_id, key, ultima["kind"], nome, ultima["label"], versao, agora, agora),
                ).lastrowid
            else:
                encoder_id = existente["id"]
                conn.execute(  # o nome NAO e tocado: o painel pode te-lo renomeado
                    "UPDATE encoder SET kind = ?, label = ?, program_version = ?, last_seen_at = ? WHERE id = ?",
                    (ultima["kind"], ultima["label"], versao, agora, encoder_id),
                )
            conn.execute(
                "INSERT INTO encoder_reading (encoder_id, ts, situacao, bitrate_kbps, lost_pct, congestion_pct, fps, cache_pct, detalhe, received_at)"
                " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
                " ON CONFLICT(encoder_id) DO UPDATE SET ts = excluded.ts, situacao = excluded.situacao, bitrate_kbps = excluded.bitrate_kbps,"
                " lost_pct = excluded.lost_pct, congestion_pct = excluded.congestion_pct, fps = excluded.fps, cache_pct = excluded.cache_pct,"
                " detalhe = excluded.detalhe, received_at = excluded.received_at WHERE excluded.ts >= encoder_reading.ts",
                (encoder_id, ultima["ts"], ultima["situacao"], ultima["bitrate_kbps"], ultima["lost_pct"], ultima["congestion_pct"],
                 ultima["fps"], ultima["cache_pct"], ultima["detalhe"], agora),
            )
            aceitas += len(lote)
    return {"ok": True, "accepted": aceitas, "rejected": rejeitadas, "limite": limite}


# ---------------------------------------------------------------------------------------------- painel: PIN e aparelhos
class EncoderRename(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: Annotated[StrictStr, Field(max_length=200)]

    @model_validator(mode="after")
    def _nome(self) -> "EncoderRename":
        texto = _check_text(self.name)
        if not 1 <= len(texto) <= 60:
            raise ValueError("Informe de 1 a 60 caracteres")
        self.name = texto
        return self


def _estado_do_aparelho(r: sqlite3.Row, agora: int) -> tuple[str, str]:
    if r["estado"] is None:
        return "sem_dados", "aguardando a primeira avaliação"
    if agora - r["state_at"] > STALE_SECONDS:
        return "sem_dados", "o monitor não está atualizando"
    return r["estado"], r["estado_detalhe"] or ""


_SELECT_APARELHOS = (
    "SELECT e.id, e.key, e.kind, e.name, e.label, e.program_version, e.last_seen_at, st.estado, st.detalhe AS estado_detalhe,"
    " st.updated_at AS state_at, r.ts AS r_ts, r.situacao, r.bitrate_kbps, r.lost_pct, r.congestion_pct, r.fps, r.cache_pct, r.detalhe AS r_detalhe,"
    " r.received_at FROM encoder e LEFT JOIN encoder_state st ON st.encoder_id = e.id LEFT JOIN encoder_reading r ON r.encoder_id = e.id"
)


def _aparelho_publico(r: sqlite3.Row, agora: int) -> dict[str, Any]:
    estado, detalhe = _estado_do_aparelho(r, agora)
    return {
        "id": r["id"], "key": r["key"], "kind": r["kind"], "name": r["name"], "label": r["label"],
        "last_seen_at": r["last_seen_at"], "estado": estado, "detalhe": detalhe, "program_version": r["program_version"],
    }


def _pin_info(conn: sqlite3.Connection, set_id: int) -> dict[str, Any]:
    row = conn.execute("SELECT created_at FROM encoder_pin WHERE set_id = ?", (set_id,)).fetchone()
    return {"existe": row is not None, "gerado_em": row["created_at"] if row else None}


def _own_encoder(conn: sqlite3.Connection, set_id: int, encoder_id: int) -> None:
    if conn.execute("SELECT 1 FROM encoder WHERE id = ? AND set_id = ?", (encoder_id, set_id)).fetchone() is None:
        raise HTTPException(status_code=404, detail="Aparelho não encontrado")


@admin_router.get("")
def listar(set_id: int = Path(ge=1, le=_ID_MAX), ctx: Ctx = Depends(require_session), state: AppState = Depends(get_state)) -> dict[str, Any]:
    agora = int(state.clock.now())
    with db.connection(db.open_shared, state.settings.db_path) as conn:
        _own_set(conn, ctx, set_id)
        rows = conn.execute(_SELECT_APARELHOS + " WHERE e.set_id = ? ORDER BY e.id", (set_id,)).fetchall()
        return {"pin": _pin_info(conn, set_id), "limite": state.settings.max_encoders_per_set, "encoders": [_aparelho_publico(r, agora) for r in rows]}


@admin_router.post("/pin")
def gerar_pin(set_id: int = Path(ge=1, le=_ID_MAX), ctx: Ctx = Depends(require_csrf), state: AppState = Depends(get_state)) -> dict[str, Any]:
    """Gera um PIN novo, mostrado UMA vez (so o hash fica no banco). O anterior deixa de valer na hora."""
    agora = int(state.clock.now())
    with db.connection(db.open_shared, state.settings.db_path) as conn:
        achado = _own_set(conn, ctx, set_id)
        for _ in range(5):  # colisao do hash (UNIQUE) e impossivel na pratica; a repeticao so cobre o teorico
            pin = novo_pin()
            try:
                with db.transaction(conn, immediate=True):
                    conn.execute(
                        "INSERT INTO encoder_pin (set_id, pin_hash, created_at, created_by) VALUES (?, ?, ?, ?)"
                        " ON CONFLICT(set_id) DO UPDATE SET pin_hash = excluded.pin_hash, created_at = excluded.created_at, created_by = excluded.created_by",
                        (set_id, hash_pin(normalizar_pin(pin) or ""), agora, ctx.user.id),
                    )
                    audit.record(conn, agora, ctx.user.id, ctx.user.username, "encoder_pin_gerado", achado["name"], "")  # nunca o PIN
                break
            except sqlite3.IntegrityError:
                continue
        else:
            raise HTTPException(status_code=503, detail="Não foi possível gerar o PIN")
    return {"pin": pin, "gerado_em": agora}


@admin_router.patch("/{encoder_id}")
def renomear(
    set_id: int = Path(ge=1, le=_ID_MAX),
    encoder_id: int = Path(ge=1, le=_ID_MAX),
    ctx: Ctx = Depends(require_csrf),
    corpo: bytes = Depends(_ler_corpo),
    state: AppState = Depends(get_state),
) -> dict[str, Any]:
    body = validate_body(EncoderRename, parse_json(corpo))
    agora = int(state.clock.now())
    with db.connection(db.open_shared, state.settings.db_path) as conn:
        _own_set(conn, ctx, set_id)
        _own_encoder(conn, set_id, encoder_id)
        with db.transaction(conn, immediate=True):
            conn.execute("UPDATE encoder SET name = ? WHERE id = ?", (body.name, encoder_id))
        r = conn.execute(_SELECT_APARELHOS + " WHERE e.id = ?", (encoder_id,)).fetchone()
        return {"ok": True, "encoder": _aparelho_publico(r, agora)}


@admin_router.delete("/{encoder_id}")
def remover(
    set_id: int = Path(ge=1, le=_ID_MAX), encoder_id: int = Path(ge=1, le=_ID_MAX), ctx: Ctx = Depends(require_csrf), state: AppState = Depends(get_state)
) -> dict[str, Any]:
    """Apaga o aparelho e o historico dele (se o programa seguir enviando, ele reaparece como novo)."""
    with db.connection(db.open_shared, state.settings.db_path) as conn:
        _own_set(conn, ctx, set_id)
        _own_encoder(conn, set_id, encoder_id)
        with db.transaction(conn, immediate=True):
            conn.execute("DELETE FROM encoder WHERE id = ?", (encoder_id,))
    return {"ok": True}


# ---------------------------------------------------------------------------------------------- monitor (leitura)
def _leitura_publica(r: sqlite3.Row, estado: str) -> dict[str, Any] | None:
    if r["r_ts"] is None:
        return None
    medido = estado in _MEDIDO
    return {
        "ts": r["r_ts"], "recebida_em": r["received_at"], "situacao": r["situacao"],
        "bitrate_kbps": r["bitrate_kbps"] if medido else None, "lost_pct": r["lost_pct"] if medido else None,
        "congestion_pct": r["congestion_pct"] if medido else None, "fps": r["fps"] if medido else None,
        "cache_pct": r["cache_pct"] if medido else None, "detalhe": r["r_detalhe"] or "",
    }


@monitor_router.get("/{conjunto}/encoders")
def resumo(conjunto: int = Path(ge=1, le=_ID_MAX), ctx: Ctx = Depends(require_session), state: AppState = Depends(get_state)) -> dict[str, Any]:
    agora = int(state.clock.now())
    with db.connection(db.open_shared, state.settings.db_path) as conn:
        achado = _own_set(conn, ctx, conjunto)
        rows = conn.execute(_SELECT_APARELHOS + " WHERE e.set_id = ? ORDER BY e.id", (conjunto,)).fetchall()
        beat = conn.execute("SELECT last_heartbeat_at FROM worker_status WHERE worker = 'monitor'").fetchone()
        limiares = _limiares(conn, conjunto)
        pin = _pin_info(conn, conjunto)
    aparelhos = []
    for r in rows:
        publico = _aparelho_publico(r, agora)
        publico["atualizado_em"] = r["state_at"]
        publico["ultima_leitura"] = _leitura_publica(r, publico["estado"])
        aparelhos.append(publico)
    pior = max((a["estado"] for a in aparelhos), key=_SEVERITY.__getitem__, default=None)
    ativo = beat is not None and agora - beat["last_heartbeat_at"] <= STALE_SECONDS
    return {
        "conjunto": {"id": achado["id"], "nome": achado["name"]},
        "limiares": limiares,
        "servico": {"estado": "ok" if ativo else "parado", "atualizado_em": beat["last_heartbeat_at"] if beat else None},
        "pin": pin,
        "limite": state.settings.max_encoders_per_set,
        "resumo": {"estado": pior, "total": len(aparelhos)},
        "encoders": aparelhos,
    }


def _media(grupo: list[sqlite3.Row], coluna: str, casas: int) -> float | int | None:
    valores = [g[coluna] for g in grupo if g[coluna] is not None]
    if not valores:
        return None
    m = sum(valores) / len(valores)
    return round(m) if casas == 0 else round(m, casas)


@monitor_router.get("/{conjunto}/encoders/{encoder_id}/series")
def series(
    conjunto: int = Path(ge=1, le=_ID_MAX),
    encoder_id: int = Path(ge=1, le=_ID_MAX),
    intervalo: str = Query(default="1h", alias="range", max_length=4),
    ctx: Ctx = Depends(require_session),
    state: AppState = Depends(get_state),
) -> dict[str, Any]:
    if intervalo not in RANGES:
        raise ValidationFailed([{"loc": ["query", "range"], "msg": f"Use um destes: {', '.join(RANGES)}", "type": "value_error"}])
    fim = int(state.clock.now())
    inicio = fim - RANGES[intervalo]
    with db.connection(db.open_shared, state.settings.db_path) as conn:
        _own_set(conn, ctx, conjunto)
        _own_encoder(conn, conjunto, encoder_id)
        rows = conn.execute(
            "SELECT ts, estado, bitrate_kbps, lost_pct, congestion_pct, fps, cache_pct FROM encoder_samples"
            " WHERE encoder_id = ? AND ts >= ? AND ts <= ? ORDER BY ts",
            (encoder_id, inicio, fim),
        ).fetchall()
    passo = max(SAMPLE_STEP, -(-(fim - inicio) // MAX_POINTS))
    baldes: dict[int, list[sqlite3.Row]] = {}
    for r in rows:
        baldes.setdefault(r["ts"] if passo == SAMPLE_STEP else r["ts"] // passo * passo, []).append(r)
    pontos = []
    for ts, grupo in baldes.items():
        pontos.append({
            "ts": ts, "bitrate_kbps": _media(grupo, "bitrate_kbps", 0), "lost_pct": _media(grupo, "lost_pct", 2),
            "congestion_pct": _media(grupo, "congestion_pct", 1), "fps": _media(grupo, "fps", 1), "cache_pct": _media(grupo, "cache_pct", 1),
            "estado": max((g["estado"] for g in grupo), key=_SEVERITY.__getitem__),
        })
    faixas: list[dict[str, Any]] = []
    for p in pontos:  # faixa de estados: trechos seguidos com o mesmo estado (o fim de cada um e o inicio do proximo)
        if faixas and faixas[-1]["estado"] == p["estado"]:
            faixas[-1]["ate"] = p["ts"] + passo
        else:
            if faixas:
                faixas[-1]["ate"] = p["ts"]
            faixas.append({"de": p["ts"], "ate": p["ts"] + passo, "estado": p["estado"]})
    return {"encoder": encoder_id, "range": intervalo, "desde": inicio, "ate": fim, "passo_s": passo, "pontos": pontos, "faixas": faixas}


@monitor_router.get("/{conjunto}/encoders/{encoder_id}/eventos")
def eventos(
    conjunto: int = Path(ge=1, le=_ID_MAX),
    encoder_id: int = Path(ge=1, le=_ID_MAX),
    limite: int = Query(default=EVENTS_DEFAULT, ge=1, le=EVENTS_MAX),
    ctx: Ctx = Depends(require_session),
    state: AppState = Depends(get_state),
) -> dict[str, Any]:
    with db.connection(db.open_shared, state.settings.db_path) as conn:
        _own_set(conn, ctx, conjunto)
        _own_encoder(conn, conjunto, encoder_id)
        rows = conn.execute(
            "SELECT id, ts, tipo, detalhe FROM encoder_events WHERE encoder_id = ? ORDER BY ts DESC, id DESC LIMIT ?", (encoder_id, limite)
        ).fetchall()
    return {"eventos": [{"id": r["id"], "encoder_id": encoder_id, "ts": r["ts"], "tipo": r["tipo"], "detalhe": r["detalhe"]} for r in rows]}
