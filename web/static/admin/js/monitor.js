// @ts-check
// Tela "Monitor de sinal" do conjunto (D61, fase 2): um cartão por live com estado, números atuais, gráficos de bitrate
// e latência, faixa de saúde por tempo; comparação entre lives, eventos e edição dos limiares.
// Dados: GET /api/monitor/{conjunto}/resumo a cada 5 s (só com a aba visível e a tela aberta), /series e /eventos ao
// trocar o período e a cada 30 s. Texto do servidor só entra por textContent; gráficos são SVG montado pelo JS (CSP).

import { api, errorText } from './api.js';
import { byId, showMessage, clearMessage } from './dom.js';
import { h, setStyle } from './h.js';
import { crumbs } from './nav.js';
import { platBadge, syncAvatar } from './ui.js';
import { write, sessionLost, isPasswordRequired, passwordRequired } from './net.js';
import { state, setById, hasFeature, inLocalOrder } from './store.js';
import { equilibrar } from './grade.js';

/** D67: grade equilibrada (nenhum item sozinho na última linha). @param {HTMLElement} el @param {number} minItem px @returns {HTMLElement} */
function equilibrado(el, minItem) {
  equilibrar(el, { minItem });
  return el;
}
import { abrirTv } from './monitor-tv.js';
import { arrastavel, sincronizar } from './arrastar.js';
import { opcoesOrdem } from './ordem.js';
import { nowSec, PLATFORM_NAME } from './util.js';
import {
  STATE_TEXT, DEFAULT_LIMITS, statePill, setStatePill, stateKey, fmtBitrate, fmtLatency, fmtFps, fmtRes, renovadaHora, RENOVADA_DICA,
} from './monitor-util.js';
import {
  lineChart, healthStrip, axisText, rangeText, timeLabel, SERIES_COLORS, mountChart, attachLineHover, attachStripHover,
} from './monitor-charts.js';

const POLL_MS = 5000;
const SERIES_MS = 30000;
/** @type {[number, string][]} */
const PERIODS = [[3600, 'Última hora'], [21600, '6 horas'], [86400, '24 horas'], [604800, '7 dias']];
const HLS_TIP = 'Medido na lista de vídeo (HLS) que a plataforma entrega ao público.';
/** Campos dos limiares (D64): chave da api, rótulo, mínimo, máximo. */
const LIMITS = [
  ['bitrate_warn_pct', 'Atenção abaixo de (%)', 10, 100],
  ['bitrate_pct', 'Ruim abaixo de (%)', 10, 100],
  ['latency_s', 'Atenção acima de (s)', 1, 120],
  ['latency_bad_s', 'Ruim acima de (s)', 1, 240],
  ['no_signal_s', 'Sem sinal após (s)', 2, 120],
  ['confirm_s', 'Confirmar por (s)', 0, 120],
];
/** @type {Record<string, string>} */
const LIMIT_HELP = {
  bitrate_warn_pct: 'Abaixo disso o sinal fica em Atenção.',
  bitrate_pct: 'Abaixo disso o sinal fica Ruim. Precisa ser menor que o de Atenção.',
  latency_s: 'Acima disso o sinal fica em Atenção.',
  latency_bad_s: 'Acima disso o sinal fica Ruim. Precisa ser maior que o de Atenção.',
  no_signal_s: 'Tempo sem a lista de vídeo andar para dar a live como sem sinal.',
  confirm_s: 'Quanto tempo a mudança precisa durar para valer (evita alarme falso).',
};

/** @type {Record<string, any>} */
const R = {};
let period = 3600;
/** Incrementa ao trocar de conjunto, de período ou sair da sessão: respostas atrasadas são descartadas. */
let gen = 0;
/** @type {number | null} */
let timer = null;
/** @type {{setId: number, data: any} | null} */
let resumo = null;
/** @type {Map<number, any>} live_id -> resposta de /series */
let series = new Map();
/** @type {any[] | null} */
let eventos = null;
let problem = '';
let lastSeriesAt = 0;
let busy = false;
let again = false;
let loadedSet = /** @type {number | null} */ (null);
let limKey = '';
let limDirty = false;
let crumbKey = '';
/** @type {Set<number>} lives escondidas na comparação */
const hiddenLives = new Set();
/** @type {Map<number, any>} */
let cards = new Map();
let cmpKey = '';
/** @type {any[]} lives da última comparação desenhada (para redesenhar quando a largura muda) */
let curLives = [];
let evKey = '';
/** @type {import('./monitor-tv.js').Tv | null} tela cheia aberta */
let tv = null;

/** @type {(route: import('./store.js').Route) => void} */
let navigateTo = () => {};

/** @param {(route: import('./store.js').Route) => void} fn */
export function setNavigator(fn) {
  navigateTo = fn;
}

