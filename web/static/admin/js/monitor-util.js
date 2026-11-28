// @ts-check
// Monitor de sinal (D61, fase 2): textos, formatos e a pílula de estado, compartilhados pelo resumo (página do
// conjunto) e pela tela do monitor. Nada aqui interpreta HTML: o texto do servidor entra só por textContent.

import { h } from './h.js';
import { fmt, fmtDec, DASH, hhmm, nowSec } from './util.js';

/** Rótulos dos estados que a api devolve (`bom`, `atencao`, `ruim`, `sem_sinal`, `sem_dados`) e o `inativa` do /resumo. */
/** @type {Record<string, string>} */
export const STATE_TEXT = {
  bom: 'Bom',
  atencao: 'Atenção',
  ruim: 'Ruim',
  sem_sinal: 'Sem sinal',
  sem_dados: 'Sem dados',
  inativa: 'Fora do ar',
};

/** Gravidade para achar o pior estado (maior = pior). */
/** @type {Record<string, number>} */
export const SEVERITY = {
  inativa: -1, bom: 0, sem_dados: 1, atencao: 2, ruim: 3, sem_sinal: 4,
};

/** Padrões dos limiares (D64: bitrate_pct = limite de Ruim, latency_s = limite de Atenção; iguais aos da api e do banco). */
export const DEFAULT_LIMITS = {
  bitrate_pct: 60, bitrate_warn_pct: 80, latency_s: 10, latency_bad_s: 20, no_signal_s: 8, confirm_s: 10,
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

/** D65: por quanto tempo o aviso de "live renovada" aparece (a api guarda o instante e nunca apaga; quem decide é a tela). */
export const RENOVADA_JANELA_S = 6 * 3600;

/** Dica do aviso de live renovada. */
export const RENOVADA_DICA = 'O canal começou uma nova live e o monitor passou a medi-la. O link do canal foi renovado automaticamente.';

/**
 * Hora (HH:MM, fuso do navegador) em que o canal começou uma nova live, ou null quando não há o que avisar: link de live
 * específica (`por_canal` falso), nunca renovada, ou renovada há mais de 6 horas.
 * @param {any} live item de `lives` do /resumo
 * @returns {string | null}
 */
export function renovadaHora(live) {
  if (!live || live.por_canal !== true || typeof live.renovada_em !== 'number' || !Number.isFinite(live.renovada_em)) return null;
  const idade = nowSec() - live.renovada_em;
  return idade <= RENOVADA_JANELA_S ? hhmm(live.renovada_em) : null;
}

/** @param {unknown} kbps @returns {string} */
export function fmtBitrate(kbps) {
  if (typeof kbps !== 'number' || !Number.isFinite(kbps)) return DASH;
  return kbps >= 1000 ? `${fmtDec(kbps / 1000, 1)} Mbps` : `${fmt(kbps)} kbps`;
}

/** @param {unknown} s @returns {string} */
export function fmtLatency(s) {
  return typeof s === 'number' && Number.isFinite(s) ? `${fmtDec(s, 1)} s` : DASH;
}

/** @param {unknown} fps @returns {string} */
export function fmtFps(fps) {
  return typeof fps === 'number' && Number.isFinite(fps) ? fmtDec(fps, 0) : DASH;
}

/** @param {unknown} res @returns {string} */
export function fmtRes(res) {
  return typeof res === 'string' && res ? res : DASH;
}
