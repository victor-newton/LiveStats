// @ts-check
// Aba Links do conjunto (redesenho do painel): os endereços públicos do conjunto (JSON e overlays, também por plataforma e com
// ícone), cada um com Copiar. Os links de cada live ficam na Visão geral. Dados do servidor só entram por textContent.

import { byId } from './dom.js';
import { h } from './h.js';
import { crumbs } from './nav.js';
import { setEndpoints } from './endpoints.js';
import { linkItem } from './ui.js';
import { state, setById, sortedLives } from './store.js';
import { equilibrar } from './grade.js';

/** @type {Record<string, HTMLElement>} */
const R = {};
let linksKey = '';
let crumbKey = '';
/** @type {(route: import('./store.js').Route) => void} */
let go = () => {};

/** @param {(route: import('./store.js').Route) => void} fn */
export function setNavigator(fn) {
  go = fn;
}

/**
 * Caminho "Início › Nome" (ou "Mestre › Nome" quando o mestre vê o conjunto de outra conta).
 * @param {HTMLElement} box @param {any} set @param {string} chave
 * @returns {string} a chave usada (para não redesenhar sem mudança)
 */
export function caminhoConjunto(box, set, chave) {
  const uid = state.route.userId ?? null;
  const key = JSON.stringify([set.id, set.name, uid]);
  if (key === chave) return chave;
  box.replaceChildren(crumbs([
    uid === null
      ? { text: 'Início', go: () => go({ screen: 'visao', setId: null, focus: null }) }
      : { text: 'Mestre', go: () => go({ screen: 'mestre', setId: null, focus: null, seg: 'usuarios' }) },
    String(set.name),
  ]));
  return key;
}

export function initLinks() {
  R.crumbs = h('div', { class: 'crumbs-box', id: 'linksCrumbs' });
  R.links = h('div', { class: 'links-grid', id: 'setLinks' });
  equilibrar(R.links, { max: 3 });
  byId('scr-links').replaceChildren(
    h('div', { class: 'head' }, h('div', null, R.crumbs, h('h1', { text: 'Links do conjunto' }),
      h('p', { class: 'hint', text: 'Somam todas as lives do conjunto. Use no OBS, no vMix ou em artes próprias. Os links de cada live ficam na Visão geral.' }))),
    h('div', { class: 'card', id: 'cardLinks' }, R.links));
}

export function resetLinks() {
  linksKey = '';
  crumbKey = '';
  if (R.links) R.links.replaceChildren();
  if (R.crumbs) R.crumbs.replaceChildren();
}

/** @param {boolean} first */
export function render(first) {
  const set = setById(state.route.setId);
  if (!set) return;
  crumbKey = caminhoConjunto(R.crumbs, set, first ? '' : crumbKey);
  const plataformas = [...new Set(sortedLives(set).map((l) => l.platform))];
  const key = `${set.id}|${state.publicBase}|${[...plataformas].sort().join(',')}`;
  if (key === linksKey && !first) return;
  linksKey = key;
  R.links.replaceChildren(...setEndpoints(set.id, plataformas).map((ep) => linkItem(ep.label, `${state.publicBase}${ep.path}`, 'link-card', ep.icone === true)));
}
