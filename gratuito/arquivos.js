import {ZipReader,BlobReader,BlobWriter,ZipWriter,TextReader,configure} from '@zip.js/zip.js';
configure({useWebWorkers:false,useCompressionStream:true});
export const media=/\.(mp4|mov|m4v|mkv|webm|avi|wmv|mpg|mpeg|3gp|mp3|wav|m4a|aac|flac|ogg|opus)$/i;
const accepted=name=>media.test(name)||/\.txt$/i.test(name);
export const accept='.mp4,.mov,.m4v,.mkv,.webm,.avi,.wmv,.mpg,.mpeg,.3gp,.mp3,.wav,.m4a,.aac,.flac,.ogg,.opus,.txt,.zip';
function parts(name){
  const path=name.replaceAll('\\','/').split('/');
  if(path.some(p=>!p||p==='.'||p==='..'||p==='__MACOSX'||p.startsWith('._')))return null;
  return path.map(p=>p.replace(/[\x00-\x1f<>:"|?*]/g,'_')).join('/');
}
export async function percorrer(files,visit,warn,signal){
  const used=new Set();let count=0;
  async function item(path,file){
    const base=path.replace(/(?:\.transcricao)?\.[^./]+$/i,'');
    let unique=base,i=2;
    while(used.has(unique.toLowerCase()))unique=base+' ('+(i++)+')';
    used.add(unique.toLowerCase());
    await visit(unique,file,path);
  }
  for(const file of files){
    signal.throwIfAborted();
    try{
      const name=parts(file.name);
      if(!name)throw Error('Nome inválido.');
      if(!/\.zip$/i.test(name)){
        if(!accepted(name))throw Error('Formato incompatível.');
        if(++count>100)throw Error('Limite de 100 itens por lote.');
        await item(name,file);continue;
      }
      const reader=new ZipReader(new BlobReader(file));let found=0;
      try{
        for await(const entry of reader.getEntriesGenerator()){
          signal.throwIfAborted();
          const sub=parts(entry.filename);
          if(entry.directory||!sub||!accepted(sub))continue;
          found++;
          if(++count>100)throw Error('Limite de 100 itens por lote.');
          let folder,id;
          try{
            if(entry.encrypted)throw Error('ZIP protegido por senha.');
            if(entry.uncompressedSize>2*1024**3)throw Error('O item excede 2 GB. Importe a mídia avulsa.');
            let blob;
            if(entry.uncompressedSize>32*1024**2){
              folder=await navigator.storage.getDirectory();id='estudio-'+crypto.randomUUID();
              const handle=await folder.getFileHandle(id,{create:true});
              await entry.getData(await handle.createWritable(),{signal,checkSignature:true});
              blob=await handle.getFile();
            }else blob=await entry.getData(new BlobWriter(),{signal,checkSignature:true});
            await item(name.replace(/\.zip$/i,'')+'/'+sub,blob);
          }catch(e){if(signal.aborted)throw e;warn(sub+': '+e.message);}
          finally{if(folder&&id)await folder.removeEntry(id).catch(()=>{});}
        }
      }finally{await reader.close();}
      if(!found)throw Error('Nenhuma mídia ou transcrição encontrada no ZIP.');
    }catch(e){if(signal.aborted)throw e;warn(file.name+': '+e.message);}
  }
}
export async function zipTextos(output){
  const zip=new ZipWriter(new BlobWriter('application/zip'));
  for(const [path,text] of Object.entries(output))await zip.add(path,new TextReader(text),{level:0});
  return zip.close();
}
