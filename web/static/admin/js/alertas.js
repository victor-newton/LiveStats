// @ts-check
// Tela "Alertas por Telegram" do conjunto (D62, fase 3; D66): liga conversas (privadas ou grupos) a ESTE conjunto por um código
// (cada conjunto tem o seu; as ligações se somam na conversa), mostra o nome do bot, os comandos, as regras de aviso do conjunto
// e uma prévia das mensagens.
// Dados: GET /api/telegram (só o bot: configurado? @username), POST /api/telegram/{conjunto}/codigo|teste,
// DELETE /api/telegram/{conjunto}/links/{id}, GET|PUT /api/monitor/{conjunto}/alertas (GET traz também as conversas ligadas a este
// conjunto e o último teste; D64: só escolhe QUAIS níveis avisam; os limites de Atenção e de Ruim ficam na tela Monitor).
// O token do bot NUNCA chega ao painel (fica só no worker-monitor). Texto do servidor entra só por textContent (CSP estrita).

import { api, errorText } from './api.js';
import { byId, showMessage, clearMessage } from './dom.js';
import { h } from './h.js';
import { crumbs } from './nav.js';
import { write, sessionLost, isPasswordRequired, passwordRequired } from './net.js';
import { state, setById } from './store.js';
import { hhmm, nowSec, PLATFORM_NAME } from './util.js';
import { armedButton } from './ui.js';
import { DEFAULT_LIMITS, fmtBitrate } from './monitor-util.js';

const POLL_MS = 3000;
const BOT_TEXT = {
  desligado: 'O bot de alertas ainda não foi configurado neste servidor. Quem cuida do servidor precisa criar o bot e instalar o token (passo a passo no guia de manutenção). Enquanto isso, os alertas ficam desligados.',
  erro: 'O bot de alertas está com problema: o Telegram recusou o token ou o servidor está sem internet. Avise quem cuida do servidor.',
  indisponivel: 'O monitor de sinal não está respondendo agora, então o bot de alertas também não. Tente de novo em instantes.',
};

const AVISO_CODIGO = 'Cada conjunto tem o seu código. Envie um /start CÓDIGO para cada conjunto que quiser receber na conversa: eles se somam. Uma conversa só recebe os conjuntos ligados a ela.';

/** @type {Record<string, any>} */
const R = {};
/** Incrementa ao trocar de conjunto ou sair da sessão: respostas atrasadas são descartadas. */
let gen = 0;
/** @type {number | null} */
let timer = null;
/** @type {any} resposta de GET /api/telegram (só o bot) */
let tg = null;
/** @type {{setId: number, data: any} | null} resposta de GET /api/monitor/{id}/alertas */
let cfg = null;
/** @type {{codigo: string, expira_em: number, link: string | null, conversas: number} | null} código gerado nesta tela */
let code = null;
let loadedSet = /** @type {number | null} */ (null);
let problem = '';
let formDirty = false;
let linkKey = '';
let botKey = '';
let busy = false;
/** @type {number | null} instante (nowSec) do último teste pedido nesta tela */
let testAsked = null;

/** @type {(route: import('./store.js').Route) => void} */
let navigateTo = () => {};

/** @param {(route: import('./store.js').Route) => void} fn */
export function setNavigator(fn) {
  navigateTo = fn;
}

