# Telas do painel

[Início](../README.md) · [Instalação](instalacao.md) · [Primeiros passos](primeiros-passos.md) · **Painel** · [Usuários](usuarios.md) · [Acesso externo](acesso-externo.md) · [Endereços públicos](enderecos-publicos.md) · [OBS e vMix](obs-e-vmix.md) · [Manutenção](manutencao.md) · [Problemas comuns](problemas-comuns.md) · [Segurança](seguranca.md)

Neste guia: [Início](#início) · [Conjuntos e lives](#conjuntos-e-lives) · [Meta de likes e coordenação](#meta-de-likes-e-link-da-coordenação) · [Links, cores e prévia](#links-cores-e-prévia-de-cada-live) · [Chat do conjunto](#chat-do-conjunto) · [Contador de inscritos](#contador-de-inscritos) · [Histórico e PNG](#histórico-e-exportar-png) · [Saúde](#saúde) · [Conta](#conta) · [No celular](#no-celular)

A navegação é por abas: no computador ficam no cabeçalho; no celular, numa barra fixa embaixo. O usuário comum vê **Início**, **Contador** e a própria **Conta** (no computador, ela fica no menu do avatar); o mestre vê também **Saúde** e **Mestre**. Cada tela tem endereço próprio (`/inicio`, `/conjuntos/1`, `/contador`…), então recarregar a página ou guardar o link nos favoritos volta para a mesma tela.

## Início

![Início](../docs/imagens/visao-geral.png)

O Início é a lista dos seus conjuntos. Os que têm live no ar aparecem em cartões, do maior público para o menor, cada um com espectadores, likes contra a meta, pico da última hora, um mini gráfico e a participação de cada live. Só aparece aviso no cartão quando alguma live precisa de atenção. Os conjuntos **sem live agora** ficam em linhas compactas embaixo e sobem quando uma live começa. Clique no cartão para abrir o conjunto; o menu **⋯** do cartão permite **fixar no topo**, abrir e configurar. Abaixo ficam o contador de inscritos do canal e, para o mestre, a atividade recente.

No cabeçalho, **ao vivo · há N s** mostra que os números estão chegando (fica amarelo depois de 15 s sem dados novos) e o chip de estado resume se tudo está funcionando. Quem ainda não configurou o contador de inscritos vê só uma linha cinza "não configurado" com o botão **Configurar**: isso não é erro. Passe o mouse (ou toque) no **ⓘ** ao lado dos títulos para ler a explicação de cada parte. Conta nova (sem conjunto) começa com um passo a passo.

## Conjuntos e lives

![Conjunto](../docs/imagens/conjunto.png)

Um **conjunto** reúne lives de qualquer plataforma que você quer mostrar juntas, por exemplo todas as transmissões de um mesmo evento. Dentro dele, as abas fixas no alto são **Visão geral · Sinal · Alertas · Chat · Links**. A **Visão geral** mostra:

- quatro números: espectadores agora (com a variação dos últimos 15 minutos), likes contra a meta, pico do período e o sinal das lives;
- o **gráfico** de espectadores e likes (de 5 minutos a toda a live; passe o mouse para ver cada minuto, ou toque e arraste no celular), com as abas **Público**, **Bitrate** e **Latência**;
- uma **tabela de lives** com espectadores, likes, participação e sinal na mesma linha. O **⋯** de cada live copia os links, abre as configurações, abre a live na plataforma e remove a live (com **Desfazer** por 10 segundos). A seta abre os links e as configurações da live ali mesmo.

**Novo conjunto** cria um conjunto; o caminho **Início › Nome** no topo deixa pular direto para outro. **Configurar conjunto** edita o nome, a meta de likes, a fonte e a cor do texto; **Adicionar live** inclui uma transmissão.

![Configurar conjunto](../docs/imagens/configurar-conjunto.png)

![Adicionar live](../docs/imagens/adicionar-live.png)

Para adicionar uma live, cole o link do YouTube (vídeo, ou canal como `youtube.com/@canal`, `youtube.com/canal` ou `youtube.com/c/canal`, que acompanham sempre a live ativa do canal), da Twitch (`twitch.tv/canal`) ou do Kick (`kick.com/canal`); a plataforma aparece sozinha. O nome no painel é opcional. Se a transmissão ainda não começou, a live fica como "agendada" ou "offline" e passa a "ao vivo" sozinha.

## Meta de likes e link da coordenação

![Editor rápido da meta](../docs/imagens/meta-lapis.png)

Ao lado dos likes (e na linha de cada live do YouTube) há um **lápis**. Ele abre um editor rápido da meta, com atalhos para a hora do aperto: **−/+ 1.000**, **+5 mil**, **+10 mil**, **Dobrar**, **Próxima redonda** (a meta redonda acima dos likes de agora) e **Sem meta**. **Enter** salva, **Esc** cancela e aparece **Desfazer** por 10 segundos. Dá para escolher entre a meta do conjunto (soma das lives) e a de cada live do YouTube. Quando a meta é batida, o lápis pulsa e o texto vira "meta batida · subir?". O overlay no ar muda em até 5 segundos.

Para a pessoa que **coordena a transmissão** mexer na meta sem ter acesso ao painel, use **Link da coordenação** (cabeçalho do conjunto):

![Link da coordenação](../docs/imagens/link-coordenacao.png)

1. Escolha o que a pessoa pode mudar: a **meta** (sempre), as **cores** e a **fonte** do overlay.
2. Escolha por quanto tempo o link vale (esta transmissão, 24 horas, 7 dias ou até você cancelar) e dê um nome para lembrar de quem é.
3. **Criar link**, **Copiar** e enviar. O link completo só aparece nessa hora; a lista de **links ativos** mostra quando cada um foi aberto e deixa **cancelar**.

![Tela da coordenação](../docs/imagens/coordenacao.png)

Quem abre o link (sem conta, em qualquer rede) vê a **prévia do overlay de verdade**, com os likes chegando ao vivo, e muda a meta, as cores e a fonte. As mudanças ficam como **Rascunho** na prévia; só vão para o ar quando clica em **Aplicar no ar** (depois há **Desfazer** por 10 segundos). Dá para trocar o fundo da prévia entre "cena" e "xadrez" (transparência) e escolher o overlay: likes do conjunto, likes de cada live do YouTube ou espectadores. No celular a tela vira uma coluna, com a prévia sempre à vista.

**Segurança:** o link carrega um código secreto longo que vai depois do `#` do endereço, então o navegador nunca o envia ao servidor nem aos registros; o servidor guarda só o resumo dele. Quem tem o link só muda a meta, as cores e a fonte (e só do que você liberou) dos overlays **daquele conjunto**; não vê links das lives, outros conjuntos nem contas. Cada mudança entra no registro de atividade com o nome do link, e cancelar derruba a tela aberta em até 3 segundos.

## Mudar a ordem das lives

Arraste uma live para onde quiser: nos cartões da aba **Sinal** e nas linhas da tabela de lives da **Visão geral**. Segure o cartão (no celular, segure meio segundo parado), leve até a nova posição e solte: um espaço tracejado mostra onde ele vai cair e os outros abrem lugar. Aparece "Ordem salva". Pelo teclado, foque no cartão e use **Alt + setas**; **Esc** cancela um arrasto. Se não for possível salvar, o cartão volta ao lugar e o painel mostra o erro.

A ordem é do conjunto e vale em todas as telas do painel, mas **só no painel**: o link JSON do conjunto e os overlays continuam na ordem em que as lives foram criadas. Uma live nova entra no fim.

## Links, cores e prévia de cada live

![Live expandida](../docs/imagens/live-expandida.png)

Na tabela de lives, a seta da linha abre os **links** da live, cada um com o botão **Copiar** (o conjunto inteiro tem a aba **Links**):

- **JSON da live:** os dados dela para usar em artes e gráficos;
- **Overlay de likes / meta:** o número de likes (e a barra da meta, se houver);
- **Overlay de espectadores:** o número de espectadores agora.

Ao lado ficam as **configurações**: nome no painel, meta de likes, **cor da live** (usada na barra, no gráfico e na participação), **cor do texto** e **fonte do overlay**. A **prévia** mostra na hora como o overlay vai ficar, para likes ou espectadores. **Salvar** grava; **Remover live** tira a live do conjunto.

Os links usam o endereço informado em `--public-base-url`. Sem ele, o painel mostra o endereço pelo qual você abriu a página.

## Visual dos overlays

![Editor de visual](../docs/imagens/visual-overlays.png)

Todo overlay tem, ao lado do **Copiar**, o botão **Visual**: na aba **Links** do conjunto, na seta de cada live e na aba **Contador**. Ele abre o mesmo editor em todos os lugares:

- a **prévia** com os números de agora;
- o **modelo** (miniatura de cada um);
- a **fonte**, a **cor de destaque** e a **cor do texto**, que valem para todos os modelos, inclusive o Padrão;
- nos likes, o **nome da meta**.

**Salvar** grava e o overlay muda sozinho no OBS: o link continua o mesmo. **Voltar ao padrão** volta ao modelo Padrão. A fonte e as cores são da live (ou do conjunto, ou do contador) e valem para os dois overlays dela; o modelo é de cada overlay.

| Overlay | Modelos |
|---|---|
| Likes e meta | Padrão, Placa, Linha, Divisor, Cápsula, Anel, Vidro, Placar |
| Espectadores | Padrão, Placa, Aba, Por plataforma, Linha, Divisor, Cápsula, Vidro, Placar |
| Contador | Padrão, Placa, Marco, Anel, Linha, Divisor, Cápsula, Vidro |

O chat tem o visual só na aba **Chat** (16 temas, fonte, cores e hora). Para um visual diferente só numa cena, o link aceita `&modelo=`, `&fonte=`, `&cor=`, `&texto=` e `&nome=` (no chat, `&tema=` e `&horario=1`); o que vem no link tem prioridade. Detalhes em [Endereços públicos](enderecos-publicos.md).

### Dados para artes próprias

Embaixo dos overlays, cada JSON (do conjunto, da live, de inscritos) mostra os campos principais com os valores de agora, o endereço com **Copiar** e **Ver exemplo**, que abre o JSON formatado.

## Chat do conjunto

No YouTube, a live pode ser cadastrada pelo link do canal (`@canal` ou `/channel/UC...`): o chat acompanha a live que estiver ativa e troca sozinho quando começar outra.

![Chat do conjunto](../docs/imagens/chat-conjunto.png)

O chat unificado junta o chat das lives de um conjunto num overlay só, com o logo da plataforma ao lado do nome de quem escreveu.

1. Em **Configurar conjunto**, ligue **Chat do conjunto** e salve. Conjunto com o chat desligado não gasta nada de processamento.

   ![Chave do chat em Configurar conjunto](../docs/imagens/chat-configurar.png)

2. No fim da página do conjunto aparece o cartão **Chat do conjunto**. Ligue as lives que entram no chat, escolha o tema e ajuste a aparência: tamanho do texto, quanto tempo cada mensagem fica na tela (ou só até sair da tela), ícone da plataforma (colorido, branco ou sigla), cor do nome, cargos (moderador, VIP, inscrito, membro), esconder comandos que começam com `!`, limite de mensagens por segundo e bots ignorados. Clique em **Salvar chat**.
3. Copie o endereço do overlay e coloque no OBS ou no vMix (veja [Usar no OBS e no vMix](obs-e-vmix.md)).

O chat só é lido enquanto a live está **ao vivo** e o overlay está aberto em algum lugar. Nenhuma mensagem é guardada: ela aparece no overlay e some. Mensagens apagadas pela moderação somem do overlay também. Em chat muito rápido, o limite por segundo vale e moderadores, VIPs, inscritos e membros passam na frente.

![Temas do chat](../docs/imagens/chat-temas.png)

Temas: **Cartoon**, **Adesivo**, **Pixel**, **Post-it**, **Chiclete**, **Clássico**, **Balão**, **Vidro**, **Minimal**, **Terminal**, **Rodapé** (letreiro horizontal), **Coluna**, **Placas**, **Linha**, **Divisor** e **Cápsula**, com a prévia ao lado da grade. Em **Aparência** ficam a fonte, as cores próprias (desligado, valem as do tema) e a hora de cada mensagem. Ao salvar, o overlay muda sozinho. Para usar outro tema só numa cena, acrescente `&tema=` ao endereço (por exemplo `&tema=pixel`).

## Contador de inscritos

![Contador](../docs/imagens/inscritos.png)

A aba **Contador** controla o contador de inscritos do canal do YouTube:

- o cartão do canal mostra o nome (descoberto sozinho pelos cookies), o número atual, o ganho dos últimos 7 dias e o de hoje;
- em **Cookies do Studio**, cole o JSON exportado do seu navegador (extensão EditThisCookie, logado no YouTube Studio do canal) e clique em **Salvar cookies**. Enquanto o serviço reabre a sessão do Studio, aparece o cartão **Conectando ao YouTube Studio…** (costuma levar menos de 1 minuto). Eles ficam cifrados e só o serviço que lê o contador consegue abri-los; o painel nunca os mostra de volta. Quando a sessão é renovada pelo próprio serviço, o painel avisa. Só YouTube, um canal;
- em **Canal para ler (opcional)**, escolha qual canal da conta o contador acompanha. Por padrão é o canal que o YouTube Studio abre sozinho com os seus cookies; se a conta tem mais de um canal (por exemplo um pessoal e outro da marca), cole o link do Studio do canal desejado (`studio.youtube.com/channel/UC...`) ou só o ID (`UC...`) e clique em **Salvar canal**. O painel mostra o canal que está sendo lido e o selo **canal escolhido**; **Usar o canal automático** volta ao padrão. A conta dos cookies precisa ter acesso ao canal: senão o contador mostra o erro "A conta dos cookies não tem acesso a este canal". Trocar de canal não apaga o histórico do canal anterior. Canais com menos de 10 inscritos ainda não aparecem (o formato público exige 2 dígitos ou mais);
- em **Aparência do contador**, escolha a fonte e a cor do texto, com prévia, e clique em **Salvar aparência**;
- os **links do contador** (overlay `/contador`, JSON de inscritos e JSON com a aparência) ficam no fim da tela, com **Copiar**.

![Conectando ao Studio](../docs/imagens/contador-conectando.png)

## Histórico e exportar PNG

O gráfico do conjunto guarda a live inteira: 12 horas de live, 12 horas para ver (faixa **Toda a live**). Nas últimas 24 h o histórico tem todos os pontos; depois vira um ponto por minuto, e sessões encerradas ficam por `HISTORY_RETENTION_DAYS` dias (padrão 14, no `.env`). Quando todas as lives estão fora do ar (depois de 10 min de folga) o gráfico para de contar e fica parado, com o aviso "parado desde HH:MM". O botão **Exportar PNG**, ao lado do seletor, baixa um período específico (De/Até, ou "Sessão inteira" e "Última hora") numa imagem 1600x800 no mesmo estilo do gráfico.

## Monitor de sinal

![Monitor de sinal](../docs/imagens/monitor.png)

![Abas Bitrate e Latência no gráfico do conjunto](../docs/imagens/conjunto-bitrate.png)

Mostra como está o sinal de cada transmissão do conjunto: bitrate, latência, FPS e resolução **do que o público recebe** (lidos da lista de vídeo HLS que a plataforma entrega, sem abrir navegador).

- **Resumo na Visão geral.** O número **Sinal** no topo (e a coluna Sinal da tabela de lives) mostra o estado de cada live (Bom com o bitrate, Atenção, Ruim, Sem sinal ou Sem dados); tocar no número abre a aba **Sinal**. Se o serviço de medição parar, o painel avisa "Monitor parado". Quando o link do conjunto é do **canal** (e não de uma live específica) e o canal começa uma live nova, aparece por 6 horas "live renovada às HH:MM" na linha da live (e "Nova live detectada às HH:MM" no cartão da tela Monitor): o link foi renovado sozinho e o monitor já mede a nova live. Ao lado do logo de cada live aparece a **foto do canal** (um círculo pequeno), assim que o servidor a busca (uma vez por dia); sem foto, só o logo.
- **Abas no gráfico do conjunto.** O gráfico grande "Espectadores e likes" tem as abas **Público**, **Bitrate** e **Latência**. Público é o gráfico de sempre. Bitrate (em Mbps, com o teto nominal tracejado) e Latência (em segundos) mostram uma linha por live, com a cor dela, no mesmo período escolhido no seletor; no cabeçalho aparecem o bitrate somado e a maior latência. O botão "Exportar PNG" fica disponível só na aba Público. Nas abas Bitrate e Latência a legenda são botões de **foco**: clique numa live para destacá-la e esmaecer as outras (clique de novo para voltar).
- **Aba Sinal** (`/conjuntos/N/monitor`). Um cartão por live com os números atuais, o gráfico de bitrate (a linha tracejada é o teto nominal da transmissão), o de latência e a faixa de saúde ao longo do tempo. Escolha o período: última hora, 6 horas, 24 horas ou 7 dias. Os números atualizam a cada 5 segundos, só com a aba aberta e visível. No celular o cartão começa compacto (estado e números) e o botão **Gráficos** abre os gráficos.
- **Tela cheia.** O botão **Tela cheia** abre uma tela feita para ficar aberta num segundo monitor ou na TV da régie: um bloco grande por live com estado, bitrate e latência e o gráfico de **constância** do bitrate (faixa de ±15% da mediana, média tracejada e os trechos fora da faixa em amarelo, com "Estável X% do tempo"). A borda fica amarela quando alguma live sai do normal. **Esc** fecha.

![Sinal em tela cheia](../docs/imagens/sinal-tela-cheia.png)
- **Comparação e eventos.** Um gráfico com o bitrate de todas as lives (a legenda liga e desliga cada uma) e a lista das mudanças de estado, da mais nova para a mais antiga.
- **Limiares do conjunto (Atenção e Ruim).** É aqui, e só aqui, que se define o que é Bom, Atenção e Ruim. Cada medida tem **dois limites**: no **bitrate**, "Atenção abaixo de (%)" (padrão 80) e "Ruim abaixo de (%)" (padrão 60), em % do normal da live; na **latência**, "Atenção acima de (s)" (padrão 10) e "Ruim acima de (s)" (padrão 20). A **barra colorida** (verde Bom, amarelo Atenção, vermelho Ruim) mostra as faixas e se ajusta enquanto você digita. "Sem sinal após (s)" e "Confirmar por (s)" valem para os dois níveis: "Confirmar por" é quanto tempo a mudança precisa durar para o sinal mudar de nível (evita alarme falso). Se um valor não fizer sentido (no bitrate, Ruim precisa ser menor que Atenção; na latência, Ruim precisa ser maior que Atenção), a tela avisa na hora e o botão **Salvar limiares** fica bloqueado. "Usar os padrões" só preenche os campos; só vale depois de **Salvar limiares**.
### Alertas por Telegram

![Alertas por Telegram](../docs/imagens/alertas-telegram.png)

O botão **Alertas por Telegram** do monitor abre `/conjuntos/N/alertas`. O bot é do servidor: você **não cria nenhum bot**. No topo da tela aparece o **nome do bot** (por exemplo `@VitexStats_bot`) e o botão **Abrir @VitexStats_bot**.

**Cada conjunto tem o seu código.** Você liga **cada conjunto** à conversa com o código daquele conjunto: um `/start CÓDIGO` por conjunto, e eles **se somam** na mesma conversa. Uma conversa **só recebe (e só mostra no `/status`) os conjuntos ligados a ela**; nada de outro conjunto, nem de outro cliente, chega nela.

1. **Gerar o código e ligar a conversa.** Toque em **Gerar código**: aparece um código no formato `LS-XXXX`, que vale 10 minutos, só funciona uma vez e liga **só este conjunto**.
   - **Em conversa privada:** abra o bot no Telegram e envie `/start LS-XXXX` (ou toque em **Abrir no Telegram**, que já leva o código).
   - **Em grupo:** abra o grupo, toque em **adicionar membro**, procure por `@VitexStats_bot` e adicione; depois envie no grupo `/start@VitexStats_bot LS-XXXX`.
   - Para outro conjunto, abra a tela dele, gere o código dele e envie outro `/start`.
2. **Confirmar a conversa.** Quando o bot recebe o código, a conversa aparece na lista **Conversas ligadas a este conjunto** sozinha (tipo privado/grupo e nome). **Desligar deste conjunto** (dois toques) tira a conversa **só deste conjunto**; os outros conjuntos ligados a ela continuam.
3. **Mandar um teste.** O botão envia uma mensagem de teste para as conversas deste conjunto e mostra "Teste enviado às HH:MM".

- **Comandos do bot** (na conversa com o bot ou no grupo; em grupo, o bot só atende comandos para ele, por exemplo `/status@VitexStats_bot`):
  - `/start CÓDIGO`: liga um conjunto à conversa (responde "Conjunto X ligado a esta conversa" e quantos conjuntos ela tem). Sem código, mostra a ajuda.
  - `/status`: como estão as lives **dos conjuntos ligados a esta conversa**, agrupadas por conjunto (estado, bitrate, latência, FPS e o motivo quando não está bom). Conversa sem conjunto ligado recebe só a ajuda.
  - `/conjuntos`: lista numerada dos conjuntos ligados a esta conversa.
  - `/parar`: **sem nada depois, só mostra a lista numerada** (não desliga nada) e como escolher. Para desligar: `/parar 2` (pelo número; vários: `/parar 1 3` ou `/parar 1,3`), `/parar NOME-DO-CONJUNTO` (nome exato, maiúsculas não importam) ou `/parar todos`. O bot responde o que foi desligado e o que continua ligado. Número ou nome que não existe: nada é desligado e a lista aparece de novo.
  - Qualquer outro comando mostra a ajuda; conversas que não foram ligadas com um código só recebem a ajuda.
- **Quando avisar.** Aqui você escolhe só **o que vira aviso**; os limites de Atenção e de Ruim ficam na tela Monitor (um aviso no topo do cartão leva até lá). Liga e desliga os alertas do conjunto e cada **nível**: **Atenção** (desligado por padrão: avisa mais, bom para acompanhar de perto), **Ruim**, **Sem sinal** e **voltou ao normal**. O bot avisa quando o sinal **muda para o nível** (já confirmado pelo monitor) e o interruptor desse nível está ligado. **Esperar antes de avisar** é um tempo extra que o problema precisa durar antes de a mensagem sair, e **Não repetir o mesmo aviso por** evita mensagens em sequência quando o sinal oscila. Em **Avisar sobre estas lives** dá para silenciar lives uma a uma. Nada vale até tocar em **Salvar alertas**.
- **Se algo falhar.** "O bot de alertas ainda não foi configurado" significa que quem cuida do servidor ainda não instalou o token do bot (veja `guia/manutencao.md`). "O código venceu" é só gerar outro. A prévia mostra como as mensagens chegam (com dados de exemplo).

## Mestre: funcionalidades por usuário

Na aba **Mestre → Usuários**, cada cartão de conta tem o bloco **Funcionalidades** com uma chave para cada recurso:

- **Contador de inscritos**: leitura do Studio, aba e overlay do Contador.
- **Chat unificado**: overlay do chat e coleta pelo servidor.
- **Monitor de sinal**: telas e medição do sinal das lives.
- **Alertas por Telegram**: bot, `/status` e avisos de queda. Só dá para ligar com o **Monitor de sinal** ligado (sem ele a chave fica desabilitada com "Ligue o Monitor de sinal primeiro"); ao desligar o Monitor, os alertas desligam junto.

A chave salva ao ser clicada, com um aviso na tela. **Desligar não apaga nada** (conjuntos, conversas ligadas, configurações): ao ligar de novo, tudo volta como estava. Quem tem o recurso desligado não vê a aba, o cartão ou o botão dele; se abrir um link direto, aparece "Este recurso não está liberado para a sua conta. Fale com o administrador." O servidor também recusa o uso (e para de medir, coletar e ler para essa conta). O **mestre sempre tem todos os recursos** (o cartão dele não tem chaves).

Acima dos cartões, a linha **Novos usuários começam com** mostra o padrão de quem for criado daqui para frente: só o **Contador** ligado. Contas que já existiam antes desta versão continuam com tudo ligado.

## Saúde

![Saúde](../docs/imagens/saude.png)

Mostra se está tudo funcionando: o estado de cada serviço (leitura das lives, contador de inscritos, sessão do Studio, API e banco), o tempo de resposta por minuto na última hora (as faixas marcam incidentes), os eventos recentes (erros, renovações de sessão) e a leitura de cada live, com o tempo de resposta e quando será a próxima. Atualiza sozinha.

## Conta

![Conta](../docs/imagens/conta.png)

Nome, **trocar senha**, **Avisos neste navegador** (opcional: o navegador avisa quando o sinal de uma live do conjunto aberto cai; desligado por padrão, a permissão só é pedida ao ligar e nada é enviado a servidor nenhum), endereço externo do painel (se configurado), **Sair** e a **Zona de risco** com **Limpar meus dados**.

## No celular

![Conjunto no celular](../docs/imagens/celular-conjunto.png)

![Sinal no celular](../docs/imagens/celular-monitor.png)

![Coordenação no celular](../docs/imagens/celular-coordenacao.png)

No celular, as seções (Início, Contador, Conta) ficam numa barra fixa embaixo da tela e as abas do conjunto ficam fixas no alto, sem rolagem lateral; no computador, as seções ficam no cabeçalho. Todas as telas funcionam no celular, desde que ele esteja na rede local, na VPN ou (com o acesso externo ligado) no endereço do painel.

---

[Início](../README.md) · [Instalação](instalacao.md) · [Primeiros passos](primeiros-passos.md) · **Painel** · [Usuários](usuarios.md) · [Acesso externo](acesso-externo.md) · [Endereços públicos](enderecos-publicos.md) · [OBS e vMix](obs-e-vmix.md) · [Manutenção](manutencao.md) · [Problemas comuns](problemas-comuns.md) · [Segurança](seguranca.md)
