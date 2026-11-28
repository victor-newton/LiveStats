// @ts-check
// Conteúdo da ajuda (/tutorial). Para acrescentar ou mudar um artigo, edite só este arquivo:
//  - SECOES: o índice (seção > artigos). `f` = recurso que o mestre libera por conta (contador, chat, monitor, telegram) ou null;
//    `demo` = nome de uma animação de demos.js; `tag` = selo no índice (ex.: "novo"); `esq: true` = ainda sem texto (mostra o aviso).
//  - CORPO: o texto do artigo em HTML simples (h2, p, ol.passos, .dica, .alerta, .k para botões e teclas, table).
//  - TELAS: telas reais do painel mostradas ANTES do texto do artigo (figuras e abas de telas); CORPO também aceita <div data-abas="nome"></div>.
//  - ABAS: grupos de telas com abas (prints em tutorial/img/, gerados por tests/web/gerar_prints_v5.py com dados de exemplo).
//  - REL: "veja também".
//  - ATUALIZADO: data mostrada no rodapé dos artigos; mude junto com cada alteração do conteúdo.
// Sem atributo style nem script no HTML daqui (a CSP do painel bloqueia).

export const ATUALIZADO = '28/11/2026';

/** Pasta dos prints (arquivos .png em web/static/admin/tutorial/img/). */
export const IMG = '/admin-assets/tutorial/img/';

/**
 * Figura com uma tela real do painel. `url` põe a barra de endereço; `rola` = print alto, mostrado numa janela com rolagem.
 * @param {string} nome @param {string} alt @param {string} legenda @param {string} [url] @param {boolean} [rola]
 */
function fig(nome, alt, legenda, url = '', rola = false) {
  const barra = url ? `<div class="janela-bar"><i></i><i></i><i></i><span>${url}</span></div>` : '';
  return `<figure class="fig"><div class="janela${rola ? ' rolavel' : ''}">${barra}<img src="${IMG}${nome}.png" alt="${alt}" loading="lazy"></div><figcaption>${legenda}</figcaption></figure>`;
}

/** @typedef {{id: string, t: string, f: string | null, lead: string, demo?: string, tag?: string, esq?: boolean}} Artigo */

/** @type {{t: string, a: Artigo[]}[]} */
export const SECOES = [
  { t: 'Primeiros passos', a: [
    { id: 'entrar', t: 'Entrar no painel', f: null, lead: 'Como acessar o LiveStats com o seu usuário e senha.' },
    { id: 'navegar', t: 'Conhecendo o painel', f: null, tag: 'telas', lead: 'O que tem em cada tela: Início, o conjunto e suas abas, Contador e Conta.' },
    { id: 'senha', t: 'Trocar a senha', f: null, lead: 'Onde trocar a sua senha.' },
  ] },
  { t: 'Conjuntos', a: [
    { id: 'criar-conjunto', t: 'Criar um conjunto', f: null, lead: 'Um conjunto junta as lives de um evento para somar espectadores e likes.' },
    { id: 'configurar-conjunto', t: 'Configurar um conjunto', f: null, lead: 'Nome, meta de likes, fonte e cor do overlay, e o chat do conjunto.' },
    { id: 'apagar-conjunto', t: 'Apagar um conjunto', f: null, demo: 'apagar', lead: 'Remove o conjunto e todas as lives dele. Não dá para desfazer.' },
    { id: 'reordenar', t: 'Reordenar as lives', f: null, demo: 'reordenar', tag: 'novo', lead: 'Arraste uma live para mudar a ordem no painel.' },
  ] },
  { t: 'Meta de likes e coordenação', a: [
    { id: 'meta-lapis', t: 'Trocar a meta de likes', f: null, tag: 'novo', lead: 'O lápis ao lado dos likes muda a meta em dois toques, com atalhos e Desfazer.' },
    { id: 'coordenacao', t: 'Link da coordenação', f: null, tag: 'novo', lead: 'Um link para quem coordena a transmissão mudar a meta e ver a prévia ao vivo, sem acesso ao painel.' },
  ] },
  { t: 'Lives', a: [
    { id: 'adicionar-live', t: 'Adicionar uma live', f: null, demo: 'adicionar', lead: 'Cole o link do YouTube, da Twitch ou do Kick.' },
    { id: 'canal-ou-live', t: 'Link do canal ou da live?', f: null, lead: 'A diferença entre acompanhar sempre a live ativa do canal e uma live específica.' },
    { id: 'remover-live', t: 'Remover uma live', f: null, lead: 'Tira a live do conjunto. As outras continuam.' },
    { id: 'foto-canal', t: 'Foto do canal', f: null, tag: 'novo', lead: 'A foto do canal aparece ao lado do logo da plataforma.' },
  ] },
  { t: 'Overlays e links', a: [
    { id: 'links', t: 'Links do conjunto e da live', f: null, lead: 'Onde ficam os links para o OBS e o vMix, e o botão Copiar.' },
    { id: 'espectadores', t: 'Overlay de espectadores', f: null, lead: 'Total ou por plataforma, com ou sem ícone.' },
    { id: 'modelos', t: 'Visual dos overlays', f: null, tag: 'novo', lead: 'O botão Visual ao lado do Copiar: modelo, fonte e cores de cada overlay, num editor só.' },
    { id: 'overlays-exemplos', t: 'Como ficam os overlays', f: null, tag: 'telas', lead: 'Veja os overlays de likes, espectadores, contador e os 11 temas do chat.' },
    { id: 'obs', t: 'Colocar no OBS e no vMix', f: null, lead: 'Passo a passo para adicionar o overlay como fonte de navegador.' },
  ] },
  { t: 'Estatísticas', a: [
    { id: 'grafico', t: 'Gráfico de espectadores e likes', f: null, lead: 'Períodos, a live inteira, a dica com o valor exato e exportar em PNG.' },
  ] },
  { t: 'Contador de inscritos', a: [
    { id: 'contador', t: 'Configurar o contador', f: 'contador', lead: 'Cookies do YouTube Studio, canal escolhido e o overlay do contador.' },
  ] },
  { t: 'Chat unificado', a: [
    { id: 'chat', t: 'Ligar o chat do conjunto', f: 'chat', lead: 'Junta o chat das lives num overlay, com 16 temas, fonte e cores.' },
  ] },
  { t: 'Monitor de sinal', a: [
    { id: 'monitor', t: 'Entendendo o monitor', f: 'monitor', lead: 'Bitrate, latência e o estado de cada live: Bom, Atenção, Ruim e Sem sinal.' },
    { id: 'sinal-tela-cheia', t: 'Sinal em tela cheia', f: 'monitor', tag: 'novo', lead: 'Uma tela para a régie, com o gráfico de constância do bitrate de cada live.' },
    { id: 'limiares', t: 'Ajustar os limites', f: 'monitor', lead: 'Quando uma live fica em Atenção ou Ruim.' },
  ] },
  { t: 'Alertas por Telegram', a: [
    { id: 'telegram', t: 'Ligar o Telegram a um conjunto', f: 'telegram', lead: 'Receba avisos e consulte o estado das lives pelo bot @VitexStats_bot.' },
    { id: 'telegram-grupo', t: 'Usar o bot num grupo', f: 'telegram', lead: 'Adicionar o bot ao grupo e ligar só os conjuntos daquele grupo.' },
    { id: 'telegram-comandos', t: 'Comandos do bot', f: 'telegram', lead: '/start, /status, /conjuntos e /parar.' },
  ] },
  { t: 'Solução de problemas', a: [
    { id: 'sem-dados', t: 'A live aparece "Sem dados"', f: null, lead: 'O que significa e o que fazer.' },
    { id: 'contador-conectando', t: 'O contador não atualiza', f: 'contador', lead: 'Cookies expirados e como renovar.' },
  ] },
];