/** @param {HTMLElement} node @param {string} text */
function setTxt(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

/** @param {import('./api.js').ApiResponse} r @returns {boolean} true = a sessão acabou (já tratado) */
function lost(r) {
  if (r.status === 401) { sessionLost(); return true; }
  if (isPasswordRequired(r)) { passwordRequired(); return true; }
  return false;
}

/** Interruptor acessível (mesmo visual do chat). @param {string} label @param {boolean} on @param {() => void} onChange */
function sw(label, on, onChange) {
  const b = /** @type {HTMLButtonElement} */ (h('button', { type: 'button', class: 'chat-switch', role: 'switch', 'aria-checked': String(on), 'aria-label': label }));
  b.addEventListener('click', () => {
    b.setAttribute('aria-checked', String(b.getAttribute('aria-checked') !== 'true'));
    formDirty = true;
    onChange();
  });
  return b;
}

/** @param {string} id @param {string} label @param {number} min @param {number} max @param {string} value */
function numberField(id, label, min, max, value) {
  const input = /** @type {HTMLInputElement} */ (h('input', {
    type: 'text', id, inputmode: 'numeric', autocomplete: 'off', class: 'num tg-num', 'aria-label': label, value,
  }));
  input.dataset.min = String(min);
  input.dataset.max = String(max);
  input.addEventListener('input', () => { formDirty = true; input.removeAttribute('aria-invalid'); refreshPreview(); });
  return input;
}

/** Linha de regra: título, ajuda, campo opcional e interruptor opcional. */
function rule(/** @type {string} */ title, /** @type {string} */ help, /** @type {HTMLElement | null} */ control, /** @type {string} */ unit, /** @type {HTMLElement | null} */ toggle) {
  return h('div', { class: 'tg-rule' },
    h('div', { class: 'tg-rule-t' }, h('span', { text: title }), h('small', { text: help })),
    h('div', { class: 'tg-rule-c' }, ...(control ? [control, h('span', { class: 'tg-unit', text: unit })] : []), ...(toggle ? [toggle] : [])));
}

/** Monta a estrutura fixa da tela (uma vez). */
export function initAlertas() {
  const scr = byId('scr-alertas');
  R.crumbs = h('div', { class: 'crumbs-box', id: 'tgCrumbs' });
  R.state = h('p', { class: 'loading', id: 'tgState', role: 'status', text: 'Carregando…' });
  R.bot = h('section', { class: 'card glow-card acc-amber', id: 'tgBot', 'aria-labelledby': 'tgBotT' });
  R.link = h('section', { class: 'card glow-card acc-indigo', id: 'tgLink', 'aria-labelledby': 'tgLinkT' });
  R.form = h('div', { class: 'tg-form', id: 'tgForm' });
  R.preview = h('details', { class: 'card glow-card acc-amber rec', id: 'tgPreview', open: true });
  R.msg = h('p', { class: 'msg', id: 'tgSaveMsg', role: 'status', hidden: true });
  scr.replaceChildren(
    h('div', { class: 'head' },
      h('div', null, R.crumbs, h('h1', { text: 'Alertas por Telegram' }),
        h('p', { text: 'O bot do LiveStats avisa quando o sinal de uma live piora e quando volta ao normal, e responde ao comando /status a qualquer hora. Você liga conversas (privadas ou grupos) a ESTE conjunto com um código: cada conjunto tem o seu.' }))),
    R.state,
    h('div', { class: 'mon-two', id: 'tgBody', hidden: true },
      h('div', { class: 'tg-col' }, R.bot, R.link, R.form),
      h('div', { class: 'tg-col' }, R.preview)));
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.route.screen === 'alertas' && state.user) void load(false);
  });
}

/** Descarta tudo (sessão encerrada). */
export function resetAlertas() {
  gen += 1;
  if (timer !== null) clearTimeout(timer);
  timer = null;
  tg = null;
  cfg = null;
  code = null;
  loadedSet = null;
  problem = '';
  formDirty = false;
  linkKey = '';
  botKey = '';
  busy = false;
  testAsked = null;
  if (R.form) {
    R.form.replaceChildren();
    R.bot.replaceChildren();
    R.link.replaceChildren();
    R.preview.replaceChildren();
    R.crumbs.replaceChildren();
    clearMessage(R.msg);
    byId('tgBody').hidden = true;
    R.state.hidden = false;
    setTxt(R.state, 'Carregando…');
  }
}

/** A passada de 10 s do painel não busca nada: esta tela tem o próprio carregamento. @returns {Promise<any[]>} */
export async function fetchExtra() {
  return [];
}

/** @param {boolean} first */
export function render(first) {
  const set = setById(state.route.setId);
  if (!set) return;
  if (loadedSet !== set.id) {
    gen += 1;
    cfg = null;
    code = null;
    formDirty = false;
    linkKey = '';
    botKey = '';
    testAsked = null;
    R.form.replaceChildren();
    clearMessage(R.msg);
    loadedSet = set.id;
    first = true;
  }
  renderCrumbs(set);
  if (first) void load(true);
}

