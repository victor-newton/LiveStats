// @ts-check
// D70: pop-up "Link da coordenação". O dono escolhe o que a coordenação pode mudar (a meta sempre; cores e fonte se liberar),
// por quanto tempo o link vale e um nome para lembrar de quem é. O link completo aparece UMA vez, logo depois de criar
// (o servidor guarda só o resumo do código). A lista mostra os links ativos, quando foram abertos, e cancela cada um.

import { api } from './api.js';
import { h } from './h.js';
import { write, sessionLost } from './net.js';
import { state } from './store.js';
import { copiarTexto, toast } from './ui.js';
import { showMessage, clearMessage } from './dom.js';

const VALIDADES = /** @type {const} */ ([['12h', 'Esta transmissão (12 h)'], ['24h', '24 horas'], ['7d', '7 dias'], ['never', 'Até eu cancelar']]);

/** @type {HTMLDialogElement | null} */
let dlg = null;

/** @param {number | null} epoch */
function quando(epoch) {
  if (!epoch) return '';
  const d = new Date(epoch * 1000);
  const hoje = new Date();
  const hh = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === hoje.toDateString() ? `hoje ${hh}` : `${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} ${hh}`;
}

/** @param {number | null} epoch */
function haQuanto(epoch) {
  if (!epoch) return 'nunca aberto';
  const s = Math.max(0, Math.round(Date.now() / 1000 - epoch));
  if (s < 60) return 'aberto agora';
  if (s < 3600) return `aberto há ${Math.round(s / 60)} min`;
  if (s < 86400) return `aberto há ${Math.round(s / 3600)} h`;
  return `aberto em ${quando(epoch)}`;
}

/**
 * Abre o pop-up do conjunto `set`.
 * @param {any} set
 */
