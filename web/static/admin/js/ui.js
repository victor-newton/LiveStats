// @ts-check
// Peças de interface reutilizadas: avisos rápidos, Copiar, prévia do overlay, pílulas de estado e botão de duas
// etapas. O seletor de cor (colorpicker.js) e a área recolhível (collapse.js) moram em arquivos próprios e são
// reexportados aqui.

import { h, s, setStyle } from './h.js';
import { fontStack } from './fonts.js';
import {
  PLATFORM_CLASS, PLATFORM_LOGO, fmt, safeColor,
} from './util.js';

const COPIED_MS = 1500;

/** @type {number | null} */
let toastTimer = null;

/**
 * Aviso rápido no canto (texto puro).
 * @param {string} text
 */
export function toast(text) {
  const t = document.getElementById('toast');
  if (!t) return;
  t.textContent = text;
  t.hidden = false;
  if (toastTimer !== null) clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { t.hidden = true; }, 2600);
}

/**
 * Aviso com uma ação (ex.: "Live removida · Desfazer"). Fica `ms` milissegundos; tocar na ação some com o aviso e a executa.
 * @param {string} text @param {string} rotulo @param {() => void} acao @param {number} [ms]
 */
export function toastAcao(text, rotulo, acao, ms = 10000) {
  const t = document.getElementById('toast');
  if (!t) return;
  const b = h('button', { type: 'button', class: 'toast-acao', text: rotulo });
  b.addEventListener('click', () => {
    if (toastTimer !== null) clearTimeout(toastTimer);
    toastTimer = null;
    t.hidden = true;
    acao();
  });
  t.replaceChildren(h('span', { text }), b);
  t.hidden = false;
  if (toastTimer !== null) clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { t.hidden = true; }, ms);
}

/**
 * Copia um endereço e avisa. Sem a Clipboard API, diz onde copiar à mão.
 * @param {string} texto
 */
export async function copiarTexto(texto) {
  try {
    await navigator.clipboard.writeText(texto);
    toast('Link copiado');
  } catch (e) {
    toast('Não deu para copiar aqui. Use a aba Links do conjunto.');
  }
}

/** Descarta o aviso pendente (saída da sessão). */
export function clearToast() {
  if (toastTimer !== null) clearTimeout(toastTimer);
  toastTimer = null;
  const t = document.getElementById('toast');
  if (t) { t.textContent = ''; t.hidden = true; }
}

/**
 * Item de link: rótulo, endereço completo e botão Copiar.
 * Sem a Clipboard API, o endereço é selecionado para Ctrl+C.
 * @param {string} label
 * @param {string} url
 * @param {string} [cls] classe do contêiner
 * @param {boolean} [comIcone] acrescenta o interruptor "Icone" à esquerda do Copiar: ligado, o endereço
 *   mostrado e o copiado ganham `&icone=1` (estado só em memória, padrão desligado; D58)
 * @returns {HTMLElement}
 */
export function linkItem(label, url, cls = 'link-item', comIcone = false) {
  const code = h('code', { class: 'ep-url', title: url });
  // endereço longo: o começo corta com reticências e o final (onde ficam metrica/plataforma/icone) sempre aparece;
  // os dois trechos juntos continuam sendo o endereço completo (textContent, seleção e Copiar)
  const FIM = 24;
  const mostrar = (/** @type {string} */ u) => {
    code.title = u;
    if (u.length <= FIM + 8) { code.textContent = u; return; }
    code.replaceChildren(h('span', { class: 'ep-url-ini', text: u.slice(0, -FIM) }), h('span', { class: 'ep-url-fim', text: u.slice(-FIM) }));
  };
  mostrar(url);
  const atual = () => (sw !== null && sw.getAttribute('aria-checked') === 'true' ? `${url}&icone=1` : url);
  /** @type {HTMLElement | null} */
  let sw = null;
  /** @type {HTMLElement | null} */
  let grupoIcone = null;
  if (comIcone) {
    sw = h('button', { type: 'button', class: 'chat-switch', role: 'switch', 'aria-checked': 'false', 'aria-label': `\u00cdcone de ${label}` });
    const botao = sw;
    botao.addEventListener('click', () => {
      botao.setAttribute('aria-checked', String(botao.getAttribute('aria-checked') !== 'true'));
      mostrar(atual());
    });
    grupoIcone = h('span', { class: 'ep-icone' }, h('span', { class: 'ep-icone-rotulo', text: '\u00cdcone' }), botao);
  }
  const btn = h('button', { type: 'button', class: 'btn copy ep-copy', 'aria-label': `Copiar ${label}`, text: 'Copiar' });
  /** @type {number | null} */
  let timer = null;
  btn.addEventListener('click', async () => {
    let msg = 'Copiado';
    try {
      await navigator.clipboard.writeText(atual());
    } catch (e) {
      const sel = window.getSelection();
      if (sel) sel.selectAllChildren(code);
      msg = 'Selecionado (Ctrl+C)';
    }
    btn.textContent = msg;
    btn.classList.add('done');
    if (timer !== null) clearTimeout(timer);
    timer = window.setTimeout(() => { btn.textContent = 'Copiar'; btn.classList.remove('done'); }, COPIED_MS);
  });
  const texto = h('span', { class: 'link-text' }, h('b', { class: 'ep-label', text: label }), code);
  if (grupoIcone === null) return h('div', { class: `${cls} ep` }, texto, btn);
  return h('div', { class: `${cls} ep ep-com-icone` }, texto, grupoIcone, btn);
}

