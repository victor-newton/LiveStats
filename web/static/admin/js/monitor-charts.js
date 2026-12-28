// @ts-check
// Monitor de sinal (D61, fase 2): gráficos em SVG desenhados pelo JS (nenhum estilo inline: cores por atributos SVG
// e classes). Linha com teto tracejado (bitrate), linha simples (latência), faixa de saúde por tempo e comparação.

import { h, s } from './h.js';
import { hhmm } from './util.js';
import { stateKey, STATE_TEXT } from './monitor-util.js';
import { attachHover } from './charts.js';

/** Largura padrão do desenho (viewBox) quando quem chama não mede a caixa. */
const DEFAULT_W = 600;
const PAD_L = 60; // cabe o maior rótulo do eixo ("12,5 Mbps")
const PAD_R = 8;
const PAD_T = 8;
const PAD_B = 4;

/** Cores das séries da comparação (a plataforma aparece também no texto da legenda). */
export const SERIES_COLORS = ['#a5b4fc', '#67e8f9', '#f5b546', '#e879f9', '#3ccf91', '#ff8a5c', '#93c5fd', '#fda4af'];

/** Passo "bonito" (1, 2, 2,5, 5 x 10^n) para o teto do eixo. @param {number} x @returns {number} */
function niceCeil(x) {
  if (!(x > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(x));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= x) return m * p;
  return 10 * p;
}

/**
 * Rótulo do tempo do eixo: hora no dia (até 24 h) ou dia/hora (7 dias).
 * @param {number} epoch
 * @param {number} span segundos da janela
 * @returns {string}
 */
export function timeLabel(epoch, span) {
  if (span <= 86400 + 60) return hhmm(epoch);
  const d = new Date(epoch * 1000);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')} ${hhmm(epoch)}`;
}

/** Geometria do último desenho de cada gráfico (para a dica ao passar o mouse). @type {WeakMap<SVGElement, {W: number, H: number, x: (t: number) => number, y: (v: number) => number, top: number, bottom: number}>} */
export const chartGeom = new WeakMap();

/**
 * @typedef {object} Serie
 * @property {{ts: number, v: number | null}[]} points
 * @property {string} color
 */

/**
 * Gráfico de linhas. Pontos sem valor (ou com buraco maior que 3 passos) interrompem a linha. `ceiling` desenha a
 * linha tracejada do teto nominal e entra na escala.
 * @param {object} o
 * @param {Serie[]} o.series
 * @param {number} o.from epoch inicial da janela
 * @param {number} o.to epoch final
 * @param {number} o.step passo das amostras (s)
 * @param {number | null} [o.ceiling] teto tracejado (mesma unidade dos valores)
 * @param {string} [o.ceilingLabel]
 * @param {(v: number) => string} o.fmtY
 * @param {string} o.label texto alternativo (aria-label)
 * @param {number} [o.height]
 * @param {number} [o.width] largura da caixa em px: o viewBox usa a largura real, então o texto do eixo não estica (padrão 600)
 * @param {number} [o.minMax] teto mínimo do eixo (evita escala achatada)
 * @returns {SVGElement}
 */
