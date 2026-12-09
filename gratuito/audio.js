import {Input,ALL_FORMATS,BlobSource,AudioSampleSink} from 'mediabunny';
import {env,pipeline} from './runtime/transformers.min.js';
import {audioCompativel} from './compat.js';
import {limparTranscricao} from './texto.js';
env.allowLocalModels=false;
env.backends.onnx.wasm.wasmPaths=new URL('./runtime/',self.location.href).href;
env.backends.onnx.wasm.numThreads=1;
env.backends.onnx.wasm.proxy=false;
const versions={tiny:'5332fcc35e32a33b86612b9a57a89be7906102b1',base:'64da57285918e20ea79ea5c88eed7197933abaa8',small:undefined};
let whisper, lastUpdate=0;
const status=text=>self.postMessage({status:text});
async function* audioNativo(file){
  const input=new Input({formats:ALL_FORMATS,source:new BlobSource(file)});
  try{
    const track=await input.getPrimaryAudioTrack();
    if(!track||!await track.canDecode())throw Error('Faixa de áudio incompatível.');
    let pcm=new Float32Array(16000*28),pos=0,phase=0,sum=0,n=0;
    for await(const sample of new AudioSampleSink(track).samples()){
      try{
        const channels=sample.numberOfChannels,frames=sample.numberOfFrames,rate=sample.sampleRate;
        const data=new Float32Array(frames*channels);
        sample.copyTo(data,{planeIndex:0,format:'f32'});
        for(let i=0;i<frames;i++){
          let mono=0;for(let c=0;c<channels;c++)mono+=data[i*channels+c];
          sum+=mono/channels;n++;phase+=16000;
          while(phase>=rate){
            pcm[pos++]=n?sum/n:mono/channels;sum=0;n=0;phase-=rate;
            if(pos===pcm.length){yield pcm;pos=0;}
          }
        }
      }finally{sample.close();}
    }
    if(pos)yield pcm.subarray(0,pos);
  }finally{input.dispose();}
}
async function transcribe({file,model='base',lang='portuguese'}){
  if(!(model in versions))model='base';
  if(!lang)lang='portuguese';
  let phrases=[],elapsed=0,pending=new Float32Array(0);
  async function decode(pcm){
    if(!pcm.some(value=>Math.abs(value)>0.00005)){elapsed+=pcm.length/16000;return;}
    if(!whisper){
      status('Carregando o modelo de transcrição…');
      whisper=await pipeline('automatic-speech-recognition','Xenova/whisper-'+model,{device:'wasm',dtype:'q8',revision:versions[model],
        progress_callback:e=>{if(e.status==='progress'&&Date.now()-lastUpdate>600){lastUpdate=Date.now();status('Baixando '+e.file+' · '+Math.round(e.progress||0)+'%');}}});
    }
    status('Transcrevendo · '+Math.floor(elapsed/60)+'min '+Math.floor(elapsed%60)+'s…');
    const segundos=pcm.length/16000;
    const out=await whisper(pcm,{language:lang,task:'transcribe',return_timestamps:false,do_sample:false,
      num_beams:model==='tiny'?1:3,no_repeat_ngram_size:3,
      max_new_tokens:Math.min(448,Math.max(64,Math.ceil(segundos*8)))});
    const frase=limparTranscricao(out.text);
    if(frase)phrases.push(frase);
    elapsed+=pcm.length/16000;
  }
  // Escolhe um intervalo de baixa energia perto da fronteira, para poupar palavras no corte.
  async function speech(pcm){
    const joined=new Float32Array(pending.length+pcm.length);
    joined.set(pending);joined.set(pcm,pending.length);pending=joined;
    while(pending.length>=28*16000){
      let best=28*16000,minEnergy=Infinity;
      for(let at=24*16000;at<28*16000;at+=640){
        let energy=0;for(let j=at;j<at+640;j+=8)energy+=pending[j]**2;
        if(energy<=minEnergy){minEnergy=energy;best=at+320;}
      }
      await decode(pending.subarray(0,best));pending=pending.slice(best);
    }
  }
  const native=audioNativo(file);
  let fallback=false;
  try{
    while(true){
      let step;
      try{step=await native.next();}catch{fallback=true;break;}
      if(step.done)break;
      await speech(step.value);
    }
  }finally{await native.return();}
  if(fallback){
    phrases=[];elapsed=0;pending=new Float32Array(0);
    for await(const pcm of audioCompativel(file,status))await speech(pcm);
  }
  if(pending.length)await decode(pending);
  if(!phrases.length)throw Error('Nenhuma fala foi identificada.');
  return phrases.join(' ');
}
self.onmessage=async e=>{
  try{self.postMessage({text:await transcribe(e.data)});}
  catch(err){self.postMessage({error:err.message||String(err)});}
};
