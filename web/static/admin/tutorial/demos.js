// @ts-check
import { fragmento } from './fragmento.js';

// Mini animações da ajuda: um cursor percorre uma réplica em miniatura do painel e mostra o passo a passo, com legenda.
// Para criar uma nova: acrescente uma função em DEMOS (devolve motor(html, passos)) e ponha `demo: '<nome>'` no artigo.
// Cada passo: { n: rótulo, c: legenda (HTML simples), t: duração em ms, f: ação ({q, ir, clica}) }.
// Sem atributo style no HTML (CSP): use classes do tutorial.css; o CSSOM (el.style.x) é permitido.

/**
 * @typedef {{q: (s: string) => HTMLElement, ir: (s: string) => void, clica: () => void}} Ctx
 * @typedef {{n: string, c: string, t?: number, f: (x: Ctx) => void}} Passo
 * @typedef {{parar: () => void}} Player
 */

/**
 * @param {string} html miniatura do painel
 * @param {Passo[]} passos
 * @returns {Player}
 */
function motor(html, passos) {
  const stage = /** @type {HTMLElement} */ (document.getElementById('stage'));
  const desenhar = () => stage.replaceChildren(fragmento(`<div class="mini">${html}</div>${CURSOR}`));
  desenhar();
  let cur = /** @type {HTMLElement} */ (document.getElementById('cur'));
  const cap = /** @type {HTMLElement} */ (document.getElementById('cap'));
  const barra = /** @type {HTMLElement} */ (document.getElementById('barra'));
  let i = 0;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let tm;
  let rodando = true;
  const reduz = matchMedia('(prefers-reduced-motion: reduce)').matches;
  /** @param {string} s @returns {HTMLElement} */
  const q = (s) => /** @type {HTMLElement} */ (stage.querySelector(s));
  /** @param {string} sel */
  function ir(sel) {
    const e = q(sel);
    const sr = stage.getBoundingClientRect();
    const r = e.getBoundingClientRect();
    cur.style.transform = `translate(${r.left - sr.left + r.width * 0.5}px,${r.top - sr.top + r.height * 0.55}px)`;
  }
  function clica() {
    cur.classList.remove('clk');
    void cur.offsetWidth;
    cur.classList.add('clk');
  }
  function passo() {
    if (!rodando) return;
    if (i >= passos.length) { tm = setTimeout(reiniciar, 2200); return; }
    const p = passos[i];
    const n = document.createElement('span');
    n.className = 'n';
    n.textContent = p.n || '';
    const c = document.createElement('span');
    c.append(fragmento(p.c || ''));
    cap.replaceChildren(n, c);
    barra.style.width = `${Math.round(((i + 1) / passos.length) * 100)}%`;
    p.f({ q, ir, clica });
    i += 1;
    tm = setTimeout(passo, reduz ? Math.max(1200, p.t || 1100) : (p.t || 1100));
  }
  function reiniciar() {
    clearTimeout(tm);
    desenhar();
    cur = /** @type {HTMLElement} */ (document.getElementById('cur'));
    i = 0;
    cur.style.transform = 'translate(260px,250px)';
    tm = setTimeout(passo, 500);
  }
  const ctl = /** @type {HTMLElement} */ (document.querySelector('.demo .ctl'));
  ctl.addEventListener('click', (e) => {
    const b = /** @type {HTMLElement | null} */ ((/** @type {HTMLElement} */ (e.target)).closest('button'));
    if (!b) return;
    if (b.getAttribute('data-c') === 'again') {
      rodando = true;
      /** @type {HTMLElement} */ (ctl.querySelector('[data-c=play]')).textContent = 'Pausar';
      reiniciar();
    } else {
      rodando = !rodando;
      b.textContent = rodando ? 'Pausar' : 'Continuar';
      if (rodando) passo(); else clearTimeout(tm);
    }
  });
  reiniciar();
  return { parar() { rodando = false; clearTimeout(tm); } };
}

const CURSOR = '<div class="cursor" id="cur"><svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 2l7 19 2.5-7.5L20 11z" fill="#fff" stroke="#0b0c11" stroke-width="1.4"/></svg></div>';

const TELA = '<div class="mbar"><div><span class="mut mini-crumb">Conjuntos › Maratona</span><h5>Maratona</h5></div><div class="mbtns"><span class="mbtn" id="cfg">⚙ Configurar conjunto</span><span class="mbtn pri" id="add">+ Adicionar live</span></div></div>';