/** @param {HTMLElement} node @param {string} text */
function setTxt(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

/** @param {number} sec @returns {string} */
function periodText(sec) {
  const p = PERIODS.find((x) => x[0] === sec);
  return p ? p[1].toLowerCase() : '';
}

/** Monta a estrutura fixa da tela (uma vez). */
export function initMonitor() {
  const scr = byId('scr-monitor');
  R.crumbs = h('div', { class: 'crumbs-box', id: 'monCrumbs' });
  R.liveText = h('span', { text: 'atualiza a cada 5 s' });
  R.live = h('span', { class: 'mon-live', id: 'monLive' }, h('i', { 'aria-hidden': 'true' }), R.liveText);
  R.seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Período dos gráficos', id: 'monPeriod' });
  for (const [sec, text] of PERIODS) {
    const b = h('button', { type: 'button', class: 'seg-btn', 'data-period': String(sec), 'aria-pressed': String(sec === period), text });
    b.addEventListener('click', () => changePeriod(sec));
    R.seg.appendChild(b);
  }
  R.telegram = h('button', { type: 'button', class: 'btn', id: 'monTelegram', text: 'Alertas por Telegram' });
  R.telegram.addEventListener('click', () => {
    const id = state.route.setId;
    if (id !== null) navigateTo({ screen: 'alertas', setId: id, focus: null, userId: state.route.userId ?? null });
  });
  R.tvBtn = h('button', { type: 'button', class: 'btn', id: 'monTv', text: 'Tela cheia' });
  R.tvBtn.addEventListener('click', () => {
    if (tv) return;
    tv = abrirTv(() => { tv = null; R.tvBtn.focus(); });
    renderBody();
  });
  R.alert = h('div', { class: 'mon-alert', id: 'monAlert', role: 'status', hidden: true });

  // resumo em três números
  const tile = (/** @type {string} */ title, /** @type {string} */ id) => {
    const v = h('b', { class: 'num', id });
    const sub = h('span', { id: `${id}Sub` });
    return { root: h('section', { class: 'card mon-tile' }, h('small', null, title), v, sub), v, sub };
  };
  R.t1 = tile('Sinais bons', 'monTileGood');
  R.t2 = tile('Bitrate somado', 'monTileSum');
  R.t3 = tile('Maior latência', 'monTileLat');

  R.grid = h('div', { class: 'mon-grid-cards', id: 'monCards' });
  equilibrar(R.grid);  // D67: grade equilibrada e cartões reordenáveis por arrasto (a ordem é do conjunto)
  arrastavel(R.grid, opcoesOrdem((el) => el.querySelector('.mon-name')?.textContent || 'Live'));
  R.state = h('p', { class: 'loading', id: 'monState', role: 'status', text: 'Carregando o monitor…' });

  // comparação
  R.legend = h('div', { class: 'mon-legend', id: 'monLegend', role: 'group', 'aria-label': 'Lives na comparação' });
  R.cmpBox = h('div', { class: 'mon-cmp', id: 'monCompare' });
  new ResizeObserver(() => { if (curLives.length && boxWidth(R.cmpBox) !== undefined) renderCompare(curLives); }).observe(R.cmpBox);
  R.cmpAxis = h('div', { class: 'mon-axis-x' });
  R.cmpEmpty = h('p', { class: 'empty', hidden: true, text: 'Sem dados no período.' });
  R.cmp = h('section', { class: 'card glow-card acc-indigo', id: 'cardCompare', 'aria-labelledby': 'monCmpT' },
    h('div', { class: 'card-title' }, h('span', { id: 'monCmpT' }, 'Bitrate de todas as lives'), R.legend),
    R.cmpBox, R.cmpEmpty, R.cmpAxis);

  // eventos
  R.events = h('ul', { class: 'mon-events', id: 'monEvents' });
  R.evEmpty = h('p', { class: 'empty', hidden: true, text: 'Nenhum evento no período.' });
  R.ev = h('section', { class: 'card glow-card acc-amber', id: 'cardEvents', 'aria-labelledby': 'monEvT' },
    h('div', { class: 'card-title' }, h('span', { id: 'monEvT' }, 'Eventos')), R.events, R.evEmpty);

  R.lim = buildLimits();

  scr.replaceChildren(
    h('div', { class: 'head' },
      h('div', null, R.crumbs, h('h1', { text: 'Monitor de sinal' }),
        h('p', { text: 'A estabilidade de cada transmissão para quem assiste, quase em tempo real.' })),
      h('div', { class: 'actions' }, R.live, R.seg, R.tvBtn, R.telegram)),
    h('aside', { class: 'mon-aviso', role: 'note' },
      h('b', { text: 'O que este monitor mede' }),
      h('p', { text: 'A estabilidade do que o espectador recebe da plataforma, e não a saída do streamer. Os números vêm da cópia que o YouTube, a Twitch ou o Kick distribuem (em até 1080p), então o bitrate e a resolução podem ser menores que os do OBS ou do vMix. Use para ver quedas, oscilação e atraso. Para conferir o envio, olhe o próprio programa de transmissão.' })),
    R.alert,
    equilibrado(h('div', { class: 'mon-tiles' }, R.t1.root, R.t2.root, R.t3.root), 200),
    R.state, R.grid,
    h('div', { class: 'mon-two' }, R.cmp, R.ev),
    R.lim.root);

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.route.screen === 'monitor' && state.user) void run(false);
  });
}

