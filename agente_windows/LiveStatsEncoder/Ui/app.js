'use strict';
// Ponte com o programa: tudo em JSON por postMessage. Nada daqui sai do computador.
const host = window.chrome && window.chrome.webview;
const enviar = (o) => host && host.postMessage(o);
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = (v, d = 0) => Number(v).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
const ROT = { obs: 'OBS', vmix: 'vMix', blackmagic: 'Blackmagic' };
const PORTA = { obs: 4455, vmix: 8088, blackmagic: 80 };

let S = null;        // último estado do programa
let tela = null;     // tela montada (conectar | lista)
let sigLista = '';
let modal = null;    // estado do diálogo de aparelho

// ---------------------------------------------------------------- janela
$('#bMin').onclick = () => enviar({ a: 'minimizar' });
$('#bFecha').onclick = () => enviar({ a: 'fechar' });
$('#bar').addEventListener('mousedown', (e) => { if (!e.target.closest('button') && e.button === 0) enviar({ a: 'arrastar' }); });

if (host) host.addEventListener('message', (e) => {
  const m = e.data;
  if (m.t === 'state') estado(m);
  else if (m.t === 'teste') resultadoTeste(m);
  else if (m.t === 'editar') abrirDialogo(m.device);
  else if (m.t === 'pinErro') { const el = $('#pinErro'); if (el) el.textContent = m.msg; const p = $('#pin'); if (p) p.focus(); }
});

function estado(m) {
  S = m;
  const t = m.tela;
  if (t !== tela) { tela = t; sigLista = ''; if (t === 'conectar') montarConectar(); else montarLista(); }
  if (t === 'lista') atualizarLista();
}

// ---------------------------------------------------------------- 1. primeira vez
function montarConectar() {
  $('#app').innerHTML =
    '<div class="win-body">' +
    '<h3>Conectar este computador</h3>' +
    '<div class="field"><label for="pin">PIN do conjunto (gerado no painel, em Monitor de sinal)</label><input id="pin" class="pin-in" type="text" placeholder="XXXX-XXXX-XXXX" maxlength="20" autocomplete="off" spellcheck="false"></div>' +
    '<div class="field"><label for="end">Endereço do servidor</label><input id="end" type="text" autocomplete="off" spellcheck="false"></div>' +
    '<button class="btn btn-primary wide" type="button" id="bConectar">Conectar</button>' +
    '<p class="msg err" id="pinErro"></p>' +
    '</div>' +
    '<div class="win-foot"><span>Versão ' + esc(S.versao) + '</span><span>Nada é enviado antes de conectar</span></div>';
  $('#end').value = S.serverUrl;
  const ir = () => enviar({ a: 'conectar', pin: $('#pin').value, url: $('#end').value });
  $('#bConectar').onclick = ir;
  $('#pin').addEventListener('keydown', (e) => { if (e.key === 'Enter') ir(); });
  $('#end').addEventListener('keydown', (e) => { if (e.key === 'Enter') ir(); });
  $('#pin').focus();
}

// ---------------------------------------------------------------- 2/3. lista
function montarLista() {
  $('#app').innerHTML =
    '<div class="win-body">' +
    '<div class="row sp"><h3>Aparelhos</h3><span id="pilSrv"></span></div>' +
    '<div id="alerta"></div>' +
    '<div class="lista" id="lista"></div>' +
    '<div class="row"><button class="btn btn-primary" type="button" id="bAdd">Adicionar aparelho</button><button class="btn btn-ghost" type="button" id="bPin">Trocar PIN</button></div>' +
    '</div>' +
    '<div class="win-foot"><span id="fRes"></span><label><input type="checkbox" id="bAuto"> Iniciar com o Windows</label></div>';
  $('#bAdd').onclick = () => abrirDialogo(null);
  $('#bPin').onclick = () => enviar({ a: 'trocarPin' });
  $('#bAuto').onchange = (e) => enviar({ a: 'autostart', on: e.target.checked });
}

function pilulaServidor(sv) {
  const mapa = {
    conectado: ['mon-bom', 'Conectado ao servidor'], semconexao: ['mon-ruim', 'Sem conexão com o servidor'],
    pinrecusado: ['mon-ruim', 'PIN recusado'], pausado: ['mon-atencao', 'Envio pausado'],
  };
  const [c, t] = mapa[sv] || ['mon-inativa', 'Sem PIN'];
  return '<span class="pill ' + c + '"><i class="dot"></i><span class="pill-text">' + t + '</span></span>';
}

