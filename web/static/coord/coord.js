// @ts-check
// D70: tela da coordenação (/coordenacao#<código>). Quem tem o link muda SÓ a meta de likes (e, se o dono liberou, cores e
// fonte) dos overlays de um conjunto. A prévia usa o MESMO carrossel e a mesma aparência do overlay (/overlay/*.js), com os
// likes ao vivo (leitura a cada 3 s). Mudanças ficam em rascunho na prévia até "Aplicar no ar"; depois, "Desfazer" por 10 s.
// O código fica no fragmento da URL (nunca vai ao servidor nem aos logs) e segue no cabeçalho X-Coord-Token.
// Nada vindo do servidor vira HTML: só textContent, valores de campo e CSSOM.

import { criarCarrossel } from '/overlay/carousel.js';
import { aplicarAparencia } from '/overlay/aparencia.js';

const INTERVALO_MS = 3000;
const DESFAZER_MS = 10000;
const COR = /^#[0-9A-Fa-f]{6}$/;
const META_MAX = 1_000_000_000;
const CORES_BARRA = [['#FF0033', 'Vermelho'], ['#FFC400', 'Amarelo'], ['#53FC18', 'Verde'], ['#22D3EE', 'Ciano'], ['#A970FF', 'Roxo'], ['#FFFFFF', 'Branco']];
const CORES_TEXTO = [['#FFFFFF', 'Branco'], ['#FFE066', 'Amarelo'], ['#111111', 'Preto']];
const CAMPOS = /** @type {const} */ (['goal', 'color', 'text_color', 'font']);

const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
const token = decodeURIComponent(location.hash.slice(1)).trim();

/** @typedef {{goal: number | null, color: string, text_color: string, font: string}} Look */
/** @typedef {{chave: string, alvo: 'set' | number, nome: string, metrica: 'likes' | 'views'}} Opcao */

/** @type {any} */
let dados = null;
/** @type {Opcao[]} */
let opcoes = [];
let atual = 'set-likes';
/** Rascunho por alvo ('set' ou id da live): só os campos que a pessoa mudou. @type {Map<string, Partial<Look>>} */
const rascunhos = new Map();
/** Histórico curto de likes do alvo atual, para o ritmo por minuto. @type {{t: number, v: number}[]} */
let amostras = [];
let parado = false;
let toastTimer = 0;

const carrossel = criarCarrossel($('contagem'));

/** @param {number} n */
const milhar = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

/** @param {string} raw @returns {number | null | string} */
function lerMeta(raw) {
  const t = raw.trim().replace(/[.\s]/g, '');
  if (t === '') return null;
  const n = Number(t);
  if (!/^\d+$/.test(t) || n < 1 || n > META_MAX) return 'A meta deve ser um número inteiro de 1 a 1.000.000.000 (ou fique em branco para não ter meta).';
  return n;
}

/** @param {number} likes */
function proximaRedonda(likes) {
  const n = Math.max(0, likes || 0);
  const passo = n < 10_000 ? 1000 : n < 100_000 ? 5000 : 10_000;
  return (Math.floor(n / passo) + 1) * passo;
}

