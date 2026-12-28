// @ts-check
// Monitor de sinal: textos, formatos e a pílula de estado, compartilhados pela tela do monitor, a tela cheia e os alertas. Nada aqui interpreta HTML: o texto do servidor entra só por textContent.

import { h } from './h.js';
import { fmt, fmtDec, DASH } from './util.js';

/** Rótulos dos estados que a api devolve (`bom`, `atencao`, `ruim`, `sem_sinal`, `sem_dados`) e `inativa` (aparelho desconectado). */
/** @type {Record<string, string>} */
export const STATE_TEXT = {
  bom: 'Bom',
  atencao: 'Atenção',
  ruim: 'Ruim',
  sem_sinal: 'Sem sinal',
  sem_dados: 'Sem dados',
  inativa: 'Fora do ar',
};

/** Padrões dos limiares (D74: bitrate_pct = limite de Ruim, bitrate_warn_pct = de Atenção; iguais aos da api e do banco). */
export const DEFAULT_LIMITS = {
  bitrate_pct: 60, bitrate_warn_pct: 80, no_signal_s: 15, confirm_s: 10,
};

/** @param {unknown} estado @returns {string} chave conhecida (senão `sem_dados`) */
export function stateKey(estado) {
  return typeof estado === 'string' && Object.prototype.hasOwnProperty.call(STATE_TEXT, estado) ? estado : 'sem_dados';
}

/**
 * Pílula de estado: texto + bolinha (a cor nunca é a única pista) e `role="status"` para os leitores de tela.
 * @param {string} estado
 * @returns {HTMLElement}
 */
export function statePill(estado) {
  const pill = h('span', { class: 'pill', role: 'status' }, h('span', { class: 'dot' }), h('span', { class: 'pill-text' }));
  setStatePill(pill, estado);
  return pill;
}

/**
 * @param {HTMLElement} pill
 * @param {string} estado
 * @param {string} [detalhe] motivo mostrado na dica (title)
 */
export function setStatePill(pill, estado, detalhe) {
  const k = stateKey(estado);
  const cls = `pill mon-${k}`;
  if (pill.className !== cls) pill.className = cls;
  const text = STATE_TEXT[k];
  const t = /** @type {HTMLElement} */ (pill.querySelector('.pill-text'));
  if (t.textContent !== text) t.textContent = text;
  const label = `Estado do sinal: ${text}`;
  if (pill.getAttribute('aria-label') !== label) pill.setAttribute('aria-label', label);
  const tip = detalhe || '';
  if (tip) pill.title = tip; else pill.removeAttribute('title');
}

/** @param {unknown} kbps @returns {string} */
export function fmtBitrate(kbps) {
  if (typeof kbps !== 'number' || !Number.isFinite(kbps)) return DASH;
  return kbps >= 1000 ? `${fmtDec(kbps / 1000, 1)} Mbps` : `${fmt(kbps)} kbps`;
}

/** @param {unknown} fps @returns {string} */
export function fmtFps(fps) {
  return typeof fps === 'number' && Number.isFinite(fps) ? fmtDec(fps, 0) : DASH;
}

