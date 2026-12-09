import {accept,percorrer,zipTextos} from './arquivos.js';
import {resumo,Roteirista} from './roteiro.js';
const el=id=>document.getElementById(id), selected=new Map(), records=new Map();
let active, worker, db, editor;
function element(tag,text){const n=document.createElement(tag);n.textContent=text;return n;}
function status(text){el('status').textContent=text;}
async function openDatabase(){
  return new Promise((resolve,reject)=>{
    const r=indexedDB.open('estudio-gratuito',1);
    r.onupgradeneeded=()=>r.result.createObjectStore('lotes',{keyPath:'id'});
    r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
  });
}
function transaction(mode,action){
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('lotes',mode),r=action(tx.objectStore('lotes'));
    tx.oncomplete=()=>resolve(r.result);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error('Gravação interrompida.'));
  });
}
async function save(row){
  records.set(row.id,row);historyView();
  if(db)try{await transaction('readwrite',store=>store.put(row));}
  catch{row.volatile=true;historyView();}
  else{row.volatile=true;historyView();}
}
function historyView(){
  const list=el('history');list.replaceChildren();
  if(!records.size)list.append(element('p','Seus lotes aparecerão aqui.'));
  for(const row of [...records.values()].sort((a,b)=>b.time-a.time)){
    const card=element('article','');card.className='job';
    card.append(element('b',row.name),element('p',new Date(row.time).toLocaleString('pt-BR')+' · '+(row.state==='Em andamento'&&active?.id!==row.id?'Interrompido':row.state)));
    const count=Object.keys(row.output).length;
    if(count){
      const button=element('button','Baixar ZIP ('+count+' textos)');button.className='download';
      button.onclick=async()=>{
        button.disabled=true;
        try{const url=URL.createObjectURL(await zipTextos(row.output)),a=document.createElement('a');
          a.href=url;a.download='textos-'+row.id.slice(0,8)+'.zip';a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
        }catch(e){status('Falha ao montar o ZIP: '+e.message);}finally{button.disabled=false;}
      };card.append(button);
    }
    if(row.errors.length){const details=element('details','');details.append(element('summary','Ver avisos ('+row.errors.length+')'),element('pre',row.errors.join('\n')));card.append(details);}
    if(row.volatile)card.append(element('p','O navegador não conseguiu salvar uma cópia. Baixe o ZIP antes de fechar a aba.'));
    if(active?.id!==row.id){
      const clear=element('button','Remover do histórico');clear.className='link';
      clear.onclick=async()=>{if(!confirm('Remover os textos deste lote do navegador?'))return;
        try{if(db)await transaction('readwrite',store=>store.delete(row.id));records.delete(row.id);historyView();}catch(e){status(e.message);}};
      card.append(clear);
    }
    list.append(card);
  }
}
function selection(){
  el('selection').replaceChildren();
  for(const [key,f] of selected){
    const li=element('li',''),b=element('button','×');b.disabled=!!active;b.setAttribute('aria-label','Remover '+f.name);
    b.onclick=()=>{selected.delete(key);selection();};li.append(element('span',f.name),b);el('selection').append(li);
  }
  el('start').disabled=!!active||!selected.size;el('choose').disabled=!!active;el('cancel').hidden=!active;
}
function add(files){if(!active)for(const f of files)selected.set([f.name,f.size,f.lastModified].join('|'),f);selection();}
el('files').accept=accept;el('choose').onclick=()=>el('files').click();
el('files').onchange=e=>{add(e.target.files);e.target.value='';};
for(const name of ['dragover','dragleave','drop'])el('drop').addEventListener(name,e=>{
  e.preventDefault();el('drop').classList.toggle('over',name==='dragover');if(name==='drop')add(e.dataTransfer.files);
});
function recognize(file,model,lang,signal,report){
  worker ||= new Worker('./audio.js',{type:'module'});
  return new Promise((resolve,reject)=>{
    const abort=()=>reject(new DOMException('Cancelado','AbortError'));
    const done=(fn,v)=>{signal.removeEventListener('abort',abort);fn(v);};
    worker.onmessage=({data})=>{if(data.status)report(data.status);else if(data.error)done(reject,Error(data.error));else done(resolve,data.text);};
    worker.onerror=e=>{worker?.terminate();worker=null;done(reject,Error(e.message||'Falha ao carregar o transcritor.'));};
    signal.addEventListener('abort',abort,{once:true});signal.throwIfAborted();worker.postMessage({file,model,lang});
  });
}
function releaseAudio(){worker?.terminate();worker=null;}
el('cancel').onclick=()=>{active?.controller.abort();releaseAudio();status('Cancelando…');};
el('start').onclick=async()=>{
  if(active||!selected.size)return;
  const files=[...selected.values()],controller=new AbortController(),signal=controller.signal;
  const row={id:crypto.randomUUID(),time:Date.now(),name:files[0].name+(files.length>1?' e mais '+(files.length-1):''),state:'Em andamento',errors:[],output:{}};
  active={id:row.id,controller};selection();
  const model=el('model').value,lang=el('lang').value,scripts=el('scripts').checked,todo=[];
  editor ||= new Roteirista();
  try{
    await save(row);
    await percorrer(files,async(base,file,path)=>{
      const report=msg=>status(path+' · '+msg);
      try{
        report('Lendo arquivo…');
        const isText=/\.txt$/i.test(path);
        if(isText&&file.size>5*1024**2)throw Error('O TXT excede 5 MB.');
        const text=(isText?await file.text():await recognize(file,model,lang,signal,report)).trim();
        signal.throwIfAborted();if(!text)throw Error('O arquivo não contém texto.');
        row.output[base+'.transcricao.txt']=text+'\n';
        row.output[base+'.resumo.txt']=resumo(text)+'\n';await save(row);
        if(scripts)todo.push({base,text});
      }catch(e){if(signal.aborted)throw e;row.errors.push(path+' · '+e.message);}
    },message=>row.errors.push(message),signal);
    releaseAudio();
    for(const [i,{base,text}] of todo.entries()){
      signal.throwIfAborted();
      try{row.output[base+'.roteiro-whatsapp.txt']=await editor.escrever(text,i+1,s=>status(base+' · '+s),signal);await save(row);}
      catch(e){if(signal.aborted)throw e;row.errors.push(base+' · Roteiro: '+e.message);}
    }
    row.state=row.errors.length?'Concluído com avisos':'Concluído';
  }catch(e){row.state=signal.aborted?'Cancelado':'Interrompido';if(!signal.aborted)row.errors.push(e.message);}
  finally{
    releaseAudio();if(signal.aborted){await editor?.fechar().catch(()=>{});editor=null;}active=null;
    await save(row);selection();status(row.state+'. '+Object.keys(row.output).length+' textos disponíveis.');
  }
};
window.addEventListener('beforeunload',e=>{if(active){e.preventDefault();e.returnValue='';}});
try{db=await openDatabase();for(const row of await transaction('readonly',s=>s.getAll()))records.set(row.id,row);}
catch{status('Armazenamento local indisponível. Baixe os resultados antes de sair.');}
selection();historyView();
