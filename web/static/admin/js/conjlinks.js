// @ts-check
// Aba Links do conjunto: os endereços públicos do conjunto, cada um com Copiar. Em cima, "Overlays" (likes/meta, espectadores
// e chat), cada um com a miniatura do visual atual e o botão Visual (D72: abre o editor; o link não muda). Embaixo, "Dados
// para artes próprias": o JSON do conjunto com os campos principais e um exemplo. Os links de cada live ficam na Visão geral.
// Dados do servidor só entram por textContent.

import { byId } from './dom.js';
import { fmtDec } from './util.js';
import { h } from './h.js';
import { crumbs } from './nav.js';
import { linkItem, toast } from './ui.js';
import { write, requestRefresh } from './net.js';
import { state, setById, sortedLives, setTotals, liveStats, hasFeature } from './store.js';
import { cartaoOverlay, cartaoJson, abrirVisual, botaoVisual } from './visual.js';
import { equilibrar } from './grade.js';
import { api } from './api.js';
import { miniChat, nomeTema } from './chat.js';

/** Configuração do chat lida para a miniatura do cartão (por conjunto). @type {Map<number, any>} */
const chatCfg = new Map();
/** @type {Set<number>} */
const chatLendo = new Set();

/** Lê a configuração do chat do conjunto (uma vez) e redesenha a aba quando chegar. @param {number} id */
function lerChat(id) {
  if (chatCfg.has(id) || chatLendo.has(id)) return;
  chatLendo.add(id);
  void api('GET', `/api/admin/sets/${id}/chat`).then((resp) => {
    chatLendo.delete(id);
    if (!resp.ok || !resp.data) return;
    chatCfg.set(id, resp.data);
    linksKey = '';
    if (state.route.screen === 'links' && state.route.setId === id) render(false);
  }, () => { chatLendo.delete(id); });
}

/** Plataformas na ordem dos overlays de espectadores por plataforma (D58). */
const PLATAFORMAS = [['youtube', 'do YouTube'], ['twitch', 'da Twitch'], ['kick', 'do Kick']];
const PLAT_NOME = /** @type {Record<string, string>} */ ({ youtube: 'YouTube', twitch: 'Twitch', kick: 'Kick' });

/** @type {Record<string, HTMLElement>} */
const R = {};
let linksKey = '';
let crumbKey = '';
/** @type {(route: import('./store.js').Route) => void} */
let go = () => {};

/** @param {(route: import('./store.js').Route) => void} fn */
export function setNavigator(fn) {
  go = fn;
}

/**
 * Caminho "Início › Nome" (ou "Mestre › Nome" quando o mestre vê o conjunto de outra conta).
 * @param {HTMLElement} box @param {any} set @param {string} chave
 * @returns {string} a chave usada (para não redesenhar sem mudança)
 */
export function caminhoConjunto(box, set, chave) {
  const uid = state.route.userId ?? null;
  const key = JSON.stringify([set.id, set.name, uid]);
  if (key === chave) return chave;
  box.replaceChildren(crumbs([
    uid === null
      ? { text: 'Início', go: () => go({ screen: 'visao', setId: null, focus: null }) }
      : { text: 'Mestre', go: () => go({ screen: 'mestre', setId: null, focus: null, seg: 'usuarios' }) },
    String(set.name),
  ]));
  return key;
}

export function initLinks() {
  R.crumbs = h('div', { class: 'crumbs-box', id: 'linksCrumbs' });
  R.overlays = h('div', { class: 'vp-grade', id: 'setOverlays' });
  R.dados = h('div', { class: 'vp-grade', id: 'setDados' });
  equilibrar(R.overlays); // D67: 1 cartão ocupa a largura; 2, 3 ou 4 se dividem sem deixar um sozinho na última linha
  equilibrar(R.dados);
  byId('scr-links').replaceChildren(
    h('div', { class: 'head' }, h('div', null, R.crumbs, h('h1', { text: 'Links do conjunto' }),
      h('p', { class: 'hint', text: 'Somam todas as lives do conjunto. O botão Visual muda a aparência do overlay; o link continua o mesmo. O visual do chat fica na aba Chat (botão Abrir no Chat). Os links de cada live ficam na Visão geral.' }))),
    h('div', { class: 'card vp-secao', id: 'cardLinks' },
      h('div', { class: 'vp-secao-h' }, h('h2', { text: 'Overlays' }), h('span', { class: 'hint', text: 'para o OBS e o vMix' })),
      R.overlays),
    h('div', { class: 'card vp-secao', id: 'cardDados' },
      h('div', { class: 'vp-secao-h' }, h('h2', { text: 'Dados para artes próprias' }), h('span', { class: 'hint', text: 'JSON: os números puros, para o vMix GT Title, planilhas ou artes feitas por você' })),
      R.dados));
}

