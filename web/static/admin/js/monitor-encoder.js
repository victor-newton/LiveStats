// @ts-check
// Monitor do encoder (D74): o monitor mede o ENVIO dos encoders (OBS, vMix, Blackmagic). Um programa Windows consulta os
// aparelhos e manda as leituras ao servidor com o PIN do conjunto. Esta seção da tela do monitor traz: PIN (mostrado uma
// vez), lista de aparelhos (renomear/remover), como conectar, cartões de estado com gráficos, limites e avisos do Telegram.
// Dados: GET /api/admin/sets/{id}/encoders (PIN e aparelhos), GET /api/monitor/{id}/encoders (estado e última leitura),
// /series e /eventos por aparelho. Texto do servidor só entra por textContent; gráficos são SVG montado pelo JS (CSP).

import { api, errorText } from './api.js';
import { showMessage, clearMessage } from './dom.js';
import { h } from './h.js';
import { write, sessionLost, isPasswordRequired, passwordRequired } from './net.js';
import { state, setById } from './store.js';
import { equilibrar } from './grade.js';
import { nowSec, fmtDec, relTime, hhmm, DASH } from './util.js';
import { achatar } from './monitor-resumo.js';
import { fmtBitrate, fmtFps, STATE_TEXT, stateKey } from './monitor-util.js';
import {
  lineChart, healthStrip, axisText, rangeText, mountChart, attachLineHover, attachStripHover,
} from './monitor-charts.js';

const SERIES_MS = 30000;
/** Período (s) -> valor de `range` da api. */
const RANGE_API = /** @type {Record<number, string>} */ ({ 3600: '1h', 21600: '6h', 86400: '24h', 604800: '7d' });
const ARM_MS = 5000;
/** Programa do Windows: arquivo de uma Release do GitHub, sempre a mais nova (não passa pelo servidor do painel). */
const DOWNLOAD = 'https://github.com/victor-newton/LiveStats/releases/latest/download/LiveStatsEncoder.zip';
const ACENTOS = ['acc-indigo', 'acc-cyan', 'acc-emerald', 'acc-rose', 'acc-amber'];
/** Padrões dos limites do encoder (iguais aos do contrato). */
const PADRAO = { bitrate_pct: 60, lost_warn_pct: 1, lost_bad_pct: 5, no_signal_s: 15 };
/** Campos dos limites: chave, rótulo, unidade, mínimo, máximo. */
const CAMPOS = [
  ['bitrate_pct', 'Ruim se o bitrate cair abaixo de', '% do normal (mediana de 10 min)', 10, 100],
  ['lost_warn_pct', 'Atenção se frames perdidos passarem de', '%', 0, 100],
  ['lost_bad_pct', 'Ruim se frames perdidos passarem de', '%', 1, 100],
  ['no_signal_s', 'Sem sinal se um aparelho ficar mudo por', 'segundos', 15, 120],
];
/** @type {Record<string, string>} */
const TIPO_NOME = { obs: 'OBS', vmix: 'vMix', blackmagic: 'Blackmagic' };
/** @type {Record<string, string>} */
const PROTOCOLO = { obs: 'obs-websocket', vmix: 'API 8088', blackmagic: 'REST' };
/** @type {Record<string, string>} */
const SITUACAO = {
  transmitindo: 'transmitindo', parado: 'parado', conectando: 'conectando', interrompido: 'interrompido',
  senha_recusada: 'senha recusada', ws_desligado: 'WebSocket desligado', inacessivel: 'inacessível',
};
/** Passos de "Como conectar" por tipo (o texto em negrito vai entre os pares de `**`). @type {Record<string, {passos: string[], nota: string}>} */
const PASSOS = {
  obs: {
    passos: [
      'No OBS: **Ferramentas, Configurações do Servidor WebSocket**, marque "Ativar" e defina uma senha.',
      'Libere a porta 4455 no firewall do Windows do computador do OBS.',
      'No programa do LiveStats, cole o PIN e use "Adicionar aparelho" com o IP deste OBS.',
    ],
    nota: 'O programa lê bitrate, frames perdidos, congestionamento e FPS do OBS.',
  },
  vmix: {
    passos: [
      'No vMix: **Configurações, Web Controller**, deixe a API habilitada (porta 8088).',
      'Libere a porta 8088 no firewall do Windows do computador do vMix.',
      'No programa do LiveStats, cole o PIN e use "Adicionar aparelho" com o IP deste vMix.',
    ],
    nota: 'vMix: só informa transmitindo ou parado pela rede.',
  },
  blackmagic: {
    passos: [
      'No Blackmagic Streaming Encoder ou Web Presenter, confirme que ele está na mesma rede do computador do programa.',
      'Anote o IP do aparelho (aparece no visor ou no Blackmagic Setup).',
      'No programa do LiveStats, cole o PIN e use "Adicionar aparelho" com este IP.',
    ],
    nota: 'Blackmagic: informe o IP; o programa só lê estado, bitrate e cache e nunca lê a chave de transmissão.',
  },
};
/** Métricas com gráfico: campo, título, cor, formato. */
const METRICAS = /** @type {[string, string, string, (v: number) => string, number][]} */ ([
  ['bitrate_kbps', 'Bitrate', '#a5b4fc', fmtBitrate, 0],
  ['lost_pct', 'Frames perdidos', '#ff8a5c', (v) => fmtPct(v), 5],
  ['congestion_pct', 'Congestão', '#f5b546', (v) => fmtPct(v), 5],
  ['fps', 'FPS', '#67e8f9', fmtFps, 0],
  ['cache_pct', 'Cache', '#e879f9', (v) => fmtPct(v), 5],
]);

/** @type {Record<string, any>} */
const R = {};
let gen = 0;
let period = 3600;
/** @type {{setId: number, data: any} | null} */
let adm = null;
/** @type {{setId: number, data: any} | null} */
let mon = null;
/** @type {Map<number, any>} */
let series = new Map();
/** @type {Map<number, any[]>} */
let eventos = new Map();
let lastSeriesAt = 0;
let problem = '';
let busy = false;
/** PIN recém-gerado: só existe aqui (memória), nunca é guardado nem lido de novo. */
let novoPin = '';
let tipo = 'obs';
let limKey = '';
let limDirty = false;
let nomeSet = '';
/** @type {Map<number, any>} */
let devs = new Map();
/** @type {Map<number, any>} */
let cards = new Map();
let semLimite = '';

