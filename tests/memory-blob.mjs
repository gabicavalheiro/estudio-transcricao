import { randomUUID } from 'node:crypto';
export const items=new Map();
export class BlobPreconditionFailedError extends Error {}
export async function put(path,body,options={}){
  const previous=items.get(path);
  if(options.ifMatch && options.ifMatch!==previous?.etag)throw new BlobPreconditionFailedError();
  if(previous&&!options.ifMatch&&!options.allowOverwrite)throw Error('Blob existe.');
  const bytes=Buffer.from(await new Response(body).arrayBuffer());
  const record={pathname:path,size:bytes.length,uploadedAt:new Date(),etag:randomUUID(),bytes};
  items.set(path,record);return record;
}
export async function get(path){const r=items.get(path);return r?{blob:r,stream:new Response(r.bytes).body}:null;}
export async function head(path){const r=items.get(path);if(!r)throw Error('Sem blob.');return r;}
export async function list({prefix}){return {blobs:[...items.values()].filter(r=>r.pathname.startsWith(prefix)),hasMore:false};}
export async function del(paths){for(const p of [paths].flat())items.delete(p);}

