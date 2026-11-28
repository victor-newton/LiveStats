// @ts-check
// Início (redesenho do painel): é também a lista de conjuntos (não existe mais a tela Conjuntos). (1) Conjuntos com live
// no ar, em cartões, por público (o fixado primeiro); embaixo, "Sem live agora" em linhas compactas. Cada conjunto tem os
// próprios números, nada é somado entre conjuntos. (2) Inscritos do canal do próprio usuário (só YouTube, 1 canal).
// Para o mestre, a atividade recente. Conta nova (sem conjunto): passo a passo para começar.

import { api } from './api.js';
import { byId } from './dom.js';
import { h } from './h.js';
import { subsCards, mountLog, resetLog, terminalCard } from './parts.js';
import { setList, fetchSparks, alternarFixado } from './setcard.js';
import { openNewSet, openConfigSet } from './dialogs.js';
import { icon } from './h.js';
import { state, isMaster, counterNeverConfigured } from './store.js';
import { inheritNumbers } from './util.js';
import { titleTip } from './infotip.js';

let subsSig = '';
let logSig = '';
/** @type {Record<string, HTMLElement>} */
const R = {};
/** @type {ReturnType<typeof setList>} */
let list;
/** @type {(setId: number) => void} */
let openSet = () => {};

/** Monta a estrutura fixa da tela. */
export function initVisao() {
  R.count = h('p', { class: 'count num', id: 'setsCount' });
  R.cards = h('div', { class: 'set-cards bento', id: 'setCards' });
  R.off = h('div', { class: 'set-rows', id: 'setsOff' });
  R.offZone = h('div', { class: 'card sem-live', id: 'semLive', hidden: true }, h('div', { class: 'card-h' }, h('h2', { text: 'Sem live agora' }), h('span', { class: 'hint', text: 'sobem para o topo quando uma live começar' })), R.off);
  R.btnNew = h('button', { type: 'button', class: 'btn btn-primary', id: 'btnNovoConjunto' }, icon('plus', 14), 'Novo conjunto');
  R.btnNew.addEventListener('click', () => openNewSet());
  R.boas = boasVindas();
  R.subs = h('div', { class: 'yt-zone bento', id: 'subsZone' });
  // contador nunca configurado: só uma linha neutra (não é erro; quem nunca colocou nada não quer o contador)
  const configurar = h('button', { type: 'button', class: 'btn btn-sm', id: 'btnConfigurarContador', text: 'Configurar' });
  configurar.addEventListener('click', () => document.getElementById('nav-inscritos')?.click());
  R.subsVazio = h('div', { class: 'subs-vazio', id: 'subsVazio', hidden: true }, h('span', { text: 'Contador de inscritos: não configurado' }), configurar);
  R.log = h('div', { class: 'term-box', id: 'logVisao' });
  R.logZone = h('div', { class: 'bento', id: 'logZone' }, terminalCard('atividade-recente.log', R.log, 'b-wide'));
  list = setList(R.cards, {
    empty: '',
    boxOff: R.off,
    onOpen: (id) => openSet(id),
    onConfig: (set) => openConfigSet(set),
    onFixar: (id) => { alternarFixado(id); render(false); },
  });
  byId('scr-visao').replaceChildren(
    h('div', { class: 'head' }, h('div', null, h('h1', { text: 'Início' }), R.count), h('div', { class: 'actions' }, R.btnNew)),
    R.boas,
    h('div', { class: 'zone', id: 'setsZone' }, R.cards, R.offZone),
    h('div', { class: 'zone', id: 'subsZoneBox' },
      R.subsVazio,
      h('div', { class: 'zone-h', id: 'subsZoneHead' }, titleTip('h2', 'Inscritos do canal', 'Lido no YouTube Studio da conta dos cookies. Só YouTube, um canal.'), h('span', { class: 'yt-badge', text: 'só YouTube · 1 canal' }), h('span', { class: 'rule' })),
      R.subs),
    R.logZone);
}

