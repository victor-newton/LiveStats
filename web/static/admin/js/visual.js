// @ts-check
// Visual dos overlays (D72): o botão "Visual" ao lado do Copiar abre UM editor, igual em todo lugar (aba Links do conjunto,
// linha da live, Contador): prévia grande, o modelo, a fonte, a cor de destaque, a cor do texto e, nos likes, o nome da meta.
// Salvar grava no servidor e o overlay muda sozinho no OBS; o link não muda. Fonte e cores valem para todos os modelos,
// inclusive o Padrão. Também aqui: o cartão de overlay com miniatura e o cartão de JSON ("Dados para artes próprias").
// As miniaturas usam o MESMO modelos.js/.css do overlay (mesmo desenho do OBS). Dados do servidor só por textContent/CSSOM.

import { h, icon, setStyle } from './h.js';
import { linkItem, colorField } from './ui.js';
import { fontDropdown, setFontValue, fontStack } from './fonts.js';
import { clearMessage } from './dom.js';
import { safeColor } from './util.js';

// O modelos.js/.css do overlay vêm de /overlay/, que tem o limite de pedidos dos overlays públicos: NUNCA na abertura do
// painel (um 429 ali travava tudo). São carregados só quando um cartão de overlay ou o editor aparece; se falhar, tenta de novo.
const CSS_MODELOS = '/overlay/modelos.css';
const JS_MODELOS = '/overlay/modelos.js';
const TENTATIVAS = 3;
const TENTAR_DE_NOVO_MS = 4000;
let tentativa = 0;
/** @type {Promise<any> | null} */
let carregando = null;
/** @type {any} */
let M = null;

/** O modelos.css (uma vez só); se falhar (429/queda), tenta de novo sozinho, mesmo que o modelos.js já tenha chegado. */
function carregarCss(vez = 1) {
  if (document.querySelector('link[data-modelos]')) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = CSS_MODELOS;
  link.dataset.modelos = '1';
  link.addEventListener('error', () => {
    link.remove();
    if (vez < TENTATIVAS) window.setTimeout(() => carregarCss(vez + 1), TENTAR_DE_NOVO_MS);
  });
  document.head.append(link);
}

/** @returns {Promise<any>} o módulo modelos.js (uma vez só) */
export function carregarModelos() {
  carregarCss();
  if (M) return Promise.resolve(M);
  if (!carregando) {
    // o navegador guarda a FALHA de um módulo por endereço: cada nova tentativa usa um endereço próprio
    const url = tentativa === 0 ? JS_MODELOS : `${JS_MODELOS}${JS_MODELOS.includes('?') ? '&' : '?'}r=${tentativa}`;
    tentativa += 1;
    carregando = import(url).then((mod) => {
      M = mod;
      return mod;
    }, (erro) => {
      carregando = null;
      throw erro;
    });
  }
  return carregando;
}

/**
 * Chama `fn` quando o modelos.js chegar; se falhar, tenta de novo algumas vezes enquanto `vivo()` for verdade.
 * @param {() => boolean} vivo @param {() => void} fn @param {() => void} [falhou]
 */
function quandoCarregar(vivo, fn, falhou) {
  if (M) { fn(); return; }
  carregarModelos().then(() => { if (vivo()) fn(); }, () => {
    if (tentativa >= TENTATIVAS) { if (falhou) falhou(); return; }
    window.setTimeout(() => { if (vivo()) quandoCarregar(vivo, fn, falhou); }, TENTAR_DE_NOVO_MS);
  });
}

/** @typedef {'likes' | 'views' | 'subs'} Metrica */
/** @typedef {{model: string, font: string, color: string, text_color: string, goal_name: string}} Visual */
/** @typedef {{valor: number | null, meta?: number | null, plataformas?: Array<{platform: string, viewers: number}>}} Valores */

/** Rótulo de cada overlay (título do editor). */
const ROTULO = { likes: 'likes / meta', views: 'espectadores', subs: 'contador de inscritos' };
/** Números de exemplo quando ainda não há leitura. */
const EXEMPLO = {
  likes: { valor: 28330, meta: 50000 },
  views: { valor: 48250, plataformas: [{ platform: 'youtube', viewers: 30100 }, { platform: 'twitch', viewers: 12400 }, { platform: 'kick', viewers: 5750 }] },
  subs: { valor: 128441 },
};