function atualizarLista() {
  const d = S;
  $('#bAuto').checked = !!d.autostart;
  const ult = d.ultimoEnvioS == null ? 'nenhum envio ainda' : 'último envio há ' + d.ultimoEnvioS + ' s';
  $('#fRes').textContent = d.server === 'pinrecusado' ? 'PIN recusado? Gere outro no painel' : d.devices.length + ' de ' + d.limite + ' aparelhos · ' + ult;
  const sig = JSON.stringify([d.server, d.detalhe, d.devices]);
  if (sig === sigLista) return;
  sigLista = sig;
  $('#pilSrv').innerHTML = pilulaServidor(d.server);
  let al = '';
  if (d.server === 'semconexao')
    al = '<div class="mon-alert err" role="status">Sem conexão com o servidor. Verifique a internet. Os dados ficam guardados por até 10 minutos e seguem quando a conexão voltar.<div class="row"><button class="btn" type="button" id="bTentar">Tentar de novo</button></div></div>';
  else if (d.server === 'pinrecusado')
    al = '<div class="mon-alert err" role="status">PIN recusado: confira se é o PIN atual do conjunto. Gere outro no painel e use Trocar PIN.<div class="row"><button class="btn" type="button" id="bTrocar2">Trocar PIN</button></div></div>';
  $('#alerta').innerHTML = al;
  const t = $('#bTentar'); if (t) t.onclick = () => enviar({ a: 'tentarDeNovo' });
  const t2 = $('#bTrocar2'); if (t2) t2.onclick = () => enviar({ a: 'trocarPin' });
  const foco = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.key : null;
  const ord = d.devices.slice().sort((a, b) => (b.problema - a.problema) || a.name.localeCompare(b.name));
  $('#lista').innerHTML = ord.map(linha).join('');
  document.querySelectorAll('#lista .dev').forEach((el) => {
    const k = el.dataset.key;
    const abrir = () => enviar({ a: 'editar', key: k });
    el.onclick = (e) => { if (!e.target.closest('[data-ligar]')) abrir(); };
    el.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); abrir(); } };
    if (k === foco) el.focus();
  });
  document.querySelectorAll('#lista [data-ligar]').forEach((b) => {
    b.onclick = (e) => { e.stopPropagation(); const s = b.parentElement.querySelector('span'); s.textContent = s.dataset.mais; b.hidden = true; };
  });
}

function pilula(c, t) { return '<span class="pill ' + c + '"><i class="dot"></i><span class="pill-text">' + t + '</span></span>'; }

function linha(v) {
  let pil, corpo = '';
  const stat = (r, val) => '<span class="mon-stat"><small>' + r + '</small><b class="num">' + val + '</b></span>';
  const acao = (btn, txt, extra) => '<div class="acao">' + btn + '<span' + (extra || '') + '>' + txt + '</span></div>';
  const obs = v.kind === 'obs';
  if (v.rejeicao === 'limite') {
    pil = pilula('mon-atencao', 'Limite atingido');
    corpo = acao('', 'Este conjunto já tem o máximo de aparelhos. Remova um para este aparecer no painel.');
  } else {
    switch (v.situacao) {
      case 'transmitindo': {
        pil = pilula('mon-bom', 'Transmitindo');
        const st = [];
        if (v.bitrate != null) st.push(stat('Bitrate', nf(v.bitrate) + ' kbps'));
        if (v.lost != null) st.push(stat('Perdidos', nf(v.lost, v.lost < 10 && v.lost % 1 ? 1 : 0) + '%'));
        if (v.fps != null) st.push(stat('FPS', nf(v.fps, 1)));
        if (v.cache != null) st.push(stat('Cache', nf(v.cache) + '%'));
        corpo = st.length ? '<div class="mon-stats">' + st.join('') + '</div>' : acao('', v.kind === 'vmix' ? 'Pela rede o vMix só informa se está transmitindo.' : '');
        break;
      }
      case 'parado': pil = pilula('mon-inativa', 'Parado'); if (v.detalhe) corpo = acao('', esc(v.detalhe)); break;
      case 'conectando': pil = pilula('mon-atencao', 'Conectando'); break;
      case 'interrompido': pil = pilula('mon-ruim', 'Interrompido'); corpo = acao('', esc(v.detalhe || 'A transmissão foi interrompida.')); break;
      case 'senha_recusada':
        pil = pilula('mon-atencao', 'Senha recusada');
        corpo = acao('<button class="btn" type="button">' + (v.kind === 'vmix' ? 'Editar usuário e senha' : 'Editar senha') + '</button>',
          v.kind === 'vmix' ? 'Confira usuário e senha em Web Controller no vMix.' : 'Confira a senha do WebSocket deste ' + (obs ? 'OBS' : 'aparelho') + '.');
        break;
      case 'ws_desligado':
        pil = pilula('mon-atencao', 'WebSocket desligado');
        corpo = '<div class="acao"><button class="btn" type="button" data-ligar>Ver como ligar</button><span data-mais="No OBS: Ferramentas, Configurações do Servidor WebSocket, marque &quot;Ativar Servidor WebSocket&quot; e confira a porta ' + esc(v.porta) + '.">No OBS: Ferramentas, Configurações do Servidor WebSocket, "Ativar".</span></div>';
        break;
      case 'inacessivel':
        pil = pilula('mon-ruim', 'Não encontrado');
        corpo = acao('<button class="btn" type="button">Editar IP</button>', 'Confira o IP e se o aparelho está na mesma rede deste computador.');
        break;
      default: pil = pilula('mon-inativa', 'Consultando');
    }
  }
  return '<div class="dev clic" tabindex="0" role="button" data-key="' + esc(v.key) + '" aria-label="Editar ' + esc(v.name) + '">' +
    '<div class="row sp"><div class="nome"><b>' + esc(v.name) + '</b><small>' + esc(v.endereco) + '</small></div>' + pil + '</div>' + corpo + '</div>';
}

