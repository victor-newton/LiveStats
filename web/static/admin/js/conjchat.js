// @ts-check
// Aba Chat do conjunto (redesenho do painel): o cartão do chat unificado (D57), que antes ficava no fim da página do conjunto.
// Com o chat desligado no conjunto, a aba explica e leva a "Configurar conjunto", onde fica a chave.

import { byId } from './dom.js';
import { h } from './h.js';
import { initChat, renderChat, resetChat } from './chat.js';
import { caminhoConjunto } from './conjlinks.js';
import { openConfigSet } from './dialogs.js';
import { state, setById, hasFeature } from './store.js';

/** @type {Record<string, HTMLElement>} */
const R = {};
let crumbKey = '';

export function initChatTela() {
  R.crumbs = h('div', { class: 'crumbs-box', id: 'chatCrumbs' });
  const ligar = h('button', { type: 'button', class: 'btn btn-primary', id: 'btnLigarChat', text: 'Ligar em Configurar conjunto' });
  ligar.addEventListener('click', () => { const s = setById(state.route.setId); if (s) openConfigSet(s); });
  R.off = h('div', { class: 'card chat-off', id: 'chatOff', hidden: true },
    h('h2', { text: 'O chat está desligado neste conjunto' }),
    h('p', { class: 'hint', text: 'Ligado, ele junta o chat das lives do conjunto num overlay só, com 16 temas. Desligado, nada do chat roda para este conjunto.' }),
    h('div', { class: 'actions' }, ligar));
  const cfg = h('button', { type: 'button', class: 'btn', id: 'btnChatConfig', text: 'Configurar conjunto' });
  cfg.addEventListener('click', () => { const s = setById(state.route.setId); if (s) openConfigSet(s); });
  byId('scr-chat').replaceChildren(
    h('div', { class: 'head' }, h('div', null, R.crumbs, h('h1', { text: 'Chat do conjunto' })), h('div', { class: 'actions' }, cfg)),
    R.off, initChat());
}

export function resetChatTela() {
  crumbKey = '';
  if (R.crumbs) R.crumbs.replaceChildren();
  resetChat();
}

/** @param {boolean} first */
export function render(first) {
  const set = setById(state.route.setId);
  if (!set) return;
  crumbKey = caminhoConjunto(R.crumbs, set, first ? '' : crumbKey);
  R.off.hidden = !(hasFeature('chat') && !(set.chat && set.chat.enabled));
  renderChat(set);
}