/** @param {HTMLElement} node @param {string} text */
function setTxt(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

/** @param {unknown} v @returns {string} */
function fmtPct(v) {
  return typeof v === 'number' && Number.isFinite(v) ? `${fmtDec(v, v < 10 ? 1 : 0)}%` : DASH;
}

/** @param {unknown} ts @returns {string} */
function haTexto(ts) {
  return typeof ts === 'number' && Number.isFinite(ts) ? relTime(ts) : 'sem leitura';
}

/** @param {number} ts @returns {string} */
function dataHora(ts) {
  return new Date(ts * 1000).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

/** @param {HTMLElement} el @param {number} minItem @returns {HTMLElement} */
function equilibrado(el, minItem) {
  equilibrar(el, { minItem });
  return el;
}

/**
 * Botão de duas etapas (`.danger.armed`): o 1º clique pede confirmação e volta ao normal em 5 s; o 2º executa.
 * @param {HTMLElement} btn @param {() => string} texto @param {() => void} acao @param {HTMLElement} [aviso] mostrado enquanto armado
 * @param {() => boolean} [exige] falso = nada a perder: o clique age direto
 */
function duasEtapas(btn, texto, acao, aviso, exige = () => true) {
  let armado = false;
  let original = '';
  /** @type {number | null} */
  let timer = null;
  const reset = () => {
    if (!armado) return;
    armado = false;
    btn.textContent = original;
    btn.classList.remove('armed');
    if (aviso) aviso.hidden = true;
  };
  btn.addEventListener('click', () => {
    if (!armado && !exige()) { acao(); return; }
    if (!armado) {
      armado = true;
      original = btn.textContent || '';
      btn.textContent = texto();
      btn.classList.add('armed');
      if (aviso) aviso.hidden = false;
      timer = window.setTimeout(reset, ARM_MS);
      return;
    }
    if (timer !== null) clearTimeout(timer);
    reset();
    acao();
  });
}

/** Pílula do aparelho (bolinha + texto). @param {string} estado @returns {HTMLElement} */
function pilula(estado) {
  const k = stateKey(estado);
  return h('span', { class: `pill mon-${k}` }, h('i', { class: 'dot', 'aria-hidden': 'true' }), h('span', { class: 'pill-text', text: STATE_TEXT[k] }));
}

/** @param {HTMLElement} pill @param {string} estado @param {string} texto @param {string} [detalhe] */
function setPilula(pill, estado, texto, detalhe) {
  const cls = `pill mon-${stateKey(estado)}`;
  if (pill.className !== cls) pill.className = cls;
  const t = /** @type {HTMLElement} */ (pill.querySelector('.pill-text'));
  setTxt(t, texto);
  if (detalhe) pill.title = detalhe; else pill.removeAttribute('title');
}

/** Texto da pílula da lista de aparelhos. @param {string} estado @returns {string} */
function textoLista(estado) {
  if (estado === 'bom') return 'Conectado';
  if (estado === 'inativa') return 'Desconectado';
  return STATE_TEXT[stateKey(estado)];
}

/** @param {string} t @returns {number | null} */
function intOf(t) {
  const s = t.trim();
  return /^\d+$/.test(s) ? Number(s) : null;
}

/** Texto com **negrito** para um nó (sem HTML). @param {string} t @returns {Node[]} */
function ricoTexto(t) {
  return t.split('**').map((parte, i) => (i % 2 ? h('b', { text: parte }) : document.createTextNode(parte)));
}

/**
 * Monta a seção (uma vez) e devolve os nós para a tela do monitor.
 * @returns {HTMLElement}
 */
export function initEncoders() {
  // ---- PIN
  R.titulo = h('span', { id: 'encTitulo', text: 'Encoders do conjunto' });
  R.resumoPill = pilula('sem_dados');
  R.pinTxt = h('div', { class: 'pin', id: 'encPin', 'aria-label': 'PIN do conjunto' });
  R.copiar = h('button', { type: 'button', class: 'btn btn-primary', id: 'encCopiar', text: 'Copiar PIN', hidden: true });
  R.baixar = h('a', { class: 'btn', id: 'encBaixar', href: DOWNLOAD, target: '_blank', rel: 'noopener noreferrer', title: 'Sempre baixa a versão mais nova', text: 'Baixar o programa para Windows' });
  R.gerar = h('button', { type: 'button', class: 'btn', id: 'encGerar', text: 'Gerar PIN' });
  R.aviso = h('span', { class: 'hint', id: 'encArmAviso', hidden: true, text: 'Volta ao normal em 5 s se você não confirmar. Cada aparelho precisa do PIN novo.' });
  R.msg = h('p', { class: 'msg', id: 'encMsg', role: 'status', hidden: true });
  R.pinHint = h('p', { class: 'hint', id: 'encPinHint' });
  R.copiar.addEventListener('click', () => void copiarPin());
  duasEtapas(R.gerar, () => {
    const n = devs.size;
    return n > 0 ? `Confirmar: desconectar ${n} ${n === 1 ? 'aparelho' : 'aparelhos'}` : 'Confirmar: gerar PIN novo';
  }, () => void gerarPin(), R.aviso, () => !!(adm && adm.data.pin && adm.data.pin.existe));
  R.pinCard = h('section', { class: 'card glow-card acc-indigo', id: 'encPinCard', 'aria-labelledby': 'encTitulo' },
    h('div', { class: 'card-title' }, R.titulo, R.resumoPill),
    R.pinHint,
    h('div', { class: 'pin-box' }, R.pinTxt, R.copiar, R.baixar, R.gerar),
    h('p', { class: 'hint', id: 'encBaixarNota', text: 'Sempre baixa a versão mais nova do programa (arquivo LiveStatsEncoder.zip, no GitHub).' }),
    h('div', { class: 'row' }, R.aviso),
    R.msg);

  // ---- aparelhos
  R.limiteAviso = h('div', { class: 'mon-alert', id: 'encLimite', role: 'status', hidden: true });
  R.listaEstado = h('p', { class: 'loading', id: 'encListaEstado', role: 'status', text: 'Carregando os aparelhos…' });
  R.lista = equilibrado(h('div', { class: 'aparelhos', id: 'encLista' }), 300);
  R.nota = h('p', { class: 'prev-nota', id: 'encNota' });

  // ---- como conectar
  R.tipos = h('div', { class: 'tipo', role: 'group', 'aria-label': 'Tipo de aparelho', id: 'encTipos' });
  for (const k of Object.keys(TIPO_NOME)) {
    const b = h('button', { class: 'mon-lg', type: 'button', 'aria-pressed': String(k === tipo), 'data-tipo': k }, h('i', { class: 'mon-lg-dot', 'aria-hidden': 'true' }), TIPO_NOME[k]);
    b.addEventListener('click', () => { tipo = k; renderComoConectar(); });
    R.tipos.appendChild(b);
  }
  R.passos = h('ol', { class: 'passos', id: 'encPassos' });
  R.tipoNota = h('p', { class: 'hint', id: 'encTipoNota' });
  R.como = h('section', { class: 'card glow-card acc-amber', id: 'encComo', 'aria-labelledby': 'encComoT' },
    h('div', { class: 'card-title' }, h('span', { id: 'encComoT', text: 'Como conectar' })), R.tipos, R.passos, R.tipoNota);

  // ---- estado dos aparelhos
  R.alerta = h('div', { class: 'mon-alert', id: 'encAlert', role: 'status', hidden: true });
  const tile = (/** @type {string} */ titulo, /** @type {string} */ id) => {
    const v = h('b', { class: 'num', id });
    const sub = h('span', { id: `${id}Sub` });
    return { root: h('section', { class: 'card glow-card mon-tile', id: `${id}Tile` }, h('small', { text: titulo }), v, sub), v, sub };
  };
  R.t1 = tile('Sinais bons', 'encTileBom');
  R.t1.root.classList.add('acc-emerald');
  R.t2 = tile('Bitrate somado', 'encTileSoma');
  R.t2.root.classList.add('acc-indigo');
  R.t3 = tile('Maior perda de frames', 'encTilePerda');
  R.t3.root.classList.add('acc-cyan');
  R.estado = h('p', { class: 'loading', id: 'encEstado', role: 'status', text: 'Carregando o monitor dos aparelhos…' });
  R.grid = equilibrado(h('div', { class: 'mon-grid-cards', id: 'encCards' }), 340);
  R.legenda = h('div', { class: 'mon-legend', role: 'group', 'aria-label': 'Regras dos estados', id: 'encLegenda' });

  // ---- limites
  R.limites = construirLimites();

  // ---- Telegram
  R.tg = h('div', { id: 'encTelegram', class: 'enc-tg' });

  R.root = h('div', { class: 'enc-sec', id: 'encSec' },
    h('h2', { class: 'enc-h', text: 'PIN do conjunto e aparelhos' }),
    R.pinCard, R.limiteAviso, R.listaEstado, R.lista, R.nota, R.como,
    h('h2', { class: 'enc-h', text: 'Estado dos aparelhos' }),
    R.alerta,
    equilibrado(h('div', { class: 'mon-tiles' }, R.t1.root, R.t2.root, R.t3.root), 200),
    R.estado, R.grid, R.legenda,
    h('h2', { class: 'enc-h', text: 'Limites' }),
    R.limites.root,
    h('h2', { class: 'enc-h', text: 'Avisos no Telegram' }),
    R.tg);
  renderComoConectar();
  renderLegenda();
  renderTelegram();
  return R.root;
}

/** Cartão dos limites (valem para todos os aparelhos do conjunto). */
function construirLimites() {
  /** @type {Record<string, HTMLInputElement>} */
  const inputs = {};
  /** @type {Record<string, HTMLElement>} */
  const erros = {};
  const campos = CAMPOS.map(([key, rotulo, unidade, min, max]) => {
    const id = `encLim_${key}`;
    const input = /** @type {HTMLInputElement} */ (h('input', {
      id, type: 'number', min: String(min), max: String(max), step: '1', inputmode: 'numeric', class: 'num', 'aria-describedby': `${id}_e`,
    }));
    input.addEventListener('input', () => { limDirty = true; input.removeAttribute('aria-invalid'); validarLimites(); });
    inputs[String(key)] = input;
    const err = h('p', { class: 'msg err', id: `${id}_e`, role: 'alert', hidden: true });
    erros[String(key)] = err;
    return h('div', { class: 'field lim-row' },
      h('label', { for: id, text: String(rotulo) }),
      h('div', { class: 'unit' }, input, h('span', { text: String(unidade) })), err);
  });
  const msg = h('p', { class: 'msg', id: 'encLimMsg', role: 'status', hidden: true });
  const salvar = /** @type {HTMLButtonElement} */ (h('button', { type: 'button', class: 'btn btn-primary', id: 'encLimSalvar', text: 'Salvar limites' }));
  const padrao = h('button', { type: 'button', class: 'btn btn-ghost', id: 'encLimPadrao', text: 'Restaurar padrão' });
  const nota = h('small', { id: 'encLimNota', text: 'Cada aparelho é comparado com o próprio normal' });
  salvar.addEventListener('click', () => void salvarLimites());
  padrao.addEventListener('click', () => {
    for (const [k, v] of Object.entries(PADRAO)) { inputs[k].value = String(v); inputs[k].removeAttribute('aria-invalid'); }
    limDirty = true;
    clearMessage(msg);
    validarLimites();
  });
  const root = h('section', { class: 'card glow-card acc-amber', id: 'encLimites', 'aria-labelledby': 'encLimT' },
    h('div', { class: 'card-title' }, h('span', { id: 'encLimT', text: 'Limites do sinal' }), nota),
    equilibrado(h('div', { class: 'lim-grid' }, ...campos), 260),
    h('div', { class: 'row' }, salvar, padrao), msg);
  return { root, inputs, erros, msg, salvar, nota, saving: false };
}

/** Confere a coerência dos limites digitados e trava o Salvar. @returns {boolean} true se está tudo certo */
function validarLimites() {
  const L = R.limites;
  const v = (/** @type {string} */ k) => intOf(L.inputs[k].value);
  /** @type {Record<string, string>} */
  const problemas = {};
  for (const [key, , , min, max] of CAMPOS) {
    const n = v(String(key));
    if (n === null || n < Number(min) || n > Number(max)) problemas[String(key)] = `Use um número inteiro de ${min} a ${max}.`;
  }
  const lw = v('lost_warn_pct');
  const lb = v('lost_bad_pct');
  if (!problemas.lost_bad_pct && lw !== null && lb !== null && lb <= lw) problemas.lost_bad_pct = 'Precisa ser maior que o limite de Atenção.';
  const br = v('bitrate_pct');
  const aviso = adm && mon && mon.data && mon.data.limiares ? mon.data.limiares.bitrate_warn_pct : null;
  if (!problemas.bitrate_pct && br !== null && typeof aviso === 'number' && br >= aviso) {
    problemas.bitrate_pct = `Precisa ser menor que o limite de Atenção do bitrate (${aviso}%).`;
  }
  for (const [key] of CAMPOS) {
    const k = String(key);
    const err = L.erros[k];
    const input = L.inputs[k];
    err.hidden = !problemas[k];
    setTxt(err, problemas[k] || '');
    if (problemas[k]) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
  }
  const ok = Object.keys(problemas).length === 0;
  L.salvar.disabled = L.saving || !ok;
  return ok;
}

async function salvarLimites() {
  const id = state.route.setId;
  const L = R.limites;
  if (id === null || !validarLimites()) return;
  const atuais = mon && mon.data && mon.data.limiares ? mon.data.limiares : {};
  /** @type {Record<string, number>} */
  const body = {};
  for (const k of ['bitrate_warn_pct', 'confirm_s']) if (typeof atuais[k] === 'number') body[k] = atuais[k];
  for (const [key] of CAMPOS) body[String(key)] = /** @type {number} */ (intOf(L.inputs[String(key)].value));
  L.msg.className = 'msg err';
  L.saving = true;
  L.salvar.disabled = true;
  try {
    const resp = await write('PUT', `/api/monitor/${id}/limiares`, body, L.msg);
    if (!resp) return;
    limDirty = false;
    limKey = '';
    if (mon && mon.setId === id && resp.data && resp.data.limiares) mon.data.limiares = resp.data.limiares;
    L.msg.className = 'msg ok';
    showMessage(L.msg, 'Limites salvos. Valem a partir das próximas medições.');
    renderLimites();
  } finally {
    L.saving = false;
    validarLimites();
  }
}

/** Preenche os campos com o que o servidor tem, sem atropelar quem está digitando. */
function renderLimites() {
  const lim = mon && mon.setId === state.route.setId && mon.data ? mon.data.limiares : null;
  if (!lim) return;
  const key = JSON.stringify(lim);
  setTxt(R.limites.nota, lim.padrao ? 'Usando os padrões. Cada aparelho é comparado com o próprio normal' : 'Personalizados. Cada aparelho é comparado com o próprio normal');
  if (key === limKey) return;
  limKey = key;
  for (const [k] of CAMPOS) {
    const v = lim[String(k)];
    const campo = R.limites.inputs[String(k)];
    if (limDirty && campo.value !== '') continue; // quem está digitando não é atropelado; só os campos vazios são preenchidos
    campo.value = typeof v === 'number' ? String(v) : String(/** @type {any} */ (PADRAO)[String(k)]);
  }
  validarLimites();
}

function renderComoConectar() {
  for (const b of R.tipos.children) b.setAttribute('aria-pressed', String(b.getAttribute('data-tipo') === tipo));
  const p = PASSOS[tipo];
  R.passos.replaceChildren(...p.passos.map((t) => h('li', null, h('span', null, ...ricoTexto(t)))));
  setTxt(R.tipoNota, p.nota);
}

function renderLegenda() {
  const regra = (/** @type {string} */ estado, /** @type {string} */ texto) =>
    h('span', { class: `pill mon-${estado}` }, h('i', { class: 'dot', 'aria-hidden': 'true' }), h('span', { class: 'pill-text', text: texto }));
  R.legenda.replaceChildren(
    regra('atencao', 'Atenção: frames perdidos acima de 1%, ou bitrate abaixo de 80% do normal com congestionamento junto'),
    regra('ruim', 'Ruim: bitrate abaixo de 60% do normal, frames perdidos acima de 5% ou OBS reconectando'),
    regra('sem_sinal', 'Sem sinal: mudo por mais de 15 s'));
}

/** Exemplos do que chega no Telegram (o bot atual; confirma antes de avisar e avisa quando volta ao normal). */
function renderTelegram() {
  const nome = nomeSet || 'Copa';
  R.tg.replaceChildren(
    h('p', { class: 'hint', text: 'Exemplos do que chega no Telegram, pelo bot atual. As regras de aviso ficam em "Alertas por Telegram".' }),
    h('div', { class: 'msg-tg', text: `🔴 ${nome} — "OBS · ILHA-PC" em estado Ruim\nBitrate 3.100 kbps (normal 8.000) · frames perdidos 6%\nDesde 22:09:30` }),
    h('div', { class: 'msg-tg', text: `⚫ ${nome} — "OBS · NOTE-REPORTER" parou de enviar dados\nÚltimo sinal às 22:11:02. Pode ser o programa fechado, o computador desligado ou a internet.` }),
    h('p', { class: 'prev-nota', text: 'Mantém a regra atual: confirmar antes de avisar e avisar quando voltar ao normal.' }));
}

// ---------------------------------------------------------------------------------------------------------- PIN e programa

async function copiarPin() {
  if (!novoPin) return;
  let texto = 'PIN copiado';
  try {
    await navigator.clipboard.writeText(novoPin);
  } catch (e) {
    const sel = window.getSelection();
    if (sel) sel.selectAllChildren(R.pinTxt);
    texto = 'Selecionado (Ctrl+C)';
  }
  R.msg.className = 'msg ok';
  showMessage(R.msg, texto);
}

async function gerarPin() {
  const id = state.route.setId;
  if (id === null) return;
  R.gerar.disabled = true;
  try {
    const resp = await write('POST', `/api/admin/sets/${id}/encoders/pin`, {}, R.msg);
    if (!resp) { R.msg.className = 'msg err'; return; }
    const pin = resp.data && typeof resp.data.pin === 'string' ? resp.data.pin : '';
    if (!pin) { R.msg.className = 'msg err'; showMessage(R.msg, 'O servidor não devolveu o PIN. Tente de novo.'); return; }
    novoPin = pin;
    const em = resp.data && typeof resp.data.gerado_em === 'number' ? resp.data.gerado_em : Math.floor(nowSec());
    if (adm && adm.setId === id) adm.data.pin = { existe: true, gerado_em: em };
    else adm = { setId: id, data: { pin: { existe: true, gerado_em: em }, limite: 30, encoders: [] } };
    R.msg.className = 'msg ok';
    showMessage(R.msg, 'PIN gerado. Anote agora: ele não aparece de novo. O PIN antigo parou de valer.');
    renderPin();
    R.copiar.focus();
  } finally {
    R.gerar.disabled = false;
  }
}

function renderPin() {
  const setId = state.route.setId;
  const a = adm && adm.setId === setId ? adm.data : null;
  const pin = a ? a.pin : null;
  const existe = !!(pin && pin.existe);
  if (novoPin) {
    R.pinTxt.classList.remove('sem');
    setTxt(R.pinTxt, novoPin);
    setTxt(R.pinHint, 'Este é o PIN do conjunto. Ele aparece só agora: copie e cole no programa. Para ver outro, gere um PIN novo.');
  } else {
    R.pinTxt.classList.add('sem');
    setTxt(R.pinTxt, !a ? 'Carregando…' : existe && typeof pin.gerado_em === 'number' ? `PIN gerado em ${dataHora(pin.gerado_em)}` : 'Nenhum PIN gerado ainda');
    setTxt(R.pinHint, existe
      ? 'O PIN não pode ser mostrado de novo. Perdeu? Gere um novo: os programas com o PIN antigo desconectam na hora.'
      : 'Gere o PIN do conjunto e cole no programa do Windows para os aparelhos aparecerem aqui sozinhos.');
  }
  R.copiar.hidden = !novoPin;
  R.gerar.disabled = !a;
  if (!R.gerar.classList.contains('armed')) setTxt(R.gerar, existe ? 'Gerar novo PIN' : 'Gerar PIN');
  R.gerar.classList.toggle('danger', existe);
  R.gerar.classList.toggle('btn-primary', !existe);
}

// ---------------------------------------------------------------------------------------------------------- aparelhos

/** @param {any} e dados do aparelho @returns {any} */
function novoDev(e) {
  const nome = h('b', { class: 'enc-nome' });
  const sub = h('small');
  const pill = pilula('sem_dados');
  const aviso = h('p', { class: 'hint', hidden: true, text: 'Se o programa ainda estiver ligado, o aparelho volta sozinho para a lista.' });
  const renomear = h('button', { type: 'button', class: 'btn btn-ghost', text: 'Renomear' });
  const remover = h('button', { type: 'button', class: 'btn btn-ghost danger', text: 'Remover' });
  const msg = h('p', { class: 'msg err', role: 'alert', hidden: true });
  const edit = h('form', { class: 'row enc-edit', hidden: true });
  const campo = /** @type {HTMLInputElement} */ (h('input', { type: 'text', maxlength: '60', 'aria-label': 'Novo nome do aparelho', autocomplete: 'off' }));
  const ok = h('button', { type: 'submit', class: 'btn btn-primary', text: 'Salvar nome' });
  const cancelar = h('button', { type: 'button', class: 'btn btn-ghost', text: 'Cancelar' });
  edit.append(campo, ok, cancelar);
  const acoes = h('div', { class: 'row' }, renomear, remover);
  const root = h('div', { class: 'card glow-card glow-soft apar', 'data-enc': String(e.id) },
    h('div', { class: 'row sp' }, h('div', { class: 'nome' }, nome, sub), pill), acoes, edit, aviso, msg);
  const d = { id: e.id, root, nome, sub, pill, aviso, renomear, remover, msg, edit, campo, acoes, data: e, cls: '' };
  const fechar = () => { edit.hidden = true; acoes.hidden = false; };
  renomear.addEventListener('click', () => {
    campo.value = String(d.data.name || '');
    edit.hidden = false;
    acoes.hidden = true;
    clearMessage(msg);
    campo.focus();
    campo.select();
  });
  cancelar.addEventListener('click', () => { fechar(); renomear.focus(); });
  campo.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') { fechar(); renomear.focus(); } });
  edit.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const novo = campo.value.trim();
    if (!novo || novo.length > 60) { showMessage(msg, 'Use de 1 a 60 caracteres.'); return; }
    void (async () => {
      ok.disabled = true;
      try {
        const id = state.route.setId;
        const resp = await write('PATCH', `/api/admin/sets/${id}/encoders/${d.id}`, { name: novo }, msg);
        if (!resp) return;
        d.data.name = novo;
        fechar();
        void carregar(true);
        renomear.focus();
      } finally {
        ok.disabled = false;
      }
    })();
  });
  duasEtapas(remover, () => 'Confirmar: apagar histórico', () => void remove(d), aviso);
  return d;
}