export function lineChart(o) {
  const H = o.height || 120;
  const W = o.width || DEFAULT_W;
  const span = Math.max(1, o.to - o.from);
  let max = o.minMax || 0;
  for (const se of o.series) for (const p of se.points) if (p.v !== null && p.v > max) max = p.v;
  if (o.ceiling && o.ceiling > max) max = o.ceiling;
  const top = niceCeil(max * 1.05);
  const x = (/** @type {number} */ t) => PAD_L + ((t - o.from) / span) * (W - PAD_L - PAD_R);
  const y = (/** @type {number} */ v) => PAD_T + (1 - v / top) * (H - PAD_T - PAD_B);
  const svg = s('svg', {
    viewBox: `0 0 ${W} ${H}`, class: 'mon-chart', role: 'img', 'aria-label': o.label
  });
  // grade: 0, metade e topo
  for (const f of [0, 0.5, 1]) {
    const gy = y(top * f);
    svg.appendChild(s('line', { x1: PAD_L, x2: W - PAD_R, y1: gy, y2: gy, class: 'mon-grid' }));
    svg.appendChild(s('text', { x: PAD_L - 6, y: gy + 3.5, class: 'mon-axis', 'text-anchor': 'end' }, o.fmtY(top * f)));
  }
  if (o.ceiling) {
    const cy = y(o.ceiling);
    svg.appendChild(s('line', {
      x1: PAD_L, x2: W - PAD_R, y1: cy, y2: cy, class: 'mon-ceiling', 'stroke-dasharray': '6 4',
    }));
    if (o.ceilingLabel) svg.appendChild(s('text', { x: W - PAD_R - 2, y: cy - 3, class: 'mon-axis', 'text-anchor': 'end' }, o.ceilingLabel));
  }
  const gap = Math.max(o.step * 3, 45);
  for (const se of o.series) {
    let d = '';
    let prev = -Infinity;
    for (const p of se.points) {
      if (p.v === null) { prev = -Infinity; continue; }
      d += `${p.ts - prev > gap ? 'M' : 'L'}${x(p.ts).toFixed(1)} ${y(p.v).toFixed(1)}`;
      prev = p.ts;
    }
    if (d.startsWith('L')) d = `M${d.slice(1)}`;
    if (d) svg.appendChild(s('path', { d, class: 'mon-line', stroke: se.color, fill: 'none' }));
  }
  chartGeom.set(svg, { W, H, x, y, top: PAD_T, bottom: H - PAD_B });
  return svg;
}

/**
 * Faixa de saúde por tempo: um retângulo por trecho contínuo do mesmo estado (o pior do balde).
 * @param {{ts: number, estado: string}[]} points
 * @param {number} from
 * @param {number} to
 * @param {number} step
 * @param {string} label
 * @param {number} [width] largura da caixa em px (padrão 600)
 * @returns {SVGElement}
 */
export function healthStrip(points, from, to, step, label, width) {
  const W = width || DEFAULT_W;
  const span = Math.max(1, to - from);
  const svg = s('svg', {
    viewBox: `0 0 ${W} 14`, class: 'mon-strip', role: 'img', 'aria-label': label
  });
  svg.appendChild(s('rect', { x: PAD_L, y: 0, width: W - PAD_L - PAD_R, height: 14, class: 'mon-st-none' }));
  const x = (/** @type {number} */ t) => PAD_L + (Math.min(Math.max(t, from), to) - from) / span * (W - PAD_L - PAD_R);
  let i = 0;
  while (i < points.length) {
    const k = stateKey(points[i].estado);
    let j = i;
    while (j + 1 < points.length && stateKey(points[j + 1].estado) === k && points[j + 1].ts - points[j].ts <= step * 3) j += 1;
    const x0 = x(points[i].ts);
    const x1 = Math.max(x(points[j].ts + step), x0 + 1);
    svg.appendChild(s('rect', { x: x0.toFixed(1), y: 0, width: (x1 - x0).toFixed(1), height: 14, class: `mon-st-${k}` }));
    i = j + 1;
  }
  chartGeom.set(svg, { W, H: 14, x, y: () => 0, top: 0, bottom: 14 });
  return svg;
}

/**
 * Coloca o gráfico na caixa junto da dica (a mesma `.tip` do gráfico de público; a caixa precisa ser `position: relative`).
 * @param {HTMLElement} box
 * @param {SVGElement} svg
 */
export function mountChart(box, svg) {
  box.replaceChildren(svg, h('div', { class: 'tip', hidden: true }));
}

/** Hora da dica no formato do gráfico de público (HH:MM:SS; com dd/mm quando a janela passa de 24 h). @param {number} ts @param {number} span @returns {string} */
export function hoverTitle(ts, span) {
  const d = new Date(ts * 1000);
  const day = span > 86400 ? `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')} ` : '';
  return `${day}${hhmm(ts, true)}`;
}