/** Cartão dos limiares (D64): por medida um limite de Atenção e um de Ruim, com a barra de faixas Bom/Atenção/Ruim. */
function buildLimits() {
  /** @type {Record<string, HTMLInputElement>} */
  const inputs = {};
  /** @param {string} key */
  const field = (key) => {
    const [, label, min, max] = /** @type {any[]} */ (LIMITS.find((x) => x[0] === key));
    const id = `monLim_${key}`;
    const input = /** @type {HTMLInputElement} */ (h('input', {
      type: 'text', id, inputmode: 'numeric', autocomplete: 'off', class: 'num', 'aria-describedby': `${id}_h`,
    }));
    input.addEventListener('input', () => { limDirty = true; input.removeAttribute('aria-invalid'); refreshLimits(); });
    inputs[key] = input;
    return h('div', { class: 'field' },
      h('label', { for: id, text: String(label) }), input,
      h('small', { class: 'hint', id: `${id}_h`, text: `${LIMIT_HELP[key]} (${min} a ${max})` }));
  };
  /** Barra de faixas + eixo com os valores. @param {string} base */
  const band = (base) => {
    const segs = ['a', 'b', 'c'].map(() => h('span', { class: 'mon-band-seg' }));
    const ticks = [0, 1, 2, 3].map((i) => h('span', { class: `mon-tick${i === 0 ? ' first' : i === 3 ? ' last' : ''}` }));
    const bar = h('div', { class: 'mon-band', id: `${base}Band`, role: 'img', 'aria-label': 'Faixas Bom, Atenção e Ruim' }, ...segs);
    const axis = h('div', { class: 'mon-band-axis', id: `${base}Axis`, 'aria-hidden': 'true' }, ...ticks);
    return { bar, axis, segs, ticks };
  };
  const bBit = band('monLimBit');
  const bLat = band('monLimLat');
  const errBit = h('p', { class: 'msg err mon-lim-err', id: 'monLimErrBit', role: 'alert', hidden: true });
  const errLat = h('p', { class: 'msg err mon-lim-err', id: 'monLimErrLat', role: 'alert', hidden: true });
  const section = (/** @type {string} */ title, /** @type {string} */ sub, /** @type {any} */ b, /** @type {HTMLElement[]} */ fields, /** @type {HTMLElement} */ err) =>
    h('div', { class: 'mon-lim-sec' },
      h('div', { class: 'mon-lim-head' }, h('b', { text: title }), h('small', { text: sub })),
      b.bar, b.axis, equilibrado(h('div', { class: 'mon-lim-grid' }, ...fields), 220), err);
  const msg = h('p', { class: 'msg', id: 'monLimMsg', role: 'status', hidden: true });
  const save = /** @type {HTMLButtonElement} */ (h('button', { type: 'button', class: 'btn btn-primary', id: 'monLimSave', text: 'Salvar limiares' }));
  const reset = h('button', { type: 'button', class: 'btn', id: 'monLimReset', text: 'Usar os padrões' });
  const note = h('small', { class: 'hint', id: 'monLimNote' });
  save.addEventListener('click', () => void saveLimits());
  reset.addEventListener('click', () => {
    for (const [k, v] of Object.entries(DEFAULT_LIMITS)) { inputs[k].value = String(v); inputs[k].removeAttribute('aria-invalid'); }
    limDirty = true;
    clearMessage(msg);
    refreshLimits();
  });
  const root = h('section', { class: 'card glow-card acc-emerald', id: 'cardLimits', 'aria-labelledby': 'monLimT' },
    h('div', { class: 'card-title' }, h('span', { id: 'monLimT' }, 'Limiares do conjunto'), note),
    h('p', { class: 'card-note', text: 'Valem para todas as lives deste conjunto. Cada medida tem um limite de Atenção e outro de Ruim: passou do primeiro, o sinal fica em Atenção; passou do segundo, fica Ruim. O Telegram só escolhe quais níveis viram aviso.' }),
    section('Bitrate', 'em % do normal da live (mediana recente)', bBit, [field('bitrate_warn_pct'), field('bitrate_pct')], errBit),
    section('Latência', 'atraso até o público, em segundos', bLat, [field('latency_s'), field('latency_bad_s')], errLat),
    h('div', { class: 'mon-lim-sec' },
      h('div', { class: 'mon-lim-head' }, h('b', { text: 'Sem sinal e confirmação' }), h('small', { text: 'valem para os dois níveis' })),
      equilibrado(h('div', { class: 'mon-lim-grid' }, field('no_signal_s'), field('confirm_s')), 220)),
    h('div', { class: 'mon-lim-actions' }, save, reset), msg);
  return { root, inputs, msg, save, note, bBit, bLat, errBit, errLat, saving: false };
}

/** @param {string} t @returns {number | null} inteiro digitado, ou null se não for um número inteiro */
function intOf(t) {
  const s = t.trim();
  return /^\d+$/.test(s) ? Number(s) : null;
}

/**
 * Acerta uma barra de faixas. `cuts` = os dois cortes (em unidades), `max` = fim do eixo, `rising` = bitrate (Ruim à esquerda,
 * Bom à direita); senão latência (Bom à esquerda, Ruim à direita).
 * @param {any} b @param {number[]} cuts @param {number} max @param {string} unit @param {boolean} rising @param {string} aria
 */
function paintBand(b, cuts, max, unit, rising, aria) {
  const lo = Math.min(Math.max(cuts[0], 0), max);
  const hi = Math.min(Math.max(cuts[1], lo), max);
  const widths = [lo, hi - lo, max - hi].map((v) => (v / max) * 100);
  const kinds = rising ? ['ruim', 'atencao', 'bom'] : ['bom', 'atencao', 'ruim'];
  b.segs.forEach((/** @type {HTMLElement} */ seg, /** @type {number} */ i) => {
    seg.className = `mon-band-seg mon-band-${kinds[i]}`;
    setStyle(seg, { '--w': `${widths[i]}%` });  // variável CSSOM (CSP estrita: sem atributo style no HTML)
  });
  const vals = [0, cuts[0], cuts[1], max];
  b.ticks.forEach((/** @type {HTMLElement} */ t, /** @type {number} */ i) => {
    setTxt(t, `${Math.round(vals[i] * 10) / 10}${unit}`);
    setStyle(t, { '--x': `${(Math.min(Math.max(vals[i], 0), max) / max) * 100}%` });
  });
  b.bar.setAttribute('aria-label', aria);
}

