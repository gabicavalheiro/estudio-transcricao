// Execute com Node 24. O adaptador em memória substitui apenas o armazenamento remoto.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { Writable } from 'node:stream';
import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
const storage = new URL('./memory-blob.mjs',import.meta.url).href;
registerHooks({resolve(s,c,next){return s==='@vercel/blob'?{url:storage,shortCircuit:true}:next(s,c);}});
process.env.APP_PASSWORD='teste-'+randomBytes(20).toString('hex');
process.env.BLOB_READ_WRITE_TOKEN='vercel_blob_rw_testing_'+randomBytes(20).toString('hex');
process.env.STUDIO_WORKER_ONCE='1';
const {default:handler}=await import('../cloud/studio.mjs');
const blob=await import('./memory-blob.mjs');
async function call(rota,{method='GET',cookie='',id,csrf='',body={}}={}){
  const headers={},chunks=[];
  const res=new Writable({write(part,enc,next){chunks.push(Buffer.from(part));next();}});
  res.setHeader=(k,v)=>{headers[k]=v;return res;};
  res.statusCode=200;res.status=code=>{res.statusCode=code;return res;};
  res.json=data=>res.end(JSON.stringify(data));
  await handler({method,body,query:{rota,id},headers:{host:'studio.test',cookie,'x-csrf-token':csrf}},res);
  const buffer=Buffer.concat(chunks);
  return {code:res.statusCode,text:buffer.toString(),buffer,headers};
}
async function login(){
  const r=await call('entrar',{method:'POST',body:{senha:process.env.APP_PASSWORD}});
  assert.equal(r.code,303);
  const cookie=r.headers['Set-Cookie'].split(';')[0];
  const home=await call('inicio',{cookie});
  assert.match(home.text,/static\/upload.js/);
  return {cookie,csrf:/name="csrf" content="([^"]+)"/.exec(home.text)[1],method:'POST'};
}
const auth=await login(),other=await login(), dir=await mkdtemp(join(tmpdir(),'teste-estudio-'));
try{
  const src=process.argv[2], video=process.argv[3];
  assert.ok(src,'Passe uma transcrição TXT para o teste de integração.');
  const files=[{name:'aula.txt',bytes:await readFile(src)}];
  const py=process.env.PYTHON||'python';
  if(video){
    const zip=join(dir,'curso.zip');
    execFileSync(py,['-c','import sys,zipfile; z=zipfile.ZipFile(sys.argv[1],"w");z.write(sys.argv[2],"Modulo 1/aula.mp4");z.close()',zip,video]);
    files.push({name:'curso.zip',bytes:await readFile(zip)});
  }
  const manifest={model:'tiny',language:'pt',scripts:true,files:files.map(f=>({name:f.name,size:f.bytes.length}))};
  assert.equal((await call('preparar',{...auth,csrf:'errado',body:manifest})).code,403);
  const prep=await call('preparar',{...auth,body:manifest});
  assert.equal(prep.code,201,prep.text);
  const {id,uploads}=JSON.parse(prep.text);
  for(const [i,f] of files.entries()){
    assert.ok(uploads[i].token && uploads[i].token!==process.env.BLOB_READ_WRITE_TOKEN);
    await blob.put(uploads[i].path,f.bytes);
  }
  assert.equal((await call('enfileirar',{...other,body:{id}})).code,404);
  for(let i=0;i<2;i++)assert.equal((await call('enfileirar',{...auth,body:{id}})).code,202);
  // Simula um worker perdido durante um processamento anterior.
  const keys=[...blob.items.keys()], key=keys.find(k=>k.startsWith('studio/jobs/'));
  const job=JSON.parse(blob.items.get(key).bytes.toString());
  await blob.put(key,JSON.stringify({...job,state:'processando',lease:'antigo',heartbeat:1}),{allowOverwrite:true});
  const {pollQueue}=await import('../cloud/worker.mjs');
  const listing=await call('lotes',{cookie:auth.cookie});
  const row=JSON.parse(listing.text)[0];
  assert.equal(row.state,'pronto',JSON.stringify(row));
  assert.equal((await call('baixar',{cookie:other.cookie,id})).code,404);
  const result=await call('baixar',{cookie:auth.cookie,id});
  const archive=join(dir,'resultado.zip');
  await writeFile(archive,result.buffer);
  const names=JSON.parse(execFileSync(py,['-c','import zipfile,sys,json; z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print(json.dumps(z.namelist()))',archive]));
  assert.ok(names.some(s=>s.endsWith('aula.roteiro-whatsapp.txt')));
  if(video)for(const ext of ['resumo','transcricao','roteiro-whatsapp'])assert.ok(names.includes('curso/Modulo 1/aula.'+ext+'.txt'));
  const prep2=JSON.parse((await call('preparar',{...auth,body:manifest})).text);
  for(const [i,f] of files.entries())await blob.put(prep2.uploads[i].path,f.bytes);
  await call('enfileirar',{...auth,body:{id:prep2.id}});
  await call('cancelar',{...auth,id:prep2.id});
  await pollQueue();
  assert.equal(JSON.parse((await call('lotes',{cookie:auth.cookie})).text).find(j=>j.id===prep2.id).state,'cancelado');
  console.log('OK: sessão, CSRF, envio, isolamento, retomada, cancelamento e ZIP.',names);
}finally{await rm(dir,{recursive:true,force:true});}