/** @param {any} d */
async function remove(d) {
  const id = state.route.setId;
  const resp = await write('DELETE', `/api/admin/sets/${id}/encoders/${d.id}`, undefined, d.msg);
  if (!resp) return;
  devs.delete(d.id);
  d.root.remove();
  cards.get(d.id)?.root.remove();
  cards.delete(d.id);
  void carregar(true);
}

/** @param {any} d @param {any} e @param {number} i */
function atualizarDev(d, e, i) {
  d.data = e;
  const cls = `card glow-card glow-soft ${ACENTOS[i % ACENTOS.length]} apar`;
  if (d.cls !== cls) { d.cls = cls; d.root.className = cls; }
  setTxt(d.nome, String(e.name || ''));
  const k = stateKey(e.estado);
  const quando = e.estado === 'inativa' || e.estado === 'sem_sinal' ? `última leitura ${haTexto(e.last_seen_at)}` : haTexto(e.last_seen_at);
  setTxt(d.sub, `${PROTOCOLO[e.kind] || 'aparelho'} · ${quando}`);
  setPilula(d.pill, k, textoLista(k), e.detalhe || '');
}

function renderLista() {
  const setId = state.route.setId;
  const a = adm && adm.setId === setId ? adm.data : null;
  /** @type {any[]} */
  const lista = a && Array.isArray(a.encoders) ? a.encoders : [];
  R.listaEstado.hidden = !!a && lista.length > 0;
  if (!a) setTxt(R.listaEstado, problem ? 'Não foi possível ler os aparelhos agora.' : 'Carregando os aparelhos…');
  else if (!lista.length) setTxt(R.listaEstado, a.pin && a.pin.existe
    ? 'Nenhum aparelho conectou ainda. Abra o programa no computador da rede, cole o PIN e adicione os aparelhos: eles aparecem aqui sozinhos.'
    : 'Nenhum aparelho ainda. Gere o PIN, instale o programa e adicione os aparelhos: eles aparecem aqui sozinhos.');
  const vistos = new Set();
  lista.forEach((e, i) => {
    vistos.add(e.id);
    let d = devs.get(e.id);
    if (!d) { d = novoDev(e); devs.set(e.id, d); R.lista.appendChild(d.root); }
    atualizarDev(d, e, i);
  });
  for (const [id, d] of devs) if (!vistos.has(id)) { d.root.remove(); devs.delete(id); }
  const limite = a && typeof a.limite === 'number' ? a.limite : 30;
  setTxt(R.nota, `Até ${limite} aparelhos por conjunto (o mestre pode mudar). Passou do limite, o aparelho novo é recusado com aviso aqui.`);
  const cheio = a !== null && lista.length >= limite;
  R.limiteAviso.hidden = !cheio;
  const txt = cheio ? `Limite de ${limite} aparelhos atingido: aparelhos novos serão recusados. Remova um aparelho ou peça ao mestre para aumentar o limite.` : '';
  if (txt !== semLimite) { semLimite = txt; setTxt(R.limiteAviso, txt); }
  R.titulo.textContent = nomeSet ? `Encoders do conjunto "${nomeSet}"` : 'Encoders do conjunto';
}

