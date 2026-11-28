// @ts-check
// D70: editor rápido da meta de likes (o lápis ao lado dos likes). Abre preso ao botão (no celular, como folha embaixo),
// com atalhos para a hora do aperto: ±1.000, +5 mil, +10 mil, dobrar, próxima meta redonda acima dos likes e "sem meta".
// Enter salva, Esc cancela; depois de salvar, "Desfazer" por 10 s. Um editor aberto por vez.

import { h } from './h.js';
import { readGoal } from './net.js';
import { fmt } from './util.js';
import { showMessage, clearMessage } from './dom.js';

/**
 * @typedef {{rotulo: string, meta: number | null, likes: number | null,
 *   salvar: (meta: number | null) => Promise<boolean>}} Escopo
 */

/** @type {{el: HTMLElement, btn: HTMLElement} | null} */
let aberto = null;

export function fecharMeta() {
  if (!aberto) return;
  aberto.el.remove();
  aberto.btn.setAttribute('aria-expanded', 'false');
  aberto = null;
}

/** Próxima meta "redonda" acima de `likes` (passo de 1.000 até 10 mil, 5.000 até 100 mil, 10.000 depois). */
export function proximaRedonda(likes) {
  const n = Math.max(0, likes || 0);
  const passo = n < 10_000 ? 1000 : n < 100_000 ? 5000 : 10_000;
  return (Math.floor(n / passo) + 1) * passo;
}

/**
 * Abre o editor da meta preso a `btn`. `escopos` (1 ou mais): o primeiro é o padrão (ex.: conjunto e cada live do YouTube).
 * @param {HTMLElement} btn
 * @param {Escopo[]} escopos
 */
export function abrirMeta(btn, escopos) {
  if (aberto && aberto.btn === btn) { fecharMeta(); return; }
  fecharMeta();
  let atual = 0;
  const input = /** @type {HTMLInputElement} */ (h('input', { id: 'metaRapida', type: 'text', inputmode: 'numeric', autocomplete: 'off', class: 'num', 'aria-label': 'Nova meta de likes' }));
  const erro = h('p', { class: 'msg err', role: 'alert', hidden: true });
  const salvarBtn = h('button', { type: 'button', class: 'btn btn-primary', id: 'btnSalvarMeta', text: 'Salvar meta' });
  const cancelar = h('button', { type: 'button', class: 'btn btn-ghost', text: 'Cancelar' });
  const valor = () => { const g = readGoal(input.value); return typeof g === 'string' ? null : g.goal; };
  const por = (/** @type {number | null} */ n) => { input.value = n === null ? '' : fmt(n); clearMessage(erro); };
  const esc = () => escopos[atual];

  const tabs = escopos.length > 1 ? h('div', { class: 'meta-escopo', role: 'group', 'aria-label': 'Qual meta' }, ...escopos.map((e, i) => {
    const b = h('button', { type: 'button', 'aria-pressed': String(i === 0), text: e.rotulo });
    b.addEventListener('click', () => {
      atual = i;
      tabs?.querySelectorAll('button').forEach((x, j) => x.setAttribute('aria-pressed', String(j === i)));
      por(e.meta);
      input.focus();
    });
    return b;
  })) : null;

  const passo = (/** @type {string} */ txt, /** @type {string} */ rot, /** @type {() => number | null} */ fn, cls = '') => {
    const b = h('button', { type: 'button', class: cls, text: txt, 'aria-label': rot });
    b.addEventListener('click', () => { por(fn()); input.focus(); });
    return b;
  };
  const base = () => valor() ?? 0;
  const linha = h('div', { class: 'meta-campo' },
    passo('−', 'Menos 1.000', () => Math.max(1000, base() - 1000), 'meta-passo'),
    input,
    passo('+', 'Mais 1.000', () => base() + 1000, 'meta-passo'));
  const atalhos = h('div', { class: 'meta-atalhos', 'aria-label': 'Atalhos' },
    passo('+5 mil', 'Somar 5 mil', () => base() + 5000),
    passo('+10 mil', 'Somar 10 mil', () => base() + 10_000),
    passo('Dobrar', 'Dobrar a meta', () => Math.max(base(), 1) * 2),
    passo('Próxima redonda', 'Próxima meta redonda acima dos likes', () => proximaRedonda(esc().likes ?? 0)),
    passo('Sem meta', 'Tirar a meta', () => null));

  async function salvar() {
    const g = readGoal(input.value);
    if (typeof g === 'string') { showMessage(erro, g); return; }
    salvarBtn.setAttribute('disabled', '');
    const ok = await esc().salvar(g.goal);
    salvarBtn.removeAttribute('disabled');
    if (ok) fecharMeta();
    else showMessage(erro, 'Não foi possível salvar a meta. Tente de novo.');
  }
  salvarBtn.addEventListener('click', () => void salvar());
  cancelar.addEventListener('click', () => { const b = btn; fecharMeta(); b.focus(); });
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); void salvar(); }
  });

  const el = h('div', { class: 'meta-pop', role: 'dialog', 'aria-label': 'Meta de likes' },
    tabs, h('label', { for: 'metaRapida', text: 'Nova meta de likes' }), linha, atalhos,
    h('small', { class: 'meta-dica', text: 'Enter salva, Esc cancela. O overlay no ar muda em até 5 s.' }), erro,
    h('div', { class: 'meta-rodape' }, cancelar, salvarBtn));
  el.addEventListener('click', (ev) => ev.stopPropagation());
  document.body.appendChild(el);
  por(esc().meta);
  posicionar(el, btn);
  btn.setAttribute('aria-expanded', 'true');
  aberto = { el, btn };
  input.focus();
  input.select();
}

/** Abaixo do botão, alinhado à direita, sem sair da tela; no celular vira folha (CSS: .meta-pop em tela estreita). */
function posicionar(/** @type {HTMLElement} */ el, /** @type {HTMLElement} */ btn) {
  if (window.innerWidth <= 520) { el.classList.add('folha'); return; }
  const r = btn.getBoundingClientRect();
  const w = el.offsetWidth;
  const left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8));
  const cabe = r.bottom + 8 + el.offsetHeight < window.innerHeight;
  el.style.left = `${Math.round(left)}px`;
  el.style.top = `${Math.round(cabe ? r.bottom + 8 : Math.max(8, r.top - 8 - el.offsetHeight))}px`;
}

document.addEventListener('click', (ev) => {
  const alvo = /** @type {Node} */ (ev.target);
  if (aberto && !aberto.el.contains(alvo) && !aberto.btn.contains(alvo)) fecharMeta();
});
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && aberto) {
    const b = aberto.btn;
    fecharMeta();
    b.focus();
  }
});
window.addEventListener('resize', () => { if (aberto && !aberto.el.classList.contains('folha')) fecharMeta(); });