/** @param {string} method @param {any} [body] */
async function chamar(method, body) {
  const res = await fetch('/api/coord', {
    method,
    cache: 'no-store',
    credentials: 'omit',
    headers: body === undefined ? { 'X-Coord-Token': token } : { 'X-Coord-Token': token, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try { json = await res.json(); } catch { /* corpo vazio */ }
  return { status: res.status, ok: res.ok, json };
}

function invalido() {
  parado = true;
  $('carregando').hidden = true;
  $('painel').hidden = true;
  $('invalido').hidden = false;
  $('seloAoVivo').hidden = true;
  $('app').setAttribute('aria-busy', 'false');
}

/** @param {'set' | number} alvo @returns {Look | null} */
function noAr(alvo) {
  if (!dados) return null;
  const o = alvo === 'set' ? dados.set : dados.lives.find((/** @type {any} */ l) => l.id === alvo);
  return o ? { goal: o.goal ?? null, color: o.color, text_color: o.text_color, font: o.font } : null;
}

/** @param {'set' | number} alvo */
function likesDe(alvo) {
  if (!dados) return null;
  if (alvo === 'set') return typeof dados.set.likes_total === 'number' ? dados.set.likes_total : null;
  const l = dados.lives.find((/** @type {any} */ x) => x.id === alvo);
  return l && typeof l.likes === 'number' ? l.likes : null;
}

function opcaoAtual() {
  return opcoes.find((o) => o.chave === atual) || opcoes[0];
}

/** @param {'set' | number} alvo @returns {Look | null} */
function efetivo(alvo) {
  const base = noAr(alvo);
  if (!base) return null;
  return { ...base, ...(rascunhos.get(String(alvo)) || {}) };
}

/** Campos do rascunho que de fato diferem do que está no ar. @param {'set' | number} alvo */
function mudancas(alvo) {
  const base = noAr(alvo);
  const r = rascunhos.get(String(alvo)) || {};
  /** @type {Record<string, any>} */
  const out = {};
  if (!base) return out;
  for (const k of CAMPOS) if (k in r && r[k] !== base[k]) out[k] = r[k];
  return out;
}

/** @param {'set' | number} alvo @param {Partial<Look>} parcial */
function mudar(alvo, parcial) {
  rascunhos.set(String(alvo), { ...(rascunhos.get(String(alvo)) || {}), ...parcial });
  aviso('');
  desenhar();
}

function montarOpcoes() {
  const novas = /** @type {Opcao[]} */ ([
    { chave: 'set-likes', alvo: 'set', nome: 'Likes do conjunto', metrica: 'likes' },
    ...dados.lives.map((/** @type {any} */ l) => ({ chave: `live-${l.id}`, alvo: l.id, nome: `Likes · ${l.label}`, metrica: 'likes' })),
    { chave: 'set-views', alvo: 'set', nome: 'Espectadores do conjunto', metrica: 'views' },
  ]);
  const chave = novas.map((o) => `${o.chave}:${o.nome}`).join('|');
  if (chave === opcoes.map((o) => `${o.chave}:${o.nome}`).join('|')) return;
  opcoes = novas;
  if (!opcoes.some((o) => o.chave === atual)) atual = 'set-likes';
  const box = $('qual');
  box.replaceChildren(...opcoes.map((o) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.chave = o.chave;
    b.textContent = o.nome;
    b.title = o.nome;
    b.addEventListener('click', () => { atual = o.chave; amostras = []; aviso(''); desenhar(); });
    return b;
  }));
}

function montarCores() {
  /** @param {HTMLElement} box @param {string[][]} lista @param {'color' | 'text_color'} campo @param {string} rotulo */
  const grupo = (box, lista, campo, rotulo) => {
    const botoes = lista.map(([cor, nome]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.cor = cor;
      b.setAttribute('aria-label', nome);
      b.title = nome;
      b.style.background = cor;
      b.addEventListener('click', () => mudar(opcaoAtual().alvo, { [campo]: cor }));
      return b;
    });
    const livre = document.createElement('input');
    livre.type = 'color';
    livre.id = `livre-${campo}`;
    livre.setAttribute('aria-label', `${rotulo}: outra cor`);
    livre.addEventListener('input', () => mudar(opcaoAtual().alvo, { [campo]: livre.value.toUpperCase() }));
    box.replaceChildren(...botoes, livre);
  };
  grupo($('coresBarra'), CORES_BARRA, 'color', 'Cor da barra');
  grupo($('coresTexto'), CORES_TEXTO, 'text_color', 'Cor do número');
}

function desenhar() {
  if (!dados) return;
  const o = opcaoAtual();
  const look = efetivo(o.alvo);
  if (!look) return;
  const p = dados.perms;
  document.querySelectorAll('#qual button').forEach((b) => b.setAttribute('aria-pressed', String(/** @type {HTMLElement} */ (b).dataset.chave === o.chave)));

  // prévia (mesma regra do overlay: likes/meta com barra; espectadores só o número)
  const contagem = $('contagem');
  aplicarAparencia(contagem, look);
  const likes = likesDe(o.alvo);
  let texto = '—';
  const barra = $('barra');
  if (o.metrica === 'likes') {
    const v = likes ?? 0;
    texto = look.goal ? `${milhar(v)}/${milhar(look.goal)}` : milhar(v);
    barra.hidden = !look.goal;
    $('bloco').style.setProperty('--cor-barra', COR.test(look.color) ? look.color : '#FF0033');
    $('barra-preenchimento').style.width = look.goal ? `${Math.min(100, (v / look.goal) * 100).toFixed(2)}%` : '0%';
  } else {
    texto = milhar(dados.set.viewers_total || 0);
    barra.hidden = true;
  }
  contagem.setAttribute('aria-label', texto);
  carrossel.mostrar(texto);

  // números ao vivo
  $('agLikes').textContent = likes === null ? '—' : milhar(likes);
  $('agFaltam').textContent = !look.goal || likes === null ? '—' : likes >= look.goal ? 'batida' : milhar(look.goal - likes);
  const ritmo = ritmoPorMin();
  $('agRitmo').textContent = ritmo === null ? '—' : `${ritmo >= 0 ? '+' : ''}${milhar(Math.round(ritmo))}/min`;

  // controles conforme o overlay e o que o link permite
  const views = o.metrica === 'views';
  $('grpMeta').hidden = views;
  $('notaViews').hidden = !views || !(p.colors || p.font);
  $('grpBarra').hidden = !p.colors || views;
  $('grpTexto').hidden = !p.colors;
  $('grpFonte').hidden = !p.font;
  const inMeta = /** @type {HTMLInputElement} */ ($('inMeta'));
  if (document.activeElement !== inMeta) inMeta.value = look.goal ? milhar(look.goal) : '';
  for (const [box, campo] of /** @type {const} */ ([['coresBarra', 'color'], ['coresTexto', 'text_color']])) {
    $(box).querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(/** @type {HTMLElement} */ (b).dataset.cor === look[campo])));
    const livre = /** @type {HTMLInputElement} */ ($(`livre-${campo}`));
    if (livre && document.activeElement !== livre) livre.value = look[campo].toLowerCase();
  }
  const sel = /** @type {HTMLSelectElement} */ ($('inFonte'));
  if (p.font && sel.options.length !== dados.fonts.length) {
    sel.replaceChildren(...dados.fonts.map((/** @type {string} */ f) => { const op = document.createElement('option'); op.value = f; op.textContent = f; return op; }));
  }
  if (p.font) sel.value = look.font;

  // rascunho x no ar
  const pend = Object.keys(mudancas(o.alvo)).length > 0;
  const est = $('estado');
  est.textContent = pend ? 'Rascunho · ainda não está no ar' : 'No ar';
  est.className = pend ? 'rasc' : 'ar';
  $('st').textContent = pend ? 'Você mudou a prévia. O ar continua igual até aplicar.' : 'Tudo igual ao que está no ar.';
  /** @type {HTMLButtonElement} */ ($('btnAplicar')).disabled = !pend;
  /** @type {HTMLButtonElement} */ ($('btnDescartar')).disabled = !pend;
}