/** Nome do modelo para mostrar (antes do modelos.js chegar, o id). @param {string} id */
export function nomeModelo(id) {
  if (id === 'padrao') return 'Padrão';
  return M && M.NOMES[id] ? M.NOMES[id][0] : id;
}

/** @param {number} n */
const milhar = (n) => String(Math.max(0, Math.floor(n))).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

/**
 * Valores para desenhar: os reais quando existem, senão os de exemplo.
 * @param {Metrica} metrica @param {Valores | null | undefined} v
 */
function valoresOu(metrica, v) {
  if (!v || typeof v.valor !== 'number') return EXEMPLO[metrica];
  if (metrica === 'views' && (!v.plataformas || v.plataformas.length === 0)) return { ...v, plataformas: [{ platform: 'youtube', viewers: v.valor }] };
  return v;
}

/**
 * O Padrão (réplica do live.css/contador.css: número com sombra e, nos likes, a barra fina da meta), na fonte e cores dadas.
 * @param {Metrica} metrica @param {Visual} vis @param {any} val
 */
function padrao(metrica, vis, val) {
  const n = typeof val.valor === 'number' ? val.valor : 0;
  const meta = metrica === 'likes' && typeof val.meta === 'number' && val.meta > 0 ? val.meta : null;
  const num = h('span', { class: 'vp-num', text: meta === null ? milhar(n) : `${milhar(n)}/${milhar(meta)}` });
  const caixa = h('div', { class: 'vp-padrao' }, num);
  if (meta !== null) {
    const fill = h('b');
    setStyle(fill, { width: `${Math.min(100, (n / meta) * 100).toFixed(1)}%` });
    caixa.append(h('i', { class: 'vp-bar' }, fill));
  }
  setStyle(caixa, { '--vp-font': fontStack(vis.font), '--vp-text': safeColor(vis.text_color, '#FFFFFF'), '--vp-bar': safeColor(vis.color, '#FF0033') });
  return caixa;
}

/**
 * Desenha o overlay (Padrão ou modelo) dentro de `escala`.
 * @param {HTMLElement} escala @param {Metrica} metrica @param {Visual} vis @param {Valores | null | undefined} valores
 */
function desenharOverlay(escala, metrica, vis, valores) {
  const val = valoresOu(metrica, valores);
  if (vis.model === 'padrao' || !M || !M.MODELOS[metrica].includes(vis.model)) {
    escala.replaceChildren(padrao(metrica, vis, val));
    return;
  }
  const m = M.criarModelo(escala, metrica, {
    modelo: vis.model, fonte: vis.font, cor: safeColor(vis.color, '#FF0033').toUpperCase(),
    texto: safeColor(vis.text_color, '#FFFFFF').toUpperCase(), nome: metrica === 'likes' ? vis.goal_name : '',
    semAnimacao: true, // prévia/miniatura: o número já aparece no valor final
  });
  m.mostrar(val);
}

/** Encolhe o conteúdo de cada `.vp-escala` dentro de `raiz` até caber no palco. @param {ParentNode} raiz @param {number} max */
function caber(raiz, max) {
  for (const escala of raiz.querySelectorAll('.vp-escala')) {
    const palco = /** @type {HTMLElement} */ (escala.parentElement);
    const conteudo = /** @type {HTMLElement | null} */ (escala.firstElementChild);
    if (!palco || !conteudo || !conteudo.offsetWidth) continue;
    const k = Math.min(max, (palco.clientWidth - 16) / conteudo.offsetWidth, (palco.clientHeight - 12) / conteudo.offsetHeight);
    /** @type {HTMLElement} */ (escala).style.setProperty('--k', String(Math.max(0.05, Math.round(k * 1000) / 1000)));
  }
}

/**
 * Palco com o overlay desenhado e encolhido para caber. `classe`: vp-mini (cartão), vp-sw (botão de modelo), vp-palco (prévia).
 * @param {string} classe @param {Metrica} metrica @param {Visual} vis @param {Valores | null | undefined} valores @param {number} max
 */