/**
 * O visual guardado de um overlay do conjunto ou da live (D72).
 * @param {any} obj @param {'likes' | 'views'} metrica
 * @returns {import('./visual.js').Visual}
 */
export function visualDe(obj, metrica) {
  return {
    model: String(obj[`model_${metrica}`] || 'padrao'),
    font: String(obj.font || 'Roboto'),
    color: String(obj.color || '#FF0033'),
    text_color: String(obj.text_color || '#FFFFFF'),
    goal_name: typeof obj.goal_name === 'string' ? obj.goal_name : '',
  };
}

/**
 * Abre o editor para o overlay de um conjunto ou de uma live e grava com PUT.
 * @param {{tipo: 'set' | 'live', obj: any, metrica: 'likes' | 'views', valores: any}} o
 */
export function editarVisual(o) {
  const outra = o.metrica === 'likes' ? 'espectadores' : 'likes / meta';
  abrirVisual({
    metrica: o.metrica,
    onde: o.tipo === 'set' ? `Conjunto ${o.obj.name}: vale para o overlay do conjunto.` : 'Vale só para o overlay desta live.',
    outro: `o overlay de ${outra} ${o.tipo === 'set' ? 'do conjunto' : 'desta live'}`,
    atual: visualDe(o.obj, o.metrica),
    valores: o.valores,
    salvar: async (v, erro) => {
      /** @type {Record<string, unknown>} */
      const body = { [`model_${o.metrica}`]: v.model, font: v.font, color: v.color, text_color: v.text_color };
      if (o.metrica === 'likes') body.goal_name = v.goal_name;
      const caminho = o.tipo === 'set' ? `/api/admin/sets/${o.obj.id}` : `/api/admin/lives/${o.obj.id}`;
      const resp = await write('PUT', caminho, body, erro);
      if (!resp) return false;
      toast('Visual salvo: o overlay já muda no OBS');
      void requestRefresh();
      return true;
    },
  });
}

/** Espectadores por plataforma ao vivo do conjunto (modelo "Por plataforma"). @param {any} set */
function porPlataforma(set) {
  return ['youtube', 'twitch', 'kick'].map((p) => {
    let viewers = 0;
    let vivo = false;
    for (const l of set.lives) {
      const st = liveStats(l);
      if (l.platform !== p || !st || st.status !== 'ao_vivo') continue;
      vivo = true;
      viewers += st.viewers || 0;
    }
    return { platform: p, viewers, vivo };
  }).filter((x) => x.vivo).map(({ platform, viewers }) => ({ platform, viewers }));
}

/** @param {number | null} n */
const fmt = (n) => (typeof n === 'number' ? n.toLocaleString('pt-BR') : '—');

