// @ts-check
// Grade equilibrada (D67): um grupo de cartões iguais que cresce com o número de lives ocupa a largura toda e nunca deixa
// um cartão sozinho na última linha (quando dá para evitar). Dado n itens e o máximo de colunas M (3 a partir de 900 px de
// largura do CONTÊINER, 2 de 560 a 899 px, 1 abaixo de 560 px, sem spans): linhas = ceil(n/M), as linhas ficam o mais
// parecidas possível (as primeiras levam o que sobrar) e a grade tem 6 colunas, cada item da linha ocupa 6/qtd colunas.
// Exemplos (M=3): 4 -> 2+2; 5 -> 3+2; 6 -> 3+3; 7 -> 3+2+2; 8 -> 3+3+2; 9 -> 3+3+3.
// Só CSSOM (gridColumn pelo `element.style`) e classes: a CSP estrita não deixa atributo `style` no HTML.

/** Colunas da grade interna (divisível por 1, 2 e 3). */
const COLUNAS = 6;
/** Largura do contêiner a partir da qual cabem 3 e 2 colunas. */
const LARGURA_3 = 900;
const LARGURA_2 = 560;

/**
 * Quantidade de itens em cada linha.
 * @param {number} n itens
 * @param {number} max máximo de colunas (1 a 3)
 * @returns {number[]}
 */
export function linhasDe(n, max) {
  if (n <= 0) return [];
  const m = Math.min(3, Math.max(1, Math.floor(max)));
  const linhas = Math.ceil(n / m);
  const base = Math.floor(n / linhas);
  const extra = n % linhas;
  return Array.from({ length: linhas }, (_, i) => base + (i < extra ? 1 : 0));
}

/**
 * Máximo de colunas que a largura do contêiner comporta.
 * @param {number} largura px
 * @param {number} [teto] limite do grupo (padrão 3)
 * @returns {number}
 */
export function colunasPara(largura, teto = 3, minItem = 0) {
  // `minItem` (px): grupos de cartões pequenos (ex.: o "Sinal das transmissões", numa coluna estreita) cabem lado a lado
  // em contêineres menores que 560/900 px; a conta vira "quantos cartões de minItem cabem" (gap de 10 px).
  const porLargura = minItem > 0
    ? Math.max(1, Math.floor((largura + 10) / (minItem + 10)))
    : largura >= LARGURA_3 ? 3 : largura >= LARGURA_2 ? 2 : 1;
  return Math.min(porLargura, Math.min(3, Math.max(1, teto)));
}

/** Itens que entram na conta: os visíveis e que não estão voando com o ponteiro (o espaço reservado entra). @param {Element} el */
function conta(el) {
  return !(/** @type {HTMLElement} */ (el)).hidden && !el.classList.contains('arrastando');
}

/** @typedef {{refresh: () => void, destroy: () => void}} Grade */

/** @type {WeakMap<Element, Grade>} */
const ativas = new WeakMap();

/**
 * Passa a manter o contêiner equilibrado: reaplica quando a largura muda (ResizeObserver) e quando os filhos entram,
 * saem ou trocam de lugar. Chamar de novo no mesmo contêiner devolve a mesma grade.
 * @param {HTMLElement} container
 * @param {{max?: number, minItem?: number}} [opts] `max` = teto de colunas do grupo (padrão 3); `minItem` = largura mínima de
 *   um cartão em px (sem ele valem os cortes de 560/900 px do contêiner)
 * @returns {Grade}
 */
export function equilibrar(container, opts = {}) {
  const existente = ativas.get(container);
  if (existente) return existente;
  const teto = opts.max || 3;
  const minItem = opts.minItem || 0;
  container.classList.add('grade-eq');

  function aplicar() {
    const largura = container.clientWidth;
    const itens = [...container.children].filter(conta);
    const colunas = colunasPara(largura, teto, minItem);
    container.classList.toggle('grade-uma', colunas === 1);
    let k = 0;
    const spans = colunas === 1 ? [] : linhasDe(itens.length, colunas);
    for (const qtd of spans) {
      for (let j = 0; j < qtd; j += 1) {
        const el = /** @type {HTMLElement} */ (itens[k]);
        k += 1;
        const valor = `span ${COLUNAS / qtd}`;
        if (el.style.gridColumn !== valor) el.style.gridColumn = valor;
      }
    }
    if (colunas === 1) {
      for (const el of itens) if ((/** @type {HTMLElement} */ (el)).style.gridColumn) (/** @type {HTMLElement} */ (el)).style.gridColumn = '';
    }
    // o cartão que voa não ocupa lugar: sem span próprio
    for (const el of container.children) {
      if (!conta(el) && (/** @type {HTMLElement} */ (el)).style.gridColumn && el.classList.contains('arrastando')) (/** @type {HTMLElement} */ (el)).style.gridColumn = '';
    }
    container.dataset.grade = spans.length ? spans.join('+') : '1';
  }

  /** @type {ResizeObserver | null} */
  let ro = null;
  let larguraVista = -1;
  if (typeof ResizeObserver === 'function') {
    ro = new ResizeObserver(() => {
      const w = container.clientWidth;
      if (w === larguraVista) return;
      larguraVista = w;
      aplicar();
    });
    ro.observe(container);
  }
  const mo = new MutationObserver(() => aplicar());
  mo.observe(container, { childList: true });
  aplicar();

  /** @type {Grade} */
  const grade = {
    refresh: aplicar,
    destroy() {
      if (ro) ro.disconnect();
      mo.disconnect();
      ativas.delete(container);
      container.classList.remove('grade-eq', 'grade-uma');
      delete container.dataset.grade;
      for (const el of container.children) (/** @type {HTMLElement} */ (el)).style.gridColumn = '';
    },
  };
  ativas.set(container, grade);
  return grade;
}

/**
 * Reaplica na hora a grade de um contêiner (sem esperar o observador), se ele estiver equilibrado.
 * @param {Element} container
 */
export function reequilibrar(container) {
  const g = ativas.get(container);
  if (g) g.refresh();
}