let crumbKey = '';
/** @param {any} set */
function renderCrumbs(set) {
  const uid = state.route.userId ?? null;
  const key = JSON.stringify([set.id, set.name, uid]);
  if (key === crumbKey) return;
  crumbKey = key;
  /** @type {(string | {text: string, go: () => void})[]} */
  const items = uid === null
    ? [{ text: 'Início', go: () => navigateTo({ screen: 'visao', setId: null, focus: null }) }]
    : [{ text: 'Mestre', go: () => navigateTo({ screen: 'mestre', setId: null, focus: null, seg: 'usuarios' }) }];
  items.push({ text: String(set.name), go: () => navigateTo({ screen: 'conjunto', setId: set.id, focus: null, userId: uid }) });
  items.push({ text: 'Monitor de sinal', go: () => navigateTo({ screen: 'monitor', setId: set.id, focus: null, userId: uid }) });
  items.push('Alertas por Telegram');
  R.crumbs.replaceChildren(crumbs(items));
}

// ------------------------------------------------------------------------------------------ carga
/** @param {boolean} _first true na abertura (as regras do conjunto só montam o formulário uma vez; as conversas ligadas e o teste se atualizam a cada passada) */
async function load(_first) {
  const id = state.route.setId;
  if (id === null || busy) return;
  busy = true;
  const my = gen;
  try {
    const [t, c] = await Promise.all([
      api('GET', '/api/telegram'),
      api('GET', `/api/monitor/${id}/alertas`),
    ]);
    if (my !== gen) return;
    if (lost(t) || (c && lost(c))) return;
    if (!t.ok || (c && !c.ok)) {
      problem = errorText(c && !c.ok ? c : t, 'Não foi possível carregar os alertas.');
    } else {
      problem = '';
      tg = t.data;
      if (c) cfg = { setId: id, data: c.data };
    }
  } catch {
    if (my !== gen) return;
    problem = 'Sem conexão com o servidor. Tentando de novo…';
  } finally {
    busy = false;
  }
  draw();
  schedule();
}

function schedule() {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  const waiting = code !== null && code.expira_em > nowSec() && tg && conversas().length <= code.conversas;
  const pendingTest = cfg && cfg.data.teste && cfg.data.teste.estado === 'pendente';
  if (!(waiting || pendingTest || problem)) return;
  const my = gen;
  timer = window.setTimeout(() => {
    if (my !== gen || state.route.screen !== 'alertas' || !state.user) return;
    void load(false);
  }, problem ? 8000 : POLL_MS);
}

/** Conversas (privadas e grupos) ligadas a ESTE conjunto. @returns {any[]} */
function conversas() {
  return cfg && Array.isArray(cfg.data.conversas) ? cfg.data.conversas : [];
}

/** Nome do bot para o texto da tela (o @username vem da API; sem ele, um nome genérico). */
function botName() {
  return tg && tg.bot && tg.bot.usuario ? `@${tg.bot.usuario}` : 'o bot do LiveStats';
}

// ------------------------------------------------------------------------------------------ desenho
function draw() {
  const body = byId('tgBody');
  if (!tg || !cfg || cfg.setId !== state.route.setId) {
    body.hidden = true;
    R.state.hidden = false;
    R.state.className = problem ? 'msg err' : 'loading';
    setTxt(R.state, problem || 'Carregando…');
    return;
  }
  R.state.hidden = !problem;
  if (problem) { R.state.className = 'msg err'; setTxt(R.state, problem); }
  body.hidden = false;
  drawBot();
  drawLink();
  if (!R.form.firstChild) buildForm();
  refreshPreview();
}

/** Bloco do topo: o NOME do bot (o mesmo para todos os conjuntos), o botão para abri-lo e o aviso de que cada conjunto tem o seu código. */
function drawBot() {
  const bot = tg.bot;
  const key = JSON.stringify([bot.usuario, bot.configurado]);
  if (key === botKey) return;
  botKey = key;
  const nome = botName();
  R.bot.replaceChildren(
    h('div', { class: 'card-title' }, h('span', { id: 'tgBotT' }, 'O bot do LiveStats')),
    h('div', { class: 'tg-botline' },
      h('b', { class: 'tg-botname', id: 'tgBotName', text: nome }),
      ...(bot.usuario ? [h('a', { class: 'btn', id: 'tgBotOpen', href: `https://t.me/${encodeURIComponent(bot.usuario)}`, target: '_blank', rel: 'noopener noreferrer', text: `Abrir ${nome}` })] : [])),
    h('p', { class: 'hint', id: 'tgBotHint', text: bot.usuario
      ? `É um bot só, do servidor: você não precisa criar nenhum. Procure por ${nome} no Telegram ou use o botão acima.`
      : 'É um bot só, do servidor: você não precisa criar nenhum. Procure o bot do LiveStats no Telegram.' }),
    h('p', { class: 'mon-alert tg-warn', id: 'tgWarn', role: 'note', text: AVISO_CODIGO }));
}

