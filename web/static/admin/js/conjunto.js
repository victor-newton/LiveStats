// @ts-check
// Tela do conjunto (aba Visão geral, redesenho do painel): 4 números (espectadores, likes contra a meta, pico do período e sinal),
// gráfico (Público | Bitrate | Latência) e UMA tabela de lives: espectadores, participação e sinal na mesma linha, com ⋯ (copiar
// links, aparência e configurações, abrir na plataforma, remover com Desfazer) e o painel de links e configurações que expande.
// Chat, Links e Sinal têm abas próprias. A rosca, os chips e o cartão "Sinal das transmissões" saíram (repetiam a mesma live).
// Dados do servidor só entram por textContent/valores de campo. A atualização de 5 s só TROCA valores.

import { api } from './api.js';
import { byId } from './dom.js';
import { crumbs } from './nav.js';
import { h, icon, setStyle } from './h.js';
import { lineChart } from './charts.js';
import { dropdown, setDropdownOptions } from './dropdown.js';
import { infoTip, setInfoTip } from './infotip.js';
import { write, readGoal, requestRefresh, sessionLost } from './net.js';
import { liveEndpoints } from './endpoints.js';
import {
  colorField, collapse, linkItem, statusPill, setPill, platBadge, syncAvatar, toast, toastAcao, copiarTexto,
} from './ui.js';
import { abrirMenu } from './menu.js';
import { abrirMeta } from './metaedit.js';
import { openCoordLinks } from './coordlinks.js';
import {
  state, setById, liveStats, liveName, sortedLives, setTotals, hasFeature,
} from './store.js';
import { showMessage, clearMessage } from './dom.js';
import {
  fmt, fmtDec, hhmm, reduced, safeColor, setText,
} from './util.js';
import { fmtBitrate } from './monitor-util.js';
import { openAddLive, openConfigSet } from './dialogs.js';
import { botaoVisual, cartaoJson } from './visual.js';
import { editarVisual } from './conjlinks.js';
import { openExportPng } from './exportpng.js';
import { fetchResumo, resetResumo, resumoOf, setMonitorOpener } from './monitor-resumo.js';
import { buildSinalBox, loadSinal, resetSinal, setFoco } from './conjunto-sinal.js';
import { arrastavel, sincronizar } from './arrastar.js';
import { opcoesOrdem } from './ordem.js';

const ERROR_TEXTS = {
  blocked: 'bloqueado pela plataforma',
  parse_error: 'página em formato inesperado',
  not_found: 'live não encontrada',
  http_error: 'erro HTTP',
  network_error: 'falha de rede',
  rate_limited: 'limite de requisições',
  invalid_response: 'resposta inválida',
};
const RANGES = [[5, 'Últimos 5 min'], [30, 'Últimos 30 min'], [60, 'Última hora'], [120, 'Últimas 2 horas'], ['sessao', 'Toda a live']];
const SINAL_TXT = /** @type {Record<string, string>} */ ({ atencao: 'Atenção', ruim: 'Ruim', sem_sinal: 'Sem sinal', sem_dados: 'Sem dados', inativa: '—' });
const REMOVER_MS = 10000;
/** Lives removidas que ainda podem voltar (Desfazer): id -> timer do DELETE. */
const pendentes = new Map();
const STEP_TEXT = { 10: '10 s', 30: '30 s', 60: 'minuto' };
const TABS = /** @type {const} */ ([['publico', 'Público'], ['bitrate', 'Bitrate'], ['latencia', 'Latência']]);
/** @type {'publico' | 'bitrate' | 'latencia'} */
let tab = 'publico';

/** @typedef {ReturnType<typeof buildLive>} LiveItem */

/** @type {Record<string, any>} */
const R = {};
/** @type {Map<number, LiveItem>} */
let items = new Map();
let builtFor = /** @type {number | null} */ (null);
let chartKey = '';
let pendingAnimate = false;
let focusKey = '';
let crumbKey = '';
/** @type {(route: import('./store.js').Route) => void} */
let navigateTo = () => {};

/** @param {(route: import('./store.js').Route) => void} fn */
export function setNavigator(fn) {
  navigateTo = fn;
  setMonitorOpener((setId) => navigateTo({ screen: 'monitor', setId, focus: null, userId: state.route.userId ?? null }));
}