/** Redesenha as barras com o que está digitado, mostra a mensagem de incoerência e trava o Salvar. */
function refreshLimits() {
  const L = R.lim;
  if (!L) return;
  const v = (/** @type {string} */ k) => intOf(L.inputs[k].value);
  const bw = v('bitrate_warn_pct');
  const br = v('bitrate_pct');
  const lw = v('latency_s');
  const lb = v('latency_bad_s');
  let incoherent = false;
  const flag = (/** @type {HTMLElement} */ err, /** @type {string[]} */ keys, /** @type {boolean} */ bad, /** @type {string} */ text) => {
    err.hidden = !bad;
    setTxt(err, bad ? text : '');
    for (const k of keys) {
      const input = L.inputs[k];
      if (bad) input.setAttribute('aria-invalid', 'true');
      else if (input.getAttribute('data-incoherent') === '1') input.removeAttribute('aria-invalid');
      input.setAttribute('data-incoherent', bad ? '1' : '0');
    }
    if (bad) incoherent = true;
  };
  flag(L.errBit, ['bitrate_warn_pct', 'bitrate_pct'], bw !== null && br !== null && br >= bw,
    'No bitrate, o limite de Ruim precisa ser menor que o de Atenção.');
  flag(L.errLat, ['latency_s', 'latency_bad_s'], lw !== null && lb !== null && lb <= lw,
    'Na latência, o limite de Ruim precisa ser maior que o de Atenção.');
  if (bw !== null && br !== null) {
    paintBand(L.bBit, [br, bw], 100, '%', true, `Faixas do bitrate: Ruim abaixo de ${br}%, Atenção até ${bw}%, Bom acima disso.`);
  }
  if (lw !== null && lb !== null) {
    paintBand(L.bLat, [lw, lb], Math.max(30, Math.round(lb * 1.2)), ' s', false, `Faixas da latência: Bom até ${lw} s, Atenção até ${lb} s, Ruim acima disso.`);
  }
  L.save.disabled = L.saving || incoherent;
}

async function saveLimits() {
  const id = state.route.setId;
  if (id === null) return;
  const L = R.lim;
  /** @type {Record<string, number>} */
  const body = {};
  const bad = [];
  for (const [key, label, min, max] of LIMITS) {
    const input = L.inputs[key];
    const n = intOf(input.value);
    if (n === null || n < min || n > max) {
      input.setAttribute('aria-invalid', 'true');
      bad.push(`${label}: de ${min} a ${max}`);
    } else {
      if (input.getAttribute('data-incoherent') !== '1') input.removeAttribute('aria-invalid');
      body[key] = n;
    }
  }
  L.msg.className = 'msg err';
  if (bad.length) {
    showMessage(L.msg, `Confira os valores (números inteiros). ${bad.join('; ')}.`);
    return;
  }
  L.saving = true;
  L.save.disabled = true;
  try {
    const resp = await write('PUT', `/api/monitor/${id}/limiares`, body, L.msg);
    if (!resp) return;
    limDirty = false;
    limKey = '';
    if (resumo && resumo.setId === id && resp.data && resp.data.limiares) resumo.data.limiares = resp.data.limiares;
    L.msg.className = 'msg ok';
    showMessage(L.msg, 'Limiares salvos. Valem a partir das próximas medições.');
    renderLimits();
  } finally {
    L.saving = false;
    refreshLimits();
  }
}

/** Preenche os campos com o que o servidor tem, sem atropelar quem está digitando. */
function renderLimits() {
  const data = resumo && resumo.setId === state.route.setId ? resumo.data : null;
  const lim = data && data.limiares;
  if (!lim) return;
  const key = JSON.stringify(lim);
  setTxt(R.lim.note, lim.padrao ? 'usando os padrões' : 'personalizados');
  if (key === limKey || limDirty) return;
  limKey = key;
  for (const [k] of LIMITS) R.lim.inputs[k].value = String(lim[k]);
  refreshLimits();
}

/** Esquece os cartões (para de observar a largura de cada um). */
function dropCards() {
  for (const c of cards.values()) c.ro.disconnect();
  cards = new Map();
}

/** Largura útil de um gráfico (px), ou undefined se a caixa ainda não tem tamanho (o gráfico usa a largura padrão e refaz ao medir). @param {HTMLElement} box @returns {number | undefined} */
function boxWidth(box) {
  const w = Math.round(box.clientWidth);
  return w >= 160 ? w : undefined;
}

/** Descarta tudo (sessão encerrada). */
export function resetMonitor() {
  if (tv) tv.fechar();
  gen += 1;
  if (timer !== null) clearTimeout(timer);
  timer = null;
  resumo = null;
  series = new Map();
  eventos = null;
  problem = '';
  lastSeriesAt = 0;
  loadedSet = null;
  limKey = '';
  limDirty = false;
  crumbKey = '';
  cmpKey = '';
  evKey = '';
  period = 3600;
  hiddenLives.clear();
  dropCards();
  if (R.grid) {
    R.grid.replaceChildren();
    R.crumbs.replaceChildren();
    R.events.replaceChildren();
    R.legend.replaceChildren();
    R.cmpBox.replaceChildren();
    clearMessage(R.lim.msg);
    for (const [k] of LIMITS) { R.lim.inputs[k].value = ''; R.lim.inputs[k].removeAttribute('aria-invalid'); }
    R.lim.errBit.hidden = true;
    R.lim.errLat.hidden = true;
    for (const b of R.seg.children) b.setAttribute('aria-pressed', String(b.getAttribute('data-period') === '3600'));
  }
}