/** Cartão "Ligar este conjunto": o código DESTE conjunto, como usar em conversa privada e em grupo, as conversas ligadas e o teste. */
function drawLink() {
  const bot = tg.bot;
  const lista = conversas();
  const teste = cfg ? cfg.data.teste : null;
  const expirado = code !== null && code.expira_em <= nowSec() && lista.length <= code.conversas;
  const key = JSON.stringify([bot, lista, teste, code, expirado, testAsked]);
  if (key === linkKey) return;
  linkKey = key;
  const nome = botName();
  const nomeConjunto = cfg ? String(cfg.data.conjunto.nome) : '';

  /** @type {HTMLElement[]} */
  const kids = [h('div', { class: 'card-title' }, h('span', { id: 'tgLinkT' }, 'Ligar este conjunto'))];
  if (!bot.configurado) {
    kids.push(h('p', { class: 'mon-alert err', id: 'tgBotOff', role: 'status', text: BOT_TEXT[/** @type {keyof typeof BOT_TEXT} */ (bot.estado)] || BOT_TEXT.desligado }));
  }
  const ligado = lista.length > 0;
  const step = (/** @type {number} */ n, /** @type {string} */ title, /** @type {boolean} */ done, /** @type {HTMLElement[]} */ content) => h('div', { class: 'tg-step' },
    h('span', { class: `tg-n${done ? ' ok' : ''}`, 'aria-hidden': 'true', text: done ? '✓' : String(n) }),
    h('div', { class: 'tg-sb' },
      h('div', { class: 'tg-sh' }, h('b', { text: title }), h('span', { class: `tg-chip ${done ? 'tg-done' : 'tg-todo'}`, text: done ? 'pronto' : 'pendente' })),
      ...content));

  // passo 1: gerar o código DESTE conjunto e ligar a conversa
  const gen1 = /** @type {HTMLButtonElement} */ (h('button', { type: 'button', class: 'btn btn-primary', id: 'tgGen', text: code ? 'Gerar outro código' : 'Gerar código' }));
  gen1.disabled = !bot.configurado;
  gen1.addEventListener('click', () => void newCode());
  const valido = code !== null && !expirado;
  const cod = valido && code ? code.codigo : 'CÓDIGO';
  /** @type {HTMLElement[]} */
  const s1 = [h('p', { class: 'hint', id: 'tgCodeHint', text: `Gere o código do conjunto ${nomeConjunto}. Ele vale 10 minutos e liga só este conjunto.` })];
  if (code && valido) {
    s1.push(h('div', { class: 'tg-code' }, h('code', { id: 'tgCode', text: code.codigo }), h('span', { class: 'tg-chip', id: 'tgExpira', text: `vale até ${hhmm(code.expira_em)}` })));
    if (code.link) {
      s1.push(h('a', { class: 'btn', id: 'tgOpen', href: code.link, target: '_blank', rel: 'noopener noreferrer', text: 'Abrir no Telegram' }));
    }
  }
  if (expirado) s1.push(h('p', { class: 'mon-alert', id: 'tgExpired', role: 'status', text: 'O código venceu (vale 10 minutos). Gere outro.' }));
  s1.push(h('div', { class: 'tg-actions' }, gen1));
  s1.push(h('div', { class: 'tg-how', id: 'tgHowPrivate' },
    h('b', { text: 'Em conversa privada' }),
    h('ol', null,
      h('li', { text: `Abra ${nome} no Telegram.` }),
      h('li', null, 'Envie: ', h('code', { id: 'tgCmdPrivate', text: `/start ${cod}` })))));
  s1.push(h('div', { class: 'tg-how', id: 'tgHowGroup' },
    h('b', { text: 'Em grupo' }),
    h('ol', null,
      h('li', { text: 'Abra o grupo e toque em adicionar membro.' }),
      h('li', { text: `Procure por ${nome} e adicione.` }),
      h('li', null, 'Envie no grupo: ', h('code', { id: 'tgCmdGroup', text: `/start@${bot.usuario || 'NOME_DO_BOT'} ${cod}` })))));

  // passo 2: conversas ligadas A ESTE conjunto
  /** @type {HTMLElement[]} */
  const s2 = [h('p', { class: 'hint', id: 'tgChatsT', text: 'Conversas ligadas a este conjunto' })];
  if (!ligado) {
    s2.push(h('p', { class: 'hint', id: 'tgNoChat', text: valido
      ? 'Aguardando o bot receber o código… Esta página confere sozinha.'
      : 'Nenhuma conversa ligada a este conjunto ainda. Para avisar um grupo, adicione o bot ao grupo e envie o código nele.' }));
  } else {
    const ul = h('ul', { class: 'tg-chats', id: 'tgChats' });
    for (const c of lista) {
      const off = /** @type {HTMLButtonElement} */ (h('button', { type: 'button', class: 'btn tg-sm', text: 'Desligar deste conjunto', 'aria-label': `Desligar a conversa ${c.nome} deste conjunto` }));
      armedButton(off, 'Confirmar?', () => void unlink(c.id));
      ul.appendChild(h('li', null,
        h('span', { class: 'tg-chat-n', text: c.nome || 'Conversa' }),
        h('span', { class: 'tg-chip', text: c.tipo === 'grupo' ? 'grupo' : 'conversa privada' }), off));
    }
    s2.push(ul);
    s2.push(h('p', { class: 'hint', text: 'Desligar aqui só tira a conversa deste conjunto: os outros conjuntos ligados a ela continuam.' }));
  }

  // passo 3: teste
  const send = /** @type {HTMLButtonElement} */ (h('button', { type: 'button', class: 'btn', id: 'tgTest', text: 'Enviar mensagem de teste' }));
  send.disabled = !ligado || !bot.configurado;
  send.addEventListener('click', () => void sendTest());
  const done3 = !!teste && teste.estado === 'enviado' && teste.em >= (testAsked ?? 0) - 1;
  /** @type {HTMLElement[]} */
  const s3 = [h('div', { class: 'tg-actions' }, send)];
  if (teste && (testAsked !== null || teste.estado !== 'enviado')) {
    const t = teste.estado === 'enviado' ? `Teste enviado às ${hhmm(teste.em)}. Confira o Telegram.`
      : teste.estado === 'pendente' ? 'Enviando o teste…'
        : 'O Telegram recusou a mensagem de teste. Se o bot foi removido da conversa, ligue de novo.';
    s3.push(h('p', { class: teste.estado === 'erro' ? 'msg err' : 'hint', id: 'tgTestState', role: 'status', text: t }));
  }
  kids.push(step(1, 'Gerar o código e ligar a conversa', ligado, s1), step(2, 'Confirmar a conversa', ligado, s2), step(3, 'Mandar um teste', done3, s3));
  kids.push(h('p', { class: 'msg err', id: 'tgLinkMsg', role: 'status', hidden: true }));
  R.link.replaceChildren(...kids);
}