/** @param {HTMLElement} node @param {string} text */
function setTxt(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

/**
 * Tendência em porcentagem (15 min).
 * @param {HTMLElement} chip
 * @param {number | null | undefined} pct
 */
function setTrend(chip, pct) {
  if (typeof pct !== 'number') { chip.hidden = true; return; }
  chip.hidden = false;
  chip.classList.toggle('down', pct < 0);
  setTxt(chip, `${pct < 0 ? '↓' : '↑'} ${fmtDec(Math.abs(pct))}%`);
}

/** Monta a estrutura fixa da tela (uma vez): grade bento. */
export function initConjunto() {
  const scr = byId('scr-conjunto');
  R.title = h('h1', { id: 'setTitle' });
  R.sub = h('p', { id: 'setSub' });
  R.subTip = infoTip('A leitura de cada live acontece a cada 10 segundos. Os números do conjunto somam todas as lives dele.', { label: 'Sobre a leitura das lives' });
  R.btnConfig = h('button', { type: 'button', class: 'btn', id: 'btnConfigSet' }, icon('gear', 14), 'Configurar conjunto');
  R.btnAdd = h('button', { type: 'button', class: 'btn btn-primary', id: 'btnAddLive' }, icon('plus', 14), 'Adicionar live');
  R.btnCoord = h('button', { type: 'button', class: 'btn', id: 'btnCoord' }, icon('link', 14), 'Link da coordenação');
  R.btnCoord.addEventListener('click', () => { const s = setById(state.route.setId); if (s) openCoordLinks(s); });
  R.btnConfig.addEventListener('click', () => { const s = setById(state.route.setId); if (s) openConfigSet(s); });
  R.btnAdd.addEventListener('click', () => { const s = setById(state.route.setId); if (s) openAddLive(s); });

  // números
  R.kViewers = h('span', { class: 'num v big', id: 'kViewers' });
  R.tViewers = h('span', { class: 'trend', hidden: true });
  R.kAvg = h('b', { class: 'num' });
  R.kMax = h('b', { class: 'num' });
  R.kLikes = h('span', { class: 'num v', id: 'kLikes' });
  R.kGoal = h('small', { class: 'num', id: 'kGoal' });
  // meta de likes: bloco sem moldura no topo do cartão do gráfico (só na aba Público); a barra fina mostra o progresso
  R.goalFill = h('i');
  R.goalBar = h('div', { class: 'goal-bar', role: 'progressbar', 'aria-label': 'Likes em relação à meta', 'aria-valuemin': '0', 'aria-valuemax': '100' }, R.goalFill);
  R.goalFoot = h('div', { class: 'goal-foot', text: 'sem meta definida' });
  R.goalVal = h('div', { class: 'goal-val' }, R.kLikes, ' ', R.kGoal);
  R.btnMeta = h('button', { type: 'button', class: 'lapis', id: 'btnMeta', 'aria-label': 'Editar a meta de likes', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', title: 'Editar a meta' }, icon('pencil', 14));
  R.btnMeta.addEventListener('click', (ev) => {
    ev.stopPropagation();
    const s = setById(state.route.setId);
    if (s) abrirMeta(R.btnMeta, escoposMeta(s));
  });
  R.goalBox = h('div', { class: 'kpi stat-goal', id: 'cardGoal' },
    h('small', { class: 'goal-label', text: 'Likes (YouTube)' }), R.goalVal, R.goalBar, R.goalFoot, R.btnMeta);
  const live = (/** @type {string} */ t) => h('span', { class: 'badge-live' }, h('i'), t);

  // cartão grande: gráfico de linha suave
  R.range = dropdown({
    id: 'range', label: 'Período do gráfico', className: 'select', value: String(state.range), options: RANGES.map(([v, t]) => ({ value: String(v), text: String(t) })),
  }).el;
  R.tChart = h('span', { class: 'trend', hidden: true });
  R.stopped = h('span', { class: 'stopped-tag', id: 'chartStopped', hidden: true });
  R.exportBtn = h('button', { class: 'btn', type: 'button', id: 'btnExport', text: 'Exportar PNG' });
  R.exportBtn.addEventListener('click', () => { const set = setById(state.route.setId); if (set) void openExportPng(set); });
  R.lineTip = infoTip('Soma das lives do conjunto.', { label: 'Sobre o gráfico' });
  R.lineSub = h('span', { id: 'lineSub', class: 'sr-only', text: 'Soma das lives do conjunto.' });
  R.svg = /** @type {SVGElement} */ (document.createElementNS('http://www.w3.org/2000/svg', 'svg'));
  R.svg.setAttribute('class', 'chart');
  R.svg.setAttribute('id', 'lineChart');
  R.svg.setAttribute('viewBox', '0 0 760 290');
  R.svg.setAttribute('role', 'img');
  R.svg.setAttribute('aria-label', 'Gráfico de linha de espectadores e likes');
  R.tip = h('div', { class: 'tip', hidden: true });
  R.range.addEventListener('change', () => void changeRange());
  // abas Público | Bitrate | Latência (Público = gráfico de sempre; as outras desenham o sinal das lives)
  R.titleTxt = h('span', { id: 'chartTitle' }, 'Espectadores e likes');
  R.tabBtns = new Map(TABS.map(([id, text]) => [id, h('button', { type: 'button', class: 'seg-btn', id: `tab-${id}`, 'data-tab': id, 'aria-pressed': String(id === tab), text })]));
  R.tabs = h('div', { class: 'seg chart-tabs', id: 'chartTabs', role: 'group', 'aria-label': 'Dado do gráfico' }, ...R.tabBtns.values());
  for (const [id, btn] of R.tabBtns) btn.addEventListener('click', () => void setTab(id));
  R.tabs.addEventListener('keydown', (/** @type {KeyboardEvent} */ ev) => {
    const btns = [...R.tabBtns.values()];
    const at = btns.indexOf(/** @type {any} */ (document.activeElement));
    const to = ev.key === 'ArrowRight' ? at + 1 : ev.key === 'ArrowLeft' ? at - 1 : ev.key === 'Home' ? 0 : ev.key === 'End' ? btns.length - 1 : null;
    if (at < 0 || to === null) return;
    ev.preventDefault();
    btns[(to + btns.length) % btns.length].focus();
  });
  R.sinalBox = buildSinalBox();
  R.sigBig = h('span', { class: 'num v big', id: 'sigBig' });
  R.sigBigLabel = h('div', { class: 'stat-sub', id: 'sigBigLabel' });
  R.sigSide = h('span', { class: 'num', id: 'sigSide' });
  R.pubMain = h('div', { class: 'kpi', id: 'kpiViewers' }, h('small', { text: 'Espectadores agora' }), h('div', { class: 'kpi-v' }, R.kViewers, R.tViewers));
  R.pubSide = h('div', { class: 'kpi', id: 'kpiPico' }, h('small', { text: 'Pico no período' }), h('div', { class: 'kpi-v' }, R.kMax), h('span', { class: 'kpi-s' }, 'média ', R.kAvg));
  R.kSinal = h('b', { class: 'num', id: 'kSinal' });
  R.kSinalSub = h('span', { class: 'kpi-s', id: 'kSinalSub' });
  R.kpiSinal = h('button', { type: 'button', class: 'kpi kpi-link', id: 'kpiSinal', 'aria-label': 'Abrir o sinal das lives' }, h('small', { text: 'Sinal' }), h('div', { class: 'kpi-v' }, R.kSinal), R.kSinalSub);
  R.kpiSinal.addEventListener('click', () => navigateTo({ screen: 'monitor', setId: state.route.setId, focus: null, userId: state.route.userId ?? null }));
  R.kpis = h('div', { class: 'kpis', id: 'setKpis' }, R.pubMain, R.goalBox, R.pubSide, R.kpiSinal);
  R.sigMain = h('div', { class: 'stat-main', hidden: true }, h('div', { class: 'value' }, R.sigBig), R.sigBigLabel);
  R.sigSideBox = h('div', { class: 'stat-side', hidden: true }, h('span', null, R.sigSide));
  R.legendPub = h('div', { class: 'legend' },
    h('span', null, h('i', { class: 'lg views' }), 'Espectadores'),
    h('span', null, h('i', { class: 'lg likes' }), 'Likes'));
  R.legendSig = h('div', { class: 'legend', id: 'sigLegend', hidden: true });
  R.pubBox = h('div', { class: 'chart-box' }, R.svg, R.tip);
  R.sinalBox.root.hidden = true;
  const chartCard = h('div', { class: 'card glow-card acc-indigo b-chart', id: 'cardChart' },
    h('div', { class: 'card-title' }, R.titleTxt, R.tabs, live('ao vivo')),
    h('div', { class: 'stat-row' },
      R.sigMain, R.sigSideBox,
      h('div', { class: 'card-tools' }, R.legendPub, R.legendSig, R.range, R.exportBtn)),
    h('div', { class: 'chart-sub' }, R.lineTip, R.lineSub, R.tChart, R.stopped),
    R.pubBox, R.sinalBox.root);

  // tabela única de lives: uma linha por live (espectadores, participação, sinal e ⋯); a ordem é por arrasto (D67)
  R.list = h('div', { class: 'lives', id: 'livesList', role: 'list', 'aria-label': 'Lives do conjunto' });
  arrastavel(R.list, opcoesOrdem((el) => el.querySelector('.live-heading')?.textContent || 'Live'));
  R.empty = h('p', { class: 'empty', text: 'Este conjunto ainda não tem lives. Use Adicionar live, acima.', hidden: true });
  R.livesHead = h('div', { class: 'live-row live-head', 'aria-hidden': 'true' },
    h('span'), h('span', { text: 'Live' }), h('span', { class: 'c-status', text: 'Estado' }), h('span', { class: 'cell-num', text: 'Agora' }),
    h('span', { class: 'cell-num c-likes', text: 'Likes' }), h('span', { class: 'c-share', text: 'Participação' }), h('span', { class: 'c-sinal', text: 'Sinal' }), h('span'), h('span'));
  R.cardLives = h('div', { class: 'card b-wide', id: 'cardLives' },
    h('div', { class: 'card-title' }, h('span', { class: 'title-row' }, 'Lives'), h('span', { class: 'hint so-pc', text: 'arraste para reordenar' })),
    R.livesHead, R.list, R.empty);

  R.crumbs = h('div', { class: 'crumbs-box', id: 'setCrumbs' });
  R.picker = dropdown({ id: 'setPicker', label: 'Ir para outro conjunto', className: 'select picker' }).el;
  R.picker.addEventListener('change', () => {
    const id = Number(/** @type {HTMLButtonElement} */ (R.picker).value);
    const owner = state.route.userId ?? null;
    if (Number.isInteger(id) && id !== state.route.setId) navigateTo({ screen: 'conjunto', setId: id, focus: null, userId: owner });
  });
  scr.replaceChildren(
    h('div', { class: 'head' }, h('div', null, R.crumbs, R.title, h('div', { class: 'sub-row' }, R.sub, R.subTip)), h('div', { class: 'actions' }, R.btnCoord, R.btnConfig, R.btnAdd)),
    R.kpis,
    h('div', { class: 'bento bento-conj' }, chartCard, R.cardLives));
}

/** Descarta o conteúdo (sessão encerrada). */
export function resetConjunto() {
  items = new Map();
  builtFor = null;
  chartKey = '';
  focusKey = '';
  crumbKey = '';
  if (R.crumbs) R.crumbs.replaceChildren();
  for (const t of pendentes.values()) clearTimeout(t);
  pendentes.clear();
  if (R.list) R.list.replaceChildren();
  if (R.svg) R.svg.replaceChildren();
  if (R.title) { R.title.textContent = ''; R.sub.textContent = ''; }
  if (R.tip) R.tip.hidden = true;
  resetResumo();
  resetSinal();
  tab = 'publico';
  syncTab();
}

/** @returns {Promise<import('./api.js').ApiResponse[]>} */
export async function fetchExtra() {
  const id = state.route.setId;
  if (id === null || !setById(id)) return [];
  const range = state.range;
  const [resp, resumo] = await Promise.all([
    api('GET', `/api/admin/sets/${id}/history?range=${range}`),
    hasFeature('monitor') ? fetchResumo(id).catch(() => null) : Promise.resolve(null), // monitor fora do ar não derruba a tela: o cartão avisa (D63: sem o recurso nem pergunta)
  ]);
  if (resp.ok && resp.data && Array.isArray(resp.data.points) && state.range === range) {
    state.hist.set(id, { range, data: resp.data });
  }
  const lost = tab !== 'publico' ? await loadSinal(/** @type {any} */ (setById(id)), false) : null; // aba do sinal: séries do mesmo período
  return [resp, ...(resumo ? [resumo] : []), ...(lost ? [lost] : [])];
}

/** Reflete a aba escolhida (botões, título, números, legenda, ferramentas e a caixa do gráfico). */
function syncTab() {
  if (!R.tabBtns) return;
  const pub = tab === 'publico';
  for (const [id, btn] of R.tabBtns) btn.setAttribute('aria-pressed', String(id === tab));
  setTxt(R.titleTxt, pub ? 'Espectadores e likes' : tab === 'bitrate' ? 'Bitrate das lives' : 'Latência das lives'); // o cabeçalho não se reorganiza
  R.legendPub.hidden = !pub;
  R.sigMain.hidden = pub;
  R.sigSideBox.hidden = pub;
  R.legendSig.hidden = pub;
  R.pubBox.hidden = !pub;
  R.sinalBox.root.hidden = pub;
  if (!pub) { R.tChart.hidden = true; R.stopped.hidden = true; }
  /** @type {HTMLButtonElement} */ (R.exportBtn).disabled = !pub;
  R.exportBtn.title = pub ? '' : 'A exportação em PNG vale para o gráfico de público. Volte à aba Público.';
}

/** @param {'publico' | 'bitrate' | 'latencia'} next */
async function setTab(next) {
  if (next === tab) return;
  tab = next;
  chartKey = ''; // ao voltar ao Público o gráfico é redesenhado com o estado atual
  syncTab();
  const set = setById(state.route.setId);
  if (!set) return;
  renderChart(false); // Público: redesenha; sinal: desenha o que já existe (ou "Carregando")
  if (tab === 'publico') return;
  const lost = await loadSinal(set, false);
  if (lost) { sessionLost(); return; }
  if (tab !== 'publico') renderChart(false);
}

async function changeRange() {
  const raw = /** @type {HTMLButtonElement} */ (R.range).value;
  const v = raw === 'sessao' ? 'sessao' : Number(raw);
  if (![5, 30, 60, 120, 'sessao'].includes(v)) return;
  state.range = v;
  pendingAnimate = true;
  if (!reduced()) R.svg.classList.add('out');
  try {
    const resp = (await fetchExtra())[0];
    if (resp && resp.status === 401) { sessionLost(); return; }
  } finally {
    R.svg.classList.remove('out');
  }
  renderChart(false);
}

/** @param {boolean} first */
function renderChart(first) {
  const set = setById(state.route.setId);
  if (tab !== 'publico') { renderSinal(set); return; }
  const hs = set ? state.hist.get(set.id) : null;
  const data = hs && hs.range === state.range ? hs.data : null;
  const pts = data ? data.points : [];
  const last = pts.length ? pts[pts.length - 1] : null;
  const key = `${set ? set.id : 0}|${state.range}|${data ? data.stopped_since : ''}|${pts.length}|${last ? `${last.at}:${last.viewers}:${last.likes}` : ''}`;
  if (key === chartKey && !first && !pendingAnimate) return;
  const animate = first || pendingAnimate;
  pendingAnimate = false;
  chartKey = key;
  /** @type {HTMLButtonElement} */ (R.range).value = String(state.range);
  const step = data && typeof data.step_s === 'number' ? data.step_s : 60;
  const whole = data && data.mode === 'session';
  const stepText = whole
    ? `Soma das lives do conjunto, a sessão inteira (cada ponto guarda o pico de ${step} s).`
    : `Soma das lives do conjunto, um ponto a cada ${STEP_TEXT[/** @type {10 | 30 | 60} */ (step)] || `${step} s`}.`;
  setTxt(R.lineSub, stepText);
  setInfoTip(R.lineTip, stepText);
  setTrend(R.tChart, data ? data.change_15m_pct : null);
  const since = data && typeof data.stopped_since === 'number' ? data.stopped_since : null;
  R.stopped.hidden = since === null;
  setTxt(R.stopped, since === null ? '' : `parado desde ${hhmm(since)}`);
  const vs = pts.map((/** @type {any} */ p) => (typeof p.viewers === 'number' ? p.viewers : 0));
  setTxt(R.kAvg, vs.length ? fmt(vs.reduce((a, b) => a + b, 0) / vs.length) : '—');
  setTxt(R.kMax, vs.length ? fmt(Math.max(...vs)) : '—');
  lineChart(R.svg, pts, { animate, stepS: step });
}

/**
 * Metas que o lápis edita: a do conjunto (soma das lives) e a de cada live do YouTube. `primeira` = id da live que abre
 * selecionada (o lápis da linha); sem ela, abre na do conjunto.
 * @param {any} set
 * @param {number} [primeira]
 * @returns {import('./metaedit.js').Escopo[]}
 */
function escoposMeta(set, primeira) {
  const tot = setTotals(set);
  /** @param {string} path @param {number | null} antes @param {number | null} meta @param {string} nome */
  const gravar = async (path, antes, meta, nome) => {
    const resp = await write('PUT', path, { goal: meta }, null);
    if (!resp) return false;
    await requestRefresh();
    toastAcao(meta === null ? `${nome}: sem meta` : `${nome}: meta ${fmt(meta)}`, 'Desfazer', () => {
      void write('PUT', path, { goal: antes }, null).then(() => requestRefresh());
    });
    return true;
  };
  /** @type {import('./metaedit.js').Escopo[]} */
  const lista = [{
    rotulo: 'Conjunto (soma)', meta: typeof set.goal === 'number' ? set.goal : null, likes: tot.likes,
    salvar: (m) => gravar(`/api/admin/sets/${set.id}`, set.goal ?? null, m, 'Conjunto'),
  }];
  for (const l of set.lives) {
    if (l.platform !== 'youtube') continue;
    const st = liveStats(l);
    lista.push({
      rotulo: liveName(l), meta: typeof l.goal === 'number' ? l.goal : null, likes: st && typeof st.likes === 'number' ? st.likes : null,
      salvar: (m) => gravar(`/api/admin/lives/${l.id}`, l.goal ?? null, m, liveName(l)),
    });
  }
  const yt = set.lives.filter((/** @type {any} */ x) => x.platform === 'youtube');
  const i = primeira === undefined ? -1 : yt.findIndex((/** @type {any} */ x) => x.id === primeira) + 1;
  if (i > 0) lista.unshift(...lista.splice(i, 1));
  return lista;
}

/**
 * @param {any} live
 * @param {any} set
 */
function buildLive(live, set) {
  const id = live.id;
  let dirty = false;
  /** @type {any} */
  let cur = live;
  const heading = h('strong', { class: 'live-heading' });
  const title = h('small', { class: 'live-title' });
  const plat = platBadge(live.platform);
  const pill = statusPill(null);
  const vV = h('span', { class: 'num v' });
  const lV = h('span', { class: 'num v' });
  const lSmall = h('small');
  const fill = h('i');
  const expand = h('button', { type: 'button', class: 'expand' }, icon('down', 12));
  const sinal = h('span', { class: 'sig-pill' });
  const pctTxt = h('small', { class: 'num' });
  const lapis = h('button', { type: 'button', class: 'lapis lapis-sm', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', title: 'Editar a meta desta live' }, icon('pencil', 12));
  lapis.addEventListener('click', (ev) => {
    ev.stopPropagation();
    const s = setById(cur.set_id);
    if (s) abrirMeta(lapis, escoposMeta(s, id));
  });
  const mais = h('button', { type: 'button', class: 'btn btn-ghost btn-icon live-menu', 'aria-haspopup': 'menu', 'aria-expanded': 'false', text: '⋯' });
  const row = h('div', { class: 'live-row', 'data-live': id },
    h('span', { class: 'live-lead' }, plat),
    h('div', { class: 'live-name' }, heading, title),
    h('span', { class: 'c-status' }, pill),
    h('span', { class: 'cell-num' }, vV, h('small', { text: 'espectadores' })),
    h('span', { class: 'cell-num c-likes' }, lV, lSmall, lapis),
    h('span', { class: 'c-share' }, h('span', { class: 'bar' }, fill), pctTxt),
    h('span', { class: 'c-sinal' }, sinal),
    mais,
    expand);

  // ---- detalhe: links + configurações
  const base = state.publicBase;
  const linksBox = h('div', { class: 'detail-box links-box' }, h('h4', { text: `Links desta live (#${id})` }));
  const jsonBox = h('div', { class: 'live-json' });
  linksBox.append(jsonBox);
  // D72: cada overlay tem o botão Visual ao lado do Copiar (o editor grava na live; o link não muda)
  for (const ep of liveEndpoints(id).slice(1)) {
    const metrica = ep.path.includes('metrica=likes') ? 'likes' : 'views';
    const item = linkItem(ep.label, `${base}${ep.path}`, 'link-item', ep.icone === true);
    item.insertBefore(botaoVisual(ep.label, () => {
      const st = liveStats(cur);
      const valores = metrica === 'likes'
        ? { valor: st && typeof st.likes === 'number' ? st.likes : 0, meta: typeof cur.goal === 'number' ? cur.goal : null }
        : { valor: st && typeof st.viewers === 'number' ? st.viewers : 0, plataformas: [{ platform: cur.platform, viewers: st && st.viewers ? st.viewers : 0 }] };
      editarVisual({ tipo: 'live', obj: cur, metrica, valores });
    }), item.lastElementChild);
    linksBox.appendChild(item);
  }
  let jsonKey = '';
  /** O cartão do JSON da live, com os números de agora (refeito só quando eles mudam). @param {any} l */
  function desenharJson(l) {
    const st = liveStats(l);
    const likes = st && typeof st.likes === 'number' ? st.likes : null;
    const viewers = st && typeof st.viewers === 'number' ? st.viewers : null;
    const status = st ? st.status : null;
    const k = JSON.stringify([likes, viewers, status, l.goal, state.publicBase]);
    if (k === jsonKey) return;
    jsonKey = k;
    const fmtN = (/** @type {number | null} */ n) => (n === null ? '—' : n.toLocaleString('pt-BR'));
    jsonBox.replaceChildren(cartaoJson({
      titulo: 'JSON da live',
      descricao: 'Os números só desta live.',
      url: `${state.publicBase}/lives/${id}.json`,
      campos: [['likes', fmtN(likes)], ['viewers', fmtN(viewers)], ['status', status === 'ao_vivo' ? 'ao vivo' : String(status || '—')]],
      exemplo: { id, platform: l.platform, label: l.label || '', status, viewers, likes, goal: typeof l.goal === 'number' ? l.goal : null,
        color: l.color, font: l.font, text_color: l.text_color, model_likes: l.model_likes ?? 'padrao', model_views: l.model_views ?? 'padrao' },
    }));
  }
  const urlIn = /** @type {HTMLInputElement} */ (h('input', { id: `lv${id}-url`, type: 'text', inputmode: 'url', maxlength: 2048, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' }));
  const nameIn = /** @type {HTMLInputElement} */ (h('input', { id: `lv${id}-name`, type: 'text', maxlength: 60, autocomplete: 'off' }));
  const goalIn = /** @type {HTMLInputElement} */ (h('input', { id: `lv${id}-goal`, type: 'text', inputmode: 'numeric', autocomplete: 'off', class: 'num' }));
  const barField = colorField('Cor da live (barra e gráficos)', live.color);
  const okEl = h('span', { class: 'save-msg live-ok', role: 'status', hidden: true, text: '✓ Salvo com sucesso' });
  const errEl = h('p', { class: 'msg err live-err', role: 'alert', hidden: true });
  const field = (/** @type {string} */ label, /** @type {HTMLElement} */ input) => h('div', { class: 'field' }, h('label', { for: input.id, text: label }), input);
  const saveBtn = h('button', { type: 'button', class: 'btn btn-primary live-save', 'aria-label': `Salvar a live ${id}`, text: 'Salvar' });
  const delBtn = h('button', { type: 'button', class: 'btn btn-ghost danger live-delete', 'aria-label': `Remover a live ${id}`, text: 'Remover live' });
  linksBox.append(h('h4', { class: 'sp', text: 'Link de origem' }), field('Link de origem da live', urlIn));
  const cfgBox = h('div', { class: 'detail-box cfg-box' },
    h('h4', { text: 'Configurações' }),
    h('div', { class: 'row2' }, field('Nome no painel', nameIn), field('Meta de likes', goalIn)),
    h('div', { class: 'row2 colors' }, barField.root),
    h('p', { class: 'hint', text: 'A fonte, a cor do texto e o modelo de cada overlay ficam no botão Visual, ao lado do Copiar.' }),
    h('div', { class: 'detail-actions' }, delBtn, okEl, saveBtn),
    errEl);
  const detail = h('div', { class: 'live-detail' }, linksBox, cfgBox);
  // a linha fica sempre visível; só o painel de links e configurações recolhe
  const col = collapse(detail, `det-${id}`);
  col.bind(expand);

  cfgBox.addEventListener('input', () => { dirty = true; });
  cfgBox.addEventListener('change', () => { dirty = true; });
  linksBox.addEventListener('input', () => { dirty = true; });

  const item = h('div', { class: 'live-item', 'data-live': id, role: 'listitem' }, h('div', { class: 'live-pane' }, row, col.root));
  const toggle = () => {
    const open = !col.isOpen();
    col.set(open); // a altura anima de 0 até o conteúdo (e volta); aria-expanded dos gatilhos vem do collapse
    row.classList.toggle('open', open);
  };
  mais.addEventListener('click', (ev) => {
    ev.stopPropagation();
    abrirMenu(mais, [
      ...liveEndpoints(id).map((ep) => ({ texto: `Copiar ${ep.label.toLowerCase()}`, acao: () => void copiarTexto(`${state.publicBase}${ep.path}`) })),
      { texto: 'Links e configurações…', nota: 'visual, nome, meta, cor', acao: () => { if (!col.isOpen()) toggle(); item.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'nearest' }); } },
      { texto: 'Abrir na plataforma ↗', acao: () => { window.open(cur.url, '_blank', 'noopener'); } },
      { texto: 'Remover live', perigo: true, acao: () => removerComDesfazer(id, liveName(cur), item) },
    ]);
  });
  expand.addEventListener('click', (ev) => { ev.stopPropagation(); toggle(); });
  row.addEventListener('click', (ev) => { if (!(/** @type {HTMLElement} */ (ev.target)).closest('button')) toggle(); });

  saveBtn.addEventListener('click', async () => {
    const g = readGoal(goalIn.value);
    if (typeof g === 'string') { showMessage(errEl, g); return; }
    const bar = barField.get();
    if (!bar) { showMessage(errEl, 'Cor inválida: use o formato #RRGGBB.'); return; }
    /** @type {HTMLButtonElement} */ (saveBtn).disabled = true;
    const resp = await write('PUT', `/api/admin/lives/${id}`, {
      url: urlIn.value,
      label: nameIn.value,
      goal: goalIn.disabled ? cur.goal : g.goal,
      color: bar,
    }, errEl);
    /** @type {HTMLButtonElement} */ (saveBtn).disabled = false;
    if (!resp) return;
    dirty = false;
    okEl.hidden = false;
    window.setTimeout(() => { okEl.hidden = true; }, 2500);
    toast('Alterações salvas');
    void requestRefresh();
  });
  delBtn.addEventListener('click', () => removerComDesfazer(id, liveName(cur), item));

  return {
    root: item,
    row,
    expand,
    open: () => { if (!col.isOpen()) toggle(); },
    /**
     * @param {any} l
     * @param {number} index
     * @param {number} totalViewers
     * @param {boolean} animate
     * @param {any} [sig] linha do resumo do monitor desta live (ou null)
     */
    update(l, index, totalViewers, animate, sig) {
      cur = l;
      const st = liveStats(l);
      const color = safeColor(l.color);
      syncAvatar(plat, l.id, l.avatar_v); // D68: foto do canal ao lado do logo
      setTxt(heading, `${index + 1}. ${liveName(l)}`);
      row.dataset.state = st ? String(st.status) : 'aguardando';
      mais.setAttribute('aria-label', `Ações da live ${liveName(l)}`);
      // sinal (monitor): Bom mostra o bitrate; os outros estados aparecem com o nome
      const e = sig && typeof sig.estado === 'string' ? sig.estado : null;
      const bom = e === 'bom' && typeof sig.bitrate_kbps === 'number';
      setTxt(sinal, bom ? fmtBitrate(sig.bitrate_kbps) : e ? (SINAL_TXT[e] || '—') : '—');
      sinal.dataset.estado = e || 'sem';
      row.classList.toggle('sig-alerta', e === 'atencao' || e === 'ruim' || e === 'sem_sinal');
      const detailText = st ? (st.error_code ? `Erro: ${/** @type {Record<string, string>} */ (ERROR_TEXTS)[st.error_code] || st.error_code}` : st.title) : 'Aguardando dados...';
      setTxt(title, detailText || '');
      title.title = detailText || '';
      setPill(pill, st ? st.status : null, st ? undefined : 'aguardando');
      setText(vV, st ? fmt(st.viewers) : '—', animate);
      setText(lV, st && st.likes !== null ? fmt(st.likes) : '—', animate);
      setTxt(lSmall, l.platform !== 'youtube' ? 'sem likes' : typeof l.goal === 'number' ? `meta ${fmt(l.goal)}` : st && st.likes !== null ? 'likes' : 'sem meta');
      lapis.hidden = l.platform !== 'youtube';
      lapis.setAttribute('aria-label', `Editar a meta de ${liveName(l)}`);
      const pct = totalViewers && st && st.viewers ? (st.viewers / totalViewers) * 100 : 0;
      fill.style.width = `${pct.toFixed(1)}%`;
      setTxt(pctTxt, pct ? `${Math.round(pct)}%` : '');
      setStyle(fill, { background: color });
      expand.setAttribute('aria-label', `Abrir links e configurações de ${liveName(l)}`);
      goalIn.disabled = l.platform !== 'youtube';
      goalIn.placeholder = l.platform === 'youtube' ? 'Sem meta' : 'sem likes nesta plataforma';
      nameIn.placeholder = liveName(l);
      if (!dirty && !detail.contains(document.activeElement)) {
        urlIn.value = l.url;
        nameIn.value = l.label || '';
        goalIn.value = typeof l.goal === 'number' ? String(l.goal) : '';
        barField.set(color);
      }
      desenharJson(l);
    },
  };
}

/**
 * Atualiza a tela. `first` = acabou de entrar (animações de entrada); senão só troca valores.
 * @param {boolean} first
 */
export function render(first) {
  const set = setById(state.route.setId);
  if (!set) return;
  const changedSet = builtFor !== set.id;
  if (changedSet) {
    builtFor = set.id;
    items = new Map();
    R.list.replaceChildren();
    chartKey = '';
  }
  const animate = first || changedSet;
  renderCrumbs(set);
  const lives = sortedLives(set);
  const tot = setTotals(set);
  const platforms = new Set(lives.map((l) => l.platform));
  setTxt(R.title, set.name);
  setTxt(R.sub, `${lives.length} ${lives.length === 1 ? 'live' : 'lives'} em ${platforms.size} ${platforms.size === 1 ? 'plataforma' : 'plataformas'}${typeof set.goal === 'number' ? ` · meta de ${fmt(set.goal)} likes` : ''}`);

  // números
  const hs = state.hist.get(set.id);
  const hist = hs && hs.range === state.range ? hs.data : (hs ? hs.data : null);
  setText(R.kViewers, fmt(tot.viewers), animate);
  setTrend(R.tViewers, hist ? hist.change_15m_pct : null);
  setText(R.kLikes, tot.likes === null ? '—' : fmt(tot.likes), animate);
  setText(R.kGoal, typeof set.goal === 'number' ? `/ ${fmt(set.goal)}` : '', animate);
  const hasGoal = typeof set.goal === 'number' && set.goal > 0;
  const pct = hasGoal && tot.likes !== null ? Math.min(100, (tot.likes / set.goal) * 100) : 0;
  R.goalBox.classList.toggle('none', !hasGoal);
  R.goalVal.hidden = !hasGoal;
  R.goalBar.hidden = !hasGoal;
  if (hasGoal) {
    R.goalFill.style.width = `${pct.toFixed(1)}%`;
    R.goalBar.setAttribute('aria-valuenow', String(Math.round(pct)));
    R.goalBar.dataset.pct = pct.toFixed(1);
  }
  setTxt(R.goalFoot, hasGoal ? (pct >= 100 ? 'meta batida · subir?' : `${fmtDec(pct)}% da meta`) : 'sem meta definida');
  R.btnMeta.classList.toggle('pulso', hasGoal && pct >= 100);

  renderChart(animate);

  // tabela única de lives (com o sinal de cada uma, quando o monitor está liberado)
  const mon = hasFeature('monitor');
  const resumo = mon ? resumoOf(set.id) : null;
  /** @type {Map<number, any>} */
  const sigs = new Map(resumo && Array.isArray(resumo.lives) ? resumo.lives.map((/** @type {any} */ x) => [x.live_id, x]) : []);
  const seen = new Set();
  lives.forEach((l, i) => {
    seen.add(l.id);
    let it = items.get(l.id);
    if (!it) {
      it = buildLive(l, set);
      items.set(l.id, it);
    }
    it.update(l, i, tot.viewers, animate, sigs.get(l.id) || null);
    it.root.hidden = pendentes.has(l.id); // removida, esperando o Desfazer
  });
  for (const [id, it] of items) {
    if (!seen.has(id)) { it.root.remove(); items.delete(id); }
  }
  sincronizar(R.list, lives.map((l) => /** @type {LiveItem} */ (items.get(l.id)).root)); // (durante um arrasto os filhos ficam com o arrasto)
  R.empty.hidden = lives.some((l) => !pendentes.has(l.id));
  R.cardLives.classList.toggle('sem-sinal-col', !mon);
  // número "Sinal" do topo
  R.kpiSinal.hidden = !mon;
  if (mon) {
    // só contam as lives com medição (sem dados / inativa não dizem nada sobre a estabilidade)
    const ls = (resumo && Array.isArray(resumo.lives) ? resumo.lives : [])
      .filter((/** @type {any} */ x) => x && x.estado && x.estado !== 'sem_dados' && x.estado !== 'inativa');
    const bons = ls.filter((/** @type {any} */ x) => x.estado === 'bom').length;
    const ruins = ls.filter((/** @type {any} */ x) => ['atencao', 'ruim', 'sem_sinal'].includes(x.estado)).length;
    setTxt(R.kSinal, ls.length ? `${bons} ${bons === 1 ? 'bom' : 'bons'}` : '—');
    setTxt(R.kSinalSub, ruins ? `${ruins} ${ruins === 1 ? 'pede' : 'pedem'} atenção ›` : ls.length ? 'tudo estável ›' : 'sem medição ainda');
    R.kpiSinal.classList.toggle('alerta', ruins > 0);
  }

  // D63: sem o recurso 'monitor' somem as abas Bitrate/Latência (o gráfico volta ao Público), a coluna e o número do sinal
  R.tabs.hidden = !mon;
  if (!mon && tab !== 'publico') { tab = 'publico'; chartKey = ''; syncTab(); }
  applyFocus();
}

/**
 * Remove a live com Desfazer (redesenho): ela some na hora e o DELETE só sai depois de 10 s, se ninguém desfizer.
 * @param {number} id @param {string} nome @param {HTMLElement} item
 */
function removerComDesfazer(id, nome, item) {
  if (pendentes.has(id)) return;
  item.hidden = true;
  const timer = window.setTimeout(async () => {
    pendentes.delete(id);
    const resp = await write('DELETE', `/api/admin/lives/${id}`, undefined, null);
    if (!resp) { item.hidden = false; toast(`Não foi possível remover ${nome}.`); }
    void requestRefresh();
  }, REMOVER_MS);
  pendentes.set(id, timer);
  toastAcao(`${nome} removida`, 'Desfazer', () => {
    clearTimeout(timer);
    pendentes.delete(id);
    item.hidden = false;
    toast(`${nome} voltou`);
  }, REMOVER_MS);
}

/** Conjuntos que o seletor oferece: os do próprio usuário, ou os do usuário cujos dados o mestre está vendo. */
function pickerSets() {
  const uid = state.route.userId;
  if (uid !== undefined && uid !== null && state.master.data && state.master.data.user && state.master.data.user.id === uid) {
    return Array.isArray(state.master.data.sets) ? state.master.data.sets : [];
  }
  return state.sets;
}

/**
 * Caminho `Conjuntos › Nome` (o nome é um seletor suspenso para pular para outro conjunto).
 * @param {any} set
 */
function renderCrumbs(set) {
  const uid = state.route.userId ?? null;
  const list = pickerSets();
  const owner = uid !== null && state.master.data && state.master.data.user ? state.master.data.user : null;
  const key = JSON.stringify([set.id, uid, owner && owner.username, list.map((x) => [x.id, x.name])]);
  if (key === crumbKey) return;
  crumbKey = key;
  const sel = /** @type {HTMLButtonElement} */ (R.picker);
  setDropdownOptions(sel, list.map((x) => ({ value: String(x.id), text: String(x.name) })));
  sel.value = String(set.id);
  /** @type {(string | {text: string, go: () => void})[]} */
  const items = uid === null
    ? [{ text: 'Início', go: () => navigateTo({ screen: 'visao', setId: null, focus: null }) }]
    : [
      { text: 'Mestre', go: () => navigateTo({ screen: 'mestre', setId: null, focus: null, seg: 'usuarios' }) },
      { text: owner ? (owner.display_name || owner.username) : 'Usuário', go: () => navigateTo({ screen: 'mestre', setId: null, focus: null, seg: 'dados', userId: uid }) },
    ];
  const nav = crumbs(items);
  nav.append(h('span', { class: 'crumb-sep', 'aria-hidden': 'true', text: '›' }), sel);
  R.crumbs.replaceChildren(nav);
}

/** Rola até a live/links pedidos pela navegação (uma vez por pedido). */
function applyFocus() {
  const r = state.route;
  const key = JSON.stringify([r.setId, r.focus]);
  if (key === focusKey) return;
  focusKey = key;
  const behavior = reduced() ? 'auto' : 'smooth';
  if (r.focus && r.focus.live !== undefined) {
    const it = items.get(r.focus.live);
    if (it) { it.open(); it.root.scrollIntoView({ behavior, block: 'center' }); }
  } else {
    window.scrollTo({ top: 0 });
  }
}

/** Para a navegação poder repetir o foco (o mesmo item clicado de novo). */
export function resetFocus() {
  focusKey = '';
}

/** Aba Bitrate/Latência: números, legenda por live, texto de apoio e gráfico (mesmo período do seletor). @param {any} set */
function renderSinal(set) {
  if (!set) return;
  /** @type {HTMLButtonElement} */ (R.range).value = String(state.range);
  const v = R.sinalBox.update(set, /** @type {'bitrate' | 'latencia'} */ (tab));
  setTxt(R.sigBig, v.big);
  setTxt(R.sigBigLabel, v.bigLabel);
  setTxt(R.sigSide, v.side);
  setTxt(R.lineSub, v.sub);
  setInfoTip(R.lineTip, v.sub);
  R.tChart.hidden = true;
  R.stopped.hidden = true;
  const key = JSON.stringify(v.legend);
  if (R.legendSig.dataset.key !== key) {
    R.legendSig.dataset.key = key;
    R.legendSig.replaceChildren(...v.legend.map((l) => {
      const dot = h('i', { class: 'lg' });
      setStyle(dot, { background: l.color });
      // cada item é um botão de foco: destaca a live no gráfico e esmaece as outras (de novo = todas)
      const b = h('button', { type: 'button', class: 'lg-foco', 'data-live': String(l.id), 'aria-pressed': String(l.foco), title: l.foco ? 'Mostrar todas as lives' : `Destacar ${l.name}` }, dot, l.name);
      b.addEventListener('click', () => { setFoco(l.id); const s = setById(state.route.setId); if (s) renderSinal(s); });
      return b;
    }));
  }
}