function palco(classe, metrica, vis, valores, max) {
  const escala = h('div', { class: 'vp-escala' });
  const caixa = h('div', { class: classe, 'aria-hidden': 'true' }, escala);
  const desenhar = () => {
    desenharOverlay(escala, metrica, vis, valores);
    requestAnimationFrame(() => caber(caixa, max));
  };
  if (M || vis.model === 'padrao') desenhar();
  if (!M && vis.model !== 'padrao') quandoCarregar(() => caixa.isConnected, desenhar);
  else if (!M) carregarModelos().catch(() => {}); // o Padrão já está na tela; adianta o módulo para os outros cartões
  return caixa;
}

// ------------------------------------------------------------------ cartões

/**
 * Cartão de um overlay: título, nome do modelo, miniatura, endereço, Visual e Copiar.
 * @param {{titulo: string, url: string, metrica: Metrica, visual: Visual, valores?: Valores | null, comIcone?: boolean, onVisual: () => void}} o
 * @returns {HTMLElement}
 */
export function cartaoOverlay(o) {
  const chip = h('span', { class: 'vp-chip', text: nomeModelo(o.visual.model) });
  if (!M) quandoCarregar(() => chip.isConnected, () => { chip.textContent = nomeModelo(o.visual.model); });
  const link = linkItem(o.titulo, o.url, 'vp-link', o.comIcone === true);
  const botao = botaoVisual(o.titulo, o.onVisual);
  link.insertBefore(botao, link.lastElementChild);
  if (link.lastElementChild) link.lastElementChild.classList.add('btn-primary'); // Copiar: a ação mais usada, com o peso de botão cheio
  return h('div', { class: 'vp-card', 'data-overlay': o.metrica },
    h('div', { class: 'vp-card-h' }, h('b', { text: o.titulo }), chip),
    palco('vp-mini', o.metrica, o.visual, o.valores, 0.5),
    link);
}

/**
 * Botão "Visual" (abre o editor). Com `rotulo`/`icone` vira outro botão honesto (ex.: "Abrir no Chat", que leva a outra aba).
 * @param {string} titulo @param {() => void} acao @param {{rotulo?: string, icone?: string}} [opcoes]
 * @returns {HTMLElement}
 */
export function botaoVisual(titulo, acao, opcoes = {}) {
  const rotulo = opcoes.rotulo || 'Visual';
  const b = h('button', { type: 'button', class: 'btn vp-btn', 'aria-label': opcoes.rotulo ? `${rotulo}: ${titulo}` : `Visual de ${titulo}` },
    icon(opcoes.icone || 'paint', 15), h('span', { text: rotulo }));
  b.addEventListener('click', acao);
  return b;
}

/**
 * Cartão de JSON: o que vem dentro (campos legíveis), o endereço com Copiar e "Ver exemplo" (o JSON formatado).
 * @param {{titulo: string, descricao: string, url: string, campos: Array<[string, string]>, exemplo: Record<string, unknown>}} o
 * @returns {HTMLElement}
 */
export function cartaoJson(o) {
  const ex = h('pre', { class: 'vp-ex', hidden: true });
  const ver = h('button', { type: 'button', class: 'btn vp-ver', 'aria-expanded': 'false', text: 'Ver exemplo' });
  ver.addEventListener('click', () => {
    const abrir = ex.hidden;
    if (abrir) ex.replaceChildren(...jsonColorido(o.exemplo));
    ex.hidden = !abrir;
    ver.setAttribute('aria-expanded', String(abrir));
    ver.textContent = abrir ? 'Esconder exemplo' : 'Ver exemplo';
  });
  const link = linkItem(o.titulo, o.url, 'vp-link');
  link.insertBefore(ver, link.lastElementChild);
  return h('div', { class: 'vp-json' },
    h('div', { class: 'vp-json-h' }, h('b', { text: o.titulo }), h('span', { class: 'hint', text: o.descricao })),
    h('div', { class: 'vp-campos' }, ...o.campos.map(([k, v]) => h('span', { class: 'vp-campo' }, h('code', { text: k }), h('b', { text: v })))),
    link, ex);
}