// ---------------------------------------------------------------------------------------------------------- cartões de estado

/** @param {any} e */
function novoCard(e) {
  const pid = `encCard${e.id}`;
  const nome = h('b', { id: `${pid}N` });
  const small = h('small');
  const live = h('span', { class: 'mon-live' }, h('i', { 'aria-hidden': 'true' }), h('span'));
  const pill = pilula('sem_dados');
  const tog = h('button', { type: 'button', class: 'btn btn-ghost btn-sm mon-tog', 'aria-expanded': 'false', text: 'Gráficos' });
  const stats = h('div', { class: 'mon-stats' });
  const detail = h('p', { class: 'mon-detail' });
  const soVmix = h('p', { class: 'mon-detail enc-vmix', text: 'Pela rede o vMix só informa se está transmitindo', hidden: true });
  const evento = h('p', { class: 'mon-detail enc-evento', hidden: true });
  const empty = h('p', { class: 'empty', text: 'Sem dados no período.', hidden: true });
  const axis = h('div', { class: 'mon-axis-x' });
  /** @type {Record<string, any>} */
  const graficos = {};
  const blocos = [];
  for (const [campo, titulo] of METRICAS) {
    const val = h('b', { class: 'num' });
    const cab = h('div', { class: 'mon-ct', hidden: true }, h('span', { text: titulo }), val);
    const box = h('div', { class: 'mon-chart-box', hidden: true });
    graficos[campo] = { cab, box, val };
    blocos.push(cab, box);
  }
  const faixaCab = h('div', { class: 'mon-ct' }, h('span', { text: 'Saúde do sinal' }));
  const faixa = h('div', { class: 'mon-chart-box' });
  const root = h('article', { class: 'card glow-card mon-card', 'aria-labelledby': `${pid}N`, 'data-enc': String(e.id) },
    h('div', { class: 'mon-card-h' }, h('span', { class: 'mon-name' }, nome, small), live, pill, tog),
    stats, soVmix, detail, evento, ...blocos, faixaCab, faixa, empty, axis);
  const c = { id: e.id, root, nome, small, live, pill, stats, soVmix, detail, evento, empty, axis, graficos, faixa, faixaCab, e, cls: '', chaves: '', w: 0, ro: /** @type {ResizeObserver} */ (/** @type {unknown} */ (null)) };
  tog.addEventListener('click', () => {
    const abre = !root.classList.contains('abre');
    root.classList.toggle('abre', abre);
    tog.setAttribute('aria-expanded', String(abre));
    tog.textContent = abre ? 'Ocultar gráficos' : 'Gráficos';
  });
  let quadro = 0;
  c.ro = new ResizeObserver(() => {
    const w = Math.round(faixa.clientWidth);
    if (!w || Math.abs(w - c.w) < 2 || quadro) return;
    quadro = requestAnimationFrame(() => { quadro = 0; c.chaves = ''; atualizarCard(c, c.e, 0); });
  });
  c.ro.observe(faixa);
  return c;
}