/** Nome de cada recurso liberável, usado na mensagem de "contate o administrador". */
export const NOMES = { contador: 'Contador de inscritos', chat: 'Chat unificado', monitor: 'Monitor de sinal', telegram: 'Alertas por Telegram' };

/** Para onde o botão "Abrir no painel" leva, por artigo (padrão: a lista de conjuntos). */
export const DESTINO = { 'meta-lapis': '/inicio', coordenacao: '/inicio', contador: '/contador', 'contador-conectando': '/contador', entrar: '/inicio', navegar: '/inicio', senha: '/conta' };

/** Grupos de telas com abas. `janela` = moldura de navegador com o endereço; cada item: t (aba), img (arquivo), url, leg, rola. */
export const ABAS = {
  tour: { rotulo: 'Telas do painel', janela: true, itens: [
    { t: 'Início', img: 'visao-geral', url: '/inicio', leg: 'A lista dos seus conjuntos: os ao vivo em cartões, do maior público para o menor, e embaixo os que estão sem live. Novo conjunto fica no canto de cima.' },
    { t: 'Dentro de um conjunto', img: 'conjunto', url: '/conjuntos/1', rola: true, leg: 'Quatro números no topo, o gráfico de espectadores e likes e a tabela de lives com sinal e participação. As abas fixas no alto levam a Sinal, Alertas, Chat e Links. Role a imagem para ver tudo.' },
    { t: 'Meta de likes', img: 'meta-lapis', url: '/conjuntos/1', leg: 'O lápis ao lado dos likes abre o editor rápido da meta, com atalhos e Desfazer.' },
    { t: 'Link da coordenação', img: 'link-coordenacao', url: '/conjuntos/1', leg: 'Gera o link para quem coordena a transmissão: o que pode mudar, por quanto tempo vale e quem recebeu.' },
    { t: 'Tela da coordenação', img: 'coordenacao', url: '/coordenacao', leg: 'A prévia do overlay ao vivo. As mudanças ficam como rascunho até Aplicar no ar.' },
    { t: 'Sinal', img: 'monitor', url: '/conjuntos/1/monitor', rola: true, leg: 'Bitrate, latência e saúde de cada live, a comparação entre elas, os eventos e os limites de Atenção e Ruim. Role a imagem para ver tudo.' },
    { t: 'Sinal em tela cheia', img: 'sinal-tela-cheia', url: '/conjuntos/1/monitor', leg: 'Um bloco por live com a constância do bitrate. A borda amarela avisa quando alguma live sai do normal.' },
    { t: 'Alertas por Telegram', img: 'alertas-telegram', url: '/conjuntos/1/alertas', rola: true, leg: 'Liga o conjunto ao Telegram, mostra os comandos do bot e escolhe quando avisar. Role a imagem para ver tudo.' },
    { t: 'Contador', img: 'inscritos', url: '/contador', rola: true, leg: 'O número de inscritos do seu canal e os links do overlay do contador.' },
    { t: 'Conta', img: 'conta', url: '/conta', leg: 'Trocar a senha, ligar o aviso no navegador e sair.' },
  ] },
  grafico: { rotulo: 'Abas do gráfico', janela: true, itens: [
    { t: 'Público', img: 'conjunto-publico', url: '/conjuntos/1', leg: 'Espectadores e likes ao longo do tempo. A meta de likes fica no número do topo.' },
    { t: 'Bitrate', img: 'conjunto-bitrate', url: '/conjuntos/1', leg: 'Uma linha por live, em Mbps, no mesmo período escolhido.' },
    { t: 'Latência', img: 'conjunto-latencia', url: '/conjuntos/1', leg: 'O atraso até o público, em segundos, de cada live.' },
  ] },
  overlays: { rotulo: 'Overlays', janela: false, itens: [
    { t: 'Likes e meta', img: 'overlay-likes', leg: 'Likes com a barra da meta. Endereço: overlay de likes / meta (da live ou do conjunto).' },
    { t: 'Espectadores', img: 'overlay-views', leg: 'O número de espectadores agora, somando as lives do conjunto.' },
    { t: 'Com ícone', img: 'overlay-views-icone', leg: 'O mesmo, com o ícone das plataformas que estão ao vivo (botão Icone ao lado do Copiar).' },
    { t: 'Só uma plataforma', img: 'overlay-views-twitch', leg: 'Espectadores só da Twitch, com ícone. Troque twitch por youtube ou kick no endereço.' },
    { t: 'Contador de inscritos', img: 'overlay-contador', leg: 'O número de inscritos do canal, animado. Endereço: /contador.' },
  ] },
  espectadores: { rotulo: 'Variações do overlay de espectadores', janela: false, itens: [
    { t: 'Total', img: 'overlay-views', leg: 'Total do conjunto.' },
    { t: 'Com ícone', img: 'overlay-views-icone', leg: 'Com o ícone das plataformas ao vivo (&icone=1).' },
    { t: 'Só Twitch', img: 'overlay-views-twitch', leg: 'Só de uma plataforma, com ícone (&plataforma=twitch&icone=1).' },
  ] },
  modelos: { rotulo: 'Alguns modelos', janela: false, itens: [
    { t: 'Placa (likes)', img: 'modelo-likes-placa', leg: 'Likes no modelo Placa, com o nome da meta (&modelo=placa&nome=Meta%20do%20dia).' },
    { t: 'Linha (likes)', img: 'modelo-likes-linha', leg: 'Likes no modelo Linha: número fino e um fio com a porcentagem (&modelo=linha).' },
    { t: 'Por plataforma', img: 'modelo-views-plataformas', leg: 'Espectadores separados por plataforma (&modelo=plataformas).' },
    { t: 'Marco (contador)', img: 'modelo-contador-marco', leg: 'Contador de inscritos com a barra até o próximo marco (&modelo=marco).' },
  ] },
  temaslink: { rotulo: 'Os 5 temas novos do chat', janela: false, itens: [
    { t: 'Coluna', img: 'chat-tema-coluna', leg: 'Tema Coluna (&tema=coluna).' },
    { t: 'Placas', img: 'chat-tema-placas', leg: 'Tema Placas (&tema=placas).' },
    { t: 'Linha', img: 'chat-tema-linha', leg: 'Tema Linha (&tema=linha).' },
    { t: 'Divisor', img: 'chat-tema-divisor', leg: 'Tema Divisor (&tema=divisor).' },
    { t: 'Cápsula', img: 'chat-tema-capsula', leg: 'Tema Cápsula (&tema=capsula).' },
  ] },
  temas: { rotulo: 'Temas do chat', janela: false, itens: [
    { t: 'Cartoon', img: 'chat-tema-cartoon', leg: 'Tema Cartoon (&tema=cartoon).' },
    { t: 'Adesivo', img: 'chat-tema-adesivo', leg: 'Tema Adesivo (&tema=adesivo).' },
    { t: 'Pixel', img: 'chat-tema-pixel', leg: 'Tema Pixel (&tema=pixel).' },
    { t: 'Post-it', img: 'chat-tema-postit', leg: 'Tema Post-it (&tema=postit).' },
    { t: 'Chiclete', img: 'chat-tema-chiclete', leg: 'Tema Chiclete (&tema=chiclete).' },
    { t: 'Clássico', img: 'chat-tema-classico', leg: 'Tema Clássico (&tema=classico).' },
    { t: 'Balão', img: 'chat-tema-balao', leg: 'Tema Balão (&tema=balao).' },
    { t: 'Vidro', img: 'chat-tema-vidro', leg: 'Tema Vidro (&tema=vidro).' },
    { t: 'Minimal', img: 'chat-tema-minimal', leg: 'Tema Minimal (&tema=minimal).' },
    { t: 'Terminal', img: 'chat-tema-terminal', leg: 'Tema Terminal (&tema=terminal).' },
    { t: 'Rodapé', img: 'chat-tema-rodape', leg: 'Tema Rodapé: um letreiro horizontal que rola, bom para uma faixa baixa e larga (&tema=rodape).' },
  ] },
};

