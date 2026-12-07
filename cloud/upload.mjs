import { put } from '@vercel/blob/client';

window.enviarLote = async function enviarLote(form, csrf) {
  const files = form.getAll('arquivos');
  async function post(path, body) {
    const response = await fetch(path, {method:'POST', headers:{'Content-Type':'application/json','X-CSRF-Token':csrf}, body:JSON.stringify(body)});
    if (response.status === 401) throw new Error('Sua sessão expirou. Entre novamente.');
    const json = await response.json();
    if (!response.ok) throw new Error(json.error || 'Falha ao iniciar o lote.');
    return json;
  }
  const job = await post('/api/preparar', {files:files.map(({name,size})=>({name,size})), model:form.get('modelo'), language:form.get('idioma'), scripts:form.get('roteiro')==='1'});
  let sent = 0;
  const total = files.reduce((sum,f)=>sum+f.size,0);
  for (const [i,file] of files.entries()) {
    const target = job.uploads[i];
    await put(target.path,file,{access:'private',token:target.token,multipart:file.size>8*1024**2,
      onUploadProgress:({loaded})=>{document.getElementById('submit').textContent='Enviando '+Math.floor(100*(sent+loaded)/total)+'%';}});
    sent += file.size;
  }
  await post('/api/enfileirar',{id:job.id});
};