export function openCoordLinks(set) {
  if (dlg) dlg.remove();
  const erro = h('p', { class: 'msg err', role: 'alert', hidden: true });
  const nome = /** @type {HTMLInputElement} */ (h('input', { id: 'coordNome', type: 'text', maxlength: 40, autocomplete: 'off', placeholder: 'ex.: Coordenação — Júlia' }));
  const cores = /** @type {HTMLInputElement} */ (h('input', { id: 'coordCores', type: 'checkbox', checked: true }));
  const fonte = /** @type {HTMLInputElement} */ (h('input', { id: 'coordFonte', type: 'checkbox' }));
  let validade = '24h';
  const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Validade do link' }, ...VALIDADES.map(([v, t]) => {
    const b = h('button', { type: 'button', class: 'seg-btn', 'data-v': v, 'aria-pressed': String(v === validade), text: t });
    b.addEventListener('click', () => {
      validade = v;
      seg.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(/** @type {HTMLElement} */ (x).dataset.v === v)));
    });
    return b;
  }));
  const novo = h('div', { class: 'coord-novo', id: 'coordNovo', hidden: true });
  const lista = h('div', { class: 'coord-ativos', id: 'coordAtivos' });
  const criar = h('button', { type: 'button', class: 'btn btn-primary', id: 'btnCriarCoord', text: 'Criar link' });
  const fechar = h('button', { type: 'button', class: 'btn btn-ghost', text: 'Fechar' });
  const xis = h('button', { type: 'button', class: 'btn btn-ghost btn-icon', 'aria-label': 'Fechar', text: '✕' });

  const opc = (/** @type {HTMLInputElement} */ input, /** @type {string} */ titulo, /** @type {string} */ nota) =>
    h('label', { class: 'coord-opc' }, input, h('span', null, titulo, h('small', { text: nota })));
  const sempre = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', checked: true, disabled: true }));

  dlg = /** @type {HTMLDialogElement} */ (h('dialog', { class: 'coord-dlg', id: 'dlgCoord', 'aria-labelledby': 'coordTitulo' },
    h('div', { class: 'dlg-h' }, h('h3', { id: 'coordTitulo', text: `Link da coordenação · ${set.name}` }), xis),
    h('div', { class: 'dlg-b' },
      h('p', { class: 'hint', text: 'Quem abrir o link edita só os overlays deste conjunto e vê a prévia com os números ao vivo. Não precisa de conta.' }),
      h('fieldset', { class: 'coord-grp' }, h('legend', { text: 'O que pode mudar' }),
        opc(sempre, 'Meta de likes', 'sempre liberada'),
        opc(cores, 'Cores do overlay', 'cor da barra e do número'),
        opc(fonte, 'Fonte do número', 'lista fechada de fontes do sistema')),
      h('div', { class: 'coord-grp' }, h('span', { class: 'field-label', text: 'Vale por' }), seg),
      h('div', { class: 'field' }, h('label', { for: 'coordNome', text: 'Para quem (aparece só para você)' }), nome),
      erro, novo,
      h('div', { class: 'coord-grp' }, h('span', { class: 'field-label', text: 'Links ativos' }), lista)),
    h('div', { class: 'dlg-f' }, fechar, criar)));
  document.body.appendChild(dlg);

  async function carregar() {
    const resp = await api('GET', `/api/admin/sets/${set.id}/coord-links`);
    if (resp.status === 401) { sessionLost(); return; }
    if (!resp.ok || !resp.data) return;
    const links = Array.isArray(resp.data.links) ? resp.data.links : [];
    if (!links.length) { lista.replaceChildren(h('p', { class: 'hint', text: 'Nenhum link ativo.' })); return; }
    lista.replaceChildren(...links.map((/** @type {any} */ l) => {
      const perms = ['meta', l.colors ? 'cores' : '', l.font ? 'fonte' : ''].filter(Boolean).join(', ');
      const vale = l.expires_at ? `vale até ${quando(l.expires_at)}` : 'vale até cancelar';
      const cancelar = h('button', { type: 'button', class: 'btn btn-sm', text: 'Cancelar link', 'aria-label': `Cancelar o link ${l.label || l.id}` });
      cancelar.addEventListener('click', async () => {
        const r = await write('DELETE', `/api/admin/coord-links/${l.id}`, undefined, erro);
        if (r) { toast('Link cancelado'); void carregar(); }
      });
      return h('div', { class: 'coord-ativo', 'data-link': l.id },
        h('span', null, h('b', { text: l.label || `Link ${l.id}` }), h('small', { text: `${vale} · ${haQuanto(l.last_seen_at)} · ${perms}` })),
        cancelar);
    }));
  }

  criar.addEventListener('click', async () => {
    clearMessage(erro);
    criar.setAttribute('disabled', '');
    const resp = await write('POST', `/api/admin/sets/${set.id}/coord-links`,
      { label: nome.value.trim(), colors: cores.checked, font: fonte.checked, validity: validade }, erro);
    criar.removeAttribute('disabled');
    if (!resp || !resp.data || !resp.data.link) return;
    const url = `${state.publicBase}${resp.data.link.path}`;
    const copiar = h('button', { type: 'button', class: 'btn btn-primary btn-sm', id: 'btnCopiarCoord', text: 'Copiar' });
    copiar.addEventListener('click', () => void copiarTexto(url));
    novo.replaceChildren(
      h('div', { class: 'coord-link' }, h('code', { id: 'coordUrl', text: url }), copiar),
      h('small', { class: 'hint', text: 'Copie agora: por segurança, o link completo só aparece desta vez.' }));
    novo.hidden = false;
    nome.value = '';
    void carregar();
  });
  fechar.addEventListener('click', () => dlg?.close());
  xis.addEventListener('click', () => dlg?.close());
  dlg.addEventListener('close', () => { dlg?.remove(); dlg = null; });
  if (!state.publicBase) showMessage(erro, 'Defina o endereço público (PUBLIC_BASE_URL) para gerar links que funcionem fora daqui.');
  dlg.showModal();
  void carregar();
}