async function newCode() {
  const msg = byId('tgLinkMsg');
  const btn = /** @type {HTMLButtonElement} */ (byId('tgGen'));
  btn.disabled = true;
  try {
    const id = state.route.setId;
    if (id === null) return;
    const resp = await write('POST', `/api/telegram/${id}/codigo`, {}, msg);
    if (!resp) return;
    code = { codigo: String(resp.data.codigo), expira_em: Number(resp.data.expira_em), link: typeof resp.data.link === 'string' ? resp.data.link : null, conversas: conversas().length };
    linkKey = '';
    draw();
    schedule();
  } finally {
    btn.disabled = false;
  }
}

/** @param {number} id */
async function unlink(id) {
  const setId = state.route.setId;
  if (setId === null) return;
  const resp = await write('DELETE', `/api/telegram/${setId}/links/${id}`, undefined, byId('tgLinkMsg'));
  if (!resp) return;
  linkKey = '';
  await load(false);
}

async function sendTest() {
  const btn = /** @type {HTMLButtonElement} */ (byId('tgTest'));
  btn.disabled = true;
  try {
    const setId = state.route.setId;
    if (setId === null) return;
    const resp = await write('POST', `/api/telegram/${setId}/teste`, {}, byId('tgLinkMsg'));
    if (!resp) return;
    testAsked = nowSec();
    linkKey = '';
    await load(false);
  } finally {
    btn.disabled = false;
  }
}

