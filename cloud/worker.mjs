import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile, rm, access } from 'node:fs/promises';
import { createWriteStream, createReadStream } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { get, put, del } from '@vercel/blob';
import { change, entries, jobPath, limitMB, now, readJson, terminal } from './store.mjs';

const shutdown=new AbortController();
process.on('SIGTERM',()=>shutdown.abort());
process.on('SIGINT',()=>shutdown.abort());
const leaseSeconds=180;
async function localJson(path){
  try{return JSON.parse(await readFile(path,'utf8'));}catch(e){if(e.code==='ENOENT')return null;throw e;}
}
async function cleanup(job,marker){
  await del(job.files.map(f=>f.path));
  await del(marker);
}
async function processJob(marker,owner,id){
  const key=jobPath(owner,id), state=await readJson(key);
  if(!state){await del(marker);return;}
  if(terminal(state.value.state)){await cleanup(state.value,marker);return;}
  if(state.value.state==='enviando')return;
  const token=randomUUID();
  const job=await change(key,j=>{
    if(j.state!=='fila' && !(j.state==='processando' && j.heartbeat+leaseSeconds<now()))return null;
    return {...j,state:'processando',lease:token,heartbeat:now(),attempt:(j.attempt||0)+1,
      stage:'Preparação',message:'Recebendo os arquivos do armazenamento…',current:0,total:0,log:[]};
  });
  if(!job)return;
  const directory=await mkdtemp(join(tmpdir(),'estudio-'));
  const stop=new AbortController();
  const onShutdown=()=>stop.abort();
  shutdown.signal.addEventListener('abort',onShutdown,{once:true});
  if(shutdown.signal.aborted)stop.abort();
  let child, cancel=job.cancelRequested, fenced=false, timer, inFlight=Promise.resolve();
  async function heartbeat(){
    const progress=await localJson(join(directory,'progress.json'));
    const updated=await change(key,j=>j.lease===token && !terminal(j.state)?{...j,...progress,heartbeat:now()}:null);
    if(!updated){fenced=true;stop.abort();return;}
    if(updated.cancelRequested){cancel=true;await writeFile(join(directory,'cancelar'),'');}
  }
  async function tick(){
    try{await heartbeat();}catch(e){console.error('Heartbeat:',e.message);}
    if(!stop.signal.aborted)timer=setTimeout(()=>{inFlight=tick();},12000);
  }
  timer=setTimeout(()=>{inFlight=tick();},12000);
  try {
    const files=[];
    for(const [index,f] of job.files.entries()){
      if(cancel)break;
      const source=await get(f.path,{access:'private',useCache:false,abortSignal:stop.signal});
      if(!source || source.blob.size!==f.size)throw Error('Mídia ausente ou incompleta.');
      const relative=index+'/'+f.name;
      await mkdir(join(directory,'entrada',String(index)),{recursive:true});
      await pipeline(Readable.fromWeb(source.stream),createWriteStream(join(directory,'entrada',relative)),{signal:stop.signal});
      files.push(relative);
    }
    const path=join(directory,'job.json');
    await writeFile(path,JSON.stringify({...job,files,max_bytes:limitMB*1024**2}));
    if(cancel)await writeFile(join(directory,'cancelar'),'');
    if(stop.signal.aborted)throw Error('Processamento interrompido.');
    const code=await new Promise((resolve,reject)=>{
      child=spawn(process.env.PYTHON || 'python',['cloud_runner.py',directory],{stdio:'inherit',signal:stop.signal});
      child.once('error',reject);child.once('exit',resolve);
    });
    if(code!==0)throw Error('O motor encerrou inesperadamente.');
    const final=await localJson(path);
    let result=null;
    if(final.outputs){
      result='studio/results/'+owner+'/'+id+'/'+token+'.zip';
      await access(join(directory,'resultado.zip'));
      await put(result,createReadStream(join(directory,'resultado.zip')),{access:'private',addRandomSuffix:false,ttlDays:2,abortSignal:stop.signal});
    }
    const progress=await localJson(join(directory,'progress.json'));
    const done=await change(key,j=>j.lease===token&&!terminal(j.state)?{...j,...progress,state:j.cancelRequested?'cancelado':final.state,
      detail:j.cancelRequested?'Lote cancelado.':final.detail,outputs:final.outputs,result,finished:now()}:null);
    if(done)await cleanup(job,marker);
  }catch(e){
    if(!fenced&&!shutdown.signal.aborted){
      console.error('Falha no lote',id,e.message);
      // Um erro de rede pode ser temporário. Outra passagem retoma o lote do Blob.
      const done=await change(key,j=>j.lease!==token||terminal(j.state)?null:
        j.attempt<3 && !j.cancelRequested?{...j,state:'fila',detail:'Tentando novamente…'}:
          {...j,state:j.cancelRequested?'cancelado':'falhou',detail:'O processamento foi interrompido.',finished:now()});
      if(done&&terminal(done.state))await cleanup(job,marker);
    }
  }finally{
    stop.abort();clearTimeout(timer);await inFlight;clearTimeout(timer);
    shutdown.signal.removeEventListener('abort',onShutdown);
    await rm(directory,{recursive:true,force:true,maxRetries:3});
  }
}
export async function pollQueue(){
  const markers=[];
  for await(const row of entries('studio/queue/'))markers.push(row);
  markers.sort((a,b)=>new Date(a.uploadedAt)-new Date(b.uploadedAt));
  for(const item of markers){
    if(shutdown.signal.aborted)break;
    const match=/^studio\/queue\/([0-9a-f]{32})\/([0-9a-f]{32})\.json$/.exec(item.pathname);
    if(match)await processJob(item.pathname,match[1],match[2]);
  }
}
if(process.env.STUDIO_WORKER_ONCE==='1')await pollQueue();
else while(!shutdown.signal.aborted){
  try{await pollQueue();}catch(e){console.error('Fila:',e.message);}
  await delay(15000,undefined,{signal:shutdown.signal}).catch(()=>{});
}

