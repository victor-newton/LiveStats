// @ts-check
// Cartão de um conjunto (redesenho do painel): nome, plataformas e lives no ar; espectadores agora, likes contra a meta e
// o pico da última hora; minigráfico; participação de cada live; e só as EXCEÇÕES (live fora do ar, com erro). O ⋯ tem
// Fixar no topo, Abrir e Configurar. Usado no Início e no Mestre > Dados do usuário (lá sem o ⋯). Dados do servidor só
// entram por textContent.

import { api } from './api.js';
import { h, s, setStyle } from './h.js';
import { sparkline } from './charts.js';
import { platBadge } from './ui.js';
import { abrirMenu } from './menu.js';
import { setAccent } from './glow.js';
import {
  state, liveStats, liveName, sortedLives, setTotals,
} from './store.js';
import {
  fmt, fmtDec, inheritNumbers, safeColor, setText,
} from './util.js';

const SPARK_TTL_MS = 30000;
const STATUS_TXT = /** @type {Record<string, string>} */ ({ offline: 'fora do ar', agendada: 'agendada', encerrada: 'encerrada', erro: 'falha na leitura' });

/**
 * Busca o minigráfico (última hora) dos conjuntos cujo cache envelheceu.
 * @param {any[]} sets
 * @returns {Promise<import('./api.js').ApiResponse[]>}
 */
export async function fetchSparks(sets) {
  const now = Date.now();
  const stale = sets.filter((x) => {
    const sp = state.sparks.get(x.id);
    return !sp || now - sp.at > SPARK_TTL_MS;
  });
  const out = await Promise.all(stale.map((x) => api('GET', `/api/admin/sets/${x.id}/history?range=60`)));
  stale.forEach((x, i) => {
    const r = out[i];
    if (r.ok && r.data && Array.isArray(r.data.points)) {
      state.sparks.set(x.id, { at: now, values: r.data.points.map((/** @type {any} */ p) => (typeof p.viewers === 'number' ? p.viewers : 0)) });
    }
  });
  return out;
}

// ------------------------------------------------------------------ fixar no topo (preferência deste navegador)

function chaveFixado() {
  return `livestats.fixado.${state.user ? state.user.id : 0}`;
}

/** @returns {number | null} conjunto fixado no topo do Início (neste navegador) */
export function fixado() {
  try {
    const v = Number(window.localStorage.getItem(chaveFixado()));
    return Number.isInteger(v) && v > 0 ? v : null;
  } catch (e) {
    return null;
  }
}

/** @param {number} id */
export function alternarFixado(id) {
  try {
    if (fixado() === id) window.localStorage.removeItem(chaveFixado());
    else window.localStorage.setItem(chaveFixado(), String(id));
  } catch (e) {
    // sem armazenamento (janela anônima, bloqueado): a ordem volta a ser só pelo público
  }
}

// ------------------------------------------------------------------ cartão

/**
 * @typedef {{onOpen: (setId: number) => void, onConfig?: (set: any) => void, onFixar?: (setId: number) => void}} AcoesCartao
 */

/**
 * @param {any} set
 * @param {boolean} animate
 * @param {AcoesCartao & {menu?: boolean}} acoes
 * @returns {HTMLElement}
 */