/** O JSON com chaves, números e textos em cores (nós de texto, nada de HTML). @param {Record<string, unknown>} obj */
function jsonColorido(obj) {
  /** @type {Node[]} */
  const nos = [document.createTextNode('{\n')];
  const pares = Object.entries(obj);
  pares.forEach(([k, v], i) => {
    nos.push(document.createTextNode('  '), h('span', { class: 'jk', text: `"${k}"` }), document.createTextNode(': '));
    if (typeof v === 'number') nos.push(h('span', { class: 'jn', text: String(v) }));
    else if (v === null) nos.push(h('span', { class: 'jn', text: 'null' }));
    else nos.push(h('span', { class: 'js', text: JSON.stringify(v) }));
    nos.push(document.createTextNode(i < pares.length - 1 ? ',\n' : '\n'));
  });
  nos.push(document.createTextNode('}'));
  return nos;
}

// ------------------------------------------------------------------ editor

/** @type {HTMLDialogElement | null} */
let aberto = null;

/**
 * Abre o editor de visual de um overlay.
 * @param {{metrica: Metrica, onde: string, atual: Visual, valores?: Valores | null, outro?: string,
 *   salvar: (v: Visual, erro: HTMLElement) => Promise<boolean>}} o
 *   `outro`: o overlay que divide a mesma fonte e cores (ex.: "o de espectadores desta live"); `salvar` grava e diz se deu certo.
 */
