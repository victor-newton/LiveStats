// @ts-check
// Monitor de sinal (D61, fase 2): cartão-resumo na página do conjunto. Uma linha por live com o estado do sinal e o
// botão "Abrir monitor". Os dados vêm de GET /api/monitor/{conjunto}/resumo, lidos junto da passada de 10 s da tela.

import { api } from './api.js';
import { h } from './h.js';
import { platBadge, syncAvatar } from './ui.js';
import { statePill, setStatePill, fmtBitrate, fmtLatency, renovadaHora, RENOVADA_DICA } from './monitor-util.js';
import { PLATFORM_NAME } from './util.js';
import { inLocalOrder } from './store.js';
import { equilibrar } from './grade.js';
import { arrastavel, sincronizar } from './arrastar.js';
import { opcoesOrdem } from './ordem.js';

/** @type {{setId: number, data: any} | null} */
let last = null;
/** @type {{setId: number, status: number} | null} */
let failed = null;
/** @type {(setId: number) => void} */
let openMonitor = () => {};

/** @param {(setId: number) => void} fn */
export function setMonitorOpener(fn) {
  openMonitor = fn;
}

/** @param {number} setId @returns {any} último resumo lido deste conjunto (ou null) */
export function resumoOf(setId) {
  return last && last.setId === setId ? last.data : null;
}

/** Descarta o que foi lido (sessão encerrada ou outro conjunto). */
export function resetResumo() {
  last = null;
  failed = null;
}

/**
 * Lê o resumo do conjunto. Falha não lança: a faixa mostra "Monitor indisponível".
 * @param {number} setId
 * @returns {Promise<import('./api.js').ApiResponse>}
 */
export async function fetchResumo(setId) {
  const resp = await api('GET', `/api/monitor/${setId}/resumo`);
  if (resp.ok && resp.data && Array.isArray(resp.data.lives)) {
    last = { setId, data: resp.data };
    failed = null;
  } else if (resp.status !== 401) {
    failed = { setId, status: resp.status };
  }
  return resp;
}

/**
 * Monta o cartão (estrutura fixa; `update` só troca valores).
 * @returns {{root: HTMLElement, update: (setId: number) => void}}
 */
export function buildResumoCard() {
  const rows = h('div', { class: 'mon-rows', id: 'monRows' });
  equilibrar(rows, { minItem: 150 });  // D67: grade equilibrada e cartões reordenáveis por arrasto (a ordem é do conjunto)
  arrastavel(rows, opcoesOrdem((el) => `${el.querySelector('.mon-name b')?.textContent || 'Live'}, ${el.querySelector('.pill')?.textContent || ''}`.replace(/, $/, '')));
  const note = h('p', { class: 'mon-note', id: 'monResumoNote', role: 'status' });
  const open = h('button', { type: 'button', class: 'btn btn-primary', id: 'btnOpenMonitor' }, 'Abrir monitor ›');
  /** @type {number | null} */
  let current = null;
  open.addEventListener('click', () => { if (current !== null) openMonitor(current); });
  const root = h('div', { class: 'card glow-card acc-cyan card-sinal', id: 'cardMonitor' },
    h('div', { class: 'card-title' }, h('span', null, 'Sinal das transmissões'), open),
    rows, note);
  /** @type {Map<number, {row: HTMLElement, pill: HTMLElement, nums: HTMLElement, bit: HTMLElement, lat: HTMLElement, nova: HTMLElement}>} */
  const items = new Map();

  /** @param {number} setId */
  function update(setId) {
    current = setId;
    const data = last && last.setId === setId ? last.data : null;
    if (!data) {
      for (const it of items.values()) it.row.remove();
      items.clear();
      note.className = 'mon-note';
      note.textContent = failed && failed.setId === setId ? 'Monitor indisponível no momento. Tentando de novo.' : 'Carregando o sinal das lives…';
      return;
    }
    const stopped = data.servico && data.servico.estado === 'parado';
    const lives = inLocalOrder(setId, /** @type {any[]} */ (data.lives), (l) => l.live_id);
    const seen = new Set();
    for (const l of lives) {
      seen.add(l.live_id);
      let it = items.get(l.live_id);
      if (!it) {
        const pill = statePill(l.estado);
        const bit = h('b', { class: 'num' });
        const lat = h('b', { class: 'num' });
        const nums = h('div', { class: 'mon-nums', hidden: true },
          h('span', null, h('small', { text: 'Bitrate' }), bit), h('span', null, h('small', { text: 'Latência' }), lat));
        const name = h('span', { class: 'mon-name' }, h('b', { text: String(l.nome || '') }), h('small', { text: PLATFORM_NAME[l.plataforma] || String(l.plataforma) }));
        const nova = h('small', { class: 'mon-renovada', title: RENOVADA_DICA, hidden: true });
        const selo = platBadge(l.plataforma);
        const row = h('div', { class: 'mon-row', 'data-live': String(l.live_id) }, h('div', { class: 'mon-head' }, selo, name), pill, nums, nova);
        it = { row, pill, nums, bit, lat, nova };
        items.set(l.live_id, it);
      }
      syncAvatar(/** @type {Element} */ (it.row.querySelector('.mon-head > .plat')), l.live_id, l.avatar_v); // D68: foto do canal ao lado do logo
      const name = /** @type {HTMLElement} */ (it.row.querySelector('.mon-name b'));
      if (name.textContent !== String(l.nome || '')) name.textContent = String(l.nome || '');
      setStatePill(it.pill, stopped && l.estado !== 'inativa' ? 'sem_dados' : l.estado, l.detalhe);
      const has = l.bitrate_kbps !== null && l.bitrate_kbps !== undefined && !stopped;
      const hora = renovadaHora(l);
      it.nova.hidden = hora === null;
      const nt = hora === null ? '' : `live renovada às ${hora}`;
      if (it.nova.textContent !== nt) it.nova.textContent = nt;
      it.nums.hidden = !has;
      const bt = has ? fmtBitrate(l.bitrate_kbps) : '';
      const lt = has ? fmtLatency(l.latencia_s) : '';
      if (it.bit.textContent !== bt) it.bit.textContent = bt;
      if (it.lat.textContent !== lt) it.lat.textContent = lt;
    }
    for (const [id, it] of items) {
      if (!seen.has(id)) { it.row.remove(); items.delete(id); }
    }
    const want = lives.map((l) => /** @type {HTMLElement} */ (items.get(l.live_id)).row);
    sincronizar(rows, want); // (durante um arrasto os filhos ficam com o arrasto)
    if (stopped) {
      note.className = 'mon-note warn';
      note.textContent = 'Monitor parado: as medições não estão sendo atualizadas.';
    } else if (lives.length === 0) {
      note.className = 'mon-note';
      note.textContent = 'Este conjunto ainda não tem lives para medir.';
    } else {
      note.className = 'mon-note';
      note.textContent = 'Estabilidade do que o público recebe da plataforma, não o envio do streamer (a medição é da cópia distribuída, em até 1080p).';
    }
  }
  return { root, update };
}