// ------------------------------------------------------------------------------------------ regras
/** @type {{ativo: HTMLElement, warn: HTMLElement, bad: HTMLElement, sem: HTMLElement, rec: HTMLElement, conf: HTMLInputElement, rep: HTMLInputElement, lives: Map<number, HTMLElement>} | null} */
let F = null;

/** Bolinha colorida do nível (a cor nunca é a única pista: o texto do nível vem junto). @param {'warn' | 'bad' | 'sem'} kind */
function dot(kind) {
  return h('i', { class: `tg-dot tg-dot-${kind}`, 'aria-hidden': 'true' });
}

/** Linha de regra com bolinha de nível no título. */
function levelRule(/** @type {'warn' | 'bad' | 'sem'} */ kind, /** @type {string} */ title, /** @type {string} */ help, /** @type {HTMLElement} */ toggle) {
  return h('div', { class: 'tg-rule' },
    h('div', { class: 'tg-rule-t' }, h('span', null, dot(kind), title), h('small', { text: help })),
    h('div', { class: 'tg-rule-c' }, toggle));
}

function buildForm() {
  const d = cfg.data;
  const r = d.regras;
  F = {
    ativo: sw('Alertas ligados neste conjunto', r.ativo, refreshPreview),
    warn: sw('Avisar quando ficar em Atenção', r.avisar_atencao, refreshPreview),
    bad: sw('Avisar quando ficar Ruim', r.avisar_ruim, refreshPreview),
    sem: sw('Avisar quando ficar Sem sinal', r.avisar_sem_sinal, refreshPreview),
    rec: sw('Avisar quando voltar ao normal', r.avisar_recuperacao, refreshPreview),
    conf: numberField('tgConfirm', 'Segundos para esperar antes de avisar', 0, 300, String(r.confirmar_s)),
    rep: numberField('tgRepeat', 'Minutos sem repetir o aviso', 0, 120, String(r.repetir_min)),
    lives: new Map(),
  };
  const goMonitor = h('button', { type: 'button', class: 'crumb-link', id: 'tgGoMonitor', text: 'Monitor de sinal › Limiares do conjunto' });
  goMonitor.addEventListener('click', () => {
    const id = state.route.setId;
    if (id !== null) navigateTo({ screen: 'monitor', setId: id, focus: null, userId: state.route.userId ?? null });
  });
  const rules = h('section', { class: 'card glow-card acc-emerald', id: 'tgRules', 'aria-labelledby': 'tgRulesT' },
    h('div', { class: 'card-title' }, h('span', { id: 'tgRulesT' }, 'Quando avisar')),
    h('p', { class: 'tg-note', id: 'tgLimNote' }, 'Os limites de Atenção e de Ruim são ajustados na tela ', goMonitor, '. Aqui você escolhe só o que vira aviso.'),
    rule('Alertas ligados neste conjunto', 'Desligado: o bot não envia nenhum aviso deste conjunto (o /status continua funcionando).', null, '', F.ativo),
    levelRule('warn', 'Avisar quando ficar em Atenção', 'Mais avisos. Bom para acompanhar de perto.', F.warn),
    levelRule('bad', 'Avisar quando ficar Ruim', 'Bitrate muito baixo ou latência muito alta.', F.bad),
    levelRule('sem', 'Avisar quando ficar Sem sinal', 'A transmissão parou de enviar vídeo.', F.sem),
    rule('Avisar quando voltar ao normal', 'Uma mensagem curta com quanto tempo o problema durou.', null, '', F.rec),
    rule('Esperar antes de avisar', 'O problema precisa durar esse tempo. Evita aviso por oscilação curta.', F.conf, 's', null),
    rule('Não repetir o mesmo aviso por', 'Enquanto o problema continuar ou voltar e cair de novo.', F.rep, 'min', null));

  const liveRows = d.lives.map((/** @type {any} */ l) => {
    const t = sw(`Avisar sobre ${l.nome}`, l.avisar, refreshPreview);
    F.lives.set(l.live_id, t);
    return h('div', { class: 'tg-rule' },
      h('div', { class: 'tg-rule-t' }, h('span', { class: 'tg-live', text: `${PLATFORM_NAME[/** @type {keyof typeof PLATFORM_NAME} */ (l.plataforma)] || l.plataforma} · ${l.nome}` })),
      h('div', { class: 'tg-rule-c' }, t));
  });
  const lives = h('section', { class: 'card glow-card acc-indigo', id: 'tgLives', 'aria-labelledby': 'tgLivesT' },
    h('div', { class: 'card-title' }, h('span', { id: 'tgLivesT' }, 'Avisar sobre estas lives')),
    ...(liveRows.length ? liveRows : [h('p', { class: 'empty', text: 'Este conjunto ainda não tem lives.' })]));

  const save = /** @type {HTMLButtonElement} */ (h('button', { type: 'button', class: 'btn btn-primary', id: 'tgSave', text: 'Salvar alertas' }));
  save.addEventListener('click', () => void saveRules(save));
  // referência que raramente se usa: recolhida (um toque abre), para a tela mostrar primeiro o que se configura
  const cmds = h('details', { class: 'card rec', id: 'tgCmds' },
    h('summary', { class: 'card-title' }, h('span', { id: 'tgCmdsT' }, 'Comandos do bot'), h('span', { class: 'hint', text: 'toque para ver' })),
    h('dl', { class: 'tg-cmds' },
      h('dt', null, h('code', { text: '/start CÓDIGO' })), h('dd', { text: 'Liga um conjunto a esta conversa. Cada conjunto tem o seu código: envie um para cada conjunto, eles se somam. Em grupo: /start@NOME_DO_BOT CÓDIGO.' }),
      h('dt', null, h('code', { text: '/status' })), h('dd', { text: 'Mostra como estão as lives dos conjuntos ligados a esta conversa: estado, bitrate, latência e FPS. Só responde em conversas ligadas e só com os conjuntos ligados a elas.' }),
      h('dt', null, h('code', { text: '/conjuntos' })), h('dd', { text: 'Lista os conjuntos ligados a esta conversa.' }),
      h('dt', null, h('code', { text: '/parar' })), h('dd', { text: 'Sem nada depois, só mostra a lista numerada. Para desligar: /parar 2, /parar 1 3, /parar NOME-DO-CONJUNTO ou /parar todos.' })));
  R.form.replaceChildren(cmds, rules, lives, h('div', { class: 'tg-actions' }, save), R.msg);
}

