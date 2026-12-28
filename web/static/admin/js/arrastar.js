// @ts-check
// Arrastar e soltar para reordenar cartões de lives (D67). O CARTÃO INTEIRO arrasta:
//  - mouse: começa depois de mover 5 px (clique sem mover continua sendo clique); toque: depois de 450 ms parado
//    (antes disso o gesto é rolagem da página, `touch-action: pan-y`);
//  - botões, links, campos e interruptores dentro do cartão NÃO iniciam o arrasto;
//  - o alvo é o cartão sob o cursor, medido pela posição de LAYOUT (offsetLeft/offsetTop: ignora a animação em curso);
//    depois de cada troca há uma histerese (24 px ou 400 ms) para a grade não ir e voltar;
//  - um espaço reservado tracejado marca onde o cartão cairá e o cartão que voa acompanha a largura desse espaço;
//  - a grade equilibrada (grade.js) é reaplicada ao vivo a cada troca; as trocas animam (FLIP) salvo movimento reduzido;
//  - teclado: Alt + setas move o cartão focado, com anúncio em região aria-live; Esc cancela o arrasto;
//  - a ordem vale só no painel (o servidor guarda; JSON público e overlays seguem a ordem de criação).
// Só CSSOM e classes (CSP estrita).

import { reequilibrar } from './grade.js';
import { h } from './h.js';

const LIMIAR_MOUSE = 5;
const ESPERA_TOQUE_MS = 450;
const TOLERANCIA_TOQUE = 10;
const HISTERESE_PX = 24;
const HISTERESE_MS = 400;
const SALVAR_TECLADO_MS = 700;
const BORDA_ROLAGEM = 64;
const INTERATIVO = 'a[href], button, input, select, textarea, label, summary, [role="button"], [role="switch"], [role="slider"], [contenteditable=""], [contenteditable="true"], [data-sem-arrasto]';
const DICA_SR = 'Para mudar a ordem com o teclado, segure Alt e use as setas. Com o mouse, arraste o cartão.';

/** @type {Set<HTMLElement>} contêineres com arrasto em andamento ou troca pelo teclado ainda não gravada */
const emArrasto = new Set();
/** @type {HTMLElement | null} */
let anuncio = null;
/** @type {HTMLElement | null} */
let dicaSr = null;

/** @returns {boolean} true se algum cartão está sendo arrastado agora (as telas não mexem nos filhos enquanto isso) */
export function arrastando() {
  return emArrasto.size > 0;
}

/**
 * Põe `want` como filhos de `container`, se a ordem mudou e não há arrasto em andamento nele (o arrasto mexe nos filhos).
 * @param {HTMLElement} container
 * @param {HTMLElement[]} want
 */
export function sincronizar(container, want) {
  const have = [...container.children];
  if (emArrasto.has(container) && have.length) return; // (vazio = a tela trocou de conjunto: monta a lista nova)
  if (want.length !== have.length || want.some((n, i) => n !== have[i])) container.replaceChildren(...want);
}

/** Região aria-live (uma só) e texto de ajuda para leitor de tela. */
function regioes() {
  if (!anuncio) {
    anuncio = h('div', { class: 'sr-only', id: 'arrastarAnuncio', role: 'status', 'aria-live': 'polite' });
    document.body.appendChild(anuncio);
  }
  if (!dicaSr) {
    dicaSr = h('div', { class: 'sr-only', id: 'arrastarDica', text: DICA_SR });
    document.body.appendChild(dicaSr);
  }
}

/** @param {string} texto */
function anunciar(texto) {
  regioes();
  /** @type {HTMLElement} */ (anuncio).textContent = '';
  window.setTimeout(() => { /** @type {HTMLElement} */ (anuncio).textContent = texto; }, 30);
}