/** @param {any} set @param {string[]} plataformas */
function desenhar(set, plataformas) {
  const base = state.publicBase;
  const t = setTotals(set);
  const meta = typeof set.goal === 'number' ? set.goal : null;
  const vLikes = { valor: t.likes ?? 0, meta };
  const vViews = { valor: t.viewers, plataformas: porPlataforma(set) };
  const cards = [
    cartaoOverlay({ titulo: 'Overlay de likes / meta', url: `${base}/overlay/live.html?conjunto=${set.id}&metrica=likes`, metrica: 'likes',
      visual: visualDe(set, 'likes'), valores: vLikes, onVisual: () => editarVisual({ tipo: 'set', obj: set, metrica: 'likes', valores: vLikes }) }),
    cartaoOverlay({ titulo: 'Overlay de espectadores', url: `${base}/overlay/live.html?conjunto=${set.id}&metrica=views`, metrica: 'views', comIcone: true,
      visual: visualDe(set, 'views'), valores: vViews, onVisual: () => editarVisual({ tipo: 'set', obj: set, metrica: 'views', valores: vViews }) }),
  ];
  if (hasFeature('chat') && set.chat && set.chat.enabled) {
    const link = linkItem('Overlay do chat', `${base}${set.chat.overlay}`, 'vp-link');
    link.insertBefore(botaoVisual('Overlay do chat', () => go({ screen: 'chat', setId: set.id, focus: null }), { rotulo: 'Abrir no Chat', icone: 'out' }), link.lastElementChild);
    if (link.lastElementChild) link.lastElementChild.classList.add('btn-primary'); // Copiar cheio, como nos outros cartões de overlay
    const cfg = chatCfg.get(set.id);
    if (!cfg) lerChat(set.id);
    cards.push(h('div', { class: 'vp-card', 'data-overlay': 'chat' },
      h('div', { class: 'vp-card-h' }, h('b', { text: 'Overlay do chat' }), h('span', { class: 'vp-chip', text: cfg ? nomeTema(cfg.theme) : 'tema na aba Chat' })),
      cfg ? miniChat(cfg) : h('div', { class: 'vp-mini' }),
      link));
  }
  const porPlat = PLATAFORMAS.filter(([p]) => plataformas.includes(p));
  if (porPlat.length) {
    cards.push(h('div', { class: 'vp-card vp-plats' },
      h('div', { class: 'vp-card-h' }, h('b', { text: 'Espectadores de uma plataforma só' })),
      h('p', { class: 'hint', text: 'Seguem o visual do overlay de espectadores.' }),
      ...porPlat.map(([p, nome]) => {
        const item = linkItem(`Overlay de espectadores ${nome}`, `${base}/overlay/live.html?conjunto=${set.id}&metrica=views&plataforma=${p}`, 'vp-link vp-plat', true);
        item.prepend(h('b', { class: 'vp-plat-nome', text: PLAT_NOME[p] }));
        return item;
      })));
  }
  R.overlays.replaceChildren(...cards);
  const progresso = meta && t.likes !== null ? Math.min(1, Math.round((t.likes / meta) * 10000) / 10000) : null;
  R.dados.replaceChildren(cartaoJson({
    titulo: 'JSON do conjunto',
    descricao: 'A soma das lives do conjunto, mais a lista de cada live.',
    url: `${base}/conjuntos/${set.id}.json`,
    campos: [['likes_total', fmt(t.likes)], ['viewers_total', fmt(t.viewers)], ['goal', fmt(meta)], ['progress', progresso === null ? '—' : `${fmtDec(progresso * 100)}%`]],
    exemplo: {
      id: set.id, name: set.name, viewers_total: t.viewers, likes_total: t.likes, goal: meta, progress: progresso,
      color: set.color, font: set.font, text_color: set.text_color, model_likes: set.model_likes ?? 'padrao', model_views: set.model_views ?? 'padrao',
    },
  }));
}

/** Esquece a miniatura do chat de um conjunto (o chat foi salvo). @param {number} id */
export function chatMudou(id) {
  chatCfg.delete(id);
  linksKey = '';
}

export function resetLinks() {
  chatCfg.clear();
  linksKey = '';
  crumbKey = '';
  if (R.overlays) R.overlays.replaceChildren();
  if (R.dados) R.dados.replaceChildren();
  if (R.crumbs) R.crumbs.replaceChildren();
}

/** @param {boolean} first */
export function render(first) {
  const set = setById(state.route.setId);
  if (!set) return;
  crumbKey = caminhoConjunto(R.crumbs, set, first ? '' : crumbKey);
  const plataformas = [...new Set(sortedLives(set).map((l) => l.platform))];
  // os números não entram na chave: a miniatura não é redesenhada a cada leitura
  const key = JSON.stringify([set.id, state.publicBase, [...plataformas].sort(), set.name, set.goal, set.color, set.font, set.text_color,
    set.model_likes, set.model_views, set.goal_name, !!(set.chat && set.chat.enabled), hasFeature('chat')]);
  if (key === linksKey && !first) return;
  linksKey = key;
  desenhar(set, plataformas);
}