export function abrirVisual(o) {
  if (aberto) aberto.close();
  const v = { ...o.atual, model: o.atual.model || 'padrao' };
  const titulo = h('h3', { id: 'vpTitulo', text: `Visual do overlay de ${ROTULO[o.metrica]}` });
  const fechar = h('button', { type: 'button', class: 'btn btn-ghost btn-icon', 'aria-label': 'Fechar', text: '✕' });
  const previa = h('div', { class: 'vp-previa' });
  const grade = h('div', { class: 'vp-modelos', role: 'radiogroup', 'aria-label': 'Modelo' });
  const erro = h('p', { class: 'msg err', role: 'alert', hidden: true });

  const fonte = fontDropdown('vpFonte');
  setFontValue(fonte, v.font);
  const cor = colorField('Cor de destaque', safeColor(v.color, '#FF0033'), (x) => { v.color = x; redesenhar(); });
  const texto = colorField('Cor do texto', safeColor(v.text_color, '#FFFFFF'), (x) => { v.text_color = x; redesenhar(); });
  fonte.addEventListener('change', () => { v.font = fonte.value; redesenhar(); });
  /** @type {HTMLInputElement | null} */
  let nome = null;
  if (o.metrica === 'likes') {
    nome = /** @type {HTMLInputElement} */ (h('input', { type: 'text', id: 'vpNome', maxlength: '40', autocomplete: 'off', placeholder: 'Ex.: Ar-condicionado novo', value: v.goal_name }));
    nome.addEventListener('input', () => { v.goal_name = /** @type {HTMLInputElement} */ (nome).value; redesenharPrevia(); });
  }
  const dica = `Fonte e cores valem para todos os modelos, inclusive o Padrão${o.outro ? `, e também para ${o.outro}` : ''}.`;

  // "Voltar ao padrão" fica junto dos controles que ele afeta (no fim do cartão, que ocupa a altura toda da coluna)
  const voltar = h('button', { type: 'button', class: 'btn btn-ghost vp-voltar', text: 'Voltar ao padrão' });
  const controles = h('div', { class: 'vp-ctl' },
    h('div', { class: 'field' }, h('label', { for: 'vpFonte', text: 'Fonte' }), fonte),
    h('div', { class: 'row2 colors' }, cor.root, texto.root),
    nome ? h('div', { class: 'field' }, h('label', { for: 'vpNome', text: 'Nome da meta (opcional)' }), nome) : null,
    h('p', { class: 'hint', text: dica }),
    erro,
    voltar);

  const cancelar = h('button', { type: 'button', class: 'btn', text: 'Cancelar' });
  const salvar = /** @type {HTMLButtonElement} */ (h('button', { type: 'submit', class: 'btn btn-primary', id: 'vpSalvar', text: 'Salvar' }));
  const form = h('form', { novalidate: true },
    h('div', { class: 'dlg-h' }, h('div', null, titulo, h('p', { class: 'hint', text: o.onde })), fechar),
    h('div', { class: 'dlg-b vp-corpo' },
      h('div', { class: 'vp-esq' }, previa, h('span', { class: 'field-label', text: 'Modelo' }), grade),
      controles),
    h('div', { class: 'dlg-f vp-pe' },
      h('span', { class: 'hint vp-nota', text: 'Ao salvar, o overlay muda no OBS sozinho. O link continua o mesmo.' }),
      cancelar, salvar));
  const dlg = /** @type {HTMLDialogElement} */ (h('dialog', { class: 'vp-dlg', id: 'dlgVisual', 'aria-labelledby': 'vpTitulo' }, form));

  function redesenharPrevia() {
    previa.replaceChildren(h('span', { class: 'vp-tag', text: 'Prévia' }), palco('vp-palco', o.metrica, { ...v }, o.valores, 1));
  }
  function redesenharGrade() {
    const ids = M ? ['padrao', ...M.MODELOS[o.metrica]] : ['padrao'];
    const tinhaFoco = grade.contains(document.activeElement); // refazer a grade não pode soltar o foco do teclado
    grade.replaceChildren(...ids.map((id) => {
      const b = h('button', { type: 'button', class: 'vp-mod', role: 'radio', 'aria-checked': String(id === v.model), 'data-modelo': id },
        palco('vp-sw', o.metrica, { ...v, model: id }, o.valores, 0.4), h('span', { text: nomeModelo(id) }));
      b.addEventListener('click', () => { v.model = id; redesenhar(); });
      return b;
    }));
    grade.dataset.n = String(ids.length);
    if (!M) grade.append(h('p', { class: 'hint', text: 'Carregando os modelos...' }));
    if (tinhaFoco) focarModelo(grade);
  }
  function redesenhar() {
    redesenharPrevia();
    redesenharGrade();
  }

  voltar.addEventListener('click', () => {
    v.model = 'padrao';
    v.font = 'Roboto';
    v.text_color = '#FFFFFF';
    setFontValue(fonte, v.font);
    texto.set(v.text_color);
    redesenhar();
  });
  for (const b of [fechar, cancelar]) b.addEventListener('click', () => dlg.close());
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    clearMessage(erro);
    const c = cor.get();
    const t = texto.get();
    if (!c || !t) {
      erro.textContent = 'Cor inválida: use o formato #RRGGBB.';
      erro.hidden = false;
      return;
    }
    salvar.disabled = true;
    const ok = await o.salvar({ ...v, color: c, text_color: t, font: fonte.value, goal_name: nome ? nome.value.trim() : v.goal_name }, erro);
    salvar.disabled = false;
    if (ok) dlg.close();
  });
  const quemAbriu = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  dlg.addEventListener('close', () => {
    dlg.remove();
    if (aberto === dlg) aberto = null;
    if (quemAbriu && quemAbriu.isConnected) quemAbriu.focus(); // devolve o foco ao botão Visual que abriu
  });

  document.body.append(dlg);
  aberto = dlg;
  redesenhar();
  quandoCarregar(() => dlg.isConnected, redesenhar, () => {
    grade.replaceChildren(h('p', { class: 'hint', text: 'Não deu para carregar os modelos agora. Feche e abra de novo em alguns segundos.' }));
  });
  dlg.showModal();
  focarModelo(grade);
}

/** Foca o modelo escolhido (o primeiro se nenhum). @param {HTMLElement} grade */
function focarModelo(grade) {
  const alvo = /** @type {HTMLElement | null} */ (grade.querySelector('.vp-mod[aria-checked="true"]') || grade.querySelector('.vp-mod'));
  if (alvo) alvo.focus();
}

/** Fecha o editor (troca de tela, sessão encerrada). */
export function fecharVisual() {
  if (aberto) aberto.close();
}