export { collapse } from './collapse.js';
export { colorField } from './colorpicker.js';

/** @type {Record<string, [string, string]>} */
const STATUS = {
  ao_vivo: ['live', 'ao vivo'],
  encerrada: ['off', 'encerrada'],
  agendada: ['off', 'agendada'],
  offline: ['off', 'offline'],
  erro: ['err', 'erro'],
};

/**
 * Pílula de estado (texto e classe vêm de uma lista fechada).
 * @param {string | null | undefined} status
 * @param {string} [textOverride]
 * @returns {HTMLElement}
 */
export function statusPill(status, textOverride) {
  const pill = h('span', { class: 'pill' }, h('span', { class: 'dot' }), h('span', { class: 'pill-text' }));
  setPill(pill, status, textOverride);
  return pill;
}

/**
 * @param {HTMLElement} pill
 * @param {string | null | undefined} status
 * @param {string} [textOverride]
 */
export function setPill(pill, status, textOverride) {
  const [cls, text] = (status && STATUS[status]) || ['off', 'aguardando'];
  pill.className = `pill ${cls}`;
  const t = /** @type {HTMLElement} */ (pill.querySelector('.pill-text'));
  t.textContent = textOverride || text;
}

/** @type {Record<string, string>} */
const LEVEL_CLASS = { ok: 'live', warn: 'warn', bad: 'err', off: 'off' };

/**
 * Pílula por nível de serviço (ok, warn, bad, off).
 * @param {'ok' | 'warn' | 'bad' | 'off'} level
 * @param {string} text
 * @returns {HTMLElement}
 */
export function levelPill(level, text) {
  return h('span', { class: `pill ${LEVEL_CLASS[level] || 'off'}` }, h('span', { class: 'dot' }), h('span', { class: 'pill-text', text }));
}

/**
 * Logotipo oficial da plataforma (SVG desenhado pelo JS; a cor vem do `fill` herdado, `currentColor`).
 * @param {string} platform
 * @returns {SVGElement | Text}
 */
export function platLogo(platform) {
  const d = PLATFORM_LOGO[platform];
  if (!d) return document.createTextNode('?');
  return s('svg', { viewBox: '0 0 24 24', class: 'plat-logo', 'aria-hidden': 'true', focusable: 'false' }, s('path', { d, fill: 'currentColor' }));
}

/**
 * Selo da plataforma: logotipo oficial sobre a cor da plataforma.
 * @param {string} platform
 * @param {string} [extra]
 * @returns {HTMLElement}
 */
export function platBadge(platform, extra = '') {
  return h('span', { class: `plat ${PLATFORM_CLASS[platform] || ''} ${extra}`.trim(), 'aria-hidden': 'true' }, platLogo(platform));
}

/** Fotos que o navegador não conseguiu carregar (`id:versão`): não se tenta de novo na mesma versão. */
const AVATAR_FALHOU = new Set();

/**
 * Foto do canal (D68) num círculo pequeno logo DEPOIS de `anchor` (o selo da plataforma): `<img>` decorativa (alt vazio; o nome
 * continua em texto ao lado), tamanho fixo, `loading=lazy`, sem arrasto nativo da imagem. Só existe quando a live tem foto
 * (`version` = `avatar_v` da api); sem foto, ou com erro de carga, não fica nada (nem espaço vazio, nem imagem quebrada).
 * A imagem vem do próprio LiveStats (`/api/admin/lives/{id}/avatar`): o navegador nunca fala com a plataforma. Idempotente.
 * @param {Element} anchor
 * @param {number | string} liveId
 * @param {string | null | undefined} version
 */