/** @returns {boolean} */
function movimentoReduzido() {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * @typedef {object} Opcoes
 * @property {(el: HTMLElement) => number | null} id id da live do cartão (null = não é cartão)
 * @property {() => number | null} setId conjunto cuja ordem está sendo mexida
 * @property {(el: HTMLElement) => string} rotulo texto lido para o cartão ("Nome, estado")
 * @property {(ids: number[], antes: number[]) => Promise<boolean>} salvar grava a nova ordem; false = falhou (o cartão volta)
 */

/**
 * Torna os filhos (cartões com id) de `container` reordenáveis por arrasto e por teclado.
 * @param {HTMLElement} container
 * @param {Opcoes} o
 * @returns {{destroy: () => void}}
 */
export function arrastavel(container, o) {
  regioes();
  container.classList.add('arrastavel-grupo');

  /** @returns {HTMLElement[]} */
  const cartoes = () => /** @type {HTMLElement[]} */ ([...container.children]).filter((el) => o.id(el) !== null);
  /** @returns {number[]} */
  const idsAtuais = () => cartoes().map((el) => /** @type {number} */ (o.id(el)));

  /** Rótulo, foco e dica de cada cartão (a posição muda a cada troca). */
  function rotular() {
    const lista = cartoes();
    lista.forEach((el, i) => {
      el.classList.add('arrastavel');
      if (el.tagName !== 'BUTTON' && !el.hasAttribute('tabindex')) el.setAttribute('tabindex', '0');
      el.removeAttribute('aria-labelledby');
      const txt = `${o.rotulo(el)}, posição ${i + 1} de ${lista.length}`;
      if (el.getAttribute('aria-label') !== txt) el.setAttribute('aria-label', txt);
      el.setAttribute('aria-describedby', 'arrastarDica');
      el.setAttribute('aria-keyshortcuts', 'Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown');
    });
  }
  const mo = new MutationObserver(() => { if (!drag) rotular(); });
  mo.observe(container, { childList: true });
  rotular();

  // ---- gravação (uma de cada vez; se falhar, volta ao último estado salvo)
  /** @type {Promise<unknown>} */
  let fila = Promise.resolve();

  /** Ordem do DOM -> servidor. @param {number[]} antes */
  function gravar(antes) {
    const ids = idsAtuais();
    if (ids.length === antes.length && ids.every((v, i) => v === antes[i])) return;
    fila = fila.then(async () => {
      const ok = await o.salvar(ids, antes);
      if (!ok && !drag) restaurar(antes);
    });
  }

  /** Recoloca os cartões na ordem `ids` (os que não estão na lista ficam no fim). @param {number[]} ids */
  function restaurar(ids) {
    if (emArrasto.has(container)) return;
    const lista = cartoes();
    const ordem = [...lista].sort((a, b) => {
      const ia = ids.indexOf(/** @type {number} */ (o.id(a)));
      const ib = ids.indexOf(/** @type {number} */ (o.id(b)));
      return (ia < 0 ? 1e9 : ia) - (ib < 0 ? 1e9 : ib);
    });
    for (const el of ordem) container.appendChild(el);
    reequilibrar(container);
    rotular();
  }

  // ---- FLIP curto
  /** @param {() => void} mudar @param {Element[]} [fora] */
  function flip(mudar, fora = []) {
    const els = [...container.children].filter((e) => !fora.includes(e) && !e.classList.contains('arrastando'));
    const antes = els.map((e) => e.getBoundingClientRect());
    mudar();
    if (movimentoReduzido()) return;
    els.forEach((e, i) => {
      const d = e.getBoundingClientRect();
      const dx = antes[i].left - d.left;
      const dy = antes[i].top - d.top;
      if (!dx && !dy) return;
      if (typeof e.animate === 'function') e.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 200, easing: 'cubic-bezier(.2,.7,.2,1)' });
    });
  }

  // ---- arrasto com ponteiro
  /** @type {null | {card: HTMLElement, x0: number, y0: number, ativo: boolean, pid: number, toque: boolean, ox: number, oy: number, w: number, vaga: HTMLElement | null, ult: {x: number, y: number}, sw: {x: number, y: number, t: number} | null, ax: number, ay: number, antes: number[]}} */
  let drag = null;
  /** @type {number | null} */
  let espera = null;
  let suprimir = false;
  /** @type {number | null} */
  let rolagem = null;

  /** @param {EventTarget | null} alvo @returns {HTMLElement | null} */
  function cartaoDe(alvo) {
    let t = /** @type {HTMLElement | null} */ (alvo instanceof Element ? /** @type {HTMLElement} */ (alvo) : null);
    while (t && t.parentElement !== container) t = t.parentElement;
    return t && o.id(t) !== null ? t : null;
  }

  /** posição de layout (ignora transformações e animações em curso) @param {HTMLElement} k */
  function lay(k) {
    const g = container.getBoundingClientRect();
    return { left: g.left + container.clientLeft + k.offsetLeft, top: g.top + container.clientTop + k.offsetTop, w: k.offsetWidth, h: k.offsetHeight };
  }

  /** @param {PointerEvent} e */
  function descer(e) {
    if (drag || (e.pointerType === 'mouse' && e.button !== 0) || !e.isPrimary) return;
    const card = cartaoDe(e.target);
    if (!card) return;
    const inter = /** @type {Element} */ (e.target).closest(INTERATIVO);
    if (inter && inter !== card && card.contains(inter)) return; // botão, link ou campo DENTRO do cartão: não arrasta
    drag = {
      card, x0: e.clientX, y0: e.clientY, ativo: false, pid: e.pointerId, toque: e.pointerType === 'touch', ox: 0, oy: 0, w: 0,
      vaga: null, ult: { x: e.clientX, y: e.clientY }, sw: null, ax: 0, ay: 0, antes: [],
    };
    if (drag.toque) espera = window.setTimeout(() => { if (drag && !drag.ativo) iniciar(); }, ESPERA_TOQUE_MS);
    document.addEventListener('pointermove', mover, { passive: false });
    document.addEventListener('pointerup', terminar);
    document.addEventListener('pointercancel', cancelar);
  }

  function limparOuvintes() {
    document.removeEventListener('pointermove', mover);
    document.removeEventListener('pointerup', terminar);
    document.removeEventListener('pointercancel', cancelar);
    if (espera !== null) { clearTimeout(espera); espera = null; }
  }

  function iniciar() {
    if (!drag) return;
    const d = drag;
    const card = d.card;
    if (espera !== null) { clearTimeout(espera); espera = null; }
    const r = card.getBoundingClientRect();
    d.ativo = true;
    d.antes = idsAtuais();
    d.ox = d.x0 - r.left;
    d.oy = d.y0 - r.top;
    d.w = r.width;
    const vaga = h('div', { class: 'arrastar-vaga', 'aria-hidden': 'true' });
    vaga.style.minHeight = `${r.height}px`;
    vaga.style.gridColumn = card.style.gridColumn;
    d.vaga = vaga;
    emArrasto.add(container);
    card.after(vaga);
    card.classList.add('arrastando');
    card.style.position = 'fixed';
    card.style.margin = '0';
    card.style.width = `${r.width}px`;
    card.style.left = `${r.left}px`;
    card.style.top = `${r.top}px`;
    card.style.gridColumn = '';
    const r2 = card.getBoundingClientRect(); // um antepassado com transform/filter vira o bloco do `fixed`: compensa
    d.ax = r.left - r2.left;
    d.ay = r.top - r2.top;
    card.style.left = `${r.left + d.ax}px`;
    card.style.top = `${r.top + d.ay}px`;
    document.body.classList.add('arrastando-ativo');
    try { getSelection()?.removeAllRanges(); } catch (_) { /* sem seleção */ }
    reequilibrar(container);
    ajustarTamanho();
    window.addEventListener('keydown', teclaDuranteArrasto, true);
    rolar();
    anunciar('Arrastando. Solte onde quiser a nova posição, ou aperte Esc para cancelar.');
  }

  /** o cartão que voa acompanha, ao vivo, a largura do espaço onde cairá */
  function ajustarTamanho() {
    if (!drag || !drag.ativo || !drag.vaga) return;
    const alvo = drag.vaga.offsetWidth;
    if (!alvo || alvo === drag.w) return;
    drag.ox *= alvo / drag.w;
    drag.w = alvo;
    drag.card.style.width = `${alvo}px`;
    posicionar();
  }

  function posicionar() {
    if (!drag) return;
    drag.card.style.left = `${drag.ult.x - drag.ox + drag.ax}px`;
    drag.card.style.top = `${drag.ult.y - drag.oy + drag.ay}px`;
  }

  /** @param {PointerEvent} e */
  function mover(e) {
    if (!drag || e.pointerId !== drag.pid) return;
    if (!drag.ativo) {
      const dist = Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0);
      if (drag.toque) {
        if (dist > TOLERANCIA_TOQUE) { limparOuvintes(); drag = null; } // virou rolagem
        return;
      }
      if (dist <= LIMIAR_MOUSE) return;
      iniciar();
      if (!drag) return;
    }
    e.preventDefault();
    drag.ult = { x: e.clientX, y: e.clientY };
    posicionar();
    alvoSob(e.clientX, e.clientY);
  }

  /** Troca o espaço reservado de lugar quando o cursor passa por outro cartão. @param {number} cx @param {number} cy */
  function alvoSob(cx, cy) {
    if (!drag || !drag.ativo || !drag.vaga) return;
    const vaga = drag.vaga;
    const outros = cartoes().filter((k) => k !== drag?.card);
    const alvo = outros.find((k) => {
      const r = lay(k);
      return cx >= r.left && cx <= r.left + r.w && cy >= r.top && cy <= r.top + r.h;
    });
    if (!alvo) return;
    const r = lay(alvo);
    const kids = [...container.children];
    const ia = kids.indexOf(alvo);
    const iv = kids.indexOf(vaga);
    // vindo de trás, troca ao passar do meio do alvo; vindo da frente, ao passar do começo dele
    const passou = iv < ia ? (cx > r.left + r.w * 0.5 || cy > r.top + r.h * 0.7) : (cx < r.left + r.w * 0.5 || cy < r.top + r.h * 0.3);
    const parado = drag.sw && Math.hypot(cx - drag.sw.x, cy - drag.sw.y) <= HISTERESE_PX && performance.now() - drag.sw.t <= HISTERESE_MS;
    if (!passou || parado) return;
    flip(() => {
      container.insertBefore(vaga, iv < ia ? alvo.nextSibling : alvo);
      reequilibrar(container);
    }, [drag.card]);
    drag.sw = { x: cx, y: cy, t: performance.now() };
    ajustarTamanho();
  }

  /** rola a página quando o cartão chega perto da borda da janela */
  function rolar() {
    if (rolagem !== null) return;
    const passo = () => {
      rolagem = null;
      if (!drag || !drag.ativo) return;
      const y = drag.ult.y;
      const dy = y < BORDA_ROLAGEM ? -14 : y > innerHeight - BORDA_ROLAGEM ? 14 : 0;
      if (dy) {
        window.scrollBy(0, dy);
        alvoSob(drag.ult.x, drag.ult.y);
      }
      rolagem = requestAnimationFrame(passo);
    };
    rolagem = requestAnimationFrame(passo);
  }

  function pousar() {
    if (!drag) return;
    const d = drag;
    if (rolagem !== null) { cancelAnimationFrame(rolagem); rolagem = null; }
    window.removeEventListener('keydown', teclaDuranteArrasto, true);
    const card = d.card;
    card.classList.remove('arrastando');
    for (const p of ['position', 'width', 'left', 'top', 'margin']) card.style.removeProperty(p);
    if (d.vaga) { d.vaga.replaceWith(card); }
    document.body.classList.remove('arrastando-ativo');
    emArrasto.delete(container);
    reequilibrar(container);
    rotular();
  }

  /** @param {PointerEvent} e */
  function terminar(e) {
    if (!drag || e.pointerId !== drag.pid) return;
    limparOuvintes();
    const d = drag;
    if (!d.ativo) { drag = null; return; } // clique sem mover: nada a fazer, o clique segue o caminho normal
    suprimir = true;
    window.setTimeout(() => { suprimir = false; }, 60);
    pousar();
    drag = null;
    const nova = idsAtuais();
    const mudou = nova.length !== d.antes.length || nova.some((v, i) => v !== d.antes[i]);
    if (!mudou) { anunciar('Ordem mantida.'); return; }
    const pos = nova.indexOf(/** @type {number} */ (o.id(d.card))) + 1;
    anunciar(`${o.rotulo(d.card)} movido para a posição ${pos} de ${nova.length}.`);
    gravar(d.antes);
  }

  /** @param {Event} e */
  function cancelar(e) {
    if (!drag || /** @type {PointerEvent} */ (e).pointerId !== drag.pid) return;
    desistir();
  }

  /** Cancela o arrasto e devolve o cartão ao lugar de antes. */
  function desistir() {
    limparOuvintes();
    if (!drag) return;
    const d = drag;
    if (d.ativo) {
      suprimir = true;
      window.setTimeout(() => { suprimir = false; }, 60);
      pousar();
      drag = null;
      restaurar(d.antes);
      anunciar('Arrasto cancelado.');
    } else {
      drag = null;
    }
  }

  /** @param {KeyboardEvent} e */
  function teclaDuranteArrasto(e) {
    if (e.key === 'Escape' && drag && drag.ativo) { e.preventDefault(); e.stopPropagation(); desistir(); }
  }

  // ---- teclado: Alt + setas
  /** @type {number | null} */
  let salvarEm = null;
  /** @type {number[] | null} */
  let antesTeclado = null;
  /** @type {number | null} */
  let setTeclado = null;

  /** @param {KeyboardEvent} e */
  function tecla(e) {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const delta = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : 0;
    if (!delta) return;
    const alvo = /** @type {Element | null} */ (e.target);
    if (alvo && alvo.closest('input, textarea, select, [contenteditable]')) return;
    const card = cartaoDe(alvo);
    if (!card || drag) return;
    const lista = cartoes();
    const i = lista.indexOf(card);
    const j = i + delta;
    e.preventDefault();
    if (j < 0 || j >= lista.length) { anunciar(`${o.rotulo(card)} já está na posição ${i + 1} de ${lista.length}.`); return; }
    if (antesTeclado === null) { antesTeclado = idsAtuais(); setTeclado = o.setId(); }
    emArrasto.add(container); // até gravar, a leitura periódica não devolve a ordem antiga (perdia a troca e o foco)
    flip(() => {
      container.insertBefore(card, delta > 0 ? lista[j].nextSibling : lista[j]);
      reequilibrar(container);
    });
    rotular();
    card.focus();
    anunciar(`${o.rotulo(card)} movido para a posição ${j + 1} de ${lista.length}.`);
    if (salvarEm !== null) clearTimeout(salvarEm);
    salvarEm = window.setTimeout(() => {
      salvarEm = null;
      const antes = antesTeclado || [];
      antesTeclado = null;
      if (!drag) emArrasto.delete(container);
      if (o.setId() === setTeclado) gravar(antes);
    }, SALVAR_TECLADO_MS);
  }

  /** @param {MouseEvent} e */
  function cliqueDepoisDoArrasto(e) {
    if (!suprimir) return;
    e.stopPropagation();
    e.preventDefault();
  }

  /** @param {Event} e */
  function toqueMovendo(e) {
    if (drag && drag.ativo) e.preventDefault(); // depois da espera, o dedo move o cartão e não a página
  }

  /** @param {Event} e */
  function menuDeContexto(e) {
    if (drag && drag.toque) e.preventDefault(); // o toque longo não abre o menu do navegador
  }

  container.addEventListener('pointerdown', descer);
  container.addEventListener('keydown', tecla);
  container.addEventListener('click', cliqueDepoisDoArrasto, true);
  container.addEventListener('touchmove', toqueMovendo, { passive: false });
  container.addEventListener('contextmenu', menuDeContexto);

  return {
    destroy() {
      limparOuvintes();
      if (salvarEm !== null) clearTimeout(salvarEm);
      mo.disconnect();
      container.removeEventListener('pointerdown', descer);
      container.removeEventListener('keydown', tecla);
      container.removeEventListener('click', cliqueDepoisDoArrasto, true);
      container.removeEventListener('touchmove', toqueMovendo);
      container.removeEventListener('contextmenu', menuDeContexto);
      emArrasto.delete(container);
      container.classList.remove('arrastavel-grupo');
    },
  };
}
