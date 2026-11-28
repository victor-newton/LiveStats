# Atualizar, backup e voltar versão

[Início](../README.md) · [Instalação](instalacao.md) · [Primeiros passos](primeiros-passos.md) · [Painel](painel.md) · [Usuários](usuarios.md) · [Acesso externo](acesso-externo.md) · [Endereços públicos](enderecos-publicos.md) · [OBS e vMix](obs-e-vmix.md) · **Manutenção** · [Problemas comuns](problemas-comuns.md) · [Segurança](seguranca.md)

**Atualizar.** Baixe a versão nova (`git pull`) e rode de novo no seu computador:

```sh
bash deploy/enviar.sh instalar --host IP --user USUARIO --sem-segredos
```

Isso reconstrói as imagens e recria só o que mudou, mantendo os dados e os segredos. No ZimaOS, termine com `bash deploy/enviar.sh registrar-zimaos --host IP --user USUARIO`. Só o código **commitado** é enviado.

**Backup.** Os dados ficam em dois volumes do Docker, `livestats-data` (conjuntos, lives, histórico, leitura de inscritos e cookies cifrados) e `livestats-admin` (sessões do painel), e os segredos ficam na pasta `secrets/` da instalação (`/DATA/AppData/livestats/secrets`). Para guardar uma cópia, no servidor:

```sh
cd /DATA/AppData/livestats
docker run --rm -v livestats-data:/data:ro -v "$PWD":/backup alpine tar czf /backup/livestats-data.tgz -C /data .
tar czf secrets-backup.tgz secrets
```

Guarde o `secrets-backup.tgz` em lugar protegido: ele tem as chaves dos cookies. Para restaurar, desfaça o `tar` nos mesmos lugares e rode `docker compose up -d`.

**Atualizar o yt-dlp (monitor de sinal).** O `worker-monitor` usa o yt-dlp só para descobrir a playlist HLS do YouTube, e o YouTube muda com frequência. Se as lives do YouTube passarem a aparecer como "sem dados" no monitor, atualize a versão fixada: em `worker_monitor/requirements.in` troque `yt-dlp==...` pela versão nova (de pelo menos duas semanas de idade), gere de novo os hashes com `pip-compile --allow-unsafe --generate-hashes --output-file=requirements.txt --strip-extras requirements.in` (Python 3.12, dentro de `worker_monitor/`) e refaça a instalação (`instalar --sem-segredos`), que reconstrói só essa imagem.

**Ligar os alertas por Telegram (criar o bot e instalar o token).** O bot é um só, do servidor (o nome dele, por exemplo `@VitexStats_bot`, aparece no topo da tela Alertas por Telegram de cada conjunto); os usuários ligam **cada conjunto** à conversa pelo painel, com o código daquele conjunto. Quem cuida do servidor faz isto uma vez:

1. No Telegram, abra a conversa com o **@BotFather** (o bot oficial de criação de bots) e envie `/newbot`. Escolha um nome (por exemplo "VitexStats") e um usuário que termine em `bot` (por exemplo `VitexStats_bot`). O BotFather responde com o **token** do bot e o link `t.me/VitexStats_bot`.
2. **O token é uma senha.** Não o cole em chat, e-mail, issue ou terminal compartilhado. Copie-o do BotFather e cole-o só no servidor, por `ssh -t`, sem ele aparecer na tela nem ficar no histórico:

   ```sh
   cd /DATA/AppData/livestats
   ( umask 077; printf 'Token do bot: '; stty -echo; read -r T; stty echo; printf '\n'; printf '%s\n' "$T" > secrets/telegram_bot_token.txt ); T=
   chmod 644 secrets/telegram_bot_token.txt
   ```

   (O `install.sh` já criou o arquivo `secrets/telegram_bot_token.txt` vazio; com o arquivo vazio o recurso fica desligado e o painel mostra "bot não configurado". Ele nunca sobrescreve um token já instalado.)