/** Conta sem conjunto: o que é um conjunto e os três passos para começar (no lugar de um Início vazio). */
function boasVindas() {
  const passo = (/** @type {string} */ t, /** @type {string} */ d) => h('li', null, h('b', { text: t }), h('span', { text: d }));
  const criar = h('button', { type: 'button', class: 'btn btn-primary', id: 'btnPrimeiroConjunto' }, icon('plus', 14), 'Criar o primeiro conjunto');
  criar.addEventListener('click', () => openNewSet());
  return h('div', { class: 'card boas-vindas', id: 'boasVindas', hidden: true },
    h('h2', { text: 'Comece por um conjunto' }),
    h('p', { class: 'hint', text: 'Um conjunto junta as lives de um evento: soma os espectadores, acompanha os likes contra uma meta e gera os overlays.' }),
    h('ol', { class: 'passos' },
      passo('Crie um conjunto', 'Dê o nome do evento, por exemplo Maratona de Sábado.'),
      passo('Cole o link das lives', 'YouTube, Twitch ou Kick; pode ser o link do canal.'),
      passo('Copie o overlay para o OBS', 'Nos links do conjunto, com o botão Copiar.')),
    h('div', { class: 'actions' }, criar, h('a', { class: 'btn', id: 'lnkPassoAPasso', href: '/tutorial', target: '_blank', rel: 'noopener', text: 'Ver o passo a passo' })));
}

/** @param {(setId: number) => void} fn */
export function setOpenHandler(fn) {
  openSet = fn;
}

/** Descarta o conteúdo (sessão encerrada). */
export function resetVisao() {
  subsSig = '';
  logSig = '';
  resetLog();
  if (R.cards) { list.reset(); R.subs.replaceChildren(); R.log.replaceChildren(); R.count.textContent = ''; }
}

/** @returns {Promise<import('./api.js').ApiResponse[]>} */
export async function fetchExtra() {
  const jobs = [fetchSparks(state.sets)];
  const hist = state.counterOff ? null : api('GET', '/api/admin/subscribers/history');
  const health = isMaster() ? api('GET', '/api/admin/health/detail') : null;
  const [sparks, h1, h2] = await Promise.all([jobs[0], hist, health]);
  const out = [...sparks];
  if (h1) {
    if (h1.ok && h1.data) state.subHist = h1.data;
    if (!(h1.status === 403 && h1.data && h1.data.code === 'counter_disabled')) out.push(h1);
  }
  if (h2) {
    if (h2.ok && h2.data) state.health = h2.data;
    out.push(h2);
  }
  return out;
}

/**
 * @param {boolean} first
 */
export function render(first) {
  const nLives = state.sets.reduce((a, x) => a + x.lives.length, 0);
  R.count.textContent = `${state.sets.length} de ${state.limits.max_sets} conjuntos · ${nLives} de ${state.limits.max_lives} lives`;
  const vazio = !state.sets.length;
  R.boas.hidden = !vazio;
  byId('setsZone').hidden = vazio;
  list.render(state.sets, first);

  byId('subsZoneBox').hidden = state.counterOff;
  const nunca = counterNeverConfigured();
  R.subsVazio.hidden = !nunca;
  R.subs.hidden = nunca;
  byId('subsZoneHead').hidden = nunca;
  const ssig = JSON.stringify([state.counter, state.subHist]);
  if (first || ssig !== subsSig) {
    subsSig = ssig;
    const fresh = subsCards(first);
    if (!first) {
      const frag = document.createDocumentFragment();
      frag.append(...fresh);
      inheritNumbers(R.subs, frag);
    }
    R.subs.replaceChildren(...fresh);
  }
  R.logZone.hidden = !isMaster();
  const events = state.health && Array.isArray(state.health.events) ? state.health.events : [];
  const lsig = JSON.stringify(events.slice(0, 8));
  if (first || lsig !== logSig) {
    logSig = lsig;
    mountLog(R.log, events, 8, first);
  }
}
