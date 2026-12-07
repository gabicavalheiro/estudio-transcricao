import { createHmac, randomUUID, randomBytes, timingSafeEqual } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import nunjucks from 'nunjucks';
import { get, head } from '@vercel/blob';
import { generateClientTokenFromReadWriteToken } from '@vercel/blob/client';
import { change, day, entries, extensions, jobPath, limitMB, now, queuePath, readJson, saveJson, terminal, validate } from '../cloud/store.mjs';

const views = nunjucks.configure('templates',{autoescape:true});
const attempts = new Map();
function error(status,message) { return Object.assign(new Error(message),{status}); }
function same(a,b) {
  const left=Buffer.from(a||''), right=Buffer.from(b||'');
  return left.length===right.length && timingSafeEqual(left,right);
}
function sign(value) {
  return createHmac('sha256',process.env.BLOB_READ_WRITE_TOKEN).update(process.env.APP_PASSWORD).update('\0'+value).digest('base64url');
}
function session(req) {
  const raw=(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith('studio='))?.slice(7)||'';
  const [id,expires,signature]=raw.split('.');
  if (!/^[a-f0-9]{32}$/.test(id)||Number(expires)<now()||!same(signature,sign(id+'.'+expires))) return {};
  return {owner:id,csrf:sign('csrf:'+id)};
}
function cookie(res,id) {
  const value=id+'.'+(now()+2*day);
  res.setHeader('Set-Cookie','studio='+(id?value+'.'+sign(value):'')+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age='+(id?2*day:0));
}
function screen(res,page,context) {return res.setHeader('Content-Type','text/html; charset=utf-8').end(views.render(page,context));}
function redirect(res,path) {res.statusCode=303;res.setHeader('Location',path);res.end();}
function reply(res,data,status=200){return res.status(status).json(data);}
function post(req){if(req.method!=='POST')throw error(405,'Use POST.');}
function readOnly(req){if(req.method!=='GET')throw error(405,'Use GET.');}
function objectBody(req) {
  if (typeof req.body==='string') {
    try {return JSON.parse(req.body);} catch {throw error(400,'Dados inválidos.');}
  }
  return req.body||{};
}
async function owned(owner,id) {
  if(typeof id!=='string'||!/^[a-f0-9]{32}$/.test(id))throw error(404,'Lote não encontrado.');
  const row=await readJson(jobPath(owner,id));
  if(!row || (row.value.finished && row.value.finished+day<=now()))throw error(404,'Lote não encontrado.');
  return row.value;
}
export default async function handler(req,res) {
  res.setHeader('Cache-Control','private, no-store');res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('X-Frame-Options','DENY');res.setHeader('Referrer-Policy','same-origin');
  try {
    const route = req.query.rota;
    if ((process.env.APP_PASSWORD||'').length<12 || !process.env.BLOB_READ_WRITE_TOKEN)
      throw error(503,'Configure APP_PASSWORD (12 caracteres ou mais) e conecte um Vercel Blob privado.');
    if(route==='healthz')return reply(res,{ok:true});
    const user=session(req);
    if(req.method==='POST' && req.headers.origin && req.headers.origin!=='https://'+req.headers.host)
      throw error(403,'Origem inválida.');
    if(route==='entrar') {
      if(req.method==='GET')return screen(res,'login.html',{session:user});
      post(req);
      const key=String(req.headers['x-vercel-forwarded-for']||req.headers['x-forwarded-for']||'local').split(',')[0];
      const minute=Math.floor(now()/60);
      if(attempts.get(key)?.minute!==minute)attempts.set(key,{minute,count:0});
      if(attempts.size>2000)for(const [ip,a] of attempts)if(a.minute<minute)attempts.delete(ip);
      const attempt=attempts.get(key);
      if(attempt.count>=20)throw error(429,'Aguarde um minuto antes de tentar novamente.');
      if(!same(String(objectBody(req).senha||''),process.env.APP_PASSWORD)){
        attempt.count++;res.statusCode=401;return screen(res,'login.html',{session:user,error:'Senha incorreta.'});
      }
      cookie(res,user.owner||randomBytes(16).toString('hex'));return redirect(res,'/');
    }
    if(!user.owner){if(route==='inicio')return redirect(res,'/entrar');throw error(401,'Entre novamente.');}
    const body=objectBody(req);
    if(req.method==='POST'&&!same(req.headers['x-csrf-token']||body.csrf,user.csrf))throw error(403,'Atualize a página antes de enviar.');
    if(route==='sair'){post(req);cookie(res,'');return redirect(res,'/entrar');}
    if(route==='inicio'){readOnly(req);return screen(res,'index.html',{session:user,limit:limitMB,accept:extensions,cloud:true});}
    if(route==='preparar'){
      post(req);
      if(process.env.VERCEL_ENV==='preview')throw error(409,'Abra o endereço de produção para processar vídeos.');
      let options;
      try{options=validate(body);}catch(e){throw error(400,e.message);}
      const id=randomUUID().replaceAll('-',''), owner=user.owner;
      options.files=options.files.map((f,i)=>({...f,path:'studio/inputs/'+owner+'/'+id+'/'+i}));
      const uploads=await Promise.all(options.files.map(async f=>({path:f.path,token:await generateClientTokenFromReadWriteToken({
        pathname:f.path,maximumSizeInBytes:f.size,validUntil:Date.now()+2*3600000,addRandomSuffix:false,allowOverwrite:false,ttlDays:7
      })})));
      await saveJson(jobPath(owner,id),{...options,id,owner,label:options.files[0].name,quantity:options.files.length,state:'enviando',created:now(),outputs:0},{ttlDays:2});
      return reply(res,{id,uploads},201);
    }
    if(route==='enfileirar'){
      post(req);const job=await owned(user.owner,body.id);
      if(job.state!=='enviando')return reply(res,{id:job.id},202);
      let queued=0;
      for await(const _ of entries('studio/queue/'))if(++queued>=8)throw error(429,'Fila cheia. Tente novamente após a conclusão de um lote.');
      for(const f of job.files) {
        const uploaded=await head(f.path);
        if(uploaded.size!==f.size)throw error(400,'Envio incompleto: '+f.name);
      }
      await saveJson(queuePath(user.owner,job.id),{owner:user.owner,id:job.id},{allowOverwrite:true,ttlDays:7});
      await change(jobPath(user.owner,job.id),j=>j.state==='enviando'?{...j,state:'fila',detail:'Aguardando processamento'}:null);
      return reply(res,{id:job.id},202);
    }
    if(route==='lotes'){
      readOnly(req);const rows=[];
      for await(const item of entries('studio/jobs/'+user.owner+'/')){
        const record=await readJson(item.pathname);
        if(!record)continue;
        const {files,owner,lease,result,...row}=record.value;
        if(row.state!=='enviando'&&(!row.finished||row.finished+day>now()))rows.push(row);
      }
      return reply(res,rows.sort((a,b)=>b.created-a.created));
    }
    const job=await owned(user.owner,req.query.id);
    if(route==='cancelar'){
      post(req);await change(jobPath(user.owner,job.id),j=>terminal(j.state)?null:{...j,cancelRequested:true});
      return reply(res,{ok:true});
    }
    if(route==='baixar'){
      readOnly(req);if(!job.result)throw error(404,'O resultado ainda não está disponível.');
      const result=await get(job.result,{access:'private'});
      if(!result)throw error(404,'Resultado expirado.');
      res.setHeader('Content-Type','application/zip');
      res.setHeader('Content-Disposition','attachment; filename="textos-'+job.id.slice(0,8)+'.zip"');
      return await pipeline(Readable.fromWeb(result.stream),res);
    }
    throw error(404,'Página não encontrada.');
  } catch(e) {
    if(res.headersSent){res.end();return;}
    if(!e.status)console.error('Falha no estúdio:',e.name,e.message);
    return reply(res,{error:e.status?e.message:'O servidor não conseguiu concluir a operação. Confira os logs da Vercel.'},e.status||500);
  }
}
