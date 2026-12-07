import { get, put, list, BlobPreconditionFailedError } from '@vercel/blob';

export const extensions = '.mp4,.mov,.mkv,.avi,.wmv,.webm,.m4v,.mpg,.mpeg,.3gp,.mp3,.wav,.m4a,.aac,.flac,.ogg,.opus,.txt,.zip';
export const limitMB = Number(process.env.UPLOAD_MB || 1024);
export const day = 86400;
export const now = () => Math.floor(Date.now()/1000);
export const terminal = state => ['pronto','parcial','cancelado','falhou'].includes(state);
export const jobPath = (owner,id) => 'studio/jobs/'+owner+'/'+id+'.json';
export const queuePath = (owner,id) => 'studio/queue/'+owner+'/'+id+'.json';
export async function readJson(path) {
  const r = await get(path,{access:'private',useCache:false});
  if (!r) return null;
  return {value:await new Response(r.stream).json(),etag:r.blob.etag};
}
export function saveJson(path,value,options={}) {
  return put(path,JSON.stringify(value),{access:'private',contentType:'application/json',addRandomSuffix:false,...options});
}
export async function* entries(prefix) {
  let cursor;
  do {
    const page = await list({prefix,cursor,limit:100});
    yield* page.blobs;
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
}
export async function change(path, edit) {
  for (let i=0;i<6;i++) {
    const row = await readJson(path);
    if (!row) return null;
    const next = edit(row.value);
    if (!next) return null;
    try {
      await saveJson(path,next,{ifMatch:row.etag,...(terminal(next.state)?{ttlDays:2}:{})});
      return next;
    } catch (error) {
      if (!(error instanceof BlobPreconditionFailedError)) throw error;
    }
  }
  throw Error('O lote está sendo atualizado. Tente novamente.');
}
export function validate(body) {
  const {files,model,language,scripts}=body;
  if (!Array.isArray(files)||files.length<1||files.length>100) throw Error('Selecione de 1 a 100 arquivos.');
  if (!['tiny','base','small'].includes(model)||!['pt','auto'].includes(language)||typeof scripts!=='boolean') throw Error('Opções de transcrição inválidas.');
  let bytes=0;
  const clean=files.map(({name,size})=>{
    if (typeof name!=='string'||name.length>180||/[\\/<>:"|?*\x00-\x1f]/.test(name)||!name.trim()) throw Error('Nome de arquivo inválido.');
    const ext=name.slice(name.lastIndexOf('.')).toLowerCase();
    if (!extensions.split(',').includes(ext)||!Number.isSafeInteger(size)||size<1) throw Error('Arquivo vazio ou formato incompatível.');
    if (ext==='.txt'&&(!scripts||size>5*1024**2)) throw Error('TXT requer roteiros ativados e até 5 MB por texto.');
    bytes+=size;
    return {name,size};
  });
  if(bytes>limitMB*1024**2) throw Error('O lote excede '+limitMB+' MB.');
  return {files:clean,model,language:language==='auto'?null:language,scripts};
}
