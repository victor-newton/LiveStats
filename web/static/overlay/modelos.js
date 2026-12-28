// @ts-check
// Modelos de overlay (D71): visuais alternativos ao Padrão para likes/meta, espectadores e contador, escolhidos pelo link
// (`&modelo=`). Sem `modelo` (ou com valor fora da lista) o overlay fica EXATAMENTE como o Padrão de hoje. A personalização
// também vem do link e é validada aqui: `fonte` (lista fechada de fontes locais), `cor` e `texto` (RRGGBB) e, só nos likes,
// `nome` (nome da meta, texto puro, até 40 caracteres). Nada vira HTML: só createElement, textContent e CSSOM.
// O painel importa este mesmo módulo para desenhar as miniaturas e a prévia do editor de visual (mesmo desenho do overlay).
// D72: sem `modelo` no link vale o visual GUARDADO (JSON público: model_likes/model_views/goal_name do conjunto ou da live,
// model do contador), com a fonte e as cores da própria live/conjunto/contador (valem para todos os modelos).

import { criarCarrossel } from './carousel.js';

/** Modelos de cada overlay (o Padrão não entra: é a ausência de `modelo`). */
export const MODELOS = {
  likes: ['placa', 'linha', 'divisor', 'capsula', 'anel', 'vidro', 'placar'],
  views: ['placa', 'aba', 'plataformas', 'linha', 'divisor', 'capsula', 'vidro', 'placar'],
  subs: ['placa', 'marco', 'anel', 'linha', 'divisor', 'capsula', 'vidro'],
};

/** Nomes e descrições (o painel mostra na galeria). */
export const NOMES = {
  padrao: ['Padrão', 'O de hoje: número com sombra e, nos likes, a barra fina da meta.'],
  placa: ['Placa', 'Placa escura na largura da câmera, rótulo pequeno e filete na cor de destaque.'],
  aba: ['Aba', 'Faixa na cor de destaque para encostar na borda da câmera.'],
  plataformas: ['Por plataforma', 'O total e uma linha por plataforma ao vivo.'],
  marco: ['Marco', 'O número e um fio até o próximo marco redondo.'],
  linha: ['Linha', 'Número fino, rótulo pequeno e um fio com a porcentagem.'],
  divisor: ['Divisor', 'Rótulo, traço vertical na cor de destaque e o número.'],
  capsula: ['Cápsula', 'Pílula de contorno fino com rótulo, número e porcentagem.'],
  anel: ['Anel', 'Anel fino que se fecha conforme a meta ou o próximo marco.'],
  vidro: ['Vidro', 'Cartão de vidro fosco com rótulo.'],
  placar: ['Placar', 'Placa esportiva inclinada, letra condensada.'],
};

/** Fontes locais (overlay/fonts, OFL) que o link aceita. "Roboto" = a pilha do Padrão ('YouTube Sans' primeiro). */
export const FONTES = ['Roboto', 'Manrope', 'Inter', 'Barlow Condensed', 'Barlow', 'Fredoka', 'Baloo 2', 'Nunito', 'Patrick Hand', 'Press Start 2P', 'VT323', 'JetBrains Mono', 'Bangers', 'Caveat'];

/** Aparência original de cada modelo: [fonte, cor de destaque, cor do texto]. */
export const ORIGINAL = {
  placa: ['Manrope', 'FF2D55', 'FFFFFF'],
  aba: ['Manrope', 'FF2D55', 'FFFFFF'],
  plataformas: ['Manrope', '3E8BFF', 'FFFFFF'],
  marco: ['Manrope', 'F59E0B', 'FFFFFF'],
  linha: ['Manrope', 'A78BFA', 'FFFFFF'],
  divisor: ['Manrope', '60A5FA', 'FFFFFF'],
  capsula: ['Inter', 'F472B6', 'FFFFFF'],
  anel: ['Manrope', '34D399', 'FFFFFF'],
  vidro: ['Inter', '5EEAD4', 'FFFFFF'],
  placar: ['Barlow Condensed', 'FFD400', 'FFFFFF'],
};

