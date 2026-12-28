// @ts-check
// Monitor do encoder (D74): resumo dos aparelhos do conjunto, lido junto da passada de 10 s da página do conjunto e usado pelo
// número "Sinal", pelo ponto de atenção da aba Sinal e pelo aviso opcional do navegador. Dados de GET /api/monitor/{conjunto}/encoders.

import { api } from './api.js';

/** @type {{setId: number, data: any} | null} */
let last = null;

/**
 * Um aparelho do /monitor/{id}/encoders: a última leitura (`ultima_leitura`) sobe para o mesmo nível dos dados do aparelho.
 * @param {any} e @returns {any}
 */
export function achatar(e) {
  const ul = e && e.ultima_leitura && typeof e.ultima_leitura === 'object' ? e.ultima_leitura : {};
  return { ...ul, ...e, nome: e.name, ts: typeof ul.ts === 'number' ? ul.ts : e.last_seen_at };
}

/** @param {number} setId @returns {any} último resumo lido deste conjunto (ou null): `encoders` já achatados, `resumo`, `limiares`, `servico` */
export function resumoOf(setId) {
  return last && last.setId === setId ? last.data : null;
}

/** Descarta o que foi lido (sessão encerrada ou outro conjunto). */
export function resetResumo() {
  last = null;
}

/**
 * Lê o resumo dos aparelhos do conjunto. Falha não lança: o número do sinal fica neutro.
 * @param {number} setId
 * @returns {Promise<import('./api.js').ApiResponse>}
 */
export async function fetchResumo(setId) {
  const resp = await api('GET', `/api/monitor/${setId}/encoders`);
  if (resp.ok && resp.data && Array.isArray(resp.data.encoders)) {
    last = { setId, data: { ...resp.data, encoders: resp.data.encoders.map(achatar) } };
  }
  return resp;
}