/** Telas reais mostradas antes do texto de cada artigo. @type {Record<string, string>} */
export const TELAS = {
  'entrar': fig('login', 'Tela de entrada do painel', 'A tela de entrada: usuário e senha.', '/inicio'),
  'navegar': `<div data-abas="tour"></div><h2>No celular</h2><p>As seções ficam numa barra fixa embaixo da tela, as abas do conjunto ficam fixas no alto (sem rolagem lateral) e todas as telas funcionam no celular.</p><div class="par">${fig('celular-inicio', 'Início no celular', 'Início')}${fig('celular-conjunto', 'Conjunto no celular', 'Conjunto')}${fig('celular-monitor', 'Sinal no celular', 'Sinal')}${fig('celular-coordenacao', 'Coordenação no celular', 'Coordenação')}</div>`,
  'senha': fig('conta', 'Tela Conta', 'A aba Conta, com o cartão Trocar senha.', '/conta'),
  'criar-conjunto': fig('visao-geral', 'Início', 'O Início, com o botão Novo conjunto no canto de cima.', '/inicio'),
  'configurar-conjunto': fig('configurar-conjunto', 'Janela Configurar conjunto', 'A janela Configurar conjunto.'),
  'adicionar-live': fig('adicionar-live', 'Janela Adicionar live', 'A janela Adicionar live: o painel reconhece a plataforma pelo link.'),
  'foto-canal': fig('conjunto', 'Tabela de lives com a foto do canal', 'A foto de cada canal aparece ao lado do logo da plataforma (aqui, círculos de exemplo).', '/conjuntos/1', true),
  'meta-lapis': fig('meta-lapis', 'Editor rápido da meta de likes', 'O lápis ao lado dos likes abre o editor da meta.', '/conjuntos/1'),
  'coordenacao': `${fig('link-coordenacao', 'Pop-up Link da coordenação', 'Link da coordenação, no cabeçalho do conjunto.', '/conjuntos/1')}${fig('coordenacao', 'Tela da coordenação', 'O que a pessoa vê ao abrir o link, sem conta.', '/coordenacao')}`,
  'sinal-tela-cheia': fig('sinal-tela-cheia', 'Sinal em tela cheia', 'A tela cheia do Sinal: um bloco por live, com a constância do bitrate.'),
  'links': `${fig('links-conjunto', 'Aba Links do conjunto', 'A aba Links do conjunto: os overlays com a miniatura, Visual e Copiar; embaixo, os dados em JSON.', '/conjuntos/1/links', true)}${fig('live-expandida', 'Live aberta com os links', 'Na seta da linha da live aparecem os links dela, cada overlay com o botão Visual.')}`,
  'espectadores': '<div data-abas="espectadores"></div>',
  'modelos': `${fig('visual-overlays', 'Editor de visual do overlay', 'O editor de visual: prévia, modelos, fonte, cores e o nome da meta.', '/conjuntos/1/links')}<div data-abas="modelos"></div>`,
  'grafico': '<div data-abas="grafico"></div>',
  'contador': fig('inscritos', 'Tela do Contador', 'A aba Contador: cookies do Studio, canal, o overlay com o botão Visual e o JSON.', '/contador', true),
  'chat': `${fig('chat-configurar', 'Chave do chat em Configurar conjunto', 'Em Configurar conjunto, a chave Chat do conjunto.')}${fig('chat-conjunto', 'Aba Chat do conjunto', 'A aba Chat do conjunto.')}`,
  'monitor': fig('monitor', 'Tela do Monitor de sinal', 'A tela do monitor de sinal. Role a imagem para ver tudo.', '/conjuntos/1/monitor', true),
  'telegram': fig('alertas-telegram', 'Tela Alertas por Telegram', 'A tela Alertas por Telegram. Role a imagem para ver tudo.', '/conjuntos/1/alertas', true),
};