/** Os dados desta tela vêm do laço próprio (5 s); a passada de 10 s do painel não busca nada extra. @returns {Promise<any[]>} */
export async function fetchExtra() {
  return [];
}

/** @param {number} sec */
function changePeriod(sec) {
  if (sec === period) return;
  period = sec;
  gen += 1;
  series = new Map();
  eventos = null;
  lastSeriesAt = 0;
  cmpKey = '';
  evKey = '';
  for (const b of R.seg.children) b.setAttribute('aria-pressed', String(b.getAttribute('data-period') === String(sec)));
  renderBody();
  void run(true);
}

/**
 * Trata 401 (volta ao login) e a troca de senha obrigatória.
 * @param {import('./api.js').ApiResponse} r
 * @returns {boolean} true se a sessão acabou
 */
function lost(r) {
  if (r.status === 401) { sessionLost(); return true; }
  if (isPasswordRequired(r)) { passwordRequired(); return true; }
  return false;
}

/** Uma passada: /resumo sempre; /series e /eventos a cada 30 s (ou quando `force`). Uma de cada vez. @param {boolean} force */
async function run(force) {
  if (busy) { if (force) again = true; return; }
  busy = true;
  let f = force;
  try {
    do {
      again = false;
      await once(f);
      f = true; // só se repete quando alguém pediu uma passada completa durante esta
    } while (again);
  } finally {
    busy = false;
  }
}

/** @param {boolean} force */
async function once(force) {
  const myGen = gen;
  const setId = state.route.setId;
  if (state.route.screen !== 'monitor' || setId === null) return;
  try {
    const r = await api('GET', `/api/monitor/${setId}/resumo`);
    if (myGen !== gen) return;
    if (lost(r)) return;
    if (r.ok && r.data && Array.isArray(r.data.lives)) {
      resumo = { setId, data: r.data };
      problem = '';
    } else {
      problem = `Não foi possível ler o monitor: ${errorText(r, `HTTP ${r.status}`)}.`;
    }
    if (resumo && resumo.setId === setId && (force || Date.now() - lastSeriesAt >= SERIES_MS)) {
      lastSeriesAt = Date.now();
      await loadSeries(setId, resumo.data.lives, myGen);
    }
  } catch (e) {
    if (myGen !== gen) return;
    problem = 'Sem conexão com o servidor. Tentando de novo em instantes.';
  }
  if (myGen === gen) renderBody();
}

/** @param {number} setId @param {any[]} lives @param {number} myGen */
async function loadSeries(setId, lives, myGen) {
  const to = Math.floor(nowSec());
  const from = to - period;
  const per = period;
  const [evResp, ...resps] = await Promise.all([
    api('GET', `/api/monitor/${setId}/eventos?desde=${from}&ate=${to}&limite=50`).catch(() => null),
    ...lives.map((l) => api('GET', `/api/monitor/${setId}/series?live=${l.live_id}&desde=${from}&ate=${to}`).catch(() => null)),
  ]);
  if (myGen !== gen || per !== period) return;
  for (const r of [evResp, ...resps]) if (r && lost(r)) return;
  if (evResp && evResp.ok && evResp.data && Array.isArray(evResp.data.eventos)) eventos = evResp.data.eventos;
  lives.forEach((l, i) => {
    const r = resps[i];
    if (r && r.ok && r.data && Array.isArray(r.data.pontos)) series.set(l.live_id, r.data);
  });
}

function schedule() {
  if (timer !== null) clearTimeout(timer);
  timer = window.setTimeout(async () => {
    timer = null;
    if (state.route.screen !== 'monitor' || !state.user) return; // saiu da tela: o laço se encerra
    if (!document.hidden) await run(false);
    if (state.route.screen === 'monitor' && state.user) schedule();
  }, POLL_MS);
}

/** @param {boolean} first */
export function render(first) {
  const set = setById(state.route.setId);
  if (!set) return;
  if (first || loadedSet !== set.id) {
    if (loadedSet !== set.id) {
      gen += 1;
      resumo = null;
      series = new Map();
      eventos = null;
      problem = '';
      limKey = '';
      limDirty = false;
      cmpKey = '';
      evKey = '';
      hiddenLives.clear();
      dropCards();
      R.grid.replaceChildren();
      loadedSet = set.id;
    }
    if (first) {
      lastSeriesAt = 0;
      void run(true);
      schedule();
    }
  }
  R.telegram.hidden = !hasFeature('telegram'); // D63: o botão Alertas só com o recurso liberado
  renderCrumbs(set);
  renderBody();
}

/** @param {any} set */
function renderCrumbs(set) {
  const uid = state.route.userId ?? null;
  const key = JSON.stringify([set.id, set.name, uid]);
  if (key === crumbKey) return;
  crumbKey = key;
  /** @type {(string | {text: string, go: () => void})[]} */
  const items = uid === null
    ? [{ text: 'Início', go: () => navigateTo({ screen: 'visao', setId: null, focus: null }) }]
    : [{ text: 'Mestre', go: () => navigateTo({ screen: 'mestre', setId: null, focus: null, seg: 'usuarios' }) }];
  items.push({ text: String(set.name), go: () => navigateTo({ screen: 'conjunto', setId: set.id, focus: null, userId: uid }) });
  items.push('Monitor de sinal');
  R.crumbs.replaceChildren(crumbs(items));
}

