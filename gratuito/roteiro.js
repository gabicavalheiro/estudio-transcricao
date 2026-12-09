import {Wllama} from '@wllama/wllama';
import {analisarRoteiro} from './texto.js';
const modelURL='https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/91cad51170dc346986eccefdc2dd33a9da36ead9/qwen2.5-1.5b-instruct-q4_k_m.gguf';
let reviews;
export function resumo(text){
  const lines=text.match(/[^.!?\n]+(?:[.!?]+|$)/gu)?.map(s=>s.trim()).filter(Boolean)||[text];
  const words=s=>s.toLocaleLowerCase('pt-BR').match(/[\p{L}]{4,}/gu)||[];
  const counts=new Map();
  for(const w of words(text))counts.set(w,(counts.get(w)||0)+1);
  const best=lines.map((s,i)=>{const terms=words(s);return {i,s,rank:terms.reduce((a,w)=>a+(counts.get(w)||0),0)/Math.max(terms.length,1)};})
    .sort((a,b)=>b.rank-a.rank).slice(0,3).sort((a,b)=>a.i-b.i).map(o=>o.s).join(' ');
  return best.length>650?best.slice(0,647).replace(/\s+\S*$/,'')+'…':best;
}

export class Roteirista{
  async escrever(source,num,report,signal){
    signal.throwIfAborted();
    reviews ||= await fetch('./revisados.json').then(r=>{if(!r.ok)throw Error('Não foi possível abrir as aulas revisadas.');return r.json();});
    const normalized=(source.toLowerCase().match(/[\p{L}\p{N}_]+/gu)||[]).join(' ');
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(normalized));
    const key=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
    if(reviews[key])return reviews[key].replace(/^Aula 1\.1 — /m,'Aula 1.'+num+' — ');
    if(!this.llm){
      const llm=new Wllama({'single-thread/wllama.wasm':'./runtime/single-thread.wasm','multi-thread/wllama.wasm':'./runtime/multi-thread.wasm'},{allowOffline:true,suppressNativeLog:true});
      report('Carregando o roteirista no computador…');
      try{
        await llm.loadModelFromUrl(modelURL,{signal,n_ctx:3072,n_batch:512,n_threads:crossOriginIsolated?Math.min(8,navigator.hardwareConcurrency||2):1,
          progressCallback:({loaded,total})=>report('Baixando o roteirista · '+(total?Math.floor(100*loaded/total)+'%':Math.round(loaded/1048576)+' MB'))});
        this.llm=llm;
      }catch(e){await llm.exit().catch(()=>{});throw e;}
    }
    const chat=(system,user,limit,oneLine=false,progresso=null)=>this.llm.createChatCompletion([{role:'system',content:system},{role:'user',content:user}],
      {nPredict:limit,abortSignal:signal,sampling:{temp:0.2,top_k:30},useCache:true,
       onNewToken:(_token,_piece,output,controls)=>{
         if(oneLine&&/\S[^\n]*\n/.test(output.trimStart()))controls.abortSignal();
         if(progresso)progresso(output);
       }});
    let text=source, tokens=await this.llm.tokenize(text);
    while(tokens.length>1700){
      const notes=[];
      for(let start=0;start<tokens.length;start+=2200){
        signal.throwIfAborted();report('Lendo a aula · trecho '+(Math.floor(start/2200)+1)+' de '+Math.ceil(tokens.length/2200));
        const piece=await this.llm.detokenize(tokens.slice(Math.max(0,start-40),start+2200),true);
        notes.push(await chat('Você edita aulas de vendas. Extraia em português as decisões, os motivos e os cuidados do trecho, na ordem em que aparecem. Corrija ruídos de transcrição. Preserve o sentido dos alertas. Sem criar exemplos.',piece,240));
      }
      text=notes.join('\n');tokens=await this.llm.tokenize(text);
    }
    report('Escrevendo o roteiro de vendas pelo WhatsApp…');
    const system='Você é instrutor de vendas pelo WhatsApp. Use português brasileiro natural. Siga a ordem das ideias e os cuidados da fonte. Jamais invente preços, políticas, descontos ou características técnicas. Os clientes conversam sobre compras e o instrutor orienta o vendedor.';
    // Uma única chamada: antes eram sete, e cada uma relia a transcrição inteira.
    let ultimoAviso=0;
    const completo=await chat(system,
      'Transcrição de referência:\n'+text+'\n\nEscreva o roteiro completo seguindo exatamente estes rótulos, um parágrafo curto por rótulo, sem texto fora deles:\n'+
      'TÍTULO: título específico da aula, até dez palavras\n'+
      'OBJETIVO: até 18 palavras, começando por verbo no infinitivo, sobre o que o aluno vai conseguir fazer numa conversa de venda\n'+
      'INSTRUTOR: fala gravável apresentando a decisão inicial e por que ela importa, em duas frases\n'+
      'CLIENTE: mensagem curta, em primeira pessoa, pedindo um orçamento que permita demonstrar a técnica da fonte; use o produto da fonte ou diga “segunda opção”\n'+
      'VENDEDOR: resposta direta ao cliente, aproveitando o que ele contou e perguntando só o que falta para avançar\n'+
      'COMENTÁRIO: fala do instrutor explicando, em duas frases, o cuidado final da fonte\n'+
      'PRÁTICA: tarefa curta aplicando a técnica a uma conversa existente, conferindo um detalhe da fonte',
      560,false,output=>{
        const palavras=output.trim().split(/\s+/).filter(Boolean).length;
        if(palavras-ultimoAviso>=25){ultimoAviso=palavras;report('Escrevendo o roteiro · '+palavras+' palavras…');}
      });
    const secoes=analisarRoteiro(completo);
    if(secoes){
      return 'Módulo 1 — Vendas pelo WhatsApp\nAula 1.'+num+' — '+secoes.title+'\n\nObjetivo: '+secoes.objective+'\n\n[Instrutor]\n'+secoes.intro+
        '\n\n[Simulação no WhatsApp]\nCliente: '+secoes.customer+'\nVendedor: '+secoes.seller+'\n\n[Instrutor]\n'+secoes.close+'\n\n[Prática]\n'+secoes.task+
        '\n\n[Nota de produção] A conversa foi criada para demonstrar a técnica ensinada na fonte.\n';
    }
    report('Ajustando o formato do roteiro…');
    const field=async(label,instruction,limit,prefill='')=>{
      signal.throwIfAborted();report('Escrevendo o roteiro · '+label);
      const request='Transcrição de referência:\n'+text+'\n\n'+instruction+' Responda em um único parágrafo curto, sem rótulo nem explicação.';
      let result;
      if(prefill){
        const role=label==='mensagem do cliente'?'Você é a pessoa que quer comprar. Escreva para a loja sobre seu pedido em primeira pessoa.':'Você está atendendo uma pessoa pelo WhatsApp. Escreva diretamente a ela. Aproveite o que ela já disse e peça a informação necessária.';
        const prompt=await this.llm.formatChat([{role:'system',content:role},{role:'user',content:request}],true);
        const continuation=await this.llm.createCompletion(prompt+prefill,{nPredict:limit,abortSignal:signal,useCache:true,sampling:{temp:0.2},onNewToken:(_t,_p,out,controls)=>{if(/\S[^\n]*\n/.test(out.trimStart()))controls.abortSignal();}});
        result=prefill+continuation;
      }else result=await chat(system,request,limit,true);
      signal.throwIfAborted();
      const clean=result.trim().split(/\r?\n/).find(l=>l.trim())?.replace(/^[#*\s]+/,'').replace(/^(aula|título|objetivo|instrutor|cliente|vendedor|prática)\s*:\s*/i,'').replace(/^[“"]|[”"]$/g,'').trim();
      if(!clean)throw Error('O modelo não produziu a seção '+label+'. A transcrição está salva.');
      return clean;
    };
    const title=await field('título','Escreva apenas o título específico desta aula em até dez palavras.',35);
    const objective=await field('objetivo','Escreva em até 18 palavras o que o aluno vai conseguir fazer em uma conversa de venda. Comece por um verbo no infinitivo.',50);
    const intro=await field('fala do instrutor','Escreva uma fala que possa ser gravada: apresente a decisão inicial e explique em duas frases por que ela importa para o atendimento.',105);
    const customer=await field('mensagem do cliente','Escreva apenas uma mensagem curta de um cliente pedindo um orçamento que permita demonstrar a técnica da fonte. Use o produto da fonte ou, se nenhum for citado, diga “segunda opção”.',55,'Olá! Gostaria de ');
    const seller=await field('resposta do vendedor','A mensagem recebida foi: “'+customer+'”. Escreva apenas a resposta que o vendedor deve enviar nesse ponto. Aproveite o que o cliente já contou. Pergunte somente o que falta para avançar.',75,'Posso ajudar! ');
    const close=await field('comentário do instrutor','O vendedor enviou: “'+seller+'”. Continue a fala do instrutor. Explique em duas frases o cuidado final da fonte que o vendedor deve conferir antes de seguir.',90);
    const task=await field('prática','Proponha uma tarefa curta para aplicar esta técnica a uma conversa já existente. Peça ao aluno que confira um detalhe citado na fonte.',65);
    return 'Módulo 1 — Vendas pelo WhatsApp\nAula 1.'+num+' — '+title+'\n\nObjetivo: '+objective+'\n\n[Instrutor]\n'+intro+
      '\n\n[Simulação no WhatsApp]\nCliente: '+customer+'\nVendedor: '+seller+'\n\n[Instrutor]\n'+close+'\n\n[Prática]\n'+task+
      '\n\n[Nota de produção] A conversa foi criada para demonstrar a técnica ensinada na fonte.\n';
  }
  async fechar(){if(this.llm){await this.llm.exit();this.llm=null;}}
}