/** Lê e valida um campo numérico; devolve null (e marca o campo) se estiver fora do intervalo. @param {HTMLInputElement} input @param {string} label @param {string[]} bad */
function readNum(input, label, bad) {
  const t = input.value.trim();
  const n = Number(t);
  const min = Number(input.dataset.min);
  const max = Number(input.dataset.max);
  if (!/^\d+$/.test(t) || n < min || n > max) {
    input.setAttribute('aria-invalid', 'true');
    bad.push(`${label}: de ${min} a ${max}`);
    return null;
  }
  input.removeAttribute('aria-invalid');
  return n;
}

/** @param {HTMLButtonElement} save */
async function saveRules(save) {
  const id = state.route.setId;
  if (id === null || !F || !cfg) return;
  const bad = /** @type {string[]} */ ([]);
  const conf = readNum(F.conf, 'Esperar antes de avisar', bad);
  const rep = readNum(F.rep, 'Repetição', bad);
  R.msg.className = 'msg err';
  if (bad.length) {
    showMessage(R.msg, `Confira os valores (números inteiros). ${bad.join('; ')}.`);
    return;
  }
  const on = (/** @type {HTMLElement} */ b) => b.getAttribute('aria-checked') === 'true';
  save.disabled = true;
  try {
    const mudas = [...F.lives].filter(([, b]) => !on(b)).map(([i]) => i);
    const resp = await write('PUT', `/api/monitor/${id}/alertas`, {
      ativo: on(F.ativo), avisar_atencao: on(F.warn), avisar_ruim: on(F.bad), avisar_sem_sinal: on(F.sem), avisar_recuperacao: on(F.rec),
      confirmar_s: conf, repetir_min: rep, lives_mudas: mudas,
    }, R.msg);
    if (!resp) return;
    cfg.data = { ...cfg.data, ...resp.data, limiares: cfg.data.limiares };
    formDirty = false;
    R.msg.className = 'msg ok';
    showMessage(R.msg, on(F.ativo) ? 'Alertas salvos. Valem a partir das próximas medições.' : 'Alertas salvos (desligados neste conjunto).');
  } finally {
    save.disabled = false;
  }
}

