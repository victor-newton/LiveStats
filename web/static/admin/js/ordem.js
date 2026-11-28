// @ts-check
// Ordem das lives (D67): liga o arrasto (arrastar.js) ao servidor e ao estado do painel. A ordem é uma propriedade do
// CONJUNTO: vale nas telas Conjunto e Monitor e na legenda de participação, e SÓ no painel (o JSON público e os overlays
// seguem a ordem de criação). Ao soltar, a ordem nova vale na hora em todas as telas (ordem local no store) e vai ao
// servidor (PUT /api/admin/sets/{id}/lives/order); se falhar, tudo volta ao que era e o erro aparece.

import { h } from './h.js';
import { write } from './net.js';
import {
  state, setById, setLocalOrder, clearLocalOrder, applyOrderToState,
} from './store.js';
import { toast } from './ui.js';

/** @type {() => void} */
let repintar = () => {};

/** @param {{repintar: () => void}} hooks `repintar` redesenha a tela atual com o que está no estado */
export function setOrdemHooks(hooks) {
  repintar = hooks.repintar;
}

/** @param {HTMLElement} el @returns {number | null} id da live do cartão (atributo data-live) */
export function liveDoCartao(el) {
  const v = el.dataset.live;
  if (v === undefined || !/^\d+$/.test(v)) return null;
  return Number(v);
}

/**
 * Lista completa e sem repetição: os `ids` que ainda existem, depois as lives do conjunto que a lista não trazia
 * (uma live criada enquanto o cartão voava, por exemplo).
 * @param {any} set @param {number[]} ids @returns {number[]}
 */
function completar(set, ids) {
  const existentes = /** @type {number[]} */ (set.lives.map((/** @type {any} */ l) => l.id));
  const vistos = new Set();
  const out = [];
  for (const id of ids) if (existentes.includes(id) && !vistos.has(id)) { vistos.add(id); out.push(id); }
  for (const id of existentes) if (!vistos.has(id)) out.push(id);
  return out;
}

/**
 * Grava a nova ordem. Devolve false se falhou (o chamador devolve o cartão ao lugar).
 * @param {number[]} ids ordem nova (do DOM)
 * @param {number[]} antes ordem de antes do gesto
 * @returns {Promise<boolean>}
 */
export async function salvarOrdem(ids, antes) {
  const setId = state.route.setId;
  const set = setId === null ? null : setById(setId);
  if (setId === null || !set) return false;
  const nova = completar(set, ids);
  const anterior = completar(set, antes);
  setLocalOrder(setId, nova);
  applyOrderToState(setId, nova);
  repintar();
  const erro = h('p');
  const resp = await write('PUT', `/api/admin/sets/${setId}/lives/order`, { ids: nova }, erro);
  if (!resp) {
    clearLocalOrder(setId);
    applyOrderToState(setId, anterior);
    repintar();
    toast(`Não foi possível salvar a ordem: ${erro.textContent || 'tente de novo'}`);
    return false;
  }
  toast('Ordem salva');
  return true;
}

/**
 * Opções comuns de `arrastavel` para os grupos de cartões de lives.
 * @param {(el: HTMLElement) => string} rotulo
 * @returns {import('./arrastar.js').Opcoes}
 */
export function opcoesOrdem(rotulo) {
  return { id: liveDoCartao, setId: () => state.route.setId, rotulo, salvar: salvarOrdem };
}
