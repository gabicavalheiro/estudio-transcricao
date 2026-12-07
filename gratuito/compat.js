import {FFmpeg} from '@ffmpeg/ffmpeg';
export async function* audioCompativel(file,report){
  report('Abrindo a faixa de áudio em modo compatível…');
  const ff=new FFmpeg(),local=name=>new URL('./runtime/'+name,self.location.href).href;
  // O núcleo oficial é carregado apenas para formatos que o navegador não decodifica.
  const base='https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm/';
  let wasmURL;
  try{
    const response=await fetch(base+'ffmpeg-core.wasm');
    if(!response.ok)throw Error('Falha ao baixar o decodificador de compatibilidade.');
    wasmURL=URL.createObjectURL(await response.blob());
    await ff.load({classWorkerURL:local('ff-worker.js'),coreURL:local('ffmpeg-core.js'),wasmURL});
    await ff.createDir('/entrada');
    if(!await ff.mount('WORKERFS',{blobs:[{name:'midia',data:file}]},'/entrada'))throw Error('Não foi possível abrir a mídia.');
    let start=0;
    while(true){
      const code=await ff.exec(['-hide_banner','-loglevel','error','-ss',String(start),'-i','/entrada/midia','-map','0:a:0','-vn','-t','28','-ac','1','-ar','16000','-f','f32le','-y','audio.raw']);
      if(code!==0)throw Error('Arquivo inválido, incompleto ou sem faixa de áudio legível.');
      const bytes=await ff.readFile('audio.raw');await ff.deleteFile('audio.raw');
      if(!bytes.length)break;
      const pcm=new Float32Array(bytes.buffer,bytes.byteOffset,bytes.byteLength/4);
      yield pcm;start+=28;
      if(pcm.length<28*16000)break;
    }
  }finally{ff.terminate();if(wasmURL)URL.revokeObjectURL(wasmURL);}
}
