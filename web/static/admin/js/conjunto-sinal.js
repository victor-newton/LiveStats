// @ts-check
// Monitor de sinal (D61): abas "Bitrate" e "Latência" do gráfico grande da página do conjunto. Usa o MESMO período do
// gráfico de público e desenha uma linha por live (cor da live) com os dados de GET /api/monitor/{conjunto}/series.
// Os números do cabeçalho (bitrate somado, maior latência) vêm do /resumo já lido pelo cartão "Sinal das transmissões".

import { api } from './api.js';
import { h } from './h.js';
import { state, liveName, sortedLives } from './store.js';
import { fmtDec, nowSec, safeColor, toEpoch } from './util.js';
import { lineChart, axisText, rangeText, mountChart, attachLineHover } from './monitor-charts.js';
import { fmtBitrate, fmtLatency } from './monitor-util.js';
import { resumoOf } from './monitor-resumo.js';

const FRESH_MS = 30000; // refaz a leitura das séries a cada 30 s (o resumo continua em 10 s)
const RETRY_MS = 10000; // depois de um erro, tenta de novo mais cedo
const MIN_SPAN = 300;
const MAX_SPAN = 30 * 86400;
const MBPS = (/** @type {number} */ v) => fmtDec(v, 1);

/** @type {{key: string, at: number, status: 'idle' | 'loading' | 'ok' | 'error', series: Map<number, any>, gen: number}} */
const sig = { key: '', at: 0, status: 'idle', series: new Map(), gen: 0 };
let drawKey = '';
/** Live em foco no gráfico (as outras ficam esmaecidas); null = todas iguais. */
let foco = /** @type {number | null} */ (null);

/** @returns {number | null} */
export function getFoco() { return foco; }

/** Dá foco a uma live (de novo na mesma, ou `null`, volta a mostrar todas). @param {number | null} id */
export function setFoco(id) {
  foco = id === foco ? null : id;
  drawKey = '';
}

/** Descarta o que foi lido (sessão encerrada ou outro conjunto). */
export function resetSinal() {
  sig.key = '';
  sig.at = 0;
  sig.status = 'idle';
  sig.series = new Map();
  sig.gen += 1;
  drawKey = '';
  foco = null;
}

/**
 * Janela do período escolhido no seletor do gráfico (minutos, ou "Toda a live" = do primeiro ponto do histórico).
 * @param {number} setId
 * @returns {{from: number, to: number}}
 */
function windowOf(setId) {
  const to = Math.floor(nowSec());
  let span = typeof state.range === 'number' ? state.range * 60 : 7200;
  if (state.range === 'sessao') {
    const hs = state.hist.get(setId);
    const first = hs && hs.data && Array.isArray(hs.data.points) && hs.data.points.length ? toEpoch(hs.data.points[0].at) : null;
    if (first !== null) span = to - first;
  }
  return { from: to - Math.min(MAX_SPAN, Math.max(MIN_SPAN, span)), to };
}

/**
 * Lê as séries de todas as lives do conjunto para o período atual. Sem custo se a leitura é recente e a chave
 * (conjunto + período) não mudou. Devolve a resposta 401 se a sessão caiu (para o chamador encerrar a sessão).
 * @param {any} set
 * @param {boolean} [force]
 * @returns {Promise<import('./api.js').ApiResponse | null>}
 */
export async function loadSinal(set, force = false) {
  const key = `${set.id}|${state.range}`;
  const age = Date.now() - sig.at;
  const keep = key === sig.key;
  if (!force && keep && age < (sig.status === 'error' ? RETRY_MS : FRESH_MS)) return null;
  const gen = ++sig.gen;
  if (!keep) { sig.status = 'loading'; sig.series = new Map(); drawKey = ''; }
  sig.key = key;
  sig.at = Date.now();
  const lives = sortedLives(set);
  const { from, to } = windowOf(set.id);
  const resps = await Promise.all(lives.map((l) => api('GET', `/api/monitor/${set.id}/series?live=${l.id}&desde=${from}&ate=${to}`).catch(() => null)));
  if (gen !== sig.gen) return null; // outra leitura mais nova (troca de período/conjunto) tomou o lugar
  const lost = resps.find((r) => r && r.status === 401);
  if (lost) return lost;
  const next = new Map();
  lives.forEach((l, i) => {
    const r = resps[i];
    if (r && r.ok && r.data && Array.isArray(r.data.pontos)) next.set(l.id, r.data);
  });
  sig.series = next;
  sig.status = lives.length && next.size === 0 ? 'error' : 'ok';
  drawKey = '';
  return null;
}

/**
 * Caixa do gráfico de sinal: mensagem de estado, gráfico, eixo de tempo e aviso do monitor parado.
 * @returns {{root: HTMLElement, update: (set: any, tab: 'bitrate' | 'latencia') => SinalView}}
 */