/** Desenha o conteúdo a partir do que está em memória (só troca o que mudou). */
function renderBody() {
  const set = setById(state.route.setId);
  if (!set) return;
  const data = resumo && resumo.setId === set.id ? resumo.data : null;
  const stopped = !!(data && data.servico && data.servico.estado === 'parado');

  // avisos: erro de leitura ou serviço parado
  const warn = problem || (stopped ? 'Monitor parado: o serviço não está atualizando as medições. Os números abaixo podem estar desatualizados.' : '');
  if (warn) { R.alert.className = problem ? 'mon-alert err' : 'mon-alert warn'; showMessage(R.alert, warn); } else clearMessage(R.alert);
  R.live.classList.toggle('off', stopped || !!problem);
  setTxt(R.liveText, stopped ? 'parado' : problem ? 'sem leitura' : 'atualiza a cada 5 s');

  const lives = data ? inLocalOrder(set.id, /** @type {any[]} */ (data.lives), (l) => l.live_id) : [];
  if (!data) {
    R.state.hidden = false;
    setTxt(R.state, problem ? 'Monitor indisponível no momento.' : 'Carregando o monitor…');
  } else if (lives.length === 0) {
    R.state.hidden = false;
    setTxt(R.state, 'Este conjunto ainda não tem lives para medir.');
  } else {
    R.state.hidden = true;
  }

  renderTiles(lives);
  renderCards(lives, stopped);
  renderCompare(lives);
  renderEvents(lives);
  renderLimits();
  if (tv) tv.atualizar(lives, series, String(set.name));
}

/** @param {any[]} lives */
function renderTiles(lives) {
  const active = lives.filter((l) => l.estado !== 'inativa');
  const good = active.filter((l) => l.estado === 'bom').length;
  setTxt(R.t1.v, lives.length ? `${good} de ${active.length}` : '—');
  setTxt(R.t1.sub, lives.length ? (active.length ? 'lives ao vivo com sinal bom' : 'nenhuma live ao vivo agora') : 'sem lives');
  const measured = lives.filter((l) => typeof l.bitrate_kbps === 'number');
  const sum = measured.reduce((a, l) => a + l.bitrate_kbps, 0);
  setTxt(R.t2.v, measured.length ? fmtBitrate(sum) : '—');
  setTxt(R.t2.sub, 'soma das lives ao vivo');
  const lat = lives.filter((l) => typeof l.latencia_s === 'number').sort((a, b) => b.latencia_s - a.latencia_s)[0];
  setTxt(R.t3.v, lat ? fmtLatency(lat.latencia_s) : '—');
  setTxt(R.t3.sub, lat ? String(lat.nome) : 'sem medição');
}

/** @param {any[]} lives @param {boolean} stopped */
function renderCards(lives, stopped) {
  const seen = new Set();
  lives.forEach((l, i) => {
    seen.add(l.live_id);
    let c = cards.get(l.live_id);
    if (!c) { c = buildCard(l, i); cards.set(l.live_id, c); }
    updateCard(c, l, stopped);
  });
  for (const [id, c] of cards) if (!seen.has(id)) { c.ro.disconnect(); c.root.remove(); cards.delete(id); }
  sincronizar(R.grid, lives.map((l) => cards.get(l.live_id).root)); // (durante um arrasto os filhos ficam com o arrasto)
}

/** @param {any} l @param {number} idx */
function buildCard(l, idx) {
  const pid = `monLive${l.live_id}`;
  const c = {
    idx,
    selo: platBadge(l.plataforma),
    name: h('b', { class: 'mon-name', id: `${pid}N` }),
    pill: statePill(l.estado),
    nova: h('span', { class: 'chip-nova', id: `${pid}Nova`, title: RENOVADA_DICA, hidden: true }),
    tog: h('button', { type: 'button', class: 'btn btn-ghost btn-sm mon-tog', 'aria-expanded': 'false', text: 'Gráficos' }),
    detail: h('p', { class: 'mon-detail' }),
    br: h('b', { class: 'num' }),
    lat: h('b', { class: 'num' }),
    fps: h('b', { class: 'num' }),
    res: h('b', { class: 'num' }),
    brVal: h('b', { class: 'num' }),
    latVal: h('b', { class: 'num' }),
    chBr: h('div', { class: 'mon-chart-box' }),
    chLat: h('div', { class: 'mon-chart-box' }),
    chSt: h('div', { class: 'mon-chart-box' }),
    empty: h('p', { class: 'empty', text: 'Sem dados no período.', hidden: true }),
    axis: h('div', { class: 'mon-axis-x' }),
    ref: /** @type {any} */ (null),
    refKey: '',
    w: 0,
    live: /** @type {any} */ (l),
    stopped: false,
    ro: /** @type {ResizeObserver} */ (/** @type {unknown} */ (null)),
    root: /** @type {HTMLElement} */ (/** @type {unknown} */ (null)),
  };
  const stat = (/** @type {string} */ t, /** @type {HTMLElement} */ v) => h('div', { class: 'mon-stat' }, h('small', { text: t }), v);
  c.root = h('article', { class: 'card glow-card acc-cyan mon-card', 'aria-labelledby': `${pid}N`, 'data-live': String(l.live_id) },
    h('div', { class: 'mon-card-h' }, c.selo, c.name,
      h('span', { class: 'chip-hls', title: HLS_TIP, text: 'HLS' }), c.nova, c.pill, c.tog),
    c.detail,
    h('div', { class: 'mon-stats' }, stat('Bitrate', c.br), stat('Latência', c.lat), stat('FPS', c.fps), stat('Resolução', c.res)),
    h('div', { class: 'mon-ct' }, h('span', { text: 'Bitrate' }), c.brVal), c.chBr,
    h('div', { class: 'mon-ct' }, h('span', { text: 'Latência' }), c.latVal), c.chLat,
    h('div', { class: 'mon-ct' }, h('span', { text: 'Saúde do sinal' })), c.chSt,
    c.empty, c.axis);
  // celular: o cartão começa compacto (estado e números); "Gráficos" abre bitrate, latência e saúde do sinal
  c.tog.addEventListener('click', () => {
    const abre = !c.root.classList.contains('abre');
    c.root.classList.toggle('abre', abre);
    c.tog.setAttribute('aria-expanded', String(abre));
    c.tog.textContent = abre ? 'Ocultar gráficos' : 'Gráficos';
  });
  // Os gráficos são desenhados na largura real da caixa (viewBox = largura em px): o rótulo do eixo mantém o mesmo
  // tamanho em cartões de larguras diferentes, em vez de esticar com o SVG. Mudou a largura: redesenha.
  let quadro = 0;
  c.ro = new ResizeObserver(() => {
    const w = Math.round(c.chBr.clientWidth);
    if (!w || Math.abs(w - c.w) < 2 || quadro) return;
    quadro = requestAnimationFrame(() => { quadro = 0; c.refKey = ''; updateCard(c, c.live, c.stopped); });
  });
  c.ro.observe(c.chBr);
  return c;
}