// ---------------------------------------------------------------- 4. adicionar / editar aparelho
const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
function validarIp(ip) {
  ip = ip.trim();
  if (!ip) return { vazio: true };
  if (ip.toLowerCase() === 'localhost') return {};
  if (/^[\d.]+$/.test(ip) && ip.split('.').length !== 4) return { erro: 'IP incompleto: faltam números (exemplo 192.168.1.21).' };
  const m = IPV4.exec(ip);
  if (!m || m.slice(1).some((x) => +x > 255)) return { erro: 'IP inválido: use quatro números de 0 a 255 (exemplo 192.168.1.21).' };
  const [a, b] = [+m[1], +m[2]];
  const priv = a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  return priv ? {} : { erro: 'Só são aceitos IPs da rede local (192.168.x.x, 10.x.x.x, 172.16 a 31.x.x) ou localhost.' };
}
const portaOk = (p) => /^\d+$/.test(p.trim()) && +p >= 1 && +p <= 65535;

function abrirDialogo(dev) {
  modal = { edit: !!dev, key: dev ? dev.key : null, kind: dev ? dev.kind : 'obs', nomeManual: !!dev, confirmaRemover: false, testando: false };
  const m = $('#modal'); m.hidden = false;
  desenharDialogo(dev);
}

function nomePadrao() { return ROT[modal.kind] + ' · ' + (($('#ip').value || '').trim() || 'aparelho'); }

function desenharDialogo(dev) {
  const k = modal.kind;
  const tipos = ['obs', 'vmix', 'blackmagic'].map((t) =>
    '<button class="mon-lg" role="radio" aria-checked="' + (t === k) + '" aria-pressed="' + (t === k) + '" type="button" data-tipo="' + t + '"><i class="mon-lg-dot"></i>' + ROT[t] + '</button>').join('');
  $('#modal').innerHTML =
    '<div class="scrim"><div class="win" role="dialog" aria-label="' + (modal.edit ? 'Editar aparelho' : 'Adicionar aparelho') + '">' +
    '<div class="win-bar"><span>' + (modal.edit ? 'Editar aparelho' : 'Adicionar aparelho') + '</span><span class="btns"><button type="button" id="mFecha" aria-label="Fechar">×</button></span></div>' +
    '<div class="win-body" id="mCorpo">' +
    '<div class="field"><span class="field-label" id="tp-l">Tipo</span><div class="tipo" role="radiogroup" aria-labelledby="tp-l">' + tipos + '</div></div>' +
    '<div class="row2"><div class="field"><label for="ip">IP</label><input id="ip" type="text" autocomplete="off" spellcheck="false" aria-describedby="ip-e"></div><div class="field"><label for="pt">Porta</label><input id="pt" type="text" inputmode="numeric" autocomplete="off"></div></div>' +
    '<p id="ip-e" class="msg err" hidden></p>' +
    '<div class="field" id="fUser" hidden><label for="us">Usuário do vMix (padrão admin)</label><input id="us" type="text" autocomplete="off" spellcheck="false"></div>' +
    '<div class="field" id="fSenha"><label for="sn" id="snRot"></label><div class="pwd-row"><input id="sn" type="password" autocomplete="off"><button class="btn" type="button" id="bMostrar" aria-label="Mostrar senha">Mostrar</button></div></div>' +
    '<div class="field"><label for="nm">Nome na lista</label><input id="nm" type="text" maxlength="60" autocomplete="off"></div>' +
    '<div class="row"><button class="btn btn-primary" type="button" id="bTestar" disabled>' + (modal.edit ? 'Testar e salvar' : 'Testar e adicionar') + '</button><button class="btn btn-ghost" type="button" id="bCancelar">Cancelar</button>' +
    (modal.edit ? '<button class="btn btn-ghost" type="button" id="bRemover">Remover aparelho</button>' : '') + '</div>' +
    '<p class="hint">O botão só liga com IP e porta válidos. Ao escolher o tipo, a porta padrão é preenchida (OBS 4455, vMix 8088, Blackmagic 80) e a senha só aparece no OBS e no vMix.</p>' +
    '</div></div></div>';
  if (dev) { $('#ip').value = dev.host; $('#pt').value = dev.port; $('#us').value = dev.user || 'admin'; $('#sn').value = dev.password || ''; $('#nm').value = dev.name; }
  else { $('#pt').value = PORTA[k]; $('#us').value = 'admin'; }
  $('#mFecha').onclick = $('#bCancelar').onclick = fecharDialogo;
  document.querySelectorAll('[data-tipo]').forEach((b) => b.onclick = () => escolherTipo(b.dataset.tipo));
  $('#ip').oninput = $('#pt').oninput = revalidar;
  $('#nm').oninput = () => { modal.nomeManual = true; };
  $('#bMostrar').onclick = () => { const s = $('#sn'); const ver = s.type === 'password'; s.type = ver ? 'text' : 'password'; $('#bMostrar').textContent = ver ? 'Ocultar' : 'Mostrar'; $('#bMostrar').setAttribute('aria-label', ver ? 'Ocultar senha' : 'Mostrar senha'); };
  $('#bTestar').onclick = testar;
  const r = $('#bRemover'); if (r) r.onclick = () => {
    if (!modal.confirmaRemover) { modal.confirmaRemover = true; r.textContent = 'Confirmar remoção'; return; }
    enviar({ a: 'remover', key: modal.key }); fecharDialogo();
  };
  aplicarTipo();
  $('#ip').focus();
}