/** @type {Record<string, string>} */
export const CORPO = {
  'entrar': `<h2>Passo a passo</h2><ol class="passos"><li>Abra o endereço do painel que o administrador passou para você.</li><li>Digite o <b>Usuário</b> e a <b>Senha</b> e clique em <span class="k">Entrar</span>.</li><li>No primeiro acesso, a senha é provisória: o painel pede para escolher uma senha nova (mínimo de 8 caracteres e diferente do nome de usuário) antes de continuar.</li></ol><div class="dica"><b>Dica:</b> cada tela do painel tem endereço próprio (<span class="k">/inicio</span>, <span class="k">/conjuntos</span>, <span class="k">/contador</span>). Guarde nos favoritos a que você mais usa: ao abrir, o painel pede o login e leva você direto para ela.</div><p>Cada pessoa vê só os próprios conjuntos e lives. Nada do que você cria aparece para as outras contas.</p>`,

  'navegar': `<h2>As abas</h2><table><tr><th>Aba</th><th>Para que serve</th></tr><tr><td><b>Início</b></td><td>A lista dos seus conjuntos: os que têm live no ar em cartões (espectadores, likes contra a meta, pico e participação de cada live), os sem live embaixo, e o contador de inscritos. O botão <span class="k">Novo conjunto</span> fica no canto de cima.</td></tr><tr><td><b>O conjunto</b></td><td>Abre ao clicar num conjunto. Abas fixas no alto: <b>Visão geral</b> (números, gráfico e tabela de lives), <b>Sinal</b>, <b>Alertas</b>, <b>Chat</b> e <b>Links</b>.</td></tr><tr><td><b>Contador</b></td><td>O contador de inscritos do seu canal do YouTube. Se você nunca configurou, aparece só como "não configurado", sem erro.</td></tr><tr><td><b>Conta</b></td><td>Trocar a senha, ligar o aviso no navegador, sair e limpar os seus dados. No computador fica no menu do avatar.</td></tr></table><p>No computador as seções ficam no cabeçalho. No celular ficam numa barra fixa embaixo da tela.</p><div class="dica"><b>Dica:</b> passe o mouse (ou toque) no ícone <span class="k">ⓘ</span> ao lado dos títulos para ler a explicação de cada parte.</div><p>Algumas abas e botões só aparecem se o administrador liberou o recurso para a sua conta (Contador, Chat, Monitor de sinal e Alertas por Telegram).</p>`,

  'senha': `<h2>Passo a passo</h2><ol class="passos"><li>Abra a aba <b>Conta</b>.</li><li>No cartão <b>Trocar senha</b>, preencha <b>Senha atual</b>, <b>Senha nova</b> e <b>Repita a senha nova</b>.</li><li>Clique em <span class="k">Trocar senha</span>. Aparece <i>Senha alterada</i> e a nova vale já no próximo login.</li></ol><div class="dica"><b>Dica:</b> use pelo menos 8 caracteres e nada igual ao nome de usuário.</div>`,

  'criar-conjunto': `<h2>Passo a passo</h2><ol class="passos"><li>No <b>Início</b>, clique em <span class="k">Novo conjunto</span>.</li><li>Dê um nome, por exemplo <i>Maratona de Sábado</i>. A meta de likes é opcional.</li><li>Escolha a fonte e a cor do texto dos overlays.</li><li>Clique em <span class="k">Salvar</span>. O conjunto abre vazio, pronto para receber lives.</li></ol><div class="dica"><b>Dica:</b> use um conjunto por evento ou por cliente. Os números de cada conjunto são só dele: nada é somado entre conjuntos.</div>`,

  'configurar-conjunto': `<h2>O que dá para mudar</h2><p>Dentro do conjunto, clique em <span class="k">Configurar conjunto</span>, no canto de cima à direita.</p><table><tr><th>Campo</th><th>Para que serve</th></tr><tr><td>Nome</td><td>O nome que aparece no painel.</td></tr><tr><td>Meta de likes</td><td>O número que a barra de likes deve alcançar.</td></tr><tr><td>Fonte e cor do texto</td><td>Valem para os overlays do conjunto.</td></tr><tr><td>Chat do conjunto</td><td>Liga o chat unificado (veja <a href="#chat">Ligar o chat do conjunto</a>).</td></tr></table><p>Nada vale até clicar em <span class="k">Salvar</span>.</p>`,

  'apagar-conjunto': `<h2>Passo a passo</h2><ol class="passos"><li>Abra o conjunto no <b>Início</b>.</li><li>Clique em <span class="k">Configurar conjunto</span>, no canto de cima à direita.</li><li>Na janela, clique em <span class="k">Apagar conjunto</span>, embaixo à esquerda.</li><li>O botão muda para <span class="k">Confirmar: apaga o conjunto e as lives</span>. Clique de novo para confirmar.</li></ol><div class="alerta"><b>Não dá para desfazer.</b> O conjunto, as lives, o histórico e as configurações somem. Os links de overlay desse conjunto deixam de funcionar no OBS e no vMix.</div><div class="dica"><b>Dica:</b> se quer só parar por um tempo, remova as lives em vez de apagar o conjunto. O nome e as cores ficam guardados.</div>`,

  'reordenar': `<h2>Passo a passo</h2><ol class="passos"><li>Segure uma live (a linha da tabela ou o cartão do Sinal) e arraste. No celular, segure meio segundo parado antes de arrastar.</li><li>As outras lives abrem espaço. Um contorno tracejado mostra onde ele vai cair.</li><li>Solte. A ordem é salva na hora e aparece em <b>Ordem salva</b>.</li></ol><div class="dica"><b>Pelo teclado:</b> foque no cartão com <span class="k">Tab</span> e use <span class="k">Alt</span> + setas. <span class="k">Esc</span> cancela o arrasto.</div><p>Vale nas linhas da tabela de lives da <b>Visão geral</b> e nos cartões da aba <b>Sinal</b>. A ordem é do conjunto e vale em todas as telas do painel, mas <b>só no painel</b>: os links JSON e os overlays continuam na ordem em que as lives foram criadas. Uma live nova entra no fim.</p>`,

  'adicionar-live': `<h2>Passo a passo</h2><ol class="passos"><li>No conjunto, clique em <span class="k">Adicionar live</span>.</li><li>Cole o link. Vale o da live (<span class="k">youtube.com/watch?v=…</span>) ou o do canal (<span class="k">youtube.com/@canal</span>, <span class="k">youtube.com/canal</span>, <span class="k">twitch.tv/canal</span>, <span class="k">kick.com/canal</span>).</li><li>O nome no painel é opcional. Clique em <span class="k">Adicionar</span>.</li><li>A live aparece na lista e começa a ser lida em alguns segundos.</li></ol><div class="dica"><b>Dica:</b> a plataforma é reconhecida sozinha. Se a transmissão ainda não começou, a live fica como <i>agendada</i> ou <i>offline</i> e passa a <i>ao vivo</i> sozinha.</div>`,

  'canal-ou-live': `<h2>As duas formas</h2><table><tr><th>Link</th><th>O que acontece</th></tr><tr><td><b>Do canal</b><br><span class="k">youtube.com/@canal</span><br><span class="k">twitch.tv/canal</span></td><td>O LiveStats sempre segue a live que estiver no ar. Se o canal encerrar e abrir outra, ele troca sozinho.</td></tr><tr><td><b>De uma live específica</b><br><span class="k">youtube.com/watch?v=…</span></td><td>Acompanha só aquela transmissão.</td></tr></table><div class="dica"><b>Aviso de renovação:</b> quando o link é do canal e ele começa uma live nova, o painel mostra por 6 horas <i>live renovada às HH:MM</i> na linha da live. O link foi renovado sozinho e o monitor já mede a live nova.</div>`,

  'remover-live': `<h2>Passo a passo</h2><ol class="passos"><li>Na tabela de lives do conjunto, clique no <span class="k">⋯</span> da live.</li><li>Escolha <span class="k">Remover live</span>.</li><li>A live some da lista e aparece <span class="k">Desfazer</span> por 10 segundos. Se não clicar, a remoção vale.</li></ol><div class="dica"><b>Dica:</b> para trocar de transmissão, adicione a nova antes de remover a antiga.</div>`,

  'foto-canal': `<h2>Como funciona</h2><p>Ao lado do logo de cada live aparece a <b>foto do canal</b>, num círculo pequeno, na tabela de lives, na aba Sinal e na tela cheia do Sinal. O servidor busca a foto uma vez por dia. Sem foto, aparece só o logo da plataforma.</p><div class="dica"><b>Dica:</b> a foto aparece alguns instantes depois de adicionar a live.</div>`,

  'links': `<h2>Onde ficam</h2><p>Na tabela de lives, a seta da linha abre os <b>links</b> dela, cada um com o botão <span class="k">Copiar</span> (o <span class="k">⋯</span> também copia). O conjunto inteiro tem a aba <b>Links</b>:</p><table><tr><th>Link</th><th>O que entrega</th></tr><tr><td>JSON da live</td><td>Os dados dela, para artes e gráficos.</td></tr><tr><td>Overlay de likes / meta</td><td>O número de likes e a barra da meta.</td></tr><tr><td>Overlay de espectadores</td><td>O número de espectadores agora.</td></tr></table><p>A aba <b>Links</b> do conjunto traz os mesmos links para o conjunto inteiro, com a soma das lives.</p><h2>Cores, fonte e prévia</h2><p>Ao lado dos links ficam o nome no painel, a meta, a <b>cor da live</b> (usada na barra e no gráfico), a <b>cor do texto</b> e a <b>fonte</b>. A <b>prévia</b> mostra na hora como o overlay vai ficar. Clique em <span class="k">Salvar</span> para gravar.</p><div class="dica"><b>Dica:</b> os links não pedem login, então funcionam direto no OBS e no vMix.</div>`,

  'espectadores': `<h2>Variações</h2><table><tr><th>Quero</th><th>Como</th></tr><tr><td>Espectadores de uma live</td><td>Link <b>Overlay de espectadores</b> da live.</td></tr><tr><td>Espectadores do conjunto inteiro</td><td>Link de espectadores na aba <b>Links</b> do conjunto.</td></tr><tr><td>Só de uma plataforma</td><td>No link do conjunto, acrescente <span class="k">&amp;plataforma=youtube</span> (ou <span class="k">twitch</span>, <span class="k">kick</span>).</td></tr><tr><td>Com o ícone da plataforma</td><td>Acrescente <span class="k">&amp;icone=1</span>, ou use o botão <span class="k">Icone</span> ao lado do Copiar.</td></tr></table><p>Os dois podem ser usados juntos.</p>`,

  'modelos': `<p>Cada overlay pode ter um visual próprio, e você troca quando quiser: <b>o link continua o mesmo</b> e o overlay muda sozinho no OBS.</p><h2>Passo a passo</h2><ol class="passos"><li>Ache o overlay: na aba <b>Links</b> do conjunto, na seta de uma live (Visão geral) ou na aba <b>Contador</b>. Ao lado de cada <span class="k">Copiar</span> há o botão <span class="k">Visual</span>.</li><li>Clique em <span class="k">Visual</span>. A prévia mostra o overlay com os números de agora.</li><li>Escolha o modelo e, se quiser, a <b>fonte</b>, a <b>cor de destaque</b> e a <b>cor do texto</b>. Elas valem para todos os modelos, inclusive o Padrão. Nos likes, dá para dar um <b>nome à meta</b>.</li><li>Clique em <span class="k">Salvar</span>. Pronto: não precisa copiar o link de novo.</li></ol><div class="dica"><b>Fonte e cores são da live (ou do conjunto):</b> valem para o overlay de likes e para o de espectadores dela. O modelo é de cada overlay. <span class="k">Voltar ao padrão</span> volta ao modelo Padrão.</div><h2>Modelos</h2><table><tr><th>Overlay</th><th>Modelos</th></tr><tr><td>Likes e meta</td><td>Padrão, Placa, Linha, Divisor, Cápsula, Anel, Vidro e Placar.</td></tr><tr><td>Espectadores</td><td>Padrão, Placa, Aba, Por plataforma, Linha, Divisor, Cápsula, Vidro e Placar.</td></tr><tr><td>Contador</td><td>Padrão, Placa, Marco, Anel, Linha, Divisor, Cápsula e Vidro.</td></tr><tr><td>Chat</td><td>Na aba <b>Chat</b>: 16 temas, fonte, cores e a hora de cada mensagem (veja <a href="#chat">Ligar o chat do conjunto</a>).</td></tr></table><h2>Os 5 temas novos do chat</h2><div data-abas="temaslink"></div><div class="dica"><b>Um visual diferente só numa cena:</b> o link também aceita <span class="k">&amp;modelo=placa</span>, <span class="k">&amp;fonte=</span>, <span class="k">&amp;cor=ff3355</span>, <span class="k">&amp;texto=ffffff</span> e <span class="k">&amp;nome=</span> (no chat, <span class="k">&amp;tema=</span> e <span class="k">&amp;horario=1</span>). O que vem no link tem prioridade sobre o que está salvo.</div>`,
  'overlays-exemplos': `<p>Estes são os overlays reais, sobre um fundo quadriculado (no OBS e no vMix o fundo é transparente). Os dados são de exemplo.</p><h2>Likes, espectadores e contador</h2><div data-abas="overlays"></div><p>Cada um tem um botão <span class="k">Copiar</span> no painel. A cor, a fonte e a meta vêm da configuração do conjunto ou da live.</p><h2>Chat unificado: 11 temas</h2><div data-abas="temas"></div><div class="dica"><b>Outro tema só numa cena:</b> acrescente <span class="k">&amp;tema=pixel</span> (ou outro nome da lista) ao endereço do chat.</div><h2>O que dá para combinar</h2><table><tr><th>Quero</th><th>Como</th></tr><tr><td>Likes e barra da meta</td><td>Overlay de likes / meta, da live ou do conjunto.</td></tr><tr><td>Espectadores do conjunto, com ou sem ícone</td><td>Overlay de espectadores; <span class="k">&amp;icone=1</span> liga os ícones.</td></tr><tr><td>Espectadores de uma plataforma só</td><td><span class="k">&amp;plataforma=youtube</span>, <span class="k">twitch</span> ou <span class="k">kick</span>.</td></tr><tr><td>Chat das lives do conjunto num overlay</td><td>Overlay do chat, com 11 temas.</td></tr><tr><td>Inscritos do canal</td><td>Overlay <span class="k">/contador</span> (ou o JSON de inscritos).</td></tr><tr><td>Os números numa arte própria (vMix GT Title, por exemplo)</td><td>Os links JSON da live e do conjunto.</td></tr></table>`,

  'obs': `<h2>No OBS</h2><ol class="passos"><li>Em <b>Fontes</b>, clique em <span class="k">+</span> e escolha <b>Navegador</b>.</li><li>Em <b>URL</b>, cole o link do overlay copiado do painel.</li><li>Ajuste largura e altura (por exemplo 800 x 200). O fundo já é transparente. Para o chat, algo como 400 x 800; o tema Rodapé fica melhor largo e baixo (1920 x 120).</li></ol><h2>No vMix</h2><ol class="passos"><li><span class="k">Add Input</span>, aba <b>Web Browser</b>.</li><li>Cole o link do overlay e defina largura e altura.</li><li>Use a entrada numa camada (<i>layer</i>) sobre o vídeo para o fundo transparente aparecer.</li></ol><h2>Dados em artes (GT Title)</h2><p>Use o link <b>JSON</b> como <i>Data Source</i> do tipo JSON, com atualização a cada poucos segundos.</p>`,

  'grafico': `<h2>O que o gráfico mostra</h2><p>No conjunto, o gráfico <b>Espectadores e likes</b> tem as abas <b>Público</b>, <b>Bitrate</b> e <b>Latência</b> (as duas últimas dependem do Monitor de sinal). Escolha o período, de 5 minutos a 2 horas, ou <b>Toda a live</b>.</p><ul><li>Passe o mouse (ou toque) em qualquer ponto: a dica mostra a hora e o valor exato de cada live naquele instante.</li><li>A participação de cada live nos espectadores aparece na tabela de lives, em barra e porcentagem.</li><li>Nas abas Bitrate e Latência, a legenda são botões: clique numa live para destacá-la e esmaecer as outras.</li><li>Quando todas as lives saem do ar, o gráfico para e mostra <i>parado desde HH:MM</i>.</li></ul><h2>Exportar PNG</h2><p>O botão <span class="k">Exportar PNG</span>, ao lado do seletor de período, baixa o gráfico como imagem (1600 x 800). Escolha <i>Sessão inteira</i>, <i>Última hora</i> ou um intervalo De/Até.</p>`,

  'contador': `<h2>Passo a passo</h2><ol class="passos"><li>Logado no YouTube Studio do canal, exporte os cookies do navegador (extensão EditThisCookie, em janela anônima).</li><li>Abra a aba <b>Contador</b>, cole o JSON em <b>Cookies do Studio</b> e clique em <span class="k">Salvar cookies</span>.</li><li>Aparece o cartão <b>Conectando ao YouTube Studio…</b>. Em geral leva cerca de 1 minuto; depois aparece o número.</li><li>Copie o link do overlay <span class="k">/contador</span> no fim da tela e use no OBS ou no vMix.</li></ol><h2>Escolher o canal</h2><p>Por padrão o contador lê o canal que o Studio abre sozinho com os seus cookies. Se a conta tem mais de um canal, preencha <b>Canal para ler</b> com o link do Studio (<span class="k">studio.youtube.com/channel/UC…</span>) ou só o ID (<span class="k">UC…</span>) e clique em <span class="k">Salvar canal</span>. <span class="k">Usar o canal automático</span> volta ao padrão.</p><div class="dica"><b>Visual:</b> o botão <span class="k">Visual</span> ao lado do Copiar do overlay escolhe o modelo (Marco, Anel, Placa...), a fonte e as cores. Ao salvar, o overlay muda sozinho (veja <a href="#modelos">Visual dos overlays</a>).</div><div class="alerta">Canais com menos de 10 inscritos ainda não aparecem.</div><p>Os cookies ficam cifrados. O painel nunca os mostra de volta.</p>`,

  'chat': `<h2>Passo a passo</h2><ol class="passos"><li>Em <span class="k">Configurar conjunto</span>, ligue <b>Chat do conjunto</b> e salve.</li><li>Na aba <b>Chat</b> do conjunto aparece o cartão <b>Chat do conjunto</b>. Ligue as lives que entram no chat e escolha o tema.</li><li>Ajuste tamanho do texto, tempo na tela, ícone da plataforma, cor do nome, cargos e o limite de mensagens por segundo. Clique em <span class="k">Salvar chat</span>.</li><li>Copie o endereço do overlay e coloque no OBS ou no vMix (veja <a href="#obs">Colocar no OBS e no vMix</a>).</li></ol><div class="dica"><b>Temas:</b> Cartoon, Adesivo, Pixel, Post-it, Chiclete, Clássico, Balão, Vidro, Minimal, Terminal, Rodapé, Coluna, Placas, Linha, Divisor e Cápsula. A prévia ao lado da grade mostra o tema escolhido. Em <b>Aparência</b> ficam a fonte, as cores próprias e a hora de cada mensagem.</div><p>O chat só é lido enquanto a live está <b>ao vivo</b> e o overlay está aberto em algum lugar. <b>Nenhuma mensagem é guardada</b>: ela aparece no overlay e some.</p>`,

  'meta-lapis': `<h2>Passo a passo</h2><ol class="passos"><li>Abra o conjunto. Ao lado do número de <b>Likes</b> está um <b>lápis</b>.</li><li>Toque nele. O editor abre ali mesmo, com a meta de agora.</li><li>Digite o novo valor ou use os atalhos: <span class="k">−</span> e <span class="k">+</span> (1.000), <span class="k">+5 mil</span>, <span class="k">+10 mil</span>, <span class="k">Dobrar</span>, <span class="k">Próxima redonda</span> (a meta redonda acima dos likes de agora) e <span class="k">Sem meta</span>.</li><li>Aperte <span class="k">Enter</span> ou <span class="k">Salvar meta</span>. <span class="k">Esc</span> cancela.</li></ol><p>Logo depois de salvar aparece <b>Desfazer</b> por 10 segundos. O overlay no ar muda em até 5 segundos.</p><h2>Meta do conjunto ou de uma live</h2><p>No topo do editor dá para escolher entre a meta do <b>conjunto</b> (soma das lives) e a de cada live do YouTube. Cada live do YouTube também tem um lápis na linha dela, na tabela de lives.</p><div class="dica"><b>Meta batida:</b> quando os likes passam da meta, o lápis pulsa e o texto vira <i>meta batida · subir?</i>. Um toque no lápis e <span class="k">Próxima redonda</span> resolvem.</div><p>Quer que outra pessoa mude a meta sem entrar no painel? Veja <a href="#coordenacao">Link da coordenação</a>.</p>`,

  'coordenacao': `<h2>Para que serve</h2><p>A pessoa que coordena a transmissão precisa mudar a meta de likes (e às vezes a cor do overlay) na hora, mas não precisa de acesso ao painel. O <b>Link da coordenação</b> dá a ela uma tela só para isso, com a <b>prévia do overlay ao vivo</b>.</p><h2>Como criar o link</h2><ol class="passos"><li>No conjunto, clique em <span class="k">Link da coordenação</span>, no cabeçalho.</li><li>Escolha o que a pessoa pode mudar: a <b>meta</b> (sempre), as <b>cores</b> e a <b>fonte</b>.</li><li>Escolha por quanto tempo o link vale: esta transmissão (12 horas), 24 horas, 7 dias ou até você cancelar. Dê um nome para lembrar de quem é.</li><li>Clique em <span class="k">Criar link</span>, depois em <span class="k">Copiar</span> e envie.</li></ol><div class="alerta"><b>Copie na hora.</b> Por segurança, o link completo só aparece uma vez, logo depois de criar. Depois, a lista de links ativos mostra quando cada um foi aberto e deixa <span class="k">Cancelar link</span>.</div><h2>O que a pessoa vê</h2><ul><li>A prévia do overlay de verdade, com os likes chegando ao vivo, e os números <i>Likes agora</i>, <i>Faltam</i> e <i>Ritmo</i>.</li><li>Os controles da meta (os mesmos atalhos do lápis) e, se você liberou, cores e fonte.</li><li>O que ela muda fica como <b>Rascunho</b> na prévia. Só vai para o ar quando ela clica em <span class="k">Aplicar no ar</span> (e tem <b>Desfazer</b> por 10 segundos).</li><li>Pode escolher o overlay: likes do conjunto, likes de cada live do YouTube ou espectadores. O fundo da prévia alterna entre cena e xadrez (transparência).</li></ul><h2>Segurança</h2><p>O link funciona em qualquer rede, sem conta. O código fica depois do <span class="k">#</span> do endereço, então o navegador nunca o envia ao servidor, e o servidor guarda só um resumo dele. Quem tem o link só muda a meta, as cores e a fonte (e só do que você liberou) <b>deste conjunto</b>: não vê links das lives, outros conjuntos nem contas. Cada mudança entra no registro de atividade com o nome do link. Cancelar derruba a tela aberta em até 3 segundos.</p>`,

  'sinal-tela-cheia': `<h2>Para que serve</h2><p>Uma tela feita para ficar aberta num segundo monitor ou na TV da régie. Mostra todas as lives do conjunto de uma vez, em letras grandes.</p><h2>Como abrir</h2><ol class="passos"><li>Abra o conjunto e vá na aba <b>Sinal</b>.</li><li>Clique em <span class="k">Tela cheia</span>.</li><li>Para sair, clique em <span class="k">Sair da tela cheia</span> ou aperte <span class="k">Esc</span>.</li></ol><h2>O que cada bloco mostra</h2><ul><li>O nome da live, o estado do sinal (Bom, Atenção, Ruim ou Sem sinal), o <b>bitrate</b> e a <b>latência</b> de agora.</li><li>O gráfico de <b>constância</b> do bitrate: a faixa verde é o normal (15% para cima e para baixo da mediana), a linha tracejada é a média e os trechos <b>amarelos</b> são os momentos fora da faixa.</li><li>Uma frase resume: <i>Estável 100% do tempo</i> quando o sinal ficou dentro da faixa quase sempre, ou <i>Oscilando: estável só X% do tempo</i> quando não.</li></ul><div class="dica"><b>Atenção na régie:</b> quando alguma live sai do normal, o bloco dela e a borda da tela inteira ficam amarelos, para dar para perceber de longe. No canto, <i>ao vivo · há N s</i> mostra que os números estão chegando.</div>`,

  'monitor': `<h2>O que mede</h2><p>O monitor mostra bitrate, latência, FPS e resolução <b>do que o público recebe</b>, lidos da lista de vídeo (HLS) que a plataforma entrega.</p><h2>Onde ver</h2><ul><li><b>Número Sinal</b> e coluna Sinal na Visão geral do conjunto, com o estado de cada live: Bom (com o bitrate), Atenção, Ruim, Sem sinal ou Sem dados. Tocar no número abre a aba <b>Sinal</b>.</li><li><b>Abas Bitrate e Latência</b> no gráfico do conjunto: uma linha por live.</li><li><b>Aba Sinal</b>: um cartão por live com os números atuais, os gráficos e a faixa de saúde ao longo do tempo (1 hora a 7 dias). Atualiza a cada 5 segundos com a aba aberta. No celular o cartão começa compacto e o botão <span class="k">Gráficos</span> abre os gráficos.</li><li><b>Tela cheia</b>: veja <a href="#sinal-tela-cheia">Sinal em tela cheia</a>.</li></ul><div class="dica"><b>Live renovada:</b> se o link é do canal e ele abre uma live nova, o monitor passa a medir a nova sozinho e avisa <i>live renovada às HH:MM</i>.</div>`,

  'limiares': `<h2>Onde mudar</h2><p>Na tela do monitor, em <b>Limiares do conjunto</b>. Cada medida tem dois limites:</p><table><tr><th>Medida</th><th>Atenção</th><th>Ruim</th></tr><tr><td>Bitrate</td><td>abaixo de 80% do normal (padrão)</td><td>abaixo de 60% (padrão)</td></tr><tr><td>Latência</td><td>acima de 10 s (padrão)</td><td>acima de 20 s (padrão)</td></tr></table><p>A barra colorida (verde, amarelo e vermelho) se ajusta enquanto você digita. <b>Confirmar por</b> é quanto tempo a mudança precisa durar para o sinal mudar de nível, o que evita alarme falso.</p><div class="dica"><b>Dica:</b> <span class="k">Usar os padrões</span> só preenche os campos. Só vale depois de <span class="k">Salvar limiares</span>.</div>`,

  'telegram': `<h2>Antes de começar</h2><p>O bot do LiveStats é o <b>@VitexStats_bot</b> (<a href="https://t.me/VitexStats_bot">t.me/VitexStats_bot</a>). Você não precisa criar nenhum bot.</p><h2>Passo a passo</h2><ol class="passos"><li>Abra o conjunto e vá na aba <span class="k">Alertas</span>.</li><li>Clique em <span class="k">Gerar código</span>. O código tem o formato <span class="k">LS-XXXX</span>, vale 10 minutos e funciona uma vez.</li><li>Na conversa com o bot, envie <span class="k">/start LS-XXXX</span> (ou toque em <span class="k">Abrir no Telegram</span>).</li><li>O bot confirma o nome do conjunto ligado e a conversa aparece na lista do conjunto.</li></ol><div class="dica"><b>Cada conjunto tem o seu código.</b> Para receber vários conjuntos na mesma conversa, envie um <span class="k">/start</span> para cada um. Eles se somam. Uma conversa só recebe os conjuntos ligados a ela.</div><h2>Quando avisar</h2><p>Escolha o que vira aviso: <b>Atenção</b> (desligado por padrão), <b>Ruim</b>, <b>Sem sinal</b> e <b>voltou ao normal</b>. Em <b>Avisar sobre estas lives</b> dá para silenciar lives uma a uma. Nada vale até tocar em <span class="k">Salvar alertas</span>. O botão de teste manda uma mensagem de exemplo.</p>`,

  'telegram-grupo': `<h2>Passo a passo</h2><ol class="passos"><li>Abra o grupo no Telegram, toque em <b>adicionar membro</b>, procure por <b>@VitexStats_bot</b> e adicione.</li><li>No painel, abra o conjunto daquele grupo e gere o código em <span class="k">Alertas por Telegram</span>.</li><li>No grupo, envie <span class="k">/start@VitexStats_bot LS-XXXX</span>.</li><li>Para outro conjunto no mesmo grupo, repita com o código dele.</li></ol><div class="alerta"><b>Cuidado com o que entra no grupo.</b> Ligue ao grupo só os conjuntos que as pessoas dele podem ver. Cada código liga um conjunto: nada de outro conjunto chega ao grupo.</div><p>Para tirar um conjunto do grupo: no painel, <span class="k">Desligar deste conjunto</span> (dois toques), ou no grupo <span class="k">/parar@VitexStats_bot</span>.</p>`,

  'telegram-comandos': `<h2>Comandos</h2><table><tr><th>Comando</th><th>O que faz</th></tr><tr><td><span class="k">/start LS-XXXX</span></td><td>Liga o conjunto do código a esta conversa. Sem código, mostra a ajuda.</td></tr><tr><td><span class="k">/status</span></td><td>Mostra como estão as lives dos conjuntos ligados a esta conversa: estado, bitrate, latência, FPS e o motivo quando não está bom.</td></tr><tr><td><span class="k">/conjuntos</span></td><td>Lista, numerados, os conjuntos ligados a esta conversa.</td></tr><tr><td><span class="k">/parar</span></td><td>Sozinho, só mostra a lista numerada e como escolher.</td></tr><tr><td><span class="k">/parar 2</span></td><td>Desliga o conjunto de número 2. Vários: <span class="k">/parar 1 3</span> ou <span class="k">/parar 1,3</span>.</td></tr><tr><td><span class="k">/parar NOME</span></td><td>Desliga pelo nome exato do conjunto (maiúsculas não importam).</td></tr><tr><td><span class="k">/parar todos</span></td><td>Desliga todos os conjuntos desta conversa.</td></tr></table><div class="dica"><b>Em grupo</b>, o bot só atende comandos para ele: <span class="k">/status@VitexStats_bot</span>.</div>`,

  'sem-dados': `<h2>O que significa</h2><p>O monitor não conseguiu medir o sinal daquela live agora. As causas mais comuns:</p><ul><li>A live ainda não começou, ou terminou.</li><li>A plataforma pede login para assistir (por exemplo, conteúdo restrito por idade na Twitch). O monitor avisa isso no detalhe da live.</li><li>O serviço de medição está parado: o cartão mostra <i>Monitor parado</i>.</li></ul><h2>O que fazer</h2><ol class="passos"><li>Abra a live na plataforma e confirme que ela está no ar.</li><li>Confira se o link é o da transmissão (ou do canal, para seguir a live ativa).</li><li>Espere alguns instantes: o monitor tenta de novo sozinho. Se continuar, avise o administrador.</li></ol>`,

  'contador-conectando': `<h2>Por que acontece</h2><p>A sessão do YouTube Studio venceu, ou os cookies são de outra conta. A tela do <b>Contador</b> mostra um aviso de cookies.</p><h2>O que fazer</h2><ol class="passos"><li>No navegador, em janela anônima, entre no YouTube Studio do canal certo.</li><li>Exporte os cookies de novo, sem clicar em <i>Sair</i> depois.</li><li>Cole na aba <b>Contador</b> e clique em <span class="k">Salvar cookies</span>.</li><li>Aguarde o cartão <b>Conectando ao YouTube Studio…</b> terminar. A primeira leitura leva cerca de 1 minuto.</li></ol><div class="dica"><b>Mostra o canal errado?</b> Preencha <b>Canal para ler</b> com o link do Studio ou o ID do canal certo e clique em <span class="k">Salvar canal</span>.</div>`,
};