/** Números de cada tipo de aparelho. @param {any} e @returns {[string, string, boolean][]} rótulo, valor, é número */
export function numeros(e) {
  const k = e.kind;
  const lido = e.estado !== 'sem_dados' && e.estado !== 'inativa' && e.estado !== 'sem_sinal';
  const n = (/** @type {unknown} */ v, /** @type {(x: number) => string} */ f) => (lido && typeof v === 'number' ? f(v) : DASH);
  const sit = SITUACAO[e.situacao] || DASH;
  const estado = !lido ? DASH : e.situacao === 'transmitindo' ? 'No ar' : sit.charAt(0).toUpperCase() + sit.slice(1);
  if (k === 'vmix') return [['Estado', estado, false]]; // pela rede o vMix só informa se transmite
  if (k === 'blackmagic') {
    return [['Bitrate', n(e.bitrate_kbps, fmtBitrate), true], ['Cache', n(e.cache_pct, fmtPct), true], ['Estado', estado, false], ['Última leitura', haTexto(e.ts ?? e.last_seen_at), false]];
  }
  return [['Bitrate', n(e.bitrate_kbps, fmtBitrate), true], ['Perdidos', n(e.lost_pct, fmtPct), true], ['Congestão', n(e.congestion_pct, fmtPct), true], ['FPS', n(e.fps, fmtFps), true]];
}

