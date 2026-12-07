# Estúdio de Roteiros

Aplicação web que transforma vídeos de treinamento comercial em aulas de vendas pelo WhatsApp. Para cada vídeo, o sistema transcreve o áudio, gera um resumo e escreve um roteiro em português com falas do instrutor, uma simulação de atendimento e um exercício. A transcrição é a referência para preservar a sequência de decisões e os cuidados ensinados na aula original.

## Publicar na Vercel

O painel, o login e os downloads usam o endereço do próprio projeto na Vercel. O navegador envia os arquivos diretamente ao **Vercel Blob privado**. Uma instância do **Vercel Daemons** executa os motores Python em segundo plano e grava o resultado no Blob. O envio precisa terminar antes de fechar a aba.

### Primeira publicação

Esta é a alternativa paga, arquivada. Para reativá-la, use uma cópia separada do projeto. Nessa cópia, restaure `cloud/vercel-pro.json` como `vercel.json`, copie `cloud/studio.mjs` para `api/studio.mjs` e retire o `.vercelignore` da edição estática. O fluxo padrão deste repositório publica a edição gratuita.

1. Use uma equipe **Pro ou Enterprise**. O projeto solicita um daemon de **8 GiB**, em `iad1`, para carregar os modelos de transcrição e escrita. A Vercel cobra recursos do daemon inclusive pela memória reservada enquanto ele aguarda trabalho, além do uso de armazenamento e tráfego. Não é necessário contratar uma API de IA. [Limites e cobrança dos daemons](https://vercel.com/docs/daemons/limits)
2. No painel da Vercel, abra **Add New → Project** e importe o repositório Git **com esta versão**. Use como raiz a pasta que contém `vercel.json`, com o preset **Other** e Node.js **24.x**. O comando de build e a pasta de saída já estão no arquivo de configuração. Também é possível enviar a pasta ou seu ZIP pelo [Vercel Drop](https://vercel.com/drop).
3. Em **Settings → Environment Variables**, crie `APP_PASSWORD` para **Production**. Use uma senha exclusiva com pelo menos 12 caracteres. Para ajustar o tamanho máximo do lote, defina `UPLOAD_MB` (padrão de 1024). Mantenha a senha apenas nas variáveis do projeto.
4. Em **Storage**, crie um **Blob Store** com acesso **Private** e conecte-o ao projeto, marcando **Production**. Use o nome de variável padrão, `BLOB_READ_WRITE_TOKEN`. O navegador recebe somente uma autorização temporária para cada arquivo. [Armazenamento privado](https://vercel.com/docs/vercel-blob/private-storage)
5. Faça o **Deploy** em produção. Se o primeiro deploy aconteceu antes da conexão do Blob ou da criação da senha, use **Deployments → Redeploy** após configurar os dois. A construção inicial compila o motor de roteiros. Os modelos são baixados pelo daemon no primeiro lote que precisar deles. Os daemons rodam em produção durante a beta. [Guia dos daemons](https://vercel.com/docs/daemons)
6. Abra o endereço de produção e entre com a senha. Envie um vídeo curto com **Gerar roteiro de WhatsApp por vídeo** marcado. Em **Seus lotes**, aguarde a conclusão, baixe o ZIP e abra os três arquivos TXT. Só então envie os vídeos maiores.

### Operação na Vercel

- Os resultados podem ser baixados pela sessão que criou o lote por 24 horas após a conclusão. As entradas são removidas ao terminar. As cópias temporárias e envios abandonados também recebem prazo de expiração no Blob.
- O daemon atende um lote por vez. Se uma instância for interrompida, outra pode retomar o lote a partir dos arquivos enviados. O trabalho em andamento pode ser refeito. Um lote cancelado preserva os textos que o motor já finalizou.
- **Lote parado na fila:** abra **Logs** e confira a instância `roteirista` em **Daemons**. Verifique se o deploy está em produção, se há uma instância ativa e se o Blob privado está conectado ao mesmo ambiente.
- **Pausar o custo do processo ocioso:** depois que os lotes terminarem, ajuste a quantidade de instâncias para zero nos controles do daemon. Volte para uma instância antes do próximo lote. O armazenamento tem cobrança própria. [Gerenciar o daemon](https://vercel.com/docs/daemons/managing-daemons)
- **Atualizar:** faça um novo deploy de produção a partir da versão atualizada. Mantenha o mesmo Blob e a mesma senha para preservar o acesso das sessões aos resultados ainda disponíveis.

## Como usar

1. Abra o endereço do estúdio no navegador e entre com a senha da equipe.
2. Em **Novo lote**, selecione ou arraste um ou mais vídeos, áudios ou arquivos ZIP. Se já tiver a transcrição, envie o TXT em UTF-8 para gerar o roteiro diretamente.
3. Escolha o idioma do áudio e o modo de transcrição. A opção **Rápida** prioriza velocidade. A opção **Maior precisão** exige mais tempo de processamento.
4. Deixe **Gerar roteiro de WhatsApp por vídeo** marcado e clique em **Enviar e iniciar lote**.
5. Aguarde o envio terminar. Depois disso, você pode fechar a aba. Para baixar o ZIP com os resultados, volte a **Seus lotes** no mesmo navegador, mantendo a sessão conectada.

Os resultados ficam disponíveis por **24 horas após a conclusão**. Se um arquivo falhar, consulte a atividade do lote e baixe os textos dos itens concluídos.

## Arquivos gerados

Para um vídeo chamado `Orçamento.mp4`, o ZIP de resultados contém:

```text
Orçamento.transcricao.txt
Orçamento.resumo.txt
Orçamento.roteiro-whatsapp.txt
```

Quando os vídeos vêm em um ZIP, os textos acompanham a organização das pastas de origem. O roteiro identifica a conversa criada para a aula como uma simulação.

## Publicação alternativa em servidor Linux com Docker

Use um servidor Linux x86-64 com Docker e Docker Compose v2. Para começar, estime **4 vCPU, 8 GB de RAM e 25 GB livres**. O espaço necessário varia com o tamanho dos lotes. O processamento usa os modelos no próprio servidor, sem cobrança de créditos de IA por vídeo. A hospedagem tem custo próprio.

1. Aponte seu domínio para o IP público do servidor e libere as portas TCP 80 e 443.
2. Extraia o pacote da aplicação no servidor. Na pasta que contém `compose.yaml`, execute:

   ```sh
   cp .env.example .env
   chmod 600 .env
   ```

3. Edite o arquivo `.env`. Em `DOMAIN`, informe o domínio sem `https://`. Em `APP_PASSWORD`, defina uma senha de pelo menos 12 caracteres. O limite padrão de envio é `UPLOAD_MB=1024` por lote.
4. Construa e inicie os serviços:

   ```sh
   docker compose up -d --build
   docker compose ps
   ```

5. Acesse seu domínio por HTTPS. O Caddy configura o certificado automaticamente. Teste com um vídeo curto. No primeiro uso, o servidor precisa de internet para baixar os modelos. Os lotes seguintes reutilizam os modelos já baixados.

## Atualização e diagnóstico

Para atualizar, copie a nova versão, preserve o arquivo `.env` e os volumes de dados e execute novamente `docker compose up -d --build`. Para consultar erros de inicialização ou de acesso ao domínio, use `docker compose logs --tail=100 app proxy`.
