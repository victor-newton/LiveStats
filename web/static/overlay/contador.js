// @ts-check
// Overlay do contador de inscritos (carrossel de dígitos). Porte fiel do
// contador.html original: mesmos tempos, mesmas curvas, mesma estrutura de DOM.
// Diferenças (decisão D12): o JS é um arquivo da mesma origem, busca o caminho
// absoluto da api e monta o carrossel sem HTML em texto.

import { aplicarAparencia } from './aparencia.js';
import { lerVisual, visualSalvo, criarModelo } from './modelos.js';

// D71: com &modelo= o contador usa outro visual (fonte/cores do link); sem ele, o carrossel abaixo fica como era.
// D72: sem &modelo= vale o visual guardado no painel (model/color/font/text_color do JSON) e ele troca sozinho.
const VISUAL = lerVisual(location.search, 'subs');
const ALVO = document.getElementById('contador');
/** @type {ReturnType<typeof criarModelo> | null} */
let MODELO = null;
/** null = o link manda; '' = Padrão (ou ainda não leu); senão, o visual guardado em uso */
let chaveSalva = VISUAL === null ? '' : null;

/** @param {import('./modelos.js').Visual | null} v */
function usarVisual(v) {
  if (!ALVO) return;
  if (v === null) {
    MODELO = null;
    ALVO.id = 'contador';
    ALVO.style.removeProperty('filter');
    ALVO.replaceChildren();
    valorAtual = null; // o carrossel do Padrão é montado de novo na próxima leitura
    return;
  }
  ALVO.id = 'contador-modelo';
  ALVO.style.setProperty('filter', 'none');
  MODELO = criarModelo(ALVO, 'subs', v);
}

/** D72 @param {any} data */
function seguirSalvo(data) {
  if (chaveSalva === null) return;
  const v = visualSalvo(data, 'subs');
  const chave = v === null ? '' : JSON.stringify(v);
  if (chave === chaveSalva) return;
  chaveSalva = chave;
  usarVisual(v);
}

// v4 (D51): `?contador={id}` (só dígitos) escolhe o contador de um usuário; ausente (ou inválido) = o contador 1, do mestre.
const PARAM_CONTADOR = new URLSearchParams(location.search).get('contador');
const URL_JSON =
  PARAM_CONTADOR !== null && /^[0-9]{1,9}$/.test(PARAM_CONTADOR)
    ? `/api/public/subscribers/${PARAM_CONTADOR}`
    : '/api/public/subscribers';
const INTERVALO_MS = 3000;
const CURVA = 'cubic-bezier(0.25, 0.46, 0.45, 0.94)';

/** @type {string | null} */
let valorAtual = null;

/** @param {string} c */
function ehSeparador(c) {
  return c === '.' || c === ',';
}

/**
 * @param {HTMLElement} container
 * @param {string} texto
 */
function construirCarrossel(container, texto) {
  container.replaceChildren();
  for (let i = 0; i < texto.length; i++) {
    const char = texto[i];
    if (ehSeparador(char)) {
      const sep = document.createElement('span');
      sep.className = 'separador';
      sep.textContent = char;
      container.appendChild(sep);
    } else {
      const wrap = document.createElement('div');
      wrap.className = 'digito-wrap';
      const inner = document.createElement('div');
      inner.className = 'digito-inner';
      for (let d = 0; d <= 9; d++) {
        const span = document.createElement('span');
        span.textContent = String(d);
        inner.appendChild(span);
      }
      wrap.appendChild(inner);
      container.appendChild(wrap);
      const digito = parseInt(char);
      inner.style.transform = `translateY(-${digito}em)`;
      inner.style.transition = 'none';
    }
  }
}

/**
 * @param {HTMLElement} container
 * @param {string} novoTexto
 */
function animarParaValor(container, novoTexto) {
  const chars = [...novoTexto].filter((c) => !ehSeparador(c));
  const inners = /** @type {NodeListOf<HTMLElement>} */ (container.querySelectorAll('.digito-inner'));
  const textoAtual = valorAtual || '';
  const estruturaIgual =
    textoAtual.length === novoTexto.length &&
    [...textoAtual].every((c, i) => ehSeparador(c) === ehSeparador(novoTexto[i]));

  if (!estruturaIgual) {
    construirCarrossel(container, novoTexto);
    const novosInners = /** @type {NodeListOf<HTMLElement>} */ (container.querySelectorAll('.digito-inner'));
    novosInners.forEach((inner, idx) => {
      const char = chars[idx];
      if (char === undefined) return;
      setTimeout(() => {
        inner.style.transition = `transform 0.5s ${CURVA}`;
        inner.style.transform = `translateY(-${parseInt(char)}em)`;
      }, idx * 40);
    });
    return;
  }

  let idxChar = 0;
  for (let i = 0; i < novoTexto.length; i++) {
    const c = novoTexto[i];
    if (ehSeparador(c)) continue;
    const inner = inners[idxChar];
    if (inner) {
      inner.style.transition = `transform 0.45s ${CURVA}`;
      inner.style.transform = `translateY(-${parseInt(c)}em)`;
    }
    idxChar++;
  }
}

async function atualizar() {
  try {
    const res = await fetch(`${URL_JSON}?t=${Date.now()}`);
    if (!res.ok) return;
    const data = await res.json();
    seguirSalvo(data);
    if (MODELO !== null) {
      const n = typeof data.inscritos === 'string' ? parseInt(data.inscritos.replace(/\D/g, ''), 10) : NaN;
      if (Number.isSafeInteger(n)) MODELO.mostrar({ valor: n });
      return;
    }
    const container = document.getElementById('contador');
    if (!container) return;
    aplicarAparencia(container, data); // fonte e cor (D35): a cada leitura, mesmo sem mudar o número
    const novo = data.inscritos;
    if (!novo || novo === valorAtual) return;
    if (valorAtual === null) {
      construirCarrossel(container, novo);
      const inners = /** @type {NodeListOf<HTMLElement>} */ (container.querySelectorAll('.digito-inner'));
      const chars = [...novo].filter((c) => !ehSeparador(c));
      inners.forEach((inner, idx) => {
        const char = chars[idx];
        if (!char) return;
        inner.style.transform = 'translateY(0)';
        inner.style.transition = 'none';
        setTimeout(() => {
          inner.style.transition = `transform 0.5s ${CURVA}`;
          inner.style.transform = `translateY(-${parseInt(char)}em)`;
        }, 50 + idx * 60);
      });
    } else {
      animarParaValor(container, novo);
    }
    valorAtual = novo;
  } catch (e) {
    console.warn('Erro ao buscar inscritos:', e);
  }
}

if (VISUAL !== null) usarVisual(VISUAL); // sem modelo no link, o Padrão fica como era até a 1ª leitura
atualizar();
setInterval(atualizar, INTERVALO_MS);