export function syncAvatar(anchor, liveId, version) {
  const next = anchor.nextElementSibling;
  const img = next instanceof HTMLImageElement && next.classList.contains('live-avatar') ? next : null;
  const chave = `${liveId}:${version}`;
  if (!version || AVATAR_FALHOU.has(chave)) {
    if (img) img.remove();
    return;
  }
  const src = `/api/admin/lives/${encodeURIComponent(String(liveId))}/avatar?v=${encodeURIComponent(version)}`;
  if (img) {
    if (img.getAttribute('src') !== src) img.setAttribute('src', src);
    return;
  }
  const nova = /** @type {HTMLImageElement} */ (h('img', {
    class: 'live-avatar', src, alt: '', width: 30, height: 30, loading: 'lazy', decoding: 'async', draggable: 'false',
  }));
  nova.addEventListener('error', () => { AVATAR_FALHOU.add(`${liveId}:${version}`); nova.remove(); });
  anchor.after(nova);
}

/**
 * Botão de duas etapas, sem diálogo do navegador: o 1º clique pede confirmação; o 2º executa.
 * @param {HTMLButtonElement | HTMLElement} button
 * @param {string} confirmText
 * @param {() => void} action
 */
export function armedButton(button, confirmText, action) {
  const original = button.textContent || '';
  let armed = false;
  /** @type {number | null} */
  let timer = null;
  const reset = () => {
    armed = false;
    button.textContent = original;
    button.classList.remove('armed');
  };
  button.addEventListener('click', () => {
    if (!armed) {
      armed = true;
      button.textContent = confirmText;
      button.classList.add('armed');
      timer = window.setTimeout(reset, 4000);
      return;
    }
    if (timer !== null) clearTimeout(timer);
    reset();
    action();
  });
}

/**
 * @typedef {object} PreviewState
 * @property {number | null} likes
 * @property {number | null} goal
 * @property {number | null} viewers
 * @property {string} bar
 * @property {string} text
 * @property {string} font
 * @property {boolean} [counter] modo contador de inscritos (um número só, sem barra)
 */

/**
 * Prévia do overlay (likes/meta com barra, ou espectadores). Cor e fonte entram por CSSOM.
 * @param {{counter?: boolean}} [opts]
 * @returns {{root: HTMLElement, box: HTMLElement, update: (st: PreviewState) => void}}
 */
export function overlayPreview(opts = {}) {
  let metric = 'likes';
  /** @type {PreviewState | null} */
  let last = null;
  const big = h('span', { class: 'pv-big num' });
  const fill = h('i');
  const bar = h('span', { class: 'pbar' }, fill);
  const box = h('div', { class: `preview-ov${opts.counter ? ' counter' : ''}`, role: 'img', 'aria-label': 'Prévia do overlay' }, big, bar);
  const hint = h('span', { class: 'hint', hidden: true });
  const tabs = h('div', { class: 'preview-tabs', role: 'group', 'aria-label': 'Métrica da prévia' });
  /** @type {HTMLButtonElement[]} */
  const tabBtns = [];
  if (!opts.counter) {
    for (const [key, text] of [['likes', 'Likes'], ['views', 'Espectadores']]) {
      const b = /** @type {HTMLButtonElement} */ (h('button', { type: 'button', 'data-pv': key, 'aria-pressed': key === metric ? 'true' : 'false', text }));
      b.addEventListener('click', () => { metric = key; if (last) update(last); });
      tabs.appendChild(b);
      tabBtns.push(b);
    }
  }
  /** @param {PreviewState} st */
  function update(st) {
    last = st;
    setStyle(box, { '--pv-bar': safeColor(st.bar), '--pv-text': safeColor(st.text, '#FFFFFF'), '--pv-font': fontStack(st.font) });
    for (const b of tabBtns) b.setAttribute('aria-pressed', String(b.dataset.pv === metric));
    if (opts.counter) {
      big.textContent = fmt(st.viewers);
      bar.hidden = true;
      return;
    }
    const noLikes = st.likes === null;
    if (metric === 'likes') {
      big.textContent = `${fmt(st.likes)}${st.goal ? `/${fmt(st.goal)}` : ''}`;
      const pct = st.goal && st.likes !== null ? Math.min(100, (st.likes / st.goal) * 100) : 0;
      fill.style.width = `${pct.toFixed(1)}%`;
      bar.hidden = !st.goal;
    } else {
      big.textContent = fmt(st.viewers);
      bar.hidden = true;
    }
    hint.hidden = !(noLikes && metric === 'likes');
    hint.textContent = 'Sem likes nesta plataforma: use o overlay de espectadores.';
  }
  const head = h('div', { class: 'preview-head' }, h('span', { class: 'field-label', text: 'Prévia do overlay' }), opts.counter ? null : tabs);
  return { root: h('div', { class: 'field preview' }, head, box, hint), box, update };
}
