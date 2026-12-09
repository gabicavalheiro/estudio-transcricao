import { build } from 'esbuild';
import { copyFile, mkdir, readdir, writeFile, readFile, rm, appendFile } from 'node:fs/promises';
import { resolve } from 'node:path';
const out=resolve('dist');
await mkdir(out,{recursive:true});
// O diretório dist é o artefato gerado. Limpa só a pasta estática da compilação Pro anterior.
await rm(resolve(out,'static'),{recursive:true,force:true});
for(const f of ['index.html','_headers'])await copyFile('gratuito/'+f,out+'/'+f);
await copyFile('static/app.css',out+'/app.css');
await mkdir(out+'/runtime',{recursive:true});
for(const f of ['transformers.min.js','ort-wasm-simd-threaded.jsep.mjs','ort-wasm-simd-threaded.jsep.wasm'])
  await copyFile('node_modules/@huggingface/transformers/dist/'+f,out+'/runtime/'+f);
for(const t of ['single-thread','multi-thread'])
  await copyFile('node_modules/@wllama/wllama/esm/'+t+'/wllama.wasm',out+'/runtime/'+t+'.wasm');
const reviews={};
for(const f of await readdir('revisados'))if(f.endsWith('.txt'))reviews[f.slice(0,-4)]=await readFile('revisados/'+f,'utf8');
await writeFile(out+'/revisados.json',JSON.stringify(reviews));
await build({entryPoints:{app:'gratuito/app.js',audio:'gratuito/audio.js'},outdir:out,bundle:true,minify:true,format:'esm',platform:'browser',target:'es2022',external:['./runtime/transformers.min.js']});


await copyFile('node_modules/@ffmpeg/core/dist/esm/ffmpeg-core.js',out+'/runtime/ffmpeg-core.js');
await build({entryPoints:['node_modules/@ffmpeg/ffmpeg/dist/esm/worker.js'],outfile:out+'/runtime/ff-worker.js',bundle:true,minify:true,format:'esm',platform:'browser'});

await appendFile(out+'/app.css','\n[hidden]{display:none!important}#status{margin-top:12px;overflow-wrap:anywhere}.toggle+.muted{margin-top:12px}#cancel{margin-top:8px}\n');
await mkdir(out+'/licencas',{recursive:true});
for(const [pkg,file,name] of [
  ['@huggingface/transformers','LICENSE','transformers'],['@wllama/wllama','LICENCE','wllama'],
  ['mediabunny','LICENSE','mediabunny'],['@zip.js/zip.js','LICENSE','zip-js']
])await copyFile('node_modules/'+pkg+'/'+file,out+'/licencas/'+name+'.txt');
await writeFile(out+'/licencas/fontes.txt',[
  'Modelos baixados pelo navegador: https://huggingface.co/Xenova/whisper-tiny, https://huggingface.co/Xenova/whisper-base e https://huggingface.co/Xenova/whisper-small',
  'Qwen2.5-1.5B-Instruct-GGUF: https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF',
  'ONNX Runtime: https://github.com/microsoft/onnxruntime',
  'llama.cpp: https://github.com/ggml-org/llama.cpp',
  'FFmpeg.wasm e fontes do núcleo de compatibilidade: https://github.com/ffmpegwasm/ffmpeg.wasm e https://github.com/ffmpegwasm/FFmpeg'
].join('\n'));
