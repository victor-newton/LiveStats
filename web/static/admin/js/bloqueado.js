// @ts-check
// Recurso não liberado (D63): quem abre, por link direto, uma tela de um recurso que o mestre desligou para a conta vê só
// este aviso (a mensagem é fixa; nada vem do servidor) e um botão para voltar ao Início. O endereço continua o pedido: se o
// mestre liberar o recurso, a próxima atualização abre a tela de verdade.

import { byId } from './dom.js';
import { h } from './h.js';
import { FEATURE_OFF_TEXT } from './store.js';

/** @type {() => void} */
let goHome = () => {};

/** @param {() => void} fn volta ao Início */
export function setHomeHandler(fn) {
  goHome = fn;
}

/** Monta a tela (uma vez). */
export function initBloqueado() {
  const back = h('button', { type: 'button', class: 'btn btn-primary', id: 'blockedBack', text: 'Ir para o Início' });
  back.addEventListener('click', () => goHome());
  byId('scr-bloqueado').replaceChildren(
    h('div', { class: 'card glow-card acc-amber blocked-card', id: 'featureBlocked', role: 'status' },
      h('h1', { text: 'Recurso não liberado' }),
      h('p', { id: 'blockedText', text: `${FEATURE_OFF_TEXT} Fale com o administrador.` }),
      back));
}

/** O texto é fixo: nada a redesenhar. */
export function render() {}

export function resetBloqueado() {}
