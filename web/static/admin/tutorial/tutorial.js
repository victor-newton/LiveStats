// @ts-check
// Ajuda do LiveStats (/tutorial): página pública (sem login) com índice, busca, artigos e mini animações.
// O conteúdo está em artigos.js e as animações em demos.js. A única chamada à api é GET /api/admin/session, só para saber
// se a pessoa está conectada e quais recursos a conta tem: sem sessão (401) ou com falha, a página trata como visitante.

import { SECOES, CORPO, TELAS, ABAS, IMG, REL, NOMES, DESTINO, ATUALIZADO } from './artigos.js';
import { DEMOS } from './demos.js';
import { fragmento } from './fragmento.js';

/** @type {(import('./artigos.js').Artigo & {sec: string})[]} */
const TODOS = [];
for (const s of SECOES) for (const a of s.a) TODOS.push({ ...a, sec: s.t });

/** Quem está lendo: null = visitante. @type {{nome: string, features: Record<string, boolean> | null} | null} */
let quem = null;
/** @type {{parar: () => void} | null} */
let player = null;

/** @param {string} id @returns {HTMLElement} */
const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));
const idx = $('idx');
const art = $('art');
const tg = $('idxToggle');

/**
 * Cria um elemento (texto sempre por textContent).
 * @param {string} tag
 * @param {Record<string, string>} [attrs] `text` vira textContent; o resto, atributo
 * @param {...(Node | string)} kids
 * @returns {HTMLElement}
 */
function el(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === 'text') e.textContent = v; else e.setAttribute(k, v);
  }
  e.append(...kids);
  return e;
}

/** @param {boolean} abre */
function indice(abre) {
  idx.classList.toggle('open', abre);
  tg.setAttribute('aria-expanded', abre ? 'true' : 'false');
}

function montarIndice() {
  for (const s of SECOES) {
    idx.append(el('h4', { text: s.t }));
    for (const a of s.a) {
      const selo = a.tag ? a.tag : a.demo ? 'animação' : '';
      idx.append(el('a', { href: `#${a.id}`, 'data-id': a.id, 'data-q': `${a.t} ${a.lead} ${s.t}`.toLowerCase() }, el('span', { text: a.t }), ...(selo ? [el('span', { class: 'tag', text: selo })] : [])));
    }
  }
  tg.addEventListener('click', () => indice(!idx.classList.contains('open')));
  idx.addEventListener('click', (e) => { if ((/** @type {HTMLElement} */ (e.target)).closest('a')) indice(false); });
  $('busca').addEventListener('input', (e) => {
    const q = (/** @type {HTMLInputElement} */ (e.target)).value.trim().toLowerCase();
    if (q) indice(true);
    for (const a of idx.querySelectorAll('a')) a.classList.toggle('hide', !!q && (a.getAttribute('data-q') || '').indexOf(q) < 0);
    for (const h of idx.querySelectorAll('h4')) {
      let n = h.nextElementSibling;
      let vis = false;
      while (n && n.tagName === 'A') { if (!n.classList.contains('hide')) vis = true; n = n.nextElementSibling; }
      /** @type {HTMLElement} */ (h).hidden = !vis;
    }
  });
}

/** Faixa de acesso do artigo, conforme quem lê. @param {import('./artigos.js').Artigo} a @returns {HTMLElement} */
function acesso(a) {
  const destino = DESTINO[/** @type {keyof typeof DESTINO} */ (a.id)] || '/conjuntos';
  if (!quem) return el('div', { class: 'acesso' }, el('span', { class: 'txt', text: 'Para usar, entre no painel com o seu usuário.' }), el('a', { class: 'btn pri', href: destino, text: 'Entrar e abrir' }));
  if (a.f && quem.features && quem.features[a.f] === false) {
    const nome = NOMES[/** @type {keyof typeof NOMES} */ (a.f)];
    return el('div', { class: 'acesso bloq', role: 'status' },
      el('span', { class: 'txt' }, el('b', { text: 'Este recurso não está liberado para a sua conta.' }), ' Contate o administrador para liberar o recurso ', el('b', { text: nome }), '.'));
  }
  return el('div', { class: 'acesso' }, el('span', { class: 'txt' }, 'Você está conectado como ', el('b', { class: 'nome', text: quem.nome }), '.'), el('a', { class: 'btn pri', href: destino, text: 'Abrir no painel' }));
}

/** O quadro da animação (botões, palco, barra e legenda). @returns {HTMLElement} */
function quadroDemo() {
  return el('div', { class: 'demo', id: 'demo' },
    el('div', { class: 'demo-h' }, el('b', { text: 'Veja como fazer' }),
      el('div', { class: 'ctl' }, el('button', { type: 'button', 'data-c': 'play', text: 'Pausar' }), el('button', { type: 'button', 'data-c': 'again', text: 'Repetir' }))),
    el('div', { class: 'stage', id: 'stage' }), el('div', { class: 'bar' }, el('i', { id: 'barra' })), el('div', { class: 'cap', id: 'cap', 'aria-live': 'polite' }));
}

