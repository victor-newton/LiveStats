// @ts-check
// Navegação (D53): UMA barra de abas, sem barra lateral. No desktop ela fica no cabeçalho fixo (marca, abas, estado
// geral e menu da conta); até 820 px o CSS a leva para baixo da tela, como nos aplicativos do celular. Aqui moram
// também a troca de tela com entrada suave, o chip de estado e o menu da conta.

import { byId } from './dom.js';
import { h } from './h.js';
import {
  state, services, counterService, counterNeverConfigured, isMaster, hasFeature,
} from './store.js';
import { relTime, toEpoch } from './util.js';
import { s as svg } from './h.js';
import { resumoOf } from './monitor-resumo.js';

/** @typedef {import('./store.js').Route} Route */

/** @type {(route: Route) => void} */
let onNavigate = () => {};
/** @type {() => void} */
let onLogout = () => {};
/** @type {number | null} */
let enterTimer = null;

const SCREENS = ['visao', 'conjunto', 'monitor', 'alertas', 'chat', 'links', 'inscritos', 'conta', 'saude', 'mestre', 'bloqueado'];
const ENTER_MS = 1800;
/** Abas por papel (D53 + redesenho): sem aba Conjuntos (a lista é o Início). A Conta fica no menu do avatar; a aba Conta
 * só aparece na barra inferior do celular (o CSS a esconde no computador). */
const TABS_USER = ['visao', 'inscritos', 'conta'];
const TABS_MASTER = ['visao', 'inscritos', 'saude', 'mestre'];

/** @param {(route: Route) => void} fn */
export function setNavHandler(fn) {
  onNavigate = fn;
}

/** @param {() => void} fn */
export function setLogoutHandler(fn) {
  onLogout = fn;
}

/** @returns {string[]} abas visíveis para o usuário da sessão */
export function visibleTabs() {
  if (isMaster()) return TABS_MASTER;
  return TABS_USER.filter((t) => t !== 'inscritos' || hasFeature('contador')); // D63: aba Contador só com o recurso liberado
}

/** Tela -> funcionalidade que o mestre precisa ter liberado para a conta (D63). Telas sem entrada valem sempre. */
const SCREEN_FEATURE = /** @type {Record<string, import('./store.js').FeatureKey>} */ ({ inscritos: 'contador', monitor: 'monitor', alertas: 'telegram', chat: 'chat' });

/** @param {Route} route @returns {import('./store.js').FeatureKey | null} recurso desligado que bloqueia a rota (ou null) */
export function blockedFeature(route) {
  const key = SCREEN_FEATURE[route.screen];
  return key && !hasFeature(key) ? key : null;
}

/** Telas que o usuário atual pode abrir (o servidor também nega as do mestre). @param {string} screen */
export function allowed(screen) {
  if (screen === 'saude' || screen === 'mestre') return isMaster();
  return true;
}

function closeAccount() {
  byId('accountMenu').hidden = true;
  byId('accountBtn').setAttribute('aria-expanded', 'false');
}

/** Liga as abas, o chip e o menu da conta. */
export function initNav() {
  for (const name of ['visao', 'inscritos', 'conta', 'saude', 'mestre']) {
    byId(`nav-${name}`).addEventListener('click', () => {
      /** @type {Route} */
      const r = { screen: /** @type {any} */ (name), setId: null, focus: null };
      if (name === 'mestre') r.seg = 'usuarios';
      onNavigate(r);
    });
  }
  byId('healthChip').addEventListener('click', () => onNavigate({ screen: isMaster() ? 'saude' : hasFeature('contador') ? 'inscritos' : 'visao', setId: null, focus: null }));
  byId('accountBtn').addEventListener('click', () => {
    const menu = byId('accountMenu');
    const open = menu.hidden;
    menu.hidden = !open;
    byId('accountBtn').setAttribute('aria-expanded', String(open));
  });
  byId('menuConta').addEventListener('click', () => {
    closeAccount();
    onNavigate({ screen: 'conta', setId: null, focus: null });
  });
  byId('logoutBtn').addEventListener('click', () => {
    closeAccount();
    onLogout();
  });
  document.addEventListener('click', (ev) => {
    if (!byId('accountMenu').hidden && !(/** @type {HTMLElement} */ (ev.target)).closest('#account')) closeAccount();
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && !byId('accountMenu').hidden) {
      closeAccount();
      byId('accountBtn').focus();
    }
  });
}

/** Esvazia o cabeçalho (sessão encerrada). */
export function resetNav() {
  closeAccount();
  for (const t of visibleTabsAll()) byId(`nav-${t}`).hidden = true;
  byId('userName').textContent = '';
  byId('accountInitial').textContent = '';
  byId('accountRole').textContent = '';
  if (enterTimer !== null) clearTimeout(enterTimer);
  enterTimer = null;
}