const HEX = /^[0-9A-Fa-f]{6}$/;
const NOME_MAX = 40;
const PLAT = { youtube: ['yt', 'YouTube'], twitch: ['tw', 'Twitch'], kick: ['kk', 'Kick'] };
const SVG_NS = 'http://www.w3.org/2000/svg';
const PERIMETRO = 289; // 2·π·46 (círculo do anel)

/**
 * @typedef {'likes' | 'views' | 'subs'} Metrica
 * @typedef {{modelo: string, fonte: string, cor: string, texto: string, nome: string, semAnimacao?: boolean}} Visual
 */

/**
 * @param {URLSearchParams} p @param {string} k
 * @returns {string | null} o valor, se o parâmetro aparece exatamente uma vez
 */
function um(p, k) {
  const v = p.getAll(k);
  return v.length === 1 ? v[0] : null;
}

/**
 * Lê o visual do link. null = Padrão (sem `modelo`, ou modelo fora da lista desta métrica). Valores inválidos de
 * fonte/cor/texto são ignorados e valem os originais do modelo.
 * @param {string} search
 * @param {Metrica} metrica
 * @returns {Visual | null}
 */
export function lerVisual(search, metrica) {
  const p = new URLSearchParams(search);
  const modelo = um(p, 'modelo');
  if (modelo === null || !MODELOS[metrica].includes(modelo)) return null;
  const o = ORIGINAL[/** @type {keyof typeof ORIGINAL} */ (modelo)];
  const fonte = um(p, 'fonte');
  const cor = um(p, 'cor');
  const texto = um(p, 'texto');
  const nomeBruto = metrica === 'likes' ? um(p, 'nome') ?? '' : '';
  const nome = nomeBruto.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, NOME_MAX);
  return {
    modelo,
    fonte: fonte !== null && FONTES.includes(fonte) ? fonte : o[0],
    cor: `#${cor !== null && HEX.test(cor) ? cor : o[1]}`.toUpperCase(),
    texto: `#${texto !== null && HEX.test(texto) ? texto : o[2]}`.toUpperCase(),
    nome,
  };
}

