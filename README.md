# LiveStats

Estatísticas de lives do **YouTube**, da **Twitch** e do **Kick** reunidas em conjuntos, com JSON e overlays prontos para o **OBS** e o **vMix**, chat unificado e contador de inscritos. Tudo é administrado por um painel web protegido por senha e roda em Docker no seu próprio servidor.

![Visão geral do painel](docs/imagens/visao-geral.png)

## Recursos

- **Conjuntos de lives:** agrupe lives de qualquer plataforma, some os espectadores e acompanhe os likes contra uma meta.
- **Sem chave de API:** as lives são lidas das páginas públicas, a cada 5 a 15 segundos.
- **JSON e overlays:** endereços prontos de likes, meta e espectadores, com a cor e a fonte que você escolher.
- **Visual dos overlays:** o botão Visual ao lado de cada link escolhe o modelo (placa, linha, cápsula, anel, placar, por plataforma e outros), a fonte e as cores; ao salvar, o overlay muda sozinho no OBS.
- **Chat unificado:** o chat das lives do YouTube, da Twitch e do Kick num overlay só, com 16 temas. Nenhuma mensagem é guardada.
- **Contador de inscritos:** o número de inscritos do seu canal do YouTube, em JSON e num overlay animado.
- **Meta de likes na mão:** um lápis ao lado dos likes troca a meta em dois toques, com atalhos (+5 mil, dobrar, próxima redonda) e Desfazer.
- **Link da coordenação:** um link que você envia a quem coordena a transmissão: sem conta, a pessoa vê a prévia do overlay ao vivo e muda só a meta (e, se você liberar, cores e fonte) do seu conjunto.
- **Monitor do encoder:** um programa para Windows lê os seus **OBS, vMix e Blackmagic** pela rede e envia ao painel com o PIN do conjunto. Bitrate, frames perdidos, congestão e cache por aparelho (o vMix só informa se está transmitindo), com gráficos, eventos, limites que você ajusta e uma **tela cheia** para deixar na régie. [Baixar a versão mais nova](https://github.com/victor-newton/LiveStats/releases/latest/download/LiveStatsEncoder.zip).
- **Alertas por Telegram:** um bot avisa quando o sinal piora e responde `/status`; cada conjunto tem o seu código, então um grupo só recebe os conjuntos ligados a ele.
- **Painel feito para o celular e para o computador:** o Início lista os conjuntos (os ao vivo primeiro), cada conjunto tem abas fixas, sem rolagem lateral, e gráficos que no computador respondem ao mouse e no celular ao toque. Foto do canal ao lado do logo da plataforma e ordem das lives por arrastar e soltar.
- **Ajuda dentro do painel:** a página `/tutorial` abre sem login, com índice por funcionalidade, telas reais e mini animações do passo a passo.
- **Vários usuários:** o mestre cria as contas; cada pessoa vê só o que é seu.
- **Painel de qualquer lugar (opcional):** pela rede local, pela VPN ou pela internet atrás do Nginx Proxy Manager.
- **Seguro por padrão:** HTTPS, senha com hash, cookies cifrados e containers sem privilégios.

## Conheça as telas

Os prints usam dados de exemplo (canais e nomes fictícios).

| | |
|---|---|
| ![Início](docs/imagens/visao-geral.png)<br>**Início:** os conjuntos ao vivo em cartões, do maior público para o menor, e o contador de inscritos. | ![Conjunto](docs/imagens/conjunto.png)<br>**Dentro de um conjunto:** quatro números, gráfico de público e a tabela de lives. |
| ![Meta de likes](docs/imagens/meta-lapis.png)<br>**Lápis da meta:** troca a meta de likes com atalhos e Desfazer. | ![Link da coordenação](docs/imagens/link-coordenacao.png)<br>**Link da coordenação:** o que a pessoa pode mudar, por quanto tempo e quem recebeu. |
| ![Coordenação](docs/imagens/coordenacao.png)<br>**Tela da coordenação:** prévia do overlay ao vivo, rascunho e "Aplicar no ar". | ![Sinal em tela cheia](docs/imagens/sinal-tela-cheia.png)<br>**Sinal em tela cheia:** estado, bitrate e frames perdidos de cada aparelho. |
| ![Sinal](docs/imagens/monitor.png)<br>**Sinal:** PIN, aparelhos, gráficos, eventos e limites. | ![Alertas por Telegram](docs/imagens/alertas-telegram.png)<br>**Alertas por Telegram:** código por conjunto, comandos e regras de aviso. |
| ![Contador](docs/imagens/inscritos.png)<br>**Contador de inscritos:** cookies do Studio, canal e overlay. | ![Chat](docs/imagens/chat-conjunto.png)<br>**Chat unificado:** liga as lives e escolhe o tema. |

**Overlays para o OBS e o vMix**

![Overlay de likes](docs/imagens/overlay-likes.png)
![Overlay de espectadores com ícone](docs/imagens/overlay-views-icone.png)
![Overlay do contador](docs/imagens/overlay-contador.png)

**Modelos escolhidos pelo link**

![Likes no modelo Placa](docs/imagens/modelo-likes-placa.png)
![Espectadores por plataforma](docs/imagens/modelo-views-plataformas.png)
![Contador no modelo Marco](docs/imagens/modelo-contador-marco.png)

![Editor de visual no painel](docs/imagens/visual-overlays.png)

![Os temas do chat](docs/imagens/chat-temas.png)

No celular:

<img src="docs/imagens/celular-inicio.png" width="190" alt="Início no celular"> <img src="docs/imagens/celular-conjunto.png" width="190" alt="Conjunto no celular"> <img src="docs/imagens/celular-monitor.png" width="190" alt="Sinal no celular"> <img src="docs/imagens/celular-coordenacao.png" width="190" alt="Coordenação no celular">

## Início rápido

1. **Requisitos:** um servidor com Docker (ZimaOS ou Linux, com pelo menos 5 GB livres) e, no seu computador, `bash`, `git` e `ssh` (no Windows, o Git Bash).
2. **Instale** do seu computador, com um único comando (troque o IP e o usuário do SSH):

   ```sh
   git clone https://github.com/victor-newton/LiveStats.git
   cd LiveStats
   bash deploy/enviar.sh instalar --host 192.168.0.10 --user meu-usuario-ssh
   ```

3. **Abra o painel** em `https://IP-DO-SERVIDOR:8081` e entre com a senha que você digitou na instalação (o navegador avisa do certificado autoassinado: continue uma vez).
4. **Crie um conjunto**, adicione as lives e copie o link do overlay para o OBS. O passo a passo está em [Primeiros passos](guia/primeiros-passos.md).

## Guias

| Quero... | Guia |
|---|---|
| Instalar no meu servidor | [Instalação](guia/instalacao.md) |
| Fazer o primeiro acesso e colocar uma live no OBS | [Primeiros passos](guia/primeiros-passos.md) |
| Conhecer cada tela do painel | [Telas do painel](guia/painel.md) |
| Criar contas para outras pessoas | [Usuários e painel mestre](guia/usuarios.md) |
| Abrir o painel de fora da rede | [Acesso externo](guia/acesso-externo.md) |
| Usar os endereços JSON e overlays | [Endereços públicos](guia/enderecos-publicos.md) |
| Colocar os overlays no OBS ou no vMix | [OBS e vMix](guia/obs-e-vmix.md) |
| Atualizar, fazer backup ou voltar versão | [Manutenção](guia/manutencao.md) |
| Resolver um erro | [Problemas comuns](guia/problemas-comuns.md) |
| Entender como o LiveStats se protege | [Segurança](guia/seguranca.md) |
| Ver o passo a passo com telas e animações, sem login | A página `/tutorial` do painel |

---

Histórico de versões em [CHANGELOG.md](CHANGELOG.md).