/** @returns {string[]} */
function visibleTabsAll() {
  return SCREENS.filter((x) => !SET_SCREENS.includes(x) && x !== 'bloqueado');
}

/** Mostra só as abas do papel e o nome da conta. */
export function renderAccount() {
  const show = new Set(visibleTabs());
  for (const t of visibleTabsAll()) byId(`nav-${t}`).hidden = !show.has(t);
  byId('tabs').dataset.count = String(show.size);
  const u = state.user;
  const name = u ? (u.display_name || u.username) : '';
  byId('userName').textContent = name;
  byId('accountInitial').textContent = name ? name.trim().slice(0, 1).toUpperCase() : '';
  byId('accountRole').textContent = u ? `${u.username} · ${isMaster() ? 'mestre' : 'usuário'}` : '';
}

/** Marca a aba da tela atual (aria-current). */
export function syncNav() {
  const r = state.route;
  for (const b of document.querySelectorAll('#tabs [aria-current]')) b.removeAttribute('aria-current');
  const from = r.screen === 'bloqueado' && r.blockedFrom ? r.blockedFrom.screen : r.screen;
  const tab = SET_SCREENS.includes(from) ? 'visao' : from;
  const el = document.getElementById(`nav-${tab}`);
  if (el && !el.hidden) el.setAttribute('aria-current', 'page');
  renderSetTabs();
}

// ------------------------------------------------------------------ subabas do conjunto (redesenho do painel)

