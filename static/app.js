const $=id=>document.getElementById(id);
const token=document.querySelector('meta[name=csrf]').content;
const selected=new Map();
let uploading=false;
function node(tag, text, cls) {
  const el=document.createElement(tag); if(text!==undefined) el.textContent=text;
  if(cls) el.className=cls; return el;
}
function showSelection(){
  const list=$('selection');list.replaceChildren();
  for(const [key,file] of selected){
    const li=node('li');li.append(node('span',file.name));
    const remove=node('button','×');remove.type='button';remove.disabled=uploading;
    remove.setAttribute('aria-label','Remover '+file.name);
    remove.onclick=()=>{selected.delete(key);showSelection()};li.append(remove);list.append(li);
  }
  $('choose').disabled=uploading;$('submit').disabled=uploading||!selected.size;
}
function add(files){if(uploading)return;for(const f of files) selected.set([f.name,f.size,f.lastModified].join('|'),f);showSelection()}
$('choose').onclick=()=>$('files').click();
$('files').onchange=e=>{add(e.target.files);e.target.value=''};
for(const ev of ['dragover','dragleave','drop']) $('drop').addEventListener(ev,e=>{
  e.preventDefault();$('drop').classList.toggle('over',ev==='dragover');
  if(ev==='drop')add(e.dataTransfer.files);
});
function upload(data){
  return new Promise((resolve,reject)=>{
    const xhr=new XMLHttpRequest();xhr.open('POST','/api/lotes');
    xhr.setRequestHeader('X-CSRF-Token',token);
    xhr.upload.onprogress=e=>{if(e.lengthComputable)$('submit').textContent='Enviando '+Math.floor(e.loaded*100/e.total)+'%'};
    xhr.onload=()=>{let message;try{message=JSON.parse(xhr.responseText).error}catch{}
      if(xhr.status===202)resolve();else reject(new Error(message||('Falha no envio (HTTP '+xhr.status+').'))) };
    xhr.onerror=()=>reject(new Error('Conexão interrompida durante o envio.'));xhr.send(data);
  });
}
$('send').onsubmit=async e=>{
  e.preventDefault();if(uploading||!selected.size)return;
  const data=new FormData(e.target);for(const f of selected.values())data.append('arquivos',f);
  uploading=true;showSelection();$('err').textContent='';$('submit').textContent='Enviando…';
  try{await (window.enviarLote ? window.enviarLote(data,token) : upload(data));selected.clear();await refresh()}catch(err){$('err').textContent=err.message}
  finally{uploading=false;$('submit').textContent='Enviar e iniciar lote';showSelection()}
};
const states={fila:'Na fila',processando:'Em processamento',pronto:'Concluído',parcial:'Concluído com avisos',falhou:'Falha',cancelado:'Cancelado'};
async function refresh(){
  try{
    const res=await fetch('/api/lotes');if(res.status===401){location.assign('/entrar');return}
    if(!res.ok)throw Error();
    const rows=await res.json(), area=$('jobs'), opened=new Set([...area.querySelectorAll('details[open]')].map(x=>x.dataset.id));
    const frag=document.createDocumentFragment();
    if(!rows.length)frag.append(node('p','Os lotes enviados aparecerão aqui.','empty'));
    for(const row of rows){
      const div=node('article',undefined,'job');div.append(node('span',states[row.state],'tag'),node('b',row.label));
      const time=new Date(row.created*1000).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'});
      div.append(node('p',row.quantity+' arquivo(s) · '+time));
      const active=row.state==='processando'||row.state==='fila';
      if(row.state==='processando'){
        div.append(node('p',(row.stage||'Preparação')+' · '+(row.message||'Iniciando…')));
        const bar=node('progress');bar.setAttribute('aria-label','Progresso da etapa');bar.max=row.total||1;
        if(row.total)bar.value=row.current||0;div.append(bar);
      }else div.append(node('p',row.detail));
      if(row.log?.length){
        const details=node('details');details.dataset.id=row.id;details.open=opened.has(row.id);
        details.append(node('summary','Ver atividade'),node('pre',row.log.join('\n')));div.append(details);
      }
      if(row.outputs){const link=node('a','Baixar textos (.zip)','download');link.href='/lotes/'+row.id+'/baixar';div.append(link)}
      if(active){const btn=node('button','Cancelar','secondary');btn.onclick=async()=>{
        btn.disabled=true;
        try { const r=await fetch('/api/lotes/'+row.id+'/cancelar',{method:'POST',headers:{'X-CSRF-Token':token}});
          if(!r.ok)throw Error();await refresh() }
        catch{$('refresh').textContent='Falha ao cancelar. Tente novamente.';btn.disabled=false}
      };div.append(btn)}
      frag.append(div);
    }
    area.replaceChildren(frag);$('refresh').textContent='';
  }catch{$('refresh').textContent='Não foi possível atualizar a fila. Tentando novamente…'}
}
async function poll(){await refresh();setTimeout(poll,window.enviarLote ? 15000 : 2500)}poll();