3. Reinicie só o monitor: `docker compose up -d --force-recreate worker-monitor` (ou o registrar-zimaos, se o ZimaOS gerencia o arquivo). Em segundos o painel passa a mostrar o botão **Gerar código** e o link do bot. Se o painel disser que o bot "está com problema", o token foi recusado (confira se copiou inteiro) ou o servidor está sem internet.
4. Opcional: no `.env`, `TELEGRAM_BOT_USERNAME=VitexStats_bot` (só serve para montar o link `t.me/...` se o Telegram não informar o usuário) e `TELEGRAM_UTC_OFFSET_MIN=-180` (fuso das horas nas mensagens; -180 = Brasília).
5. **Trocar ou revogar o token:** no BotFather, `/revoke` (escolhendo o bot) gera um token novo e invalida o antigo; repita o passo 2 e o 3. Para desligar o recurso, esvazie o arquivo (`: > secrets/telegram_bot_token.txt`) e recrie o `worker-monitor`.

**Como o bot é usado (o que explicar aos usuários).** (1) **Conversa privada:** abrir o bot e enviar `/start CÓDIGO`. (2) **Grupo:** abrir o grupo > adicionar membro > procurar o `@usuario_do_bot` > adicionar; depois enviar no grupo `/start@usuario_do_bot CÓDIGO`. O código é **por conjunto** (gerado na tela Alertas por Telegram do conjunto, vale 10 minutos); um `/start` por conjunto, e as ligações se somam. Comandos: `/start CÓDIGO`, `/status`, `/conjuntos` (lista numerada) e `/parar` (sem nada depois só lista; `/parar 2`, `/parar 1 3`, `/parar NOME`, `/parar todos` desligam só o escolhido). Uma conversa só vê os conjuntos ligados a ela. **Ao atualizar para a v16**, conversas de **grupo** que já estavam ligadas são removidas (precisam religar por conjunto) e as privadas continuam recebendo todos os conjuntos do dono. Se o bot ficar mudo em um grupo, confira no BotFather (`/mybots` > o bot > Bot Settings > Group Privacy): com a privacidade ligada (padrão) ele recebe os comandos `/comando@nome_do_bot`, que é o que o painel orienta.


O token fica só no arquivo e na memória do `worker-monitor`: não vai para o banco, para o painel, para os logs nem para o `.env`. O backup do `secrets/` (veja acima) passa a incluí-lo.

**Voltar versão.** Escolha a versão antiga no seu computador (`git checkout NOME-DA-VERSAO`) e rode o `instalar --sem-segredos` de novo. Os dados são mantidos.

**Desligar sem perder nada.** `bash deploy/enviar.sh rollback --host IP --user USUARIO` desliga os serviços e solta o Nginx Proxy Manager da rede do LiveStats, sem apagar os volumes. Antes, no NPM, desative ou aponte para outro destino qualquer *Proxy Host* que use `172.29.80.2` (um destino que não resolve impede o NPM de recarregar). Para religar: `instalar --sem-segredos`. Só apague os dados se tiver certeza (`docker volume rm livestats-data livestats-admin`).

**Trocar a senha do painel.** No servidor, `sh /DATA/AppData/livestats/deploy/install.sh --lan-ip IP --reset-admin-password --skip-build` (rode por `ssh -t`, pois pergunta no terminal) e depois `docker compose up -d --force-recreate api`.

**Renovar o certificado do painel** (vale 825 dias): `instalar --renew-tls --sem-segredos`.

---

[Início](../README.md) · [Instalação](instalacao.md) · [Primeiros passos](primeiros-passos.md) · [Painel](painel.md) · [Usuários](usuarios.md) · [Acesso externo](acesso-externo.md) · [Endereços públicos](enderecos-publicos.md) · [OBS e vMix](obs-e-vmix.md) · **Manutenção** · [Problemas comuns](problemas-comuns.md) · [Segurança](seguranca.md)