const FONTE_OK = /^[^\u0000-\u001f\u007f"\\]{1,40}$/;

/**
 * D72: o visual guardado, lido do JSON público. null = Padrão (modelo 'padrao', ausente ou fora da lista).
 * Fonte e cores são as da live/conjunto/contador; sem valor válido, as originais do modelo.
 * @param {any} dados
 * @param {Metrica} metrica
 * @returns {Visual | null}
 */
export function visualSalvo(dados, metrica) {
  if (!dados || typeof dados !== 'object') return null;
  const modelo = dados[metrica === 'subs' ? 'model' : `model_${metrica}`];
  if (typeof modelo !== 'string' || !MODELOS[metrica].includes(modelo)) return null;
  const o = ORIGINAL[/** @type {keyof typeof ORIGINAL} */ (modelo)];
  /** @param {unknown} x @param {string} d */
  const hex = (x, d) => (typeof x === 'string' && /^#[0-9A-Fa-f]{6}$/.test(x) ? x : `#${d}`).toUpperCase();
  const nome = metrica === 'likes' && typeof dados.goal_name === 'string' ? dados.goal_name : '';
  return {
    modelo,
    fonte: typeof dados.font === 'string' && FONTE_OK.test(dados.font) ? dados.font : o[0],
    cor: hex(dados.color, o[1]),
    texto: hex(dados.text_color, o[2]),
    nome: nome.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, NOME_MAX),
  };
}

/** @param {string} fonte */
export function familia(fonte) {
  return fonte === 'Roboto' ? "'YouTube Sans', 'Roboto', sans-serif" : `"${fonte}", sans-serif`;
}

/** Inteiro com separador de milhar "." @param {number} n */
export function milhar(n) {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** "56,7%" @param {number} f fração 0..1 */
function porcento(f) {
  return `${(Math.round(f * 1000) / 10).toFixed(1).replace('.', ',')}%`;
}

/**
 * Próximo marco redondo acima do número e a fração percorrida desde o marco anterior.
 * Passo = 10^(dígitos − 2): 128.441 → passo 10.000 → rumo a 130.000 (84%).
 * @param {number} n
 * @returns {{proximo: number, fracao: number}}
 */
export function marco(n) {
  const digitos = Math.max(2, String(Math.max(0, Math.floor(n))).length);
  const passo = 10 ** (digitos - 2);
  const proximo = Math.floor(n / passo) * passo + passo;
  return { proximo, fracao: (n - (proximo - passo)) / passo };
}

/** "130 mil", "1,2 mi" @param {number} n */
export function abreviar(n) {
  if (n >= 1e6) return `${(n / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`;
  if (n >= 1e3) return `${(n / 1e3).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil`;
  return String(n);
}

/**
 * @param {string} tag @param {string} [cls] @param {string} [texto]
 * @returns {HTMLElement}
 */
function el(tag, cls, texto) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (texto !== undefined) e.textContent = texto;
  return e;
}

/**
 * @typedef {object} Valores
 * @property {number} [valor] likes, espectadores ou inscritos
 * @property {number | null} [meta] meta de likes (null = sem meta)
 * @property {Array<{platform: string, viewers: number}>} [plataformas] espectadores por plataforma (só "Por plataforma")
 */

/**
 * Monta o modelo dentro de `raiz` (substitui o conteúdo) e devolve quem atualiza os números.
 * @param {HTMLElement} raiz
 * @param {Metrica} metrica
 * @param {Visual} v
 * @returns {{caixa: HTMLElement, mostrar: (valores: Valores) => void}}
 */
export function criarModelo(raiz, metrica, v) {
  const caixa = el('div', `mdl m-${v.modelo} k-${metrica}`);
  caixa.style.setProperty('--acc', v.cor);
  caixa.style.setProperty('--txt', v.texto);
  caixa.style.setProperty('font-family', familia(v.fonte));

  const rotulo = el('span', 'lab', metrica === 'likes' ? v.nome || 'Likes' : metrica === 'views' ? 'Ao vivo' : 'Inscritos');
  if (metrica === 'views' || v.modelo === 'aba') rotulo.prepend(el('i', 'ponto'));
  const nucleo = el('div', 'core');
  const linha = el('div', 'line');
  const numero = el('span', 'num');
  numero.setAttribute('role', 'img');
  linha.append(numero);
  /** @type {HTMLElement | null} */ let meta = null;
  if (metrica === 'likes') {
    meta = el('span', 'meta');
    linha.append(meta);
  }
  nucleo.append(linha);

  // barra (likes; e o Marco do contador)
  /** @type {HTMLElement | null} */ let pe = null;
  /** @type {HTMLElement | null} */ let preenchido = null;
  /** @type {HTMLElement[]} */ let blocos = [];
  /** @type {HTMLElement | null} */ let pct = null;
  if (metrica === 'likes' || (metrica === 'subs' && v.modelo === 'marco')) {
    pe = el('div', 'bfoot');
    const barra = el('div', 'bar');
    if (v.modelo === 'placar') {
      const seg = el('div', 'seg10');
      blocos = Array.from({ length: 10 }, () => el('b'));
      seg.append(...blocos);
      barra.append(seg);
    } else {
      preenchido = el('i');
      barra.append(preenchido);
    }
    pe.append(barra);
    if (v.modelo !== 'anel') {
      pct = el('span', 'pct');
      pe.append(pct);
    }
    nucleo.append(pe);
  }
  /** @type {HTMLElement | null} */ let nota = null;
  if (metrica === 'subs' && v.modelo === 'marco') {
    nota = el('span', 'note');
    nucleo.append(nota);
  }
  /** @type {HTMLElement | null} */ let lista = null;
  if (metrica === 'views' && v.modelo === 'plataformas') {
    lista = el('div', 'plats');
    nucleo.append(lista);
  }

  // anel (likes: a meta; contador: o próximo marco; espectadores: anel cheio com o olho)
  /** @type {SVGElement | null} */ let arco = null;
  /** @type {HTMLElement | null} */ let pctAnel = null;
  if (v.modelo === 'anel') {
    const caixaAnel = el('span', 'ringbox');
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'ring');
    svg.setAttribute('viewBox', '0 0 100 100');
    svg.setAttribute('aria-hidden', 'true');
    const trilho = document.createElementNS(SVG_NS, 'circle');
    trilho.setAttribute('class', 'tr');
    arco = document.createElementNS(SVG_NS, 'circle');
    arco.setAttribute('class', 'fi');
    for (const c of [trilho, arco]) {
      c.setAttribute('cx', '50');
      c.setAttribute('cy', '50');
      c.setAttribute('r', '46');
    }
    arco.setAttribute('stroke-dasharray', String(PERIMETRO));
    arco.setAttribute('stroke-dashoffset', String(PERIMETRO));
    svg.append(trilho, arco);
    pctAnel = el('span', 'pct');
    caixaAnel.append(svg, pctAnel);
    caixa.append(caixaAnel);
  }

  caixa.append(rotulo, nucleo);
  raiz.replaceChildren(caixa);
  const carrossel = criarCarrossel(numero, v.semAnimacao === true); // prévias do painel: já no valor final
  let chaveLista = '';

  /** @param {number} fracao 0..1 */
  function progresso(fracao) {
    const f = Math.max(0, Math.min(1, fracao));
    if (preenchido) preenchido.style.width = `${Math.round(f * 10000) / 100}%`;
    blocos.forEach((b, i) => b.classList.toggle('on', i < Math.round(f * 10)));
    if (pct) pct.textContent = porcento(f);
    if (arco) arco.style.setProperty('stroke-dashoffset', String(Math.round(PERIMETRO * (1 - f) * 10) / 10));
    if (pctAnel) pctAnel.textContent = porcento(f);
  }

  return {
    caixa,
    mostrar(valores) {
      const n = Math.max(0, Math.floor(valores.valor ?? 0));
      const texto = milhar(n);
      numero.setAttribute('aria-label', texto);
      carrossel.mostrar(texto);
      if (metrica === 'likes') {
        const m = valores.meta ?? null;
        if (meta) {
          meta.textContent = m === null ? '' : `/ ${milhar(m)}`;
          meta.hidden = m === null;
        }
        if (pe) pe.hidden = m === null;
        if (pctAnel) pctAnel.hidden = m === null;
        progresso(m === null ? 0 : n / m);
      } else if (metrica === 'subs' && (v.modelo === 'marco' || v.modelo === 'anel')) {
        const mc = marco(n);
        if (nota) nota.textContent = `rumo a ${abreviar(mc.proximo)}`;
        progresso(mc.fracao);
      } else if (arco) {
        arco.style.setProperty('stroke-dashoffset', '0');
        if (pctAnel) pctAnel.hidden = true;
      }
      if (lista) {
        const linhas = (valores.plataformas ?? []).filter((x) => Object.hasOwn(PLAT, x.platform));
        const chave = linhas.map((x) => x.platform).join(',');
        if (chave !== chaveLista) {
          chaveLista = chave;
          lista.replaceChildren(...linhas.map((x) => {
            const [arquivo, nomeP] = PLAT[/** @type {keyof typeof PLAT} */ (x.platform)];
            const l = el('div', 'pl');
            l.dataset.p = x.platform;
            const img = /** @type {HTMLImageElement} */ (el('img'));
            img.src = `/overlay/plataformas/${arquivo}.svg`;
            img.alt = '';
            l.append(img, el('span', 'pn', nomeP), el('b', 'pv'));
            return l;
          }));
        }
        for (const x of linhas) {
          const b = lista.querySelector(`[data-p="${x.platform}"] .pv`);
          if (b) b.textContent = milhar(Math.max(0, Math.floor(x.viewers)));
        }
      }
    },
  };
}
