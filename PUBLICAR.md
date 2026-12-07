# Publicar em servidor Linux com Docker

Para hospedagem gratuita do site estático, use o [README](README.md). Este guia cobre a opção de processamento em um servidor Docker próprio.

Aplicação web de uso interno para uma equipe. O visitante entra com a senha do estúdio, seleciona vários vídeos, áudios, ZIPs ou transcrições TXT e acompanha o lote pelo navegador. A opção de gerar uma aula de vendas pelo WhatsApp vem marcada. O processamento acontece no servidor. O ZIP final reúne os textos e preserva as subpastas das mídias arquivadas.

## Antes de publicar

Use um servidor Linux x86-64 com Docker Engine e Docker Compose v2, armazenamento persistente e acesso à internet para instalar dependências e baixar os modelos no primeiro uso. Como ponto de partida para um lote por vez, reserve 4 vCPU, 8 GB de RAM e 25 GB livres; ajuste o disco ao tamanho dos vídeos e da fila. O motor usa CPU e memória enquanto trabalha. A hospedagem tem seu próprio custo; o sistema não chama uma API de IA paga.

Escolha um domínio ou subdomínio, por exemplo `estudio.suaempresa.com.br`. Aponte o registro DNS A para o IP público do servidor. Se configurar AAAA, o IPv6 também precisa chegar ao servidor. Libere as portas TCP 80 e 443. O Compose inclui o Caddy para emitir e renovar o certificado HTTPS. Se já houver um proxy ocupando essas portas, integre o serviço app ao proxy existente.

## Subir a aplicação

1. Copie o conteúdo deste pacote para uma pasta no servidor. Abra o terminal nessa pasta, onde está `compose.yaml`.
2. Crie o arquivo de configuração:

   ```sh
   cp .env.example .env
   chmod 600 .env
   ```

3. Edite `.env`: em `DOMAIN`, coloque o domínio sem `https://`. Em `APP_PASSWORD`, coloque uma senha exclusiva com pelo menos 12 caracteres. Pode gerar uma com `openssl rand -hex 24`. Use essa senha na tela de entrada. `UPLOAD_MB=1024` é o limite do corpo do envio completo, incluindo a embalagem multipart.
4. Construa e inicie os serviços:

   ```sh
   docker compose up -d --build
   docker compose ps
   docker compose logs --tail=100 app proxy
   ```

5. Abra `https://SEU_DOMINIO`, entre e teste primeiro com um vídeo curto. Na primeira construção o Docker compila o motor de roteiros. No primeiro lote o serviço baixa o modelo de transcrição escolhido e, quando solicitado, o modelo de escrita de aproximadamente 2 GB. Os downloads ficam no volume persistente.

## Operação

- Um processo de aplicação e um lote de cada vez. Mantenha uma réplica do serviço `app` por volume. Os dados ficam no volume `dados`, os certificados em `certificados`. A mídia enviada é removida ao concluir o lote. Os resultados ficam disponíveis por 24 horas e são removidos pelo serviço em funcionamento.
- Depois do envio, a aba pode ser fechada. Volte no mesmo navegador com a mesma sessão para baixar o resultado. Cada sessão vê apenas os próprios lotes. Sair, limpar os cookies, trocar a senha ou usar outro navegador encerra o acesso aos lotes daquela sessão.
- Um TXT existente também serve para gerar roteiro. Salve a transcrição em UTF-8 e marque a opção de roteiro. Se uma mídia falhar, confira a atividade do lote. Os textos já concluídos são oferecidos para download.
- Reiniciar o serviço preserva a fila. Um lote interrompido durante a execução disponibiliza os textos já concluídos; envie novamente os itens que faltaram.
- Para atualizar, copie os arquivos da nova versão, mantenha `.env` e os volumes e execute `docker compose up -d --build`. Para parar, use `docker compose down`. A opção `-v` apaga os volumes.
- O endpoint de saúde é `/healthz`. Se o modelo falhar, confira o arquivo `/data/lotes/<id>/motor.log` dentro do serviço `app`. Se a hospedagem impuser um limite menor de corpo HTTP ou de tempo de upload, reduza o lote ou ajuste o proxy.

## Usar outra hospedagem Docker

O `Dockerfile` também funciona como serviço único atrás do HTTPS fornecido pelo provedor. Configure `APP_PASSWORD`, monte um disco persistente em `/data` com permissão de escrita para o UID 10001 e direcione o tráfego para `PORT` (padrão 8000). Mantenha o processo ativo durante os lotes. Hospedagem apenas de arquivos estáticos não executa o processamento Python.