/**
 * Dica ao passar o mouse num gráfico de linhas (mesma interação do gráfico de público): linha guia no instante, hora
 * exata e o valor de cada linha na amostra mais próxima (sem amostra perto = "—"). Toque fixa o ponto, toque de novo desfaz.
 * @param {SVGElement} svg gráfico já montado com `mountChart` (veio de `lineChart`)
 * @param {object} o
 * @param {{name: string, color: string, points: {ts: number, v: number | null}[]}[]} o.rows
 * @param {number} o.span segundos da janela
 * @param {number} o.step passo das amostras (s)
 * @param {(v: number) => string} o.fmtV
 * @param {{color: string, label: string, value: string}[]} [o.extra] linhas fixas no fim (ex.: teto nominal)
 */
export function attachLineHover(svg, o) {
  const geom = chartGeom.get(svg);
  if (!geom) return;
  const stamps = [...new Set(o.rows.flatMap((r) => r.points.map((p) => p.ts)))].sort((a, b) => a - b);
  if (!stamps.length) return;
  const tol = Math.max(o.step * 1.5, 22);
  /** @param {{ts: number, v: number | null}[]} pts @param {number} ts @returns {number | null} */
  const valueAt = (pts, ts) => {
    let best = null;
    let bd = Infinity;
    for (const p of pts) {
      const d = Math.abs(p.ts - ts);
      if (p.v !== null && d < bd) { bd = d; best = p.v; }
    }
    return bd <= tol ? best : null;
  };
  attachHover(svg, geom.W, geom.H, stamps.map((ts) => geom.x(ts)), (i) => {
    const vals = o.rows.map((r) => valueAt(r.points, stamps[i]));
    return {
      top: geom.top,
      bottom: geom.bottom,
      points: o.rows.flatMap((r, k) => (vals[k] === null ? [] : [{ y: geom.y(/** @type {number} */ (vals[k])), color: r.color }])),
      title: hoverTitle(stamps[i], o.span),
      rows: [
        ...o.rows.map((r, k) => ({ color: r.color, label: r.name, value: vals[k] === null ? '—' : o.fmtV(vals[k]) })),
        ...(o.extra || []),
      ],
    };
  });
}

/** Cores da bolinha de cada estado na dica da faixa de saúde. @type {Record<string, string>} */
const STATE_DOT = {
  bom: 'var(--ok)', atencao: 'var(--warn)', ruim: 'var(--bad)', sem_sinal: '#7f1d1d', sem_dados: 'var(--ink-3)', inativa: 'var(--ink-3)',
};

/**
 * Dica da faixa de saúde: hora e estado do trecho sob o cursor (o pior estado do balde).
 * @param {SVGElement} svg faixa montada com `mountChart` (veio de `healthStrip`)
 * @param {{ts: number, estado: string}[]} points
 * @param {number} step
 * @param {number} span
 */
export function attachStripHover(svg, points, step, span) {
  const geom = chartGeom.get(svg);
  if (!geom || !points.length) return;
  attachHover(svg, geom.W, geom.H, points.map((p) => geom.x(p.ts + step / 2)), (i) => {
    const k = stateKey(points[i].estado);
    return { top: geom.top, bottom: geom.bottom, points: [], title: hoverTitle(points[i].ts, span), rows: [{ color: STATE_DOT[k], label: 'Estado', value: STATE_TEXT[k] }] };
  });
}

/**
 * Eixo de tempo (duas pontas) como texto.
 * @param {number} from
 * @param {number} to
 * @returns {string}
 */
export function axisText(from, to) {
  const span = to - from;
  return `${timeLabel(from, span)} → ${timeLabel(to, span)}`;
}

/** Máximo/mínimo textual de uma série para o aria-label. @param {(number | null)[]} vals @param {(v: number) => string} f @returns {string} */
export function rangeText(vals, f) {
  const v = vals.filter((x) => x !== null);
  if (!v.length) return 'sem dados';
  const nums = /** @type {number[]} */ (v);
  return `mínimo ${f(Math.min(...nums))}, máximo ${f(Math.max(...nums))}, média ${f(nums.reduce((a, b) => a + b, 0) / nums.length)}`;
}