/** @param {any} c @param {any} e @param {number} i */
function atualizarCard(c, e, i) {
  c.e = e;
  const cls = `card glow-card ${ACENTOS[i % ACENTOS.length]} mon-card${c.root.classList.contains('abre') ? ' abre' : ''}`;
  if (c.cls !== cls.replace(' abre', '')) { c.cls = cls.replace(' abre', ''); c.root.className = cls; }
  const parado = !!(mon && mon.data && mon.data.servico && mon.data.servico.estado === 'parado');
  const estado = parado && e.estado !== 'inativa' ? 'sem_dados' : e.estado;
  setTxt(c.nome, String(e.nome || e.name || ''));
  const ts = e.ts ?? e.last_seen_at;
  const sit = SITUACAO[e.situacao] || '';
  const nomeCartao = String(e.nome || e.name || '').toLowerCase();
  setTxt(c.small, [...[TIPO_NOME[e.kind], e.label].filter((t) => t && !nomeCartao.includes(String(t).toLowerCase())), sit && estado !== 'sem_sinal' ? sit : '', typeof ts === 'number' ? `lido ${relTime(ts)}` : 'sem leitura'].filter(Boolean).join(' · '));
  const aoVivo = e.situacao === 'transmitindo' && ['bom', 'atencao', 'ruim'].includes(e.estado) && !parado;
  c.live.classList.toggle('off', !aoVivo);
  setTxt(/** @type {HTMLElement} */ (c.live.lastElementChild), aoVivo ? 'Ao vivo' : 'Parado');
  setPilula(c.pill, estado, STATE_TEXT[stateKey(estado)], e.detalhe || '');
  const nums = numeros(e);
  c.soVmix.hidden = e.kind !== 'vmix';
  while (c.stats.children.length < nums.length) {
    c.stats.appendChild(h('span', { class: 'mon-stat' }, h('small'), h('b')));
  }
  nums.forEach(([rot, val, num], j) => {
    const el = c.stats.children[j];
    setTxt(/** @type {HTMLElement} */ (el.firstElementChild), rot);
    const b = /** @type {HTMLElement} */ (el.lastElementChild);
    setTxt(b, val);
    b.className = num ? 'num' : '';
  });
  let detalhe = String(e.detalhe || '');
  if (parado) detalhe = 'O monitor não está atualizando as medições.';
  else if (!detalhe && e.estado === 'sem_sinal') detalhe = 'O programa parou de enviar dados há mais de 15 s. Pode ser o computador desligado, o programa fechado ou a internet.';
  setTxt(c.detail, detalhe);
  c.detail.hidden = !detalhe;
  const ev = (eventos.get(c.id) || [])[0];
  c.evento.hidden = !ev;
  if (ev) setTxt(c.evento, `Último evento às ${hhmm(ev.ts)}: ${ev.detalhe || ev.tipo}`);
  desenharGraficos(c, e);
}

