# Estúdio de Roteiros — hospedagem gratuita

Site estático para transformar vídeos de treinamento em transcrições, resumos e roteiros de vendas pelo WhatsApp. A página roda no navegador e usa o computador de cada pessoa para processar os arquivos. O modelo de transcrição é o Whisper e o de escrita é o Qwen2.5. Os dois são executados localmente.

## Publicar no Cloudflare Pages Free

1. Entre em uma conta gratuita da Cloudflare e abra **Workers & Pages**.
2. Escolha **Create application → Pages → Get started → Drag and drop your files**. Dependendo do painel, **Pages** aparece como uma aba.
3. Dê um nome ao site e envie o **ZIP do site pronto** ou a pasta `dist` gerada pelo build. O arquivo `index.html` precisa estar na raiz do envio.
4. Clique em **Deploy site** e abra o endereço `https://NOME.pages.dev`. Envie esse link para quem vai usar o estúdio.

O pacote pronto só contém arquivos estáticos. Não há etapas de configuração de senha, APIs pagas ou armazenamento de vídeos na nuvem. A página é pública. As aulas e os resultados são processados no dispositivo de quem os selecionou. [Publicação por upload](https://developers.cloudflare.com/pages/get-started/direct-upload/) · [Cobrança de recursos estáticos](https://developers.cloudflare.com/pages/functions/pricing/)

## Primeiro lote

1. Em um computador com Chrome ou Edge atualizado, abra o site e escolha vídeos, áudios, arquivos ZIP ou transcrições TXT. Você pode selecionar vários arquivos. Para arquivos ZIP, o limite é de 100 itens aceitos por lote e 2 GB por item descompactado. Vídeos avulsos são lidos em blocos.
2. Escolha **Equilibrada** para o uso normal, **Precisa** quando a qualidade importar mais que o tempo, ou **Rápida** só para rascunho e marque **Gerar roteiro de vendas pelo WhatsApp** para incluir a aula adaptada. Se já tiver a transcrição em TXT, use-a diretamente para gerar o roteiro.
3. Clique em **Iniciar lote**. Na primeira execução, a página baixa os modelos públicos da Hugging Face. O roteirista usa cerca de 1,1 GB de download. O navegador procura reutilizar esse material nos próximos lotes. Formatos de áudio menos comuns podem exigir um download adicional para o decodificador.
4. **Mantenha a aba aberta e o computador acordado.** A velocidade depende do processador. A aba **Resultados neste navegador** permite baixar os textos já concluídos. Fechar a aba encerra o processamento em andamento. Os resultados concluídos ficam no histórico do mesmo navegador enquanto os dados do site forem mantidos.
5. Clique em **Baixar ZIP**. Cada mídia pode gerar os arquivos `.transcricao.txt`, `.resumo.txt` e `.roteiro-whatsapp.txt`. A estrutura das subpastas do ZIP de origem é preservada. Guarde o ZIP antes de limpar os dados do navegador. Confira o roteiro com a aula de origem antes de gravar.

## Publicar a partir do código

Use Node.js 24 na pasta do projeto:

```sh
npm ci --ignore-scripts --include=dev
npm run build
```

Publique o conteúdo de `dist`. Para testar no seu PC, execute `python -m http.server 8080 --directory dist` e abra `http://localhost:8080`. Na hospedagem, use HTTPS para habilitar os recursos de áudio, cache e trabalhadores do navegador. O arquivo `_headers` do Pages habilita o processamento com múltiplas threads em navegadores compatíveis.

## Vercel e a versão anterior

A configuração padrão da Vercel agora gera o mesmo site estático. O plano Hobby é destinado a projetos pessoais e não comerciais. Para este curso voltado a clientes, as instruções acima usam o Cloudflare Pages Free. [Regras do Vercel Hobby](https://vercel.com/docs/plans/hobby)

Se você já ativou o projeto anterior em uma equipe Pro, confira **Daemons**, **Storage** e a assinatura no painel antigo. Publicar o novo site não cancela recursos contratados anteriormente. Baixe eventuais resultados do sistema antigo antes de desativá-lo. As alternativas de servidor estão em [Docker](PUBLICAR.md) e [Vercel Pro](cloud/PUBLICAR-PRO.md).
