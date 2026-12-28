# Changelog

Todas as mudanças relevantes do LiveStats ficam neste arquivo. O formato segue o [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e o projeto usa [Versionamento Semântico](https://semver.org/lang/pt-BR/).

## [3.5.0] - 2026-12-28

### Adicionado

- **Monitor do encoder**: o sinal agora é medido em quem transmite, e não no que cada plataforma entrega. O programa **LiveStats Encoder** para Windows lê os seus aparelhos pela rede (IP e porta) e envia ao painel com o PIN do conjunto. Um programa só atende vários OBS, vMix e Blackmagic, até 30 aparelhos por conjunto.
  - **OBS**: bitrate, frames perdidos, congestão e FPS. **Blackmagic**: estado, bitrate e cache. **vMix**: só informa se está transmitindo; com o programa no mesmo computador, também avisa quando a conexão cai.
  - O PIN aparece uma vez, ao gerar; gerar outro desliga o anterior na hora. Os aparelhos aparecem sozinhos na lista.
  - Baixe sempre a versão mais nova em [LiveStatsEncoder.zip](https://github.com/victor-newton/LiveStats/releases/latest/download/LiveStatsEncoder.zip).
- **Alertas e /status do Telegram** falam dos aparelhos, pelo nome.

### Removido

- A medição do sinal por plataforma (Twitch, Kick e YouTube), com os gráficos de bitrate e latência por live. A mesma transmissão dava resultados diferentes em cada plataforma. **Ao atualizar, o histórico de sinal por live é apagado**; espectadores, likes, lives e contador não mudam.

### Corrigido

- **Visual dos overlays**: abrir o painel e ir direto para **Links** ou **Contador** podia deixar as miniaturas dos modelos sem o desenho até recarregar a página. Os arquivos do painel agora têm um limite de pedidos próprio, e o painel tenta de novo sozinho.
- **Ordem das lives pelo teclado** (Alt + setas): às vezes a troca voltava atrás e não era salva.
- **Campo de cor**: colar uma cor podia cortar o código e mostrar "Cor inválida".

## [3.4.0] - 2026-11-28

### Adicionado

- **Visual dos overlays**: ao lado do **Copiar** de cada overlay (aba **Links** do conjunto, seta de cada live e aba **Contador**) há o botão **Visual**. Ele abre um editor só, igual em todo lugar, com prévia, o modelo, a fonte, a cor de destaque, a cor do texto e, nos likes, o nome da meta. **Salvar** muda o overlay no OBS sozinho; o link continua o mesmo.
  - Likes e meta: Placa, Linha, Divisor, Cápsula, Anel, Vidro e Placar.
  - Espectadores: Placa, Aba, Por plataforma, Linha, Divisor, Cápsula, Vidro e Placar.
  - Contador de inscritos: Placa, Marco (barra até o próximo marco), Anel, Linha, Divisor, Cápsula e Vidro.
- **Chat com 16 temas**: Coluna, Placas, Linha, Divisor e Cápsula se juntam aos 11 de antes, com a prévia ao lado da grade. A aba **Chat** ganhou fonte, cores próprias (que valem em todos os temas) e a hora de cada mensagem.
- **Dados para artes próprias**: cada JSON mostra os campos principais com os valores de agora e um exemplo formatado.
- O link também aceita o visual (`&modelo=`, `&fonte=`, `&cor=`, `&texto=`, `&nome=`; no chat `&tema=` e `&horario=1`) para uma cena diferente; ele tem prioridade sobre o que está salvo.
- Mais fontes: Manrope, Inter, Barlow, Barlow Condensed, Fredoka, Baloo 2, Nunito, Patrick Hand, Press Start 2P, VT323, JetBrains Mono, Bangers e Caveat.

### Alterado

- A fonte e a cor do texto saíram de **Configurar conjunto**, da configuração de cada live e do cartão de aparência do Contador: ficam só no botão **Visual**.
- Os JSON públicos de live e conjunto trazem `model_likes`, `model_views` e `goal_name`; o JSON com aparência do contador traz `model` e `color`.

## [3.3.0] - 2026-11-28

### Adicionado

- **Lápis da meta de likes**: um lápis ao lado dos likes (e na linha de cada live do YouTube) abre um editor rápido da meta, com atalhos de ±1.000, +5 mil, +10 mil, dobrar, próxima meta redonda e sem meta. Enter salva, Esc cancela e **Desfazer** fica por 10 segundos. Quando a meta é batida, o lápis pulsa.
- **Link da coordenação**: em **Link da coordenação** (cabeçalho do conjunto) você gera um link para quem coordena a transmissão. Sem conta e de qualquer rede, a pessoa abre `/coordenacao`, vê a prévia do overlay com os likes ao vivo e muda só a meta (e, se você liberar, cores e fonte) daquele conjunto, em rascunho até **Aplicar no ar**. O link vale por 12 horas, 24 horas, 7 dias ou até cancelar. O código vai depois do `#` do endereço (nunca chega ao servidor nem aos registros) e o banco guarda só o resumo dele; cada mudança entra no registro de atividade e cancelar derruba a tela aberta.
- **Sinal em tela cheia**: uma tela para a régie, com um bloco por live (estado, bitrate, latência) e o gráfico de **constância** do bitrate (faixa de ±15% da mediana, média tracejada, trechos fora da faixa em amarelo, "Estável X% do tempo") e borda amarela quando alguma live sai do normal.
- **Aviso opcional no navegador** (na Conta): o navegador avisa quando o sinal de uma live do conjunto aberto cai. Desligado por padrão; a permissão só é pedida ao ligar e nada é enviado ao servidor.
- **"ao vivo · há N s"** no cabeçalho (amarelo depois de 15 s sem dados novos) e rodinha de carregamento no lugar do texto parado.

### Alterado

- **Painel redesenhado**: o Início lista os conjuntos (os ao vivo primeiro, por público, com "Fixar no topo" e os sem live em linhas compactas) e a tela Conjuntos deixou de existir. Dentro de um conjunto, abas fixas no alto: **Visão geral · Sinal · Alertas · Chat · Links**. A Visão geral ganhou quatro números (espectadores, likes contra a meta, pico e sinal), o gráfico e **uma tabela de lives** com espectadores, participação e sinal na mesma linha, ⋯ com copiar links, abrir na plataforma e remover com Desfazer. A rosca, os chips e o cartão "Sinal das transmissões" saíram (repetiam a mesma informação).
- **Celular**: abas do conjunto sem rolagem lateral, cartões do Sinal compactos (o botão **Gráficos** abre os gráficos), legenda do gráfico de Bitrate e Latência como botões de foco por live, e Alertas com "Comandos do bot" recolhido.
- **Contador de inscritos nunca configurado deixa de ser erro**: sem aviso vermelho, sem falha no chip do cabeçalho; o Início mostra só "não configurado" com o botão Configurar.
- Rótulos cinza com mais contraste e o número grande dos inscritos em DM Sans.
- O Monitor passou a dizer, na própria tela, que mede o que o espectador recebe da plataforma (até 1080p), e não o envio do streamer.
- A ajuda `/tutorial`, o README e os guias foram atualizados com telas novas.

### Corrigido

- **Link de canal do YouTube sem `@`** (`youtube.com/gaules`, `/gaules/live`, `/c/gaules`) agora é aceito como canal.
- **Monitor de sinal: "sem sinal" falso na Twitch.** A sonda media o avanço da playlist só pela sequência de mídia, mas a Twitch às vezes faz a janela da playlist crescer; agora a medição considera isso e a live não cai de mentira.

## [3.2.1] - 2026-11-12

### Corrigido

- Contador de inscritos que ficava em "Conectando" quando o Studio travava: cada carga tem prazo de 120 s (`STUDIO_HARD_TIMEOUT`); vencido, o navegador é reiniciado, cookies novos são aplicados na hora e o painel avisa que o Studio não respondeu.

## [3.2.0] - 2026-11-11

### Adicionado

- **YouTube por canal ou por vídeo**: o link do canal (`youtube.com/@canal` ou `/channel/UC…`, com ou sem `/live`) acompanha sempre a live que estiver ao vivo no canal; o link do vídeo lê aquela live exata. O pop-up Adicionar live mostra qual modo será usado.
- Overlay de espectadores com ícone da plataforma (`&icone=1`) e, no conjunto, soma de uma plataforma só (`&plataforma=youtube`, `twitch` ou `kick`).
- Botão **Icone** ao lado do Copiar nos links de espectadores, e uma linha de espectadores por plataforma em **Links do conjunto**.
- Chat do YouTube agora funciona também com link de canal (`@canal` ou `/channel/UC...`): acompanha a live ativa.

- **Histórico da live inteira**: as estatísticas ficam guardadas pelo tempo todo da live (12 h de live, 12 h no gráfico). Nova faixa "Toda a live" no gráfico do conjunto. Resolução completa nas últimas 24 h e um ponto por minuto depois disso; sessões encerradas ficam por `HISTORY_RETENTION_DAYS` dias (padrão 14).
- **Exportar PNG**: botão ao lado do seletor do gráfico para baixar um período específico (1600x800, no mesmo estilo do gráfico).

### Alterado

- Com todas as lives off (depois de 10 min de folga) o LiveStats para de gravar pontos e o gráfico fica parado, com o aviso "parado desde HH:MM".

## [3.1.0] - 2026-11-11

### Adicionado

- **Chat unificado em overlay**: junta num overlay só o chat das lives do YouTube, da Twitch e do Kick de um conjunto, no estilo dos widgets de chat para OBS, com o logo da plataforma ao lado do nome de quem escreveu e os emotes de cada plataforma. Endereço: `/overlay/chat.html?conjunto={id}` (com `&tema=` opcional para trocar o tema só naquela cena).
- **11 temas**: Cartoon, Adesivo, Pixel, Post-it, Chiclete, Clássico, Balão, Vidro, Minimal, Terminal e Rodapé, com fontes hospedadas no próprio servidor.
- **Painel**: chave "Chat do conjunto" em Configurar conjunto (desligada por padrão; conjunto sem chat não gasta processamento) e cartão "Chat do conjunto" no fim da página do conjunto, para escolher quais lives entram, o tema, o tamanho do texto, quanto tempo cada mensagem fica, o ícone da plataforma, a cor do nome, cargos, comandos, limite de mensagens por segundo e bots ignorados.
- **Serviço `worker-chat`**: lê o chat só enquanto a live está ao vivo e o overlay está aberto; Twitch por conexão anônima, Kick pelo tempo real do próprio site e YouTube pela página do chat ao vivo, sem chave de API. Mensagens apagadas pela moderação somem do overlay; em chat muito rápido, moderadores, VIPs, inscritos e membros passam na frente.

### Segurança

- Nenhuma mensagem de chat é guardada (nem em banco, nem em log): ela passa pela memória do serviço, aparece no overlay e some.
- O `worker-chat` fica numa rede própria com o web e não alcança a api; o overlay do chat libera imagens só dos servidores de emotes das três plataformas.

## [3.0.0] - 2026-11-10

### Adicionado

- **Vários usuários**: o mestre cria usuários (senha provisória com troca obrigatória no primeiro acesso), define limites de conjuntos e lives por usuário, suspende, redefine senha e apaga. Cada usuário vê só os próprios dados e tem o próprio contador de inscritos (`/inscritos/{id}.json`, `/api/public/subscribers/{id}`, `/overlay/contador.html?contador={id}`).
- **Aba Mestre** (usuários, dados de cada usuário, atividade e uso) e **Saúde** com a memória usada por cada serviço; "Limpar meus dados" para todos.
- **Acesso externo ao painel** opcional (`ADMIN_EXTERNAL_ACCESS`) atrás do Nginx Proxy Manager, com IP real do visitante (`ADMIN_REAL_IP_HEADER`) e limite de 5 logins por minuto por pessoa; o web tem IP fixo na rede de borda (`WEB_EDGE_IP`).
- **Contador de inscritos**: escolha do canal a ler (ID ou link do Studio) quando a conta dos cookies tem mais de um canal, estatísticas (ganho, quedas) e cartão "Conectando" enquanto a sessão do Studio é reaberta.
- **Painel novo**: navegação por abas (cabeçalho no desktop, barra inferior no celular), endereços próprios por tela (`/inicio`, `/conjuntos`, `/contador`…), seletor de cor e de fonte próprios, dicas por ícone, animações de abrir e fechar, sem zoom automático ao digitar no celular.

### Alterado

- Senha com no mínimo 8 caracteres (antes 12); argon2id e limite de tentativas mantidos.
- O overlay do contador no endereço do painel passou a `/overlay/contador.html`; no endereço público `/contador` continua igual.

### Corrigido

- Lista de fontes e seletor de cor não apareciam dentro de pop-ups e a rolagem voltava ao topo.
- O painel externo dava erro 429 ao abrir (muitos arquivos de uma vez): limite de rajada ajustado.

## [1.0.0] - 2026-11-04

Primeira versão pública.

### Adicionado

- **Conjuntos de lives** do YouTube, da Twitch e do Kick, lidas das páginas públicas, sem chave de API, em ciclos independentes de 5 a 15 segundos. Cada conjunto tem nome, meta de likes, cor, fonte e cor do texto; cada live tem a sua cor (paleta por plataforma), meta, nome no painel e estado (ao vivo, agendada, encerrada, offline ou erro).
- **Painel web** em português: visão geral, tela do conjunto com gráfico de espectadores e likes (de 5 minutos a 2 horas), rosca de participação por live, links com botão **Copiar** e prévia do overlay, pop-ups de **Novo conjunto**, **Configurar conjunto** e **Adicionar live**, e menu lateral em gaveta no celular.
- **Contador de inscritos** do canal do YouTube, lido do YouTube Studio com cookies colados no painel (cifrados; o canal é descoberto sozinho e a sessão é renovada pelo serviço), com ganho de inscritos dos últimos 7 dias, do dia e da última hora, e aparência (fonte e cor) com prévia.
- **Tela Saúde**: estado de cada serviço, tempo de resposta por minuto na última hora, eventos recentes e a leitura de cada live.
- **Endereços públicos** sem login e com CORS aberto: `/lives/{id}.json`, `/conjuntos/{id}.json`, `/api/public/lives/{id}`, `/api/public/sets/{id}`, `/inscritos.json`, `/api/public/subscribers`, `/health`, e os overlays `/overlay/live.html` (likes e meta ou espectadores, de uma live ou de um conjunto) e `/contador`, prontos para OBS e vMix.
- **Instalação por SSH** com `deploy/enviar.sh` (`instalar`, `preflight`, `status`, `conectar-npm`, `registrar-zimaos`, `rollback`): gera chaves, hash da senha e certificado HTTPS do painel, constrói as imagens e sobe os serviços; integração opcional com Nginx Proxy Manager e Cloudflare Tunnel; cartão na tela inicial do ZimaOS.
- **Segurança**: painel só na porta 8081, com HTTPS próprio e lista de redes permitidas; senha com hash argon2id, sessões com CSRF e limite de tentativas; segredos como Docker secrets; containers sem privilégios, com sistema de arquivos somente leitura; limite de requisições nos endereços públicos; política de segurança de conteúdo (CSP) restritiva.