/** @param {any} c @param {any} e */
function desenharGraficos(c, e) {
  const s = series.get(c.id);
  const largura = Math.round(c.faixa.clientWidth);
  const width = largura >= 160 ? largura : undefined;
  const chave = `${period}|${s ? `${s.desde}:${s.ate}:${s.pontos.length}` : 'x'}|${width || 0}`;
  if (chave === c.chaves) return;
  c.chaves = chave;
  c.w = width || 0;
  /** @type {any[]} */
  const pts = s && Array.isArray(s.pontos) ? s.pontos : [];
  c.empty.hidden = pts.length > 0;
  c.axis.hidden = pts.length === 0;
  c.faixaCab.hidden = c.faixa.hidden = pts.length === 0;
  if (!pts.length) {
    for (const g of Object.values(c.graficos)) { g.cab.hidden = true; g.box.hidden = true; g.box.replaceChildren(); }
    c.faixa.replaceChildren();
    return;
  }
  const span = s.ate - s.desde;
  for (const [campo, titulo, cor, fmtY, minMax] of METRICAS) {
    const g = c.graficos[campo];
    const pontos = pts.map((p) => ({ ts: p.ts, v: typeof p[campo] === 'number' ? p[campo] : null }));
    const tem = pontos.some((p) => p.v !== null);
    g.cab.hidden = !tem;
    g.box.hidden = !tem;
    if (!tem) { g.box.replaceChildren(); continue; }
    const vals = pontos.map((p) => p.v);
    const nums = /** @type {number[]} */ (vals.filter((v) => v !== null));
    setTxt(g.val, `média ${fmtY(nums.reduce((a, b) => a + b, 0) / nums.length)}`);
    const svg = lineChart({
      series: [{ points: pontos, color: cor }], from: s.desde, to: s.ate, step: s.passo_s, fmtY, width, minMax: minMax || undefined,
      label: `${titulo} de ${e.nome || e.name}: ${rangeText(vals, fmtY)}`,
    });
    mountChart(g.box, svg);
    attachLineHover(svg, { rows: [{ name: titulo, color: cor, points: pontos }], span, step: s.passo_s, fmtV: fmtY });
  }
  const svgSt = healthStrip(pts, s.desde, s.ate, s.passo_s, `Saúde do sinal de ${e.nome || e.name} ao longo do período`, width);
  mountChart(c.faixa, svgSt);
  attachStripHover(svgSt, pts, s.passo_s, span);
  setTxt(c.axis, axisText(s.desde, s.ate));
}

function renderCards() {
  const setId = state.route.setId;
  const data = mon && mon.setId === setId ? mon.data : null;
  /** @type {any[]} */
  const lista = data && Array.isArray(data.encoders) ? data.encoders : [];
  const parado = !!(data && data.servico && data.servico.estado === 'parado');
  const aviso = problem || (parado ? 'Monitor parado: o serviço não está atualizando as medições. Os números abaixo podem estar desatualizados.' : '');
  if (aviso) { R.alerta.className = problem ? 'mon-alert err' : 'mon-alert warn'; showMessage(R.alerta, aviso); }
  else if (data && lista.length) {
    const afetados = lista.filter((e) => e.estado === 'atencao' || e.estado === 'ruim' || e.estado === 'sem_sinal');
    if (afetados.length) {
      R.alerta.className = 'mon-alert';
      showMessage(R.alerta, `Resumo do conjunto: ${afetados.length} de ${lista.length} ${lista.length === 1 ? 'aparelho' : 'aparelhos'} pedem atenção (${afetados.map((e) => e.nome || e.name).join(', ')}).`);
    } else clearMessage(R.alerta);
  } else clearMessage(R.alerta);

  if (!data) {
    R.estado.hidden = false;
    setTxt(R.estado, problem ? 'Monitor dos aparelhos indisponível no momento.' : 'Carregando o monitor dos aparelhos…');
  } else if (!lista.length) {
    R.estado.hidden = false;
    setTxt(R.estado, 'Sem aparelhos para medir. Quando o programa enviar a primeira leitura, o cartão do aparelho aparece aqui.');
  } else R.estado.hidden = true;

  const ativos = lista.filter((e) => e.estado !== 'inativa');
  const bons = ativos.filter((e) => e.estado === 'bom').length;
  setTxt(R.t1.v, lista.length ? `${bons} de ${ativos.length}` : DASH);
  const atencao = ativos.filter((e) => e.estado === 'atencao').length;
  setTxt(R.t1.sub, lista.length ? (ativos.length ? (atencao ? `${atencao} em atenção` : 'aparelhos ativos com sinal bom') : 'nenhum aparelho ativo agora') : 'sem aparelhos');
  const medidos = ativos.filter((e) => typeof e.bitrate_kbps === 'number' && ['bom', 'atencao', 'ruim'].includes(e.estado));
  setTxt(R.t2.v, medidos.length ? fmtBitrate(medidos.reduce((a, e) => a + e.bitrate_kbps, 0)) : DASH);
  setTxt(R.t2.sub, medidos.length ? `${medidos.length} ${medidos.length === 1 ? 'aparelho' : 'aparelhos'}` : 'sem medição');
  const perda = medidos.filter((e) => typeof e.lost_pct === 'number').sort((a, b) => b.lost_pct - a.lost_pct)[0];
  setTxt(R.t3.v, perda ? fmtPct(perda.lost_pct) : DASH);
  setTxt(R.t3.sub, perda ? String(perda.nome || perda.name) : 'sem medição');

  const pior = data && data.resumo && data.resumo.estado ? data.resumo.estado : null;
  const conectados = lista.filter((e) => e.estado !== 'inativa').length;
  if (pior && lista.length) setPilula(R.resumoPill, pior === 'bom' ? 'bom' : pior, pior === 'bom' ? `${conectados} ${conectados === 1 ? 'conectado' : 'conectados'}` : STATE_TEXT[stateKey(pior)], '');
  else setPilula(R.resumoPill, 'sem_dados', lista.length ? 'Sem dados' : 'Sem aparelhos', '');

  const vistos = new Set();
  lista.forEach((e, i) => {
    vistos.add(e.id);
    let c = cards.get(e.id);
    if (!c) { c = novoCard(e); cards.set(e.id, c); R.grid.appendChild(c.root); }
    atualizarCard(c, e, i);
  });
  for (const [id, c] of cards) if (!vistos.has(id)) { c.ro.disconnect(); c.root.remove(); cards.delete(id); }
}

