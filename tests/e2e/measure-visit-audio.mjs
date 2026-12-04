/** Correlate each approved static line with its real post-compressor browser recording. */
import {execFileSync} from 'node:child_process'
import {readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import assert from 'node:assert/strict'
const base=process.env.ROOKIE_AUDIO_VISIT_EVIDENCE
assert(base,'Set ROOKIE_AUDIO_VISIT_EVIDENCE')
const rate=4000
function decode(file){
  const b=execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-i',file,'-ac','1','-ar',String(rate),'-f','f32le','pipe:1'])
  return new Float32Array(b.buffer,b.byteOffset,b.length/4)
}
function locate(samples,clip,expectedMs){
  const limit=Math.round(rate*.6),near=Math.round(expectedMs*rate/1000)
  let best=-1,at=0
  const ref=clip.reduce((n,v)=>n+v*v,0)
  for(let i=Math.max(0,near-limit);i<=Math.min(samples.length-clip.length,near+limit);i++){
    let xy=0,xx=0
    for(let j=0;j<clip.length;j++){const x=samples[i+j];xy+=x*clip[j];xx+=x*x}
    const correlation=xy/Math.sqrt(ref*xx)
    if(correlation>best){best=correlation;at=i}
  }
  return {recordedStartMs:at*1000/rate,correlation:Number(best.toFixed(4))}
}
const result={}
for(const version of ['before','after']){
  const report=JSON.parse(await readFile(join(base,version+'-visit.json'),'utf8'))
  const samples=decode(join(base,version+'-visit.webm'))
  result[version]={release:report.release,voice:[],peakDbfs:Number((20*Math.log10(samples.reduce((n,x)=>Math.max(n,Math.abs(x)),0))).toFixed(2))}
  for(const play of report.cases){
    const clip=decode(new URL('../../apps/web/public/audio/commentary/'+play.line+'.wav',import.meta.url).pathname)
    const matched=locate(samples,clip,play.timing.captionAfterStartMs)
    assert(matched.correlation>.70,'Failed to identify the actual '+play.line+' waveform')
    result[version].voice.push({id:play.line,...matched,captionClockDeltaMs:Math.round(matched.recordedStartMs-play.timing.captionAfterStartMs)})
  }
}
await writeFile(join(base,'waveform-check.json'),JSON.stringify(result,null,2)+'\n')
console.log(result)