/** Telas que são abas de um conjunto. */
export const SET_SCREENS = ['conjunto', 'monitor', 'alertas', 'chat', 'links'];
/** [tela, nome, nome curto (celular), recurso que precisa estar liberado, traçado do ícone 24x24] */
const SET_TABS = /** @type {const} */ ([
  ['conjunto', 'Visão geral', 'Visão', null, 'M3 19h18M6 16l4-5 3 3 5-7'],
  ['monitor', 'Sinal', 'Sinal', 'monitor', 'M3 12h3l2-5 4 11 3-8 2 2h4'],
  ['alertas', 'Alertas', 'Alertas', 'telegram', 'M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0'],
  ['chat', 'Chat', 'Chat', 'chat', 'M4 5h16v11H9l-5 4z'],
  ['links', 'Links', 'Links', null, 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1'],
]);
const SINAL_RUIM = new Set(['atencao', 'ruim', 'sem_sinal']);

/** Mostra as subabas (fixas no cabeçalho) quando a tela é uma aba de conjunto; marca a atual e o ponto de atenção do Sinal. */
export function renderSetTabs() {
  const nav = byId('setTabs');
  const r = state.route;
  const from = r.screen === 'bloqueado' && r.blockedFrom ? r.blockedFrom : r;
  const on = SET_SCREENS.includes(from.screen) && from.setId !== null && from.setId !== undefined;
  nav.hidden = !on;
  byId('topbar').classList.toggle('com-subabas', on);
  if (!on) return;
  const tabs = SET_TABS.filter((t) => !t[3] || hasFeature(t[3]));
  const key = JSON.stringify([tabs.map((t) => t[0]), from.setId, from.userId ?? null]);
  if (nav.dataset.key !== key) {
    nav.dataset.key = key;
    nav.style.setProperty('--n', String(tabs.length));
    nav.replaceChildren(...tabs.map(([scr, nome, curto, , d]) => {
      const b = h('button', { type: 'button', class: 'set-tab', id: `st-${scr}`, 'data-scr': scr },
        svg('svg', { viewBox: '0 0 24 24', width: 18, height: 18, fill: 'none', 'aria-hidden': 'true' }, svg('path', { d, stroke: 'currentColor', 'stroke-width': 1.7, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })),
        h('span', { class: 'st-long', text: nome }), h('span', { class: 'st-short', 'aria-hidden': 'true', text: curto }));
      b.addEventListener('click', () => onNavigate({ screen: /** @type {any} */ (scr), setId: from.setId, focus: null, userId: from.userId ?? null }));
      return b;
    }));
  }
  const resumo = resumoOf(/** @type {number} */ (from.setId));
  const atencao = !!(resumo && Array.isArray(resumo.encoders) && resumo.encoders.some((/** @type {any} */ l) => SINAL_RUIM.has(l.estado)));
  for (const b of nav.querySelectorAll('.set-tab')) {
    const el = /** @type {HTMLElement} */ (b);
    if (el.dataset.scr === from.screen) el.setAttribute('aria-current', 'page'); else el.removeAttribute('aria-current');
    if (el.dataset.scr === 'monitor') {
      let dot = el.querySelector('.st-dot');
      if (atencao && !dot) el.append(h('span', { class: 'st-dot', role: 'img', 'aria-label': 'há aparelho com o sinal em atenção' }));
      if (!atencao && dot) dot.remove();
    }
  }
}

/**
 * Mostra só a tela pedida, com entrada suave (as animações vivem sob a classe `enter`).
 * @param {Route} route
 */
export function showScreen(route) {
  state.route = route;
  for (const name of SCREENS) {
    const scr = byId(`scr-${name}`);
    const on = name === route.screen;
    if (on && scr.hidden) scr.hidden = false;
    if (!on) {
      scr.hidden = true;
      scr.classList.remove('enter');
    }
  }
  const scr = byId(`scr-${route.screen}`);
  scr.classList.remove('enter');
  void scr.offsetWidth; // reinicia as animações de entrada
  scr.classList.add('enter');
  if (enterTimer !== null) clearTimeout(enterTimer);
  enterTimer = window.setTimeout(() => scr.classList.remove('enter'), ENTER_MS);
  closeAccount();
  syncNav();
  window.scrollTo({ top: 0 });
}

/** Texto e estado do chip "Tudo funcionando" do cabeçalho: serviços (mestre) ou contador próprio (usuário). */
export function renderChip() {
  const chip = byId('healthChip');
  if (isMaster()) {
    const list = services().filter((x) => !x.neutral); // contador nunca configurado não é serviço com defeito
    const bad = list.filter((x) => x.level === 'bad');
    const warn = list.filter((x) => x.level === 'warn' || x.level === 'off');
    const okN = list.filter((x) => x.level === 'ok').length;
    chip.dataset.level = bad.length ? 'bad' : warn.length ? 'warn' : 'ok';
    byId('chipTitle').textContent = bad.length ? 'Atenção: há falhas' : warn.length ? 'Funcionando com avisos' : 'Tudo funcionando';
    const beat = state.status && state.status.workers && state.status.workers.lives
      ? toEpoch(state.status.workers.lives.last_heartbeat_at) : null;
    byId('chipSub').textContent = `${okN} de ${list.length} serviços ok${beat !== null ? ` · leitura ${relTime(beat)}` : ''}`;
    return;
  }
  const cs = counterService();
  const lost = !state.apiOk;
  const level = lost || cs.level === 'bad' ? 'bad' : cs.level === 'ok' || cs.level === 'off' ? 'ok' : 'warn';
  chip.dataset.level = level;
  byId('chipTitle').textContent = lost ? 'Sem conexão' : level === 'bad' ? 'Atenção: há falhas' : level === 'warn' ? 'Funcionando com avisos' : 'Tudo funcionando';
  const upd = state.counter && state.counter.reading ? toEpoch(state.counter.reading.read_at) : null;
  byId('chipSub').textContent = state.counterOff ? 'contador desativado' : counterNeverConfigured() ? '' : `contador ${cs.label}${upd !== null ? ` · ${relTime(upd)}` : ''}`;
}

/**
 * Cabeçalho de página com o caminho (migalhas). `items`: texto ou {text, go}.
 * @param {(string | {text: string, go: () => void})[]} items
 * @returns {HTMLElement}
 */
export function crumbs(items) {
  const nav = h('nav', { class: 'crumbs', 'aria-label': 'Caminho' });
  items.forEach((it, i) => {
    if (i) nav.appendChild(h('span', { class: 'crumb-sep', 'aria-hidden': 'true', text: '›' }));
    if (typeof it === 'string') nav.appendChild(h('b', { text: it }));
    else {
      const b = h('button', { type: 'button', class: 'crumb-link', text: it.text });
      b.addEventListener('click', it.go);
      nav.appendChild(b);
    }
  });
  return nav;
}

/** "ao vivo · há N s": mostra que os números estão chegando. Fica amarelo depois de 15 s sem passada boa (e vermelho sem resposta). */
export function renderFresco() {
  const el = document.getElementById('fresco');
  if (!el) return;
  if (!state.lastOkAt) { el.hidden = true; return; }
  const s = Math.max(0, Math.round((Date.now() - state.lastOkAt) / 1000));
  const atrasado = s > 15 || !state.apiOk;
  el.hidden = false;
  el.classList.toggle('atrasado', atrasado);
  const txt = `ao vivo · há ${s < 60 ? `${s} s` : `${Math.floor(s / 60)} min`}`;
  if (el.textContent !== txt) el.textContent = txt;
}