function aplicarTipo() {
  const k = modal.kind;
  $('#fUser').hidden = k !== 'vmix';
  $('#fSenha').hidden = k === 'blackmagic';
  $('#snRot').textContent = k === 'obs' ? 'Senha do WebSocket (só OBS)' : 'Senha do vMix (opcional)';
  document.querySelectorAll('[data-tipo]').forEach((b) => { const on = b.dataset.tipo === k; b.setAttribute('aria-pressed', on); b.setAttribute('aria-checked', on); });
  revalidar();
}

function escolherTipo(t) {
  modal.kind = t; $('#pt').value = PORTA[t]; aplicarTipo();
}

function revalidar() {
  const ip = validarIp($('#ip').value);
  const e = $('#ip-e');
  e.hidden = !ip.erro; e.textContent = ip.erro || '';
  $('#ip').setAttribute('aria-invalid', ip.erro ? 'true' : 'false');
  if (!modal.nomeManual) $('#nm').value = nomePadrao();
  $('#bTestar').disabled = modal.testando || ip.vazio || !!ip.erro || !portaOk($('#pt').value);
}

function fecharDialogo() { modal = null; $('#modal').hidden = true; $('#modal').innerHTML = ''; }

function testar() {
  const dev = {
    key: modal.key, kind: modal.kind, host: $('#ip').value.trim(), port: +$('#pt').value, name: $('#nm').value.trim() || nomePadrao(),
    user: modal.kind === 'vmix' ? $('#us').value.trim() || 'admin' : '', password: modal.kind === 'blackmagic' ? '' : $('#sn').value,
  };
  modal.testando = true; modal.ultimo = dev;
  const end = dev.host + ':' + dev.port;
  $('#mCorpo').innerHTML =
    '<div class="row"><span class="spin" aria-hidden="true"></span><b>Testando ' + esc(end) + '…</b></div>' +
    '<p class="hint">Espera até 5 s. Se responder, o aparelho entra na lista. Se não, o motivo aparece aqui: senha recusada, porta fechada ou sem resposta.</p>';
  enviar({ a: 'testar', device: dev });
}

function resultadoTeste(m) {
  if (!modal) return;
  modal.testando = false;
  const dev = modal.ultimo;
  if (m.ok) {
    $('#mCorpo').innerHTML = '<div class="row"><b>' + esc(dev.host + ':' + dev.port) + '</b></div><p class="msg ok">' + esc(m.msg) + '</p>';
    setTimeout(fecharDialogo, 1100);
  } else {
    $('#mCorpo').innerHTML = '<div class="row"><b>' + esc(dev.host + ':' + dev.port) + '</b></div><p class="msg err">' + esc(m.msg) + '</p>' +
      '<div class="row"><button class="btn" type="button" id="bVoltar">Voltar</button><button class="btn btn-ghost" type="button" id="bCancelar2">Cancelar</button></div>';
    $('#bVoltar').onclick = () => { modal.nomeManual = true; desenharDialogo(dev); };
    $('#bCancelar2').onclick = fecharDialogo;
  }
}

document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && modal) fecharDialogo(); });
enviar({ a: 'pronto' });