/** Preenche cada <div data-abas="nome"> com um grupo de telas em abas (dados em ABAS, artigos.js). @param {HTMLElement} raiz */
function montarAbas(raiz) {
  for (const host of raiz.querySelectorAll('[data-abas]')) {
    const cfg = ABAS[/** @type {keyof typeof ABAS} */ (host.getAttribute('data-abas'))];
    if (!cfg) continue;
    const botoes = cfg.itens.map((it, i) => el('button', { type: 'button', role: 'tab', 'aria-selected': i === 0 ? 'true' : 'false', text: it.t }));
    const img = /** @type {HTMLImageElement} */ (el('img', { alt: '' }));
    const url = el('span');
    const leg = el('p', { class: 'abas-leg' });
    const janela = el('div', { class: 'janela' }, ...(cfg.janela ? [el('div', { class: 'janela-bar' }, el('i'), el('i'), el('i'), url)] : []), img);
    /** @param {number} i */
    const ir = (i) => {
      const it = /** @type {any} */ (cfg.itens[i]);
      img.src = `${IMG}${it.img}.png`;
      img.alt = it.alt || it.t;
      url.textContent = `${location.host}${it.url || ''}`;
      janela.classList.toggle('rolavel', !!it.rola);
      leg.textContent = it.leg || '';
      botoes.forEach((b, k) => b.setAttribute('aria-selected', k === i ? 'true' : 'false'));
    };
    botoes.forEach((b, i) => b.addEventListener('click', () => ir(i)));
    host.className = 'abas';
    host.replaceChildren(el('div', { class: 'abas-tabs', role: 'tablist', 'aria-label': cfg.rotulo }, ...botoes), janela, leg);
    ir(0);
  }
}

/** Amplia um print (clique, Esc ou o botão fecham). @param {string} src @param {string} alt */
function ampliar(src, alt) {
  const fundo = el('div', { class: 'zoom', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Imagem ampliada' }, el('img', { src, alt }));
  const fechar = el('button', { type: 'button', class: 'zoom-x', text: 'Fechar' });
  /** @param {KeyboardEvent} e */
  const tecla = (e) => { if (e.key === 'Escape') sair(); };
  const sair = () => { fundo.remove(); fechar.remove(); document.removeEventListener('keydown', tecla); };
  fundo.addEventListener('click', sair);
  fechar.addEventListener('click', sair);
  document.addEventListener('keydown', tecla);
  document.body.append(fundo, fechar);
  fechar.focus();
}

/** @param {string} id */
function abrir(id) {
  const a = TODOS.find((x) => x.id === id) || TODOS.find((x) => x.id === 'entrar') || TODOS[0];
  if (player) player.parar();
  player = null;
  indice(false);
  $('idxAtual').textContent = `Índice · ${a.t}`;
  for (const l of idx.querySelectorAll('a')) {
    if (l.getAttribute('data-id') === a.id) l.setAttribute('aria-current', 'page'); else l.removeAttribute('aria-current');
  }
  const rel = (REL[a.id] || []).map((r) => TODOS.find((y) => y.id === r)).filter((x) => !!x);
  art.replaceChildren(
    el('div', { class: 'crumb' }, el('a', { href: '#', text: 'Ajuda' }), ` › ${a.sec}`),
    el('h1', { text: a.t }),
    el('p', { class: 'lead', text: a.lead }),
    acesso(a),
    ...(a.demo ? [quadroDemo()] : []),
    ...(TELAS[a.id] ? [fragmento(TELAS[a.id])] : []),
    CORPO[a.id] ? fragmento(CORPO[a.id]) : el('p', { class: 'esq', text: 'Este artigo ainda será escrito.' }),
    ...(rel.length ? [el('h2', { text: 'Veja também' }), el('div', { class: 'rel' }, ...rel.map((x) => el('a', { href: `#${x && x.id}`, text: x ? x.t : '' })))] : []),
    el('div', { class: 'meta' }, el('span', { text: `Seção: ${a.sec}` }), el('span', { text: `Atualizado em ${ATUALIZADO}` })),
  );
  montarAbas(art);
  document.title = `${a.t} · Ajuda do LiveStats`;
  if (a.demo && DEMOS[a.demo]) player = DEMOS[a.demo]();
  window.scrollTo({ top: 0 });
}

async function lerSessao() {
  try {
    const res = await fetch('/api/admin/session', { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } });
    if (!res.ok) return;
    const d = await res.json();
    const u = d && d.user;
    if (!u) return;
    quem = { nome: String(u.display_name || u.username || d.username || ''), features: u.features && typeof u.features === 'object' ? u.features : null };
    $('entrar').textContent = 'Abrir o painel';
  } catch {
    quem = null;
  }
}

art.addEventListener('click', (e) => {
  const im = (/** @type {HTMLElement} */ (e.target)).closest('.janela img');
  if (im) ampliar(/** @type {HTMLImageElement} */ (im).src, /** @type {HTMLImageElement} */ (im).alt);
});
montarIndice();
window.addEventListener('hashchange', () => abrir(location.hash.slice(1)));
lerSessao().then(() => abrir(location.hash.slice(1) || 'entrar'));
