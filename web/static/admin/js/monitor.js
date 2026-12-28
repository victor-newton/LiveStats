// @ts-check
// Tela "Monitor de sinal" do conjunto (D74): mede o envio dos encoders (OBS, vMix, Blackmagic). A tela é a seção do encoder
// (monitor-encoder.js): PIN, aparelhos, estado de cada um com gráficos, limites e Telegram. Este módulo monta o cabeçalho
// (migalhas, período dos gráficos, tela cheia e Telegram) e o laço de 5 s, só com a aba visível e a tela aberta.

import { byId } from './dom.js';
import { h } from './h.js';
import { crumbs } from './nav.js';
import { state, setById, hasFeature } from './store.js';
import { abrirTv } from './monitor-tv.js';
import * as enc from './monitor-encoder.js';

const POLL_MS = 5000;
/** @type {[number, string][]} */
const PERIODS = [[3600, 'Última hora'], [21600, '6 horas'], [86400, '24 horas'], [604800, '7 dias']];

/** @type {Record<string, any>} */
const R = {};
let period = 3600;
/** @type {number | null} */
let timer = null;
let loadedSet = /** @type {number | null} */ (null);
let crumbKey = '';
/** @type {import('./monitor-tv.js').Tv | null} tela cheia aberta */
let tv = null;

/** @type {(route: import('./store.js').Route) => void} */
let navigateTo = () => {};

/** @param {(route: import('./store.js').Route) => void} fn */
export function setNavigator(fn) {
  navigateTo = fn;
}

/** Monta a estrutura fixa da tela (uma vez). */
export function initMonitor() {
  const scr = byId('scr-monitor');
  R.crumbs = h('div', { class: 'crumbs-box', id: 'monCrumbs' });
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
    enc.renderEncoders();
  });
  enc.aoAtualizar((aparelhos, series, nome) => { if (tv) tv.atualizar(aparelhos, series, nome); });

  scr.replaceChildren(
    h('div', { class: 'head' },
      h('div', null, R.crumbs, h('h1', { text: 'Monitor de sinal' }),
        h('p', { text: 'O monitor lê o que seus encoders enviam. Um programa no computador da rede consulta OBS, vMix e Blackmagic e manda tudo ao servidor com o PIN do conjunto.' })),
      h('div', { class: 'actions' }, R.seg, R.tvBtn, R.telegram)),
    enc.initEncoders());

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.route.screen === 'monitor' && state.user) void enc.carregar(false);
  });
}

/** Descarta tudo (sessão encerrada). */
export function resetMonitor() {
  if (tv) tv.fechar();
  if (timer !== null) clearTimeout(timer);
  timer = null;
  loadedSet = null;
  crumbKey = '';
  period = 3600;
  enc.resetEncoders();
  if (R.crumbs) {
    R.crumbs.replaceChildren();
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
  for (const b of R.seg.children) b.setAttribute('aria-pressed', String(b.getAttribute('data-period') === String(sec)));
  enc.setPeriodo(sec);
  void enc.carregar(true);
}

function schedule() {
  if (timer !== null) clearTimeout(timer);
  timer = window.setTimeout(async () => {
    timer = null;
    if (state.route.screen !== 'monitor' || !state.user) return; // saiu da tela: o laço se encerra
    if (!document.hidden) await enc.carregar(false);
    if (state.route.screen === 'monitor' && state.user) schedule();
  }, POLL_MS);
}

/** @param {boolean} first */
export function render(first) {
  const set = setById(state.route.setId);
  if (!set) return;
  if (loadedSet !== set.id) {
    enc.trocouConjunto();
    loadedSet = set.id;
  }
  if (first) {
    enc.entrou();
    void enc.carregar(true);
    schedule();
  }
  R.telegram.hidden = !hasFeature('telegram'); // D63: o botão Alertas só com o recurso liberado
  renderCrumbs(set);
  enc.renderEncoders();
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
