// @ts-check
// Aviso opcional no navegador (redesenho): com o interruptor ligado na Conta, o navegador avisa quando o sinal de uma live
// do conjunto aberto cai (Ruim ou Sem sinal). Desligado por padrão; a permissão do navegador só é pedida ao ligar. Nada é
// enviado a servidor nenhum: o aviso nasce aqui, da leitura do monitor que o painel já faz. A escolha fica só neste navegador.

import { resumoOf } from './monitor-resumo.js';
import { state, liveName } from './store.js';

const CHAVE = 'livestats.avisoNavegador';
const QUEDA = new Set(['ruim', 'sem_sinal']);
/** Último estado visto de cada live (id -> estado): só a MUDANÇA para queda avisa, nunca a repetição. @type {Map<number, string>} */
const vistos = new Map();

/** @returns {boolean} o navegador sabe mostrar avisos? */
export function avisoSuportado() {
  return typeof Notification !== 'undefined';
}

/** @returns {boolean} ligado neste navegador (e com a permissão dada) */
export function avisoLigado() {
  try {
    return avisoSuportado() && localStorage.getItem(CHAVE) === '1' && Notification.permission === 'granted';
  } catch {
    return false;
  }
}

/**
 * Liga ou desliga. Ao ligar, pede a permissão ao navegador (precisa de um toque do usuário).
 * @param {boolean} ligar
 * @returns {Promise<'ligado' | 'desligado' | 'negado' | 'sem_suporte'>}
 */
export async function definirAviso(ligar) {
  if (!avisoSuportado()) return 'sem_suporte';
  try {
    if (!ligar) { localStorage.removeItem(CHAVE); return 'desligado'; }
    const perm = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
    if (perm !== 'granted') { localStorage.removeItem(CHAVE); return 'negado'; }
    localStorage.setItem(CHAVE, '1');
    return 'ligado';
  } catch {
    return 'negado';
  }
}

/** Compara o estado de cada live do conjunto aberto com o da leitura anterior e avisa de quem acabou de cair. */
export function verificarAvisos() {
  const setId = state.route.setId;
  if (setId === null || setId === undefined) return;
  const resumo = resumoOf(setId);
  if (!resumo || !Array.isArray(resumo.lives)) return;
  const set = state.sets.find((x) => x.id === setId);
  for (const l of resumo.lives) {
    const antes = vistos.get(l.live_id);
    vistos.set(l.live_id, l.estado);
    if (antes === undefined || QUEDA.has(antes) || !QUEDA.has(l.estado) || !avisoLigado()) continue;
    const nome = set ? (set.lives.find((/** @type {any} */ x) => x.id === l.live_id) ? liveName(set.lives.find((/** @type {any} */ x) => x.id === l.live_id)) : String(l.nome || 'Live')) : String(l.nome || 'Live');
    try {
      new Notification(l.estado === 'sem_sinal' ? 'Live sem sinal' : 'Sinal ruim', { body: `${nome}${set ? ` · ${set.name}` : ''}`, tag: `livestats-${l.live_id}` });
    } catch { /* o navegador recusou: tudo bem, o painel continua mostrando o estado */ }
  }
}