/** @param {any} c @param {any} l @param {boolean} stopped */
function updateCard(c, l, stopped) {
  c.live = l;
  c.stopped = stopped;
  const stale = stopped && l.estado !== 'inativa';
  syncAvatar(c.selo, l.live_id, l.avatar_v); // D68: foto do canal ao lado do logo
  setTxt(c.name, `${String(l.nome || '')}`);
  c.name.title = `${PLATFORM_NAME[l.plataforma] || l.plataforma} · ${l.nome}`;
  setStatePill(c.pill, stale ? 'sem_dados' : l.estado, l.detalhe);
  const nova = renovadaHora(l);
  c.nova.hidden = nova === null;
  setTxt(c.nova, nova === null ? '' : `Nova live detectada às ${nova}`);
  setTxt(c.detail, stale ? 'o monitor não está atualizando' : String(l.detalhe || ''));
  c.detail.hidden = !c.detail.textContent;
  const show = !stale;
  setTxt(c.br, show ? fmtBitrate(l.bitrate_kbps) : '—');
  setTxt(c.lat, show ? fmtLatency(l.latencia_s) : '—');
  setTxt(c.fps, show ? fmtFps(l.fps) : '—');
  setTxt(c.res, show ? fmtRes(l.res) : '—');
  const s = series.get(l.live_id);
  const width = boxWidth(c.chBr);
  const key = `${period}|${s ? `${s.desde}:${s.ate}:${s.pontos.length}` : 'x'}|${l.nominal_kbps}|${width || 0}`;
  if (key === c.refKey) return;
  c.refKey = key;
  c.w = width || 0;
  if (!s || !s.pontos.length) {
    c.chBr.replaceChildren();
    c.chLat.replaceChildren();
    c.chSt.replaceChildren();
    c.empty.hidden = false;
    c.axis.hidden = true;
    setTxt(c.brVal, '');
    setTxt(c.latVal, '');
    return;
  }
  c.empty.hidden = true;
  c.axis.hidden = false;
  /** @type {any[]} */
  const pts = s.pontos;
  const nominal = typeof l.nominal_kbps === 'number' && l.nominal_kbps > 0 ? l.nominal_kbps : null;
  const colorBr = '#a5b4fc';
  const brs = pts.map((p) => p.bitrate_kbps);
  const lats = pts.map((p) => p.latencia_s);
  setTxt(c.brVal, `média ${fmtBitrate(avg(brs))}`);
  setTxt(c.latVal, `média ${fmtLatency(avg(lats))}`);
  const span = s.ate - s.desde;
  const svgBr = lineChart({
    series: [{ points: pts.map((p) => ({ ts: p.ts, v: p.bitrate_kbps })), color: colorBr }],
    from: s.desde, to: s.ate, step: s.passo_s, ceiling: nominal, ceilingLabel: nominal ? `teto ${fmtBitrate(nominal)}` : '',
    fmtY: fmtBitrate, width, label: `Bitrate de ${l.nome} nas ${periodText(period) || 'últimas horas'}: ${rangeText(brs, fmtBitrate)}`,
  });
  mountChart(c.chBr, svgBr);
  attachLineHover(svgBr, {
    rows: [{ name: 'Bitrate', color: colorBr, points: pts.map((p) => ({ ts: p.ts, v: p.bitrate_kbps })) }],
    span, step: s.passo_s, fmtV: fmtBitrate, extra: nominal ? [{ color: '#f5b546', label: 'Teto', value: fmtBitrate(nominal) }] : [],
  });
  const svgLat = lineChart({
    series: [{ points: pts.map((p) => ({ ts: p.ts, v: p.latencia_s })), color: '#67e8f9' }],
    from: s.desde, to: s.ate, step: s.passo_s, fmtY: fmtLatency, minMax: 5, width,
    label: `Latência de ${l.nome}: ${rangeText(lats, fmtLatency)}`,
  });
  mountChart(c.chLat, svgLat);
  attachLineHover(svgLat, { rows: [{ name: 'Latência', color: '#67e8f9', points: pts.map((p) => ({ ts: p.ts, v: p.latencia_s })) }], span, step: s.passo_s, fmtV: fmtLatency });
  const svgSt = healthStrip(pts, s.desde, s.ate, s.passo_s, `Saúde do sinal de ${l.nome} ao longo do período`, width);
  mountChart(c.chSt, svgSt);
  attachStripHover(svgSt, pts, s.passo_s, span);
  setTxt(c.axis, axisText(s.desde, s.ate));
}