export function buildSinalBox() {
  const msg = h('p', { class: 'sig-msg', id: 'sigMsg', role: 'status' });
  const slot = h('div', { class: 'sig-chart', id: 'sigChart' });
  const axis = h('div', { class: 'mon-axis-x', id: 'sigAxis' });
  const warn = h('p', { class: 'mon-note warn', id: 'sigWarn', role: 'status' });
  const root = h('div', { class: 'chart-box sig-box', id: 'sigBox' }, msg, slot, axis, warn);

  /** @param {any} set @param {'bitrate' | 'latencia'} tab @returns {SinalView} */
  function update(set, tab) {
    const resumo = resumoOf(set.id);
    const stopped = !!(resumo && resumo.servico && resumo.servico.estado === 'parado');
    /** @type {any[]} */
    const rl = resumo && Array.isArray(resumo.lives) ? resumo.lives : [];
    const measured = stopped ? [] : rl.filter((l) => typeof l.bitrate_kbps === 'number');
    const sum = measured.length ? measured.reduce((a, l) => a + l.bitrate_kbps, 0) : null;
    const lats = measured.map((l) => l.latencia_s).filter((v) => typeof v === 'number');
    const maxLat = lats.length ? Math.max(...lats) : null;
    const lives = sortedLives(set);
    if (foco !== null && !lives.some((l) => l.id === foco)) foco = null;
    const legend = lives.map((l) => ({ id: l.id, name: liveName(l), color: safeColor(l.color), foco: foco === l.id }));
    const have = lives.filter((l) => { const s = sig.series.get(l.id); return s && s.pontos.length; });
    const sub = tab === 'bitrate'
      ? 'Bitrate de cada live em Mbps, lido da lista de vídeo (HLS) da plataforma.'
      : 'Latência de cada live em segundos, lida da lista de vídeo (HLS) da plataforma.';
    const view = {
      big: tab === 'bitrate' ? fmtBitrate(sum) : fmtLatency(maxLat),
      bigLabel: tab === 'bitrate' ? 'bitrate somado agora' : 'maior latência agora',
      side: tab === 'bitrate' ? `maior latência ${fmtLatency(maxLat)}` : `bitrate somado ${fmtBitrate(sum)}`,
      legend, sub,
    };
    const key = [tab, set.id, state.range, stopped, foco, sig.status, view.big, view.side,
      lives.map((l) => { const s = sig.series.get(l.id); return `${l.id}:${safeColor(l.color)}:${s ? `${s.ate}:${s.pontos.length}` : 'x'}`; }).join(',')].join('|');
    if (key === drawKey) return view;
    drawKey = key;
    warn.hidden = !stopped;
    warn.textContent = stopped ? 'Monitor parado: as medições não estão sendo atualizadas.' : '';
    /** @param {string} text */
    const message = (text) => { msg.hidden = false; msg.textContent = text; slot.replaceChildren(); axis.hidden = true; };
    if (sig.status === 'loading' || sig.status === 'idle') { message('Carregando o sinal das lives…'); return view; }
    if (sig.status === 'error') { message('Não foi possível carregar o sinal das lives. Tentando de novo.'); return view; }
    if (!have.length) { message(stopped ? 'Monitor parado: sem medições no período.' : 'Sem dados no período.'); return view; }
    msg.hidden = true;
    msg.textContent = '';
    axis.hidden = false;
    const first = sig.series.get(have[0].id);
    const isBr = tab === 'bitrate';
    const noms = measured.map((l) => l.nominal_kbps).filter((v) => typeof v === 'number' && v > 0);
    const ceiling = isBr && noms.length ? Math.max(...noms) / 1000 : null;
    const label = `${isBr ? 'Bitrate' : 'Latência'} de ${have.length} ${have.length === 1 ? 'live' : 'lives'}: ${have.map((l) => {
      const vals = sig.series.get(l.id).pontos.map((/** @type {any} */ p) => (isBr ? (p.bitrate_kbps === null ? null : p.bitrate_kbps / 1000) : p.latencia_s));
      return `${liveName(l)}, ${rangeText(vals, isBr ? (v) => `${fmtDec(v, 1)} Mbps` : fmtLatency)}`;
    }).join('; ')}`;
    const svg = lineChart({
      series: have.map((l) => ({
        color: foco !== null && foco !== l.id ? `${safeColor(l.color)}33` : safeColor(l.color), // as outras lives esmaecem
        points: sig.series.get(l.id).pontos.map((/** @type {any} */ p) => ({
          ts: p.ts, v: isBr ? (typeof p.bitrate_kbps === 'number' ? p.bitrate_kbps / 1000 : null) : (typeof p.latencia_s === 'number' ? p.latencia_s : null),
        })),
      })),
      from: first.desde, to: first.ate, step: first.passo_s, height: 230, label,
      ceiling, ceilingLabel: ceiling ? `teto ${fmtDec(ceiling, 1)} Mbps` : undefined,
      fmtY: isBr ? MBPS : fmtLatency, minMax: isBr ? 1 : 5,
    });
    mountChart(slot, svg);
    attachLineHover(svg, {
      rows: lives.map((l) => ({
        name: liveName(l), color: safeColor(l.color),
        points: (sig.series.has(l.id) ? sig.series.get(l.id).pontos : []).map((/** @type {any} */ p) => ({
          ts: p.ts, v: isBr ? (typeof p.bitrate_kbps === 'number' ? p.bitrate_kbps / 1000 : null) : (typeof p.latencia_s === 'number' ? p.latencia_s : null),
        })),
      })),
      span: first.ate - first.desde, step: first.passo_s, fmtV: isBr ? (v) => `${fmtDec(v, 1)} Mbps` : fmtLatency,
    });
    axis.textContent = axisText(first.desde, first.ate);
    return view;
  }
  return { root, update };
}

/** @typedef {{big: string, bigLabel: string, side: string, legend: {id: number, name: string, color: string, foco: boolean}[], sub: string}} SinalView */
