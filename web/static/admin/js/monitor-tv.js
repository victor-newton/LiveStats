// @ts-check
// Tela cheia do Sinal (D74): uma tela feita para ficar aberta num segundo monitor ou na TV da régie. Um bloco grande por aparelho
// (encoder) com estado, bitrate e frames perdidos atuais e o gráfico de CONSTÂNCIA do bitrate: uma faixa de ±15% em torno da mediana, a média
// tracejada e os trechos fora da faixa em amarelo, com "Estável X% do tempo". A borda amarela da tela avisa quando algum aparelho
// sai do normal. Texto do servidor só entra por textContent; o gráfico é SVG montado pelo JS (CSP).

import { h, s } from './h.js';
import { equilibrar } from './grade.js';
import { statePill, setStatePill, fmtBitrate } from './monitor-util.js';
import { numeros } from './monitor-encoder.js';

const SVG_W = 600;
const SVG_H = 160;
/** Largura da faixa de normalidade em torno da mediana. */
export const FAIXA = 0.15;
/** Daqui para cima o sinal conta como estável. */
export const ESTAVEL_MIN = 0.9;
const EPS = 1e-9;

/**
 * Constância do bitrate: mediana, média e a fatia do tempo dentro da faixa de ±15% da mediana. Valores nulos são ignorados.
 * @param {(number | null | undefined)[]} vals
 * @returns {{mediana: number, media: number, dentro: number, min: number, max: number, n: number} | null}
 */
export function constancia(vals) {
  const v = /** @type {number[]} */ (vals.filter((x) => typeof x === 'number' && Number.isFinite(x)));
  if (v.length < 2) return null;
  const ord = v.slice().sort((a, b) => a - b);
  const meio = Math.floor(ord.length / 2);
  const mediana = ord.length % 2 ? ord[meio] : (ord[meio - 1] + ord[meio]) / 2;
  const media = v.reduce((a, b) => a + b, 0) / v.length;
  const lo = mediana * (1 - FAIXA);
  const hi = mediana * (1 + FAIXA);
  const dentro = v.filter((x) => x >= lo - EPS && x <= hi + EPS).length / v.length; // EPS: a borda exata (ex.: 115 de 100) ainda é "dentro"
  return { mediana, media, dentro, min: ord[0], max: ord[ord.length - 1], n: v.length };
}

/**
 * Gráfico de constância (sem texto dentro: estica à largura do bloco sem deformar rótulos).
 * @param {{ts: number, bitrate_kbps: number | null}[]} pts
 * @param {NonNullable<ReturnType<typeof constancia>>} c
 * @returns {SVGElement}
 */
export function graficoConstancia(pts, c) {
  const validos = pts.filter((p) => typeof p.bitrate_kbps === 'number');
  const t0 = validos[0].ts;
  const t1 = validos[validos.length - 1].ts;
  const topo = Math.max(c.max, c.mediana * (1 + FAIXA)) * 1.08;
  const base = Math.max(0, Math.min(c.min, c.mediana * (1 - FAIXA)) * 0.92);
  const x = (/** @type {number} */ ts) => (t1 === t0 ? SVG_W : ((ts - t0) / (t1 - t0)) * SVG_W);
  const y = (/** @type {number} */ v) => SVG_H - ((v - base) / (topo - base)) * SVG_H;
  const lo = c.mediana * (1 - FAIXA);
  const hi = c.mediana * (1 + FAIXA);
  const svg = s('svg', { class: 'tv-cg', viewBox: `0 0 ${SVG_W} ${SVG_H}`, preserveAspectRatio: 'none', role: 'img',
    'aria-label': `Constância do bitrate: estável ${Math.round(c.dentro * 100)}% do tempo` });
  svg.appendChild(s('rect', { x: 0, y: y(hi), width: SVG_W, height: Math.max(1, y(lo) - y(hi)), fill: '#4ade80', 'fill-opacity': '.10' }));
  // trechos dentro e fora da faixa: cada mudança de lado começa uma nova linha (o ponto de troca entra nos dois)
  /** @type {{fora: boolean, d: string}[]} */
  const trechos = [];
  let atual = null;
  for (let i = 0; i < validos.length; i++) {
    const p = validos[i];
    const v = /** @type {number} */ (p.bitrate_kbps);
    const fora = v < lo - EPS || v > hi + EPS;
    const ponto = `${x(p.ts).toFixed(1)} ${y(v).toFixed(1)}`;
    if (!atual || atual.fora !== fora) {
      const ant = atual ? validos[i - 1] : null;
      atual = { fora, d: ant ? `M${x(ant.ts).toFixed(1)} ${y(/** @type {number} */ (ant.bitrate_kbps)).toFixed(1)} L${ponto}` : `M${ponto}` };
      trechos.push(atual);
    } else {
      atual.d += ` L${ponto}`;
    }
  }
  for (const t of trechos) {
    svg.appendChild(s('path', { d: t.d, fill: 'none', stroke: t.fora ? '#fbbf24' : '#8b9cff', 'stroke-width': t.fora ? 2.4 : 2, 'vector-effect': 'non-scaling-stroke', 'stroke-linejoin': 'round' }));
  }
  svg.appendChild(s('line', { x1: 0, x2: SVG_W, y1: y(c.media), y2: y(c.media), stroke: '#e2e8f0', 'stroke-opacity': '.6', 'stroke-dasharray': '5 4', 'vector-effect': 'non-scaling-stroke' }));
  return svg;
}

/**
 * @typedef {object} Tv
 * @property {(aparelhos: any[], series: Map<number, any>, nome: string) => void} atualizar
 * @property {() => void} fechar
 */