export function setCard(set, animate, acoes) {
  const lives = sortedLives(set);
  const t = setTotals(set);
  const goal = typeof set.goal === 'number' ? set.goal : null;
  const pct = goal && t.likes !== null ? Math.min(100, (t.likes / goal) * 100) : 0;
  const sp = state.sparks.get(set.id);
  const pico = sp && sp.values.length ? Math.max(...sp.values) : null;
  /** @param {string} rotulo @param {string} valor @param {...(Node | null)} extra */
  const num = (rotulo, valor, ...extra) => {
    const b = h('b', { class: 'num' });
    setText(b, valor, animate);
    return h('div', { class: 'cc-col' }, h('small', { text: rotulo }), b, ...extra);
  };
  const likesB = h('b', { class: 'num' });
  setText(likesB, t.likes === null ? '—' : fmt(t.likes), animate);
  const likesCol = h('div', { class: 'cc-col' }, h('small', { text: 'likes' }),
    h('span', { class: 'cc-likes' }, likesB, goal ? h('span', { class: 'cc-de num', text: `/${fmt(goal)}` }) : null));
  if (goal) {
    const fill = h('i');
    fill.style.width = `${pct.toFixed(1)}%`;
    likesCol.append(h('div', { class: 'meter' }, fill), h('span', { class: 'cc-pct num', text: pct >= 100 ? 'meta batida' : `${fmtDec(pct)}%` }));
  }
  const spark = s('svg', { class: 'spark', viewBox: '0 0 300 70', preserveAspectRatio: 'none', role: 'img', 'aria-label': 'Espectadores na última hora' });
  sparkline(spark, sp ? sp.values : [], '#A5B4FC', animate);
  const mix = h('div', { class: 'mix', title: 'Participação de cada live no público' });
  for (const l of lives) {
    const v = (liveStats(l) || {}).viewers || 0;
    if (!v || !t.viewers) continue;
    const seg = h('i');
    setStyle(seg, { width: `${((v / t.viewers) * 100).toFixed(1)}%`, background: safeColor(l.color) });
    mix.appendChild(seg);
  }
  // Só as exceções: com o conjunto no ar, as lives que NÃO estão ao vivo (fora do ar, com falha...)
  const excecoes = t.on ? lives.filter((l) => { const st = liveStats(l); return !st || st.status !== 'ao_vivo'; }) : [];
  const aviso = excecoes.length
    ? h('p', { class: 'cc-aviso' }, ...excecoes.flatMap((l, i) => {
      const st = liveStats(l);
      return [i ? ' · ' : '', h('b', { text: liveName(l) }), ` ${STATUS_TXT[st ? st.status : 'erro'] || 'sem leitura'}`];
    }))
    : null;
  const fix = fixado() === set.id;
  const platforms = [...new Set(lives.map((l) => l.platform))];
  const open = h('button', { type: 'button', class: 'open-set cc-nome', 'data-set': set.id, 'aria-label': `Abrir o conjunto ${set.name}`, text: set.name });
  /** @type {HTMLElement | null} */
  let mais = null;
  if (acoes.menu !== false) {
    const btn = h('button', { type: 'button', class: 'btn btn-ghost btn-icon set-menu', 'aria-label': `Opções do conjunto ${set.name}`, 'aria-haspopup': 'menu', 'aria-expanded': 'false', text: '⋯' });
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      abrirMenu(btn, [
        { texto: fix ? 'Desafixar' : 'Fixar no topo', nota: fix ? '' : 'fica sempre em primeiro', acao: () => acoes.onFixar && acoes.onFixar(set.id) },
        { texto: 'Abrir', acao: () => acoes.onOpen(set.id) },
        ...(acoes.onConfig ? [{ texto: 'Configurar…', acao: () => /** @type {any} */ (acoes.onConfig)(set) }] : []),
      ]);
    });
    mais = btn;
  }
  // brilho discreto (só nos cartões clicáveis), na cor da primeira live
  const el = h('div', { class: 'card glow-card glow-soft set-card b-2', 'data-set': set.id },
    h('div', { class: 'cc-h' },
      h('div', { class: 'cc-t' },
        h('h3', null, open),
        h('div', { class: 'cc-sub' },
          h('span', { class: 'plats' }, ...platforms.map((p) => platBadge(p, 'sm'))),
          h('span', { class: 'count', text: t.on ? `${t.on} de ${lives.length} ${lives.length === 1 ? 'live' : 'lives'} no ar` : `${lives.length} ${lives.length === 1 ? 'live' : 'lives'}` }),
          fix ? h('span', { class: 'pill-fix', text: 'fixado' }) : null)),
      mais),
    h('div', { class: 'cc-n' },
      num('espectadores', fmt(t.viewers)),
      likesCol,
      num('pico 1 h', pico === null ? '—' : fmt(pico))),
    spark, mix, aviso);
  setAccent(el, lives.length ? safeColor(lives[0].color) : '#818CF8');
  // O cartão inteiro abre o conjunto (o nome é o botão acessível; o resto é atalho de clique)
  el.addEventListener('click', (ev) => {
    if ((/** @type {HTMLElement} */ (ev.target)).closest('button, a')) return;
    acoes.onOpen(set.id);
  });
  return el;
}