/** @type {Record<string, string[]>} */
export const REL = {
  'meta-lapis': ['coordenacao', 'links'],
  'coordenacao': ['meta-lapis', 'links'],
  'sinal-tela-cheia': ['monitor', 'limiares'],
  'criar-conjunto': ['configurar-conjunto', 'adicionar-live'],
  'configurar-conjunto': ['apagar-conjunto', 'chat'],
  'apagar-conjunto': ['configurar-conjunto', 'remover-live'],
  'adicionar-live': ['canal-ou-live', 'reordenar', 'links'],
  'canal-ou-live': ['adicionar-live', 'monitor'],
  'reordenar': ['adicionar-live'],
  'links': ['modelos', 'espectadores', 'overlays-exemplos', 'obs'],
  'modelos': ['links', 'overlays-exemplos', 'obs'],
  'espectadores': ['links', 'obs'],
  'obs': ['links', 'overlays-exemplos'],
  'overlays-exemplos': ['links', 'espectadores', 'obs'],
  'grafico': ['monitor'],
  'monitor': ['sinal-tela-cheia', 'limiares', 'telegram'],
  'limiares': ['monitor', 'telegram'],
  'telegram': ['telegram-grupo', 'telegram-comandos', 'limiares'],
  'telegram-grupo': ['telegram', 'telegram-comandos'],
  'telegram-comandos': ['telegram', 'telegram-grupo'],
  'contador': ['contador-conectando', 'modelos'],
  'contador-conectando': ['contador'],
  'sem-dados': ['monitor', 'canal-ou-live'],
};
