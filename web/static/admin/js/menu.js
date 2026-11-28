// @ts-check
// Menu ⋯ (redesenho do painel): lista curta de ações presa a um botão. Abre abaixo do botão, sem sair da tela; fecha com
// clique fora, Esc (devolvendo o foco ao botão) ou ao escolher uma ação. Um menu aberto por vez.

import { h } from './h.js';

/** @typedef {{texto: string, nota?: string, acao: () => void, perigo?: boolean}} ItemMenu */

/** @type {{el: HTMLElement, btn: HTMLElement} | null} */
let aberto = null;

export function fecharMenu() {
  if (!aberto) return;
  aberto.el.remove();
  aberto.btn.setAttribute('aria-expanded', 'false');
  aberto = null;
}

/**
 * Abre (ou fecha, se já aberto neste botão) o menu de ações.
 * @param {HTMLElement} btn
 * @param {ItemMenu[]} itens
 */
export function abrirMenu(btn, itens) {
  if (aberto && aberto.btn === btn) { fecharMenu(); return; }
  fecharMenu();
  const el = h('div', { class: 'pop-menu', role: 'menu' }, ...itens.map((it) => {
    const b = h('button', { type: 'button', role: 'menuitem', class: it.perigo ? 'pop-item danger' : 'pop-item' },
      h('span', { text: it.texto }), it.nota ? h('small', { text: it.nota }) : null);
    b.addEventListener('click', (ev) => { ev.stopPropagation(); fecharMenu(); it.acao(); });
    return b;
  }));
  document.body.appendChild(el);
  const r = btn.getBoundingClientRect();
  const w = el.offsetWidth;
  const left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8));
  const cabe = r.bottom + 6 + el.offsetHeight < window.innerHeight;
  el.style.left = `${Math.round(left)}px`;
  el.style.top = `${Math.round(cabe ? r.bottom + 6 : Math.max(8, r.top - 6 - el.offsetHeight))}px`;
  btn.setAttribute('aria-expanded', 'true');
  aberto = { el, btn };
  /** @type {HTMLElement | null} */ (el.querySelector('button'))?.focus();
}

document.addEventListener('click', (ev) => {
  const alvo = /** @type {Node} */ (ev.target);
  if (aberto && !aberto.el.contains(alvo) && !aberto.btn.contains(alvo)) fecharMenu();
});
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && aberto) {
    const b = aberto.btn;
    fecharMenu();
    b.focus();
  }
});
window.addEventListener('resize', fecharMenu);