function ritmoPorMin() {
  if (amostras.length < 2) return null;
  const a = amostras[0];
  const b = amostras[amostras.length - 1];
  const dt = (b.t - a.t) / 60000;
  return dt < 0.25 ? null : (b.v - a.v) / dt;
}

/** @param {string} texto @param {boolean} [info] */
function aviso(texto, info = false) {
  const m = $('msg');
  m.textContent = texto;
  m.className = info ? 'msg info' : 'msg';
  m.hidden = !texto;
}

/** @param {string} texto @param {(() => void) | null} [desfazer] */
function toast(texto, desfazer = null) {
  const t = $('toast');
  const span = document.createElement('span');
  span.textContent = texto;
  t.replaceChildren(span);
  if (desfazer) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = 'Desfazer';
    b.addEventListener('click', () => { t.hidden = true; desfazer(); });
    t.appendChild(b);
  }
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { t.hidden = true; }, DESFAZER_MS);
}

/** @param {any} novo */
function receber(novo) {
  const antes = dados;
  dados = novo;
  // outra pessoa (ou o painel) mudou o que estava no ar enquanto havia rascunho: avisa e mostra o valor novo
  if (antes) {
    for (const [chave, r] of rascunhos) {
      const alvo = chave === 'set' ? 'set' : Number(chave);
      const a = antes && (alvo === 'set' ? antes.set : antes.lives.find((/** @type {any} */ l) => l.id === alvo));
      const b = noAr(alvo);
      if (!a || !b) { rascunhos.delete(chave); continue; }
      for (const k of CAMPOS) {
        if (k in r && a[k] !== b[k]) aviso(`O valor no ar mudou (outra pessoa ou o painel). A prévia mostra o seu rascunho; confira antes de aplicar.`, true);
      }
    }
  }
  $('nomeConjunto').textContent = dados.set.name;
  document.title = `${dados.set.name} · Coordenação`;
  montarOpcoes();
  const v = likesDe(opcaoAtual().alvo);
  if (v !== null) {
    amostras.push({ t: Date.now(), v });
    while (amostras.length > 1 && Date.now() - amostras[0].t > 120000) amostras.shift();
  }
  const aoVivo = dados.lives.some((/** @type {any} */ l) => l.status === 'ao_vivo') || dados.set.viewers_total > 0;
  $('seloAoVivo').hidden = false;
  $('seloAoVivo').classList.toggle('off', !aoVivo);
  $('seloTxt').textContent = aoVivo ? 'ao vivo' : 'sem live agora';
  $('validade').textContent = dados.expires_at
    ? `Este link vale até ${new Date(dados.expires_at * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}.`
    : 'Este link vale até o dono cancelar.';
  $('carregando').hidden = true;
  $('painel').hidden = false;
  $('app').setAttribute('aria-busy', 'false');
  desenhar();
}