/**
 * Abre a tela cheia. `aoFechar` roda quando ela fecha (Esc, botão ou `fechar()`).
 * @param {() => void} aoFechar
 * @returns {Tv}
 */
export function abrirTv(aoFechar) {
  const titulo = h('b', { id: 'tvTitulo', text: 'Sinal ao vivo' });
  const fresco = h('span', { class: 'fresco', id: 'tvFresco', role: 'status', text: 'ao vivo' });
  const sair = h('button', { type: 'button', class: 'btn', id: 'tvSair', text: 'Sair da tela cheia' });
  const grade = h('div', { class: 'tv-g', id: 'tvGrade' });
  equilibrar(grade, { minItem: 340 }); // D67: um bloco por aparelho sem nenhum sozinho na última linha
  const raiz = h('div', { class: 'tv', id: 'tvRaiz', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'tvTitulo' },
    h('div', { class: 'tv-h' }, titulo, fresco, sair), grade);
  /** @type {Map<number, any>} */
  const blocos = new Map();
  let ultimo = Date.now();

  function fechar() {
    document.removeEventListener('keydown', tecla, true);
    window.clearInterval(relogio);
    raiz.remove();
    aoFechar();
  }
  /** @param {KeyboardEvent} ev */
  function tecla(ev) {
    if (ev.key === 'Escape') { ev.stopPropagation(); fechar(); }
  }
  sair.addEventListener('click', fechar);
  document.addEventListener('keydown', tecla, true);
  const relogio = window.setInterval(() => {
    const seg = Math.max(0, Math.round((Date.now() - ultimo) / 1000));
    fresco.textContent = `ao vivo · há ${seg} s`;
    fresco.classList.toggle('atrasado', seg > 15);
  }, 1000);
  document.body.appendChild(raiz);
  sair.focus();

  /** @param {any} l */
  function montar(l) {
    const nome = h('span', { class: 'nm' });
    const pill = statePill(l.estado);
    const vmix = l.kind === 'vmix'; // pela rede o vMix só informa se transmite: sem taxa, sem perda e sem gráfico
    const bm = l.kind === 'blackmagic'; // o Blackmagic informa cache, não frames perdidos
    const br = h('b', { class: 'num' });
    const perd = h('b', { class: 'num' });
    const cg = h('div', { class: 'tv-cgbox' });
    const txt = h('div', { class: 'tv-c' });
    const leg = h('div', { class: 'tv-leg' },
      h('span', null, h('i', { class: 'faixa' }), 'faixa normal (±15% da mediana)'),
      h('span', null, h('i', { class: 'media' }), 'média'),
      h('span', null, h('i', { class: 'fora' }), 'fora da faixa'));
    const root = h('article', { class: 'tv-t', 'data-enc': String(l.id) },
      h('div', { class: 'tv-top' }, h('span', { class: 'quem' }, nome), pill),
      h('div', { class: 'tv-n' }, h('div', null, h('small', { text: vmix ? 'Estado' : 'Bitrate' }), br),
        vmix ? null : h('div', null, h('small', { text: bm ? 'Cache' : 'Perdidos' }), perd)),
      vmix ? null : cg, txt, vmix ? null : leg);
    return { root, nome, pill, br, perd, cg, txt };
  }

  return {
    fechar,
    atualizar(aparelhos, series, nome) {
      ultimo = Date.now();
      titulo.textContent = `Sinal ao vivo · ${nome}`;
      fresco.textContent = 'ao vivo · há 0 s';
      fresco.classList.remove('atrasado');
      let alerta = false;
      const vistos = new Set();
      for (const l of aparelhos) {
        vistos.add(l.id);
        let b = blocos.get(l.id);
        if (!b) { b = montar(l); blocos.set(l.id, b); grade.appendChild(b.root); }
        const fora = l.estado === 'atencao' || l.estado === 'ruim' || l.estado === 'sem_sinal';
        if (fora) alerta = true;
        b.root.classList.toggle('at', fora);
        b.nome.textContent = String(l.nome || l.name || '');
        setStatePill(b.pill, l.estado, l.detalhe);
        if (l.kind === 'vmix') {
          b.br.textContent = numeros(l)[0][1];
          b.txt.textContent = l.detalhe ? `Pela rede o vMix só informa se está transmitindo. ${l.detalhe[0].toUpperCase()}${l.detalhe.slice(1)}` : 'Pela rede o vMix só informa se está transmitindo.';
          continue;
        }
        const ns = numeros(l); // [0] bitrate, [1] perdidos (OBS) ou cache (Blackmagic), como nos cartões
        b.br.textContent = ns[0][1];
        b.perd.textContent = ns[1][1];
        const sr = series.get(l.id);
        const pts = sr && Array.isArray(sr.pontos) ? sr.pontos : [];
        const c = constancia(pts.map((/** @type {any} */ p) => p.bitrate_kbps));
        if (!c) {
          b.cg.replaceChildren();
          b.txt.textContent = 'Ainda sem medições suficientes para a constância.';
          continue;
        }
        b.cg.replaceChildren(graficoConstancia(pts, c));
        const pct = Math.round(c.dentro * 100);
        const estavel = c.dentro >= ESTAVEL_MIN;
        b.txt.replaceChildren(
          h('span', { class: `est ${estavel ? 'ok' : 'at'}`, text: estavel ? `Estável ${pct}% do tempo` : `Oscilando: estável só ${pct}% do tempo` }),
          h('span', { text: ` · média ${fmtBitrate(c.media)} · variou de ${fmtBitrate(c.min)} a ${fmtBitrate(c.max)}` }));
      }
      for (const [id, b] of blocos) if (!vistos.has(id)) { b.root.remove(); blocos.delete(id); }
      raiz.classList.toggle('alerta', alerta);
    },
  };
}