// ------------------------------------------------------------------------------------------ prévia
const FMT = (/** @type {number} */ n) => String(n).replace('.', ',');

function refreshPreview() {
  if (!cfg) return;
  const on = (/** @type {HTMLElement | undefined} */ b) => !F || !b || b.getAttribute('aria-checked') === 'true';
  const first = cfg.data.lives[0];
  const plat = first ? (PLATFORM_NAME[/** @type {keyof typeof PLATFORM_NAME} */ (first.plataforma)] || first.plataforma) : 'Twitch';
  const nome = first ? first.nome : 'canal_exemplo';
  const set = String(cfg.data.conjunto.nome);
  const lim = cfg.data.limiares || { ...DEFAULT_LIMITS };
  const hh = hhmm(nowSec());
  const head = (/** @type {string} */ icon, /** @type {string} */ titulo, /** @type {string} */ motivo) =>
    `${icon} ${titulo} — ${plat} · ${nome}\nConjunto: ${set}\n${motivo}\nDesde ${hhmm(nowSec(), true)}`;
  const bubbles = [];
  if (on(F?.warn)) bubbles.push(['out', head('🟡', 'Atenção', `latência de ${FMT(lim.latency_s + 2)} s`)]);
  if (on(F?.bad)) bubbles.push(['out', head('🔴', 'Sinal ruim', `bitrate em ${FMT(Math.max(1, lim.bitrate_pct - 15))}% da mediana recente`)]);
  if (on(F?.sem)) bubbles.push(['out', head('⚫', 'Sem sinal', `sem segmento novo há ${FMT(lim.no_signal_s + 1)} s`)]);
  if (on(F?.rec)) bubbles.push(['out', `🟢 ${plat} · ${nome}: sinal normal de novo\nFicou 3 min com o sinal ruim.`]);
  bubbles.push(['in', '/status']);
  bubbles.push(['out', `${set} · 1 de ${Math.max(1, cfg.data.lives.length)} lives no ar\n🟢 ${plat} · ${nome} — ${fmtBitrate(5200)} · 3,1 s · 60 fps\nAtualizado às ${hh}`]);
  bubbles.push(['in', '/conjuntos']);
  bubbles.push(['out', `Conjuntos ligados a esta conversa:\n1. ${set}\n2. Outro conjunto`]);
  bubbles.push(['in', '/parar']);
  bubbles.push(['out', `Conjuntos ligados a esta conversa:\n1. ${set}\n2. Outro conjunto\n\nPara desligar, escolha:\n/parar 2: pelo número da lista (vários: /parar 1 3 ou /parar 1,3)\n/parar NOME-DO-CONJUNTO: pelo nome\n/parar todos: desliga todos`]);
  const regras = cfg.data.regras;
  const niveis = [['Atenção', F?.warn, regras.avisar_atencao], ['Ruim', F?.bad, regras.avisar_ruim], ['Sem sinal', F?.sem, regras.avisar_sem_sinal]]
    .filter(([, b, v]) => (b ? on(/** @type {HTMLElement} */ (b)) : v)).map(([n]) => n);
  const esperar = F ? Number(F.conf.value) || 0 : regras.confirmar_s;
  R.preview.replaceChildren(
    h('summary', { class: 'card-title' }, h('span', { id: 'tgPrevT' }, 'Como chega no Telegram'), h('span', { class: 'hint', text: 'pré-visualização' })),
    h('div', { class: 'tg-chat', id: 'tgBubbles' }, ...bubbles.map(([kind, text]) => h('div', { class: `tg-bubble ${kind === 'in' ? 'me' : ''}` },
      ...(kind === 'in' ? [] : [h('b', { text: 'LiveStats' })]), h('div', { class: 'tg-txt', text }), h('time', { text: hh })))),
    h('p', { class: 'hint', id: 'tgPrevNote', text: `Avisa: ${niveis.length ? niveis.join(', ') : 'nenhum nível'}. Espera ${esperar} s antes de avisar.` }),
    h('p', { class: 'hint', text: 'Exemplos com dados de mentira. As mensagens de verdade usam o nome da sua live e os números medidos, e só falam dos conjuntos ligados à conversa.' }));
}