async function ler() {
  if (parado) return;
  try {
    const r = await chamar('GET');
    if (r.status === 404) return invalido();
    if (r.ok && r.json) receber(r.json);
  } catch { /* rede: tenta de novo no próximo ciclo */ }
}

/** @param {'set' | number} alvo @param {Record<string, any>} campos @returns {Promise<boolean>} */
async function enviar(alvo, campos) {
  const r = await chamar('PUT', { target: alvo, ...campos });
  if (r.status === 404) { invalido(); return false; }
  if (!r.ok) {
    const det = r.json && typeof r.json.detail === 'string' ? r.json.detail : r.status === 429 ? 'Muitas mudanças em pouco tempo: espere um minuto.' : `Não foi possível aplicar (HTTP ${r.status}).`;
    aviso(det);
    return false;
  }
  if (r.json) receber(r.json);
  return true;
}

async function aplicar() {
  const o = opcaoAtual();
  const campos = mudancas(o.alvo);
  if (!Object.keys(campos).length) return;
  const g = lerMeta(/** @type {HTMLInputElement} */ ($('inMeta')).value);
  if (typeof g === 'string' && !$('grpMeta').hidden) { aviso(g); return; } // o campo ainda tem um valor inválido digitado
  const antes = noAr(o.alvo);
  /** @type {HTMLButtonElement} */ ($('btnAplicar')).disabled = true;
  const ok = await enviar(o.alvo, campos);
  if (!ok) { desenhar(); return; }
  rascunhos.delete(String(o.alvo));
  desenhar();
  const voltar = /** @type {Record<string, any>} */ ({});
  if (antes) for (const k of Object.keys(campos)) voltar[k] = antes[/** @type {keyof Look} */ (k)];
  toast('Aplicado no ar. O OBS pega em até 5 s.', () => { void enviar(o.alvo, voltar).then((b) => b && toast('Mudança desfeita.')); });
}

function ligar() {
  const inMeta = /** @type {HTMLInputElement} */ ($('inMeta'));
  inMeta.addEventListener('input', () => {
    const g = lerMeta(inMeta.value);
    if (typeof g === 'string') { aviso(g); return; }
    mudar(opcaoAtual().alvo, { goal: g });
  });
  inMeta.addEventListener('blur', () => desenhar());
  $('grpMeta').addEventListener('click', (ev) => {
    const b = /** @type {HTMLElement} */ (ev.target).closest('button');
    if (!b) return;
    const o = opcaoAtual();
    const cur = efetivo(o.alvo)?.goal ?? 0;
    let novo = /** @type {number | null} */ (cur);
    if (b.dataset.passo) novo = Math.max(1000, cur + Number(b.dataset.passo));
    else if (b.dataset.soma) novo = cur + Number(b.dataset.soma);
    else if ('prox' in b.dataset) novo = proximaRedonda(likesDe(o.alvo) ?? 0);
    else if ('sem' in b.dataset) novo = null;
    if (novo !== null && novo > META_MAX) novo = META_MAX;
    mudar(o.alvo, { goal: novo });
  });
  $('inFonte').addEventListener('change', () => mudar(opcaoAtual().alvo, { font: /** @type {HTMLSelectElement} */ ($('inFonte')).value }));
  $('btnDescartar').addEventListener('click', () => { rascunhos.delete(String(opcaoAtual().alvo)); aviso(''); desenhar(); });
  $('form').addEventListener('submit', (ev) => { ev.preventDefault(); void aplicar(); });
  $('btnFundo').addEventListener('click', () => {
    const p = $('palco');
    p.classList.toggle('cena');
    $('btnFundo').textContent = p.classList.contains('cena') ? 'Fundo: cena' : 'Fundo: xadrez';
  });
  window.addEventListener('beforeunload', (ev) => {
    if ([...rascunhos.keys()].some((k) => Object.keys(mudancas(k === 'set' ? 'set' : Number(k))).length)) ev.preventDefault();
  });
}

// Colar outro link na mesma aba: recomeça do zero (rascunhos e estado do link anterior não valem para o novo).
window.addEventListener('hashchange', () => location.reload());

if (!token || token.length > 64) {
  invalido();
} else {
  montarCores();
  ligar();
  void ler();
  setInterval(() => void ler(), INTERVALO_MS);
}