/** @param {(number | null)[]} vals @returns {number | null} */
function avg(vals) {
  const v = /** @type {number[]} */ (vals.filter((x) => typeof x === 'number'));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

/** Comparação: bitrate de todas as lives no mesmo eixo; cada live liga/desliga pela legenda. @param {any[]} lives */
function renderCompare(lives) {
  curLives = lives;
  const withData = lives.filter((l) => series.get(l.live_id) && series.get(l.live_id).pontos.length);
  const key = `${period}|${boxWidth(R.cmpBox) || 0}|${[...hiddenLives].sort().join(',')}|${lives.map((l) => {
    const s = series.get(l.live_id);
    return `${l.live_id}:${s ? `${s.ate}:${s.pontos.length}` : 'x'}`;
  }).join(',')}`;
  if (key === cmpKey) return;
  cmpKey = key;
  R.legend.replaceChildren(...lives.map((l, i) => {
    const color = SERIES_COLORS[i % SERIES_COLORS.length];
    const on = !hiddenLives.has(l.live_id);
    const b = h('button', {
      type: 'button', class: 'mon-lg', 'aria-pressed': String(on), 'data-live': String(l.live_id),
      title: `${on ? 'Esconder' : 'Mostrar'} ${l.nome} na comparação`,
    }, h('i', { class: 'mon-lg-dot', 'aria-hidden': 'true' }), `${PLATFORM_NAME[l.plataforma] || l.plataforma} · ${l.nome}`);
    setStyle(/** @type {HTMLElement} */ (b.firstElementChild), { '--c': color });
    b.addEventListener('click', () => {
      if (hiddenLives.has(l.live_id)) hiddenLives.delete(l.live_id); else hiddenLives.add(l.live_id);
      cmpKey = '';
      renderCompare(lives);
    });
    return b;
  }));
  const shown = withData.filter((l) => !hiddenLives.has(l.live_id));
  if (!shown.length) {
    R.cmpBox.replaceChildren();
    R.cmpEmpty.hidden = false;
    R.cmpAxis.hidden = true;
    setTxt(R.cmpEmpty, withData.length ? 'Todas as lives estão escondidas.' : 'Sem dados no período.');
    return;
  }
  R.cmpEmpty.hidden = true;
  R.cmpAxis.hidden = false;
  const first = series.get(shown[0].live_id);
  const cmpSvg = lineChart({
    series: shown.map((l) => ({
      color: SERIES_COLORS[lives.indexOf(l) % SERIES_COLORS.length],
      points: series.get(l.live_id).pontos.map((/** @type {any} */ p) => ({ ts: p.ts, v: p.bitrate_kbps })),
    })),
    from: first.desde, to: first.ate, step: first.passo_s, fmtY: fmtBitrate, height: 150, width: boxWidth(R.cmpBox),
    label: `Comparação do bitrate entre ${shown.length} ${shown.length === 1 ? 'live' : 'lives'}`,
  });
  mountChart(R.cmpBox, cmpSvg);
  attachLineHover(cmpSvg, {
    rows: lives.filter((l) => !hiddenLives.has(l.live_id)).map((l) => ({
      name: String(l.nome), color: SERIES_COLORS[lives.indexOf(l) % SERIES_COLORS.length],
      points: (series.get(l.live_id) ? series.get(l.live_id).pontos : []).map((/** @type {any} */ p) => ({ ts: p.ts, v: p.bitrate_kbps })),
    })),
    span: first.ate - first.desde, step: first.passo_s, fmtV: fmtBitrate,
  });
  setTxt(R.cmpAxis, axisText(first.desde, first.ate));
}

/** Eventos de mudança de estado, do mais novo para o mais antigo. @param {any[]} lives */
function renderEvents(lives) {
  const names = new Map(lives.map((l) => [l.live_id, l]));
  const key = `${period}|${eventos ? eventos.map((e) => e.id).join(',') : 'x'}|${lives.map((l) => l.nome).join('|')}`;
  if (key === evKey) return;
  evKey = key;
  const list = eventos || [];
  R.evEmpty.hidden = list.length > 0 || eventos === null;
  if (eventos === null) { R.events.replaceChildren(); return; }
  const span = period;
  R.events.replaceChildren(...list.map((e) => {
    const l = names.get(e.live_id);
    const known = Object.prototype.hasOwnProperty.call(STATE_TEXT, e.tipo);
    return h('li', { class: 'mon-ev' },
      h('time', { class: 'num', datetime: new Date(e.ts * 1000).toISOString(), text: timeLabel(e.ts, span > 86400 ? 604800 : 0) }),
      known ? statePill(stateKey(e.tipo)) : h('span', { class: 'pill off', text: String(e.tipo) }),
      h('span', { class: 'mon-ev-t' }, h('b', { text: l ? String(l.nome) : 'Live' }), h('small', { text: String(e.detalhe || '') })));
  }));
}