/** Desenha tudo a partir do que está em memória. */
export function renderEncoders() {
  const setId = state.route.setId;
  const set = setById(setId);
  nomeSet = set ? String(set.name) : '';
  renderPin();
  renderLista();
  renderCards();
  renderLimites();
  if (!R.tg.querySelector('.msg-tg') || R.tg.dataset.nome !== nomeSet) { R.tg.dataset.nome = nomeSet; renderTelegram(); }
  if (atualizado && mon && mon.setId === setId) atualizado(mon.data.encoders, series, nomeSet);
}

/** @type {((aparelhos: any[], series: Map<number, any>, nome: string) => void) | null} */
let atualizado = null;

/** A tela cheia pede os dados a cada desenho. @param {(aparelhos: any[], series: Map<number, any>, nome: string) => void} fn */
export function aoAtualizar(fn) {
  atualizado = fn;
}

// ---------------------------------------------------------------------------------------------------------- dados

/**
 * Trata 401 (volta ao login) e a troca de senha obrigatória.
 * @param {import('./api.js').ApiResponse} r @returns {boolean}
 */
function perdida(r) {
  if (r.status === 401) { sessionLost(); return true; }
  if (isPasswordRequired(r)) { passwordRequired(); return true; }
  return false;
}

/** Período dos gráficos (o mesmo seletor da tela). @param {number} sec */
export function setPeriodo(sec) {
  if (sec === period) return;
  period = sec;
  series = new Map();
  lastSeriesAt = 0;
  gen += 1;
  for (const c of cards.values()) c.chaves = '';
}

/**
 * Lê os aparelhos (PIN e lista), o estado e, a cada 30 s (ou `force`), séries e eventos de cada aparelho.
 * @param {boolean} force
 * @returns {Promise<void>}
 */
export async function carregar(force) {
  const setId = state.route.setId;
  if (setId === null || state.route.screen !== 'monitor') return;
  if (busy && !force) return;
  busy = true;
  const meu = gen;
  try {
    const [ra, rm] = await Promise.all([
      api('GET', `/api/admin/sets/${setId}/encoders`).catch(() => null),
      api('GET', `/api/monitor/${setId}/encoders`).catch(() => null),
    ]);
    if (meu !== gen) return;
    if ((ra && perdida(ra)) || (rm && perdida(rm))) return;
    const erros = [];
    if (ra && ra.ok && ra.data && Array.isArray(ra.data.encoders)) adm = { setId, data: ra.data };
    else erros.push(ra ? errorText(ra, `HTTP ${ra.status}`) : 'sem conexão');
    if (rm && rm.ok && rm.data && Array.isArray(rm.data.encoders)) mon = { setId, data: { ...rm.data, encoders: rm.data.encoders.map(achatar) } };
    else erros.push(rm ? errorText(rm, `HTTP ${rm.status}`) : 'sem conexão');
    problem = erros.length ? `Não foi possível ler os aparelhos: ${erros[0]}.` : '';
    if (force || (mon && mon.setId === setId && Date.now() - lastSeriesAt >= SERIES_MS)) {
      lastSeriesAt = Date.now();
      await carregarSeries(setId, mon && mon.setId === setId ? mon.data.encoders : [], meu);
    }
  } catch (e) {
    if (meu !== gen) return;
    problem = 'Sem conexão com o servidor. Tentando de novo em instantes.';
  } finally {
    busy = false;
  }
  if (meu === gen) renderEncoders();
}

/** @param {number} setId @param {any[]} lista @param {number} meu */
async function carregarSeries(setId, lista, meu) {
  const per = period;
  const resps = await Promise.all(lista.map((e) => Promise.all([
    api('GET', `/api/monitor/${setId}/encoders/${e.id}/series?range=${RANGE_API[per] || '1h'}`).catch(() => null),
    api('GET', `/api/monitor/${setId}/encoders/${e.id}/eventos`).catch(() => null),
  ])));
  if (meu !== gen || per !== period) return;
  lista.forEach((e, i) => {
    const [rs, re] = resps[i];
    if ((rs && perdida(rs)) || (re && perdida(re))) return;
    if (rs && rs.ok && rs.data && Array.isArray(rs.data.pontos)) series.set(e.id, rs.data);
    if (re && re.ok && re.data && Array.isArray(re.data.eventos)) eventos.set(e.id, re.data.eventos);
  });
}

/** Entrou na tela: o PIN mostrado nunca sobrevive à saída da tela. */
export function entrou() {
  novoPin = '';
  clearMessage(R.msg);
  lastSeriesAt = 0;
}

/** Outro conjunto: esquece tudo. */
export function trocouConjunto() {
  gen += 1;
  adm = null;
  mon = null;
  series = new Map();
  eventos = new Map();
  problem = '';
  novoPin = '';
  limKey = '';
  limDirty = false;
  lastSeriesAt = 0;
  for (const c of cards.values()) c.ro.disconnect();
  cards = new Map();
  devs = new Map();
  semLimite = '';
  if (R.grid) {
    R.grid.replaceChildren();
    R.lista.replaceChildren();
    clearMessage(R.msg);
    clearMessage(R.limites.msg);
  }
}

/** Descarta tudo (sessão encerrada). */
export function resetEncoders() {
  trocouConjunto();
  period = 3600;
  tipo = 'obs';
  if (R.tipos) renderComoConectar();
}