/**
 * Linha compacta de um conjunto sem live no ar (Início, "Sem live agora").
 * @param {any} set
 * @param {(setId: number) => void} onOpen
 */
function setRow(set, onOpen) {
  const lives = sortedLives(set);
  const platforms = [...new Set(lives.map((l) => l.platform))];
  return h('button', { type: 'button', class: 'set-row open-set', 'data-set': set.id, 'aria-label': `Abrir o conjunto ${set.name}` },
    h('span', { class: 'sr-t' }, h('b', { text: set.name }),
      h('small', null, h('span', { class: 'plats' }, ...platforms.map((p) => platBadge(p, 'sm'))),
        lives.length ? `${lives.length} ${lives.length === 1 ? 'live' : 'lives'} · nenhuma no ar` : 'sem lives ainda')),
    h('span', { class: 'sr-chev', 'aria-hidden': 'true', text: '›' }));
}

/**
 * Lista de cartões que só reconstrói o que mudou. Com `separarOff`, os conjuntos sem live no ar vão para `boxOff` em
 * linhas compactas, e os no ar ficam por público (o fixado primeiro).
 * @param {HTMLElement} box contêiner
 * @param {AcoesCartao & {empty: string, menu?: boolean, boxOff?: HTMLElement}} opts
 */
export function setList(box, opts) {
  /** @type {Map<number, {el: HTMLElement, sig: string}>} */
  let cards = new Map();
  let offSig = '';
  box.addEventListener('click', (ev) => {
    const b = /** @type {HTMLElement} */ (ev.target).closest('button.open-set');
    if (b) opts.onOpen(Number(/** @type {HTMLElement} */ (b).dataset.set));
  });
  if (opts.boxOff) {
    opts.boxOff.addEventListener('click', (ev) => {
      const b = /** @type {HTMLElement} */ (ev.target).closest('button.open-set');
      if (b) opts.onOpen(Number(/** @type {HTMLElement} */ (b).dataset.set));
    });
  }
  return {
    reset() {
      cards = new Map();
      offSig = '';
      box.replaceChildren();
      if (opts.boxOff) opts.boxOff.replaceChildren();
    },
    /** @param {any[]} sets @param {boolean} first */
    render(sets, first) {
      if (first) { cards = new Map(); box.replaceChildren(); offSig = ''; }
      let noAr = sets;
      if (opts.boxOff) {
        const fx = fixado();
        noAr = sets.filter((x) => setTotals(x).on > 0)
          .sort((a, b) => (Number(b.id === fx) - Number(a.id === fx)) || (setTotals(b).viewers - setTotals(a).viewers));
        const off = sets.filter((x) => setTotals(x).on === 0);
        const sig = JSON.stringify(off.map((x) => [x.id, x.name, x.lives.length, x.lives.map((l) => l.platform)]));
        if (sig !== offSig) {
          offSig = sig;
          opts.boxOff.replaceChildren(...off.map((x) => setRow(x, opts.onOpen)));
        }
        /** @type {HTMLElement} */ (opts.boxOff.parentElement).hidden = !off.length;
      }
      const seen = new Set();
      const fx = fixado();
      for (const set of noAr) {
        seen.add(set.id);
        const sp = state.sparks.get(set.id);
        const sig = JSON.stringify([set, sp ? sp.values.length : 0, sp ? sp.values[sp.values.length - 1] : 0, fx === set.id]);
        const prev = cards.get(set.id);
        if (prev && prev.sig === sig) continue;
        const el = setCard(set, first || !prev, opts);
        if (prev) { inheritNumbers(prev.el, el); prev.el.replaceWith(el); } else box.appendChild(el);
        cards.set(set.id, { el, sig });
      }
      for (const [id, c] of cards) {
        if (!seen.has(id)) { c.el.remove(); cards.delete(id); }
      }
      if (!sets.length) {
        if (!box.querySelector('.empty')) box.appendChild(h('p', { class: 'empty', text: opts.empty }));
      } else {
        box.querySelector('.empty')?.remove();
      }
      const want = noAr.map((x) => cards.get(x.id)?.el).filter(Boolean);
      const have = [...box.children].filter((n) => n.classList.contains('set-card'));
      if (want.length === have.length && want.some((n, i) => n !== have[i])) box.replaceChildren(.../** @type {HTMLElement[]} */ (want));
    },
  };
}