/** @type {Record<string, () => Player>} */
export const DEMOS = {
  apagar() {
    return motor(`${TELA}<div class="mgrid" id="conteudo"><div class="mcard"><b>Espectadores e likes</b><div class="mplot"></div></div><div class="mcard"><b>Sinal das transmissões</b><div class="mlist"><div class="mlive"><span><i class="dot yt"></i>Gaules</span><span class="ok">Bom</span></div><div class="mlive"><span><i class="dot tw"></i>Alanzoka</span><span class="ok">Bom</span></div></div></div></div>`
      + '<div class="mdlg" id="dlg"><b class="mt">Configurar conjunto</b><span class="mut">Nome</span><div class="mfield">Maratona</div><span class="mut">Meta de likes do conjunto</span><div class="mfield">15.000</div><div class="mfoot"><span class="mbtn dg" id="del">Apagar conjunto</span><span class="mbtn">Cancelar</span><span class="mbtn pri">Salvar</span></div></div><div class="mtoast" id="toast">Conjunto apagado</div>', [
      { n: '1', c: 'Abra o conjunto que quer apagar.', t: 1200, f: (x) => x.ir('h5') },
      { n: '2', c: 'Clique em <b>Configurar conjunto</b>.', t: 1300, f: (x) => { x.ir('#cfg'); setTimeout(() => { x.q('#cfg').classList.add('hot'); x.clica(); }, 700); } },
      { n: '3', c: 'A janela de configuração abre.', t: 1100, f: (x) => { x.q('#cfg').classList.remove('hot'); x.q('#dlg').classList.add('on'); } },
      { n: '4', c: 'Clique em <b>Apagar conjunto</b>, embaixo à esquerda.', t: 1500, f: (x) => { x.ir('#del'); setTimeout(() => { x.clica(); const d = x.q('#del'); d.classList.add('armed'); d.textContent = 'Confirmar: apaga o conjunto e as lives'; }, 750); } },
      { n: '5', c: 'O botão pede confirmação. Clique de novo para apagar.', t: 1500, f: (x) => { x.ir('#del'); setTimeout(x.clica, 750); } },
      { n: '6', c: 'Pronto: o conjunto e as lives foram apagados.', t: 2000, f: (x) => { x.q('#dlg').classList.remove('on'); x.q('#conteudo').classList.add('gone'); x.q('#toast').classList.add('on'); } },
    ]);
  },

  adicionar() {
    return motor(`${TELA}<div class="mcard mt12"><b>Lives</b><div class="mlist" id="lista"><div class="mlive"><span><i class="dot yt"></i>Gaules · YouTube</span><span class="mut">ao vivo</span></div></div></div>`
      + '<div class="mdlg" id="dlg"><b class="mt">Adicionar live</b><span class="mut">Link da live ou do canal</span><div class="mfield" id="campo"></div><span class="mut" id="modo"></span><div class="mfoot"><span class="mbtn">Cancelar</span><span class="mbtn pri" id="ok">Adicionar</span></div></div><div class="mtoast" id="toast">Live adicionada</div>', [
      { n: '1', c: 'Clique em <b>+ Adicionar live</b>.', t: 1300, f: (x) => { x.ir('#add'); setTimeout(() => { x.clica(); x.q('#add').classList.add('hot'); }, 700); } },
      { n: '2', c: 'Cole o link da live ou do canal.', t: 2200, f: (x) => {
        x.q('#add').classList.remove('hot');
        x.q('#dlg').classList.add('on');
        const c = x.q('#campo');
        const s = 'https://twitch.tv/alanzoka';
        let k = 0;
        c.classList.add('typed');
        setTimeout(() => x.ir('#campo'), 200);
        const iv = setInterval(() => {
          k += 2;
          c.textContent = s.slice(0, k);
          if (k >= s.length) { clearInterval(iv); c.classList.remove('typed'); x.q('#modo').textContent = 'Twitch · segue a live ativa do canal'; }
        }, 55);
      } },
      { n: '3', c: 'Clique em <b>Adicionar</b>.', t: 1300, f: (x) => { x.ir('#ok'); setTimeout(x.clica, 700); } },
      { n: '4', c: 'A live entra na lista e começa a ser lida em alguns segundos.', t: 2200, f: (x) => {
        x.q('#dlg').classList.remove('on');
        x.q('#lista').append(fragmento('<div class="mlive new"><span><i class="dot tw"></i>Alanzoka · Twitch</span><span class="mut">aguardando</span></div>'));
        x.q('#toast').classList.add('on');
      } },
    ]);
  },

  reordenar() {
    /** @param {string} id @param {string} nome @param {string} cor @param {number} span */
    const t = (id, nome, cor, span) => `<div class="tl s${span}" id="${id}"><b><i class="dot ${cor}"></i>${nome}</b><small>Bom · 4,2 Mbps</small></div>`;
    return motor(`<b>Sinal das transmissões</b><div class="tiles" id="tiles">${t('a', 'Gaules', 'yt', 2)}${t('b', 'Alanzoka', 'tw', 2)}${t('c', 'Gabepeixe', 'kk', 2)}${t('d', 'Cazé TV', 'yt', 3)}</div><div class="mtoast" id="toast">Ordem salva</div>`, [
      { n: '1', c: 'Segure o cartão que quer mudar de lugar.', t: 1300, f: (x) => { x.ir('#a'); setTimeout(() => { x.clica(); x.q('#a').classList.add('lift'); }, 700); } },
      { n: '2', c: 'Arraste. Os outros abrem espaço e o tracejado mostra onde ele cai.', t: 1700, f: (x) => {
        const a = x.q('#a');
        const g = x.q('#tiles');
        const ra = a.getBoundingClientRect();
        const rd = x.q('#d').getBoundingClientRect();
        a.style.transform = `translate(${Math.round(rd.left - ra.left + rd.width * 0.25)}px,${Math.round(rd.top - ra.top + 4)}px)`;
        x.ir('#d');
        setTimeout(() => {
          const v = document.createElement('div');
          v.className = 'tl vaga s3';
          v.textContent = ' ';
          g.appendChild(v);
          for (const id of ['#b', '#c', '#d']) { const e = x.q(id); e.classList.remove('s2'); e.classList.add('s3'); }
          a.style.position = 'absolute';
          a.style.width = '45%';
        }, 500);
      } },
      { n: '3', c: 'Solte. A ordem é salva na hora.', t: 2000, f: (x) => {
        const a = x.q('#a');
        const v = /** @type {HTMLElement} */ (x.q('#tiles').querySelector('.vaga'));
        a.classList.remove('lift', 's2');
        a.classList.add('s3');
        a.style.position = '';
        a.style.width = '';
        a.style.transform = '';
        v.replaceWith(a);
        x.q('#toast').classList.add('on');
      } },
    ]);
  },
};
