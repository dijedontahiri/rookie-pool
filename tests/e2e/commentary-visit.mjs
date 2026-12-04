import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {chromium} from 'playwright-core'
import {createLayout,guidedAim,powerToSpeed,TABLES} from '../../packages/domain/index.ts'
import {loadBilliards} from '../../packages/physics/solve.ts'
import {createPlayingMatch,adjudicateStroke} from '../../packages/rules/snooker-frame.ts'
import {installArchivedPosition} from './archive-position.mjs'
import {trainingTable} from './entry.mjs'

// The replay-room fixture starts at 45 in a single visit. Both strokes use the
// shipping UI, real-time player, worker and ruling. No game clocks are accelerated.
const url=process.env.ROOKIE_URL??'http://127.0.0.1:4176/'
const out=process.env.ROOKIE_AUDIO_VISIT_EVIDENCE
assert(out,'Set ROOKIE_AUDIO_VISIT_EVIDENCE to an external audio review folder')
await mkdir(out,{recursive:true})
const baseline=process.env.ROOKIE_AUDIO_BEFORE==='1'
const report={run:baseline?'before':'after',cases:[],errors:[],providerRequests:0}
const solve=await loadBilliards(Uint8Array.from(await readFile(new URL('../../packages/physics/rookie-billiards.wasm',import.meta.url))).buffer)
const scripts=JSON.parse(await readFile(new URL('../../packages/audio/commentary-lines.json',import.meta.url)))
const sport='snooker',balls=[[0,.12,-.22],[19,.61,-.10],[20,-.62,-.05],[21,.48,1.1]].map(([id,x,y])=>({id,x,y,pocketed:false}))
let m={...createPlayingMatch(sport,false,true,true),score:{A:45,B:65},breakPoints:45,reds:0,
  removed:Array.from({length:18},(_,i)=>i+1),ballOn:19,isBreak:false,inHand:null}
const angle=-1.3383202493063526,power=48,draft={angle,power,side:0,top:0}
const shot=a=>({aimRadians:a,cueSpeedMps:powerToSpeed(power),tipSide:0,tipTop:0})
const reference=await solve({sport,balls,shot:shot(angle)})
const name='Blue and pink · visit audio check'
const seed={id:randomUUID(),sport,name,createdAt:Date.now()-1000,before:{balls,draft,shots:4,pots:4,
  completed:false,camera:'overhead',result:'',match:m,declaration:{},layout:'rack',customName:'',zone:null},
  trace:{...reference,frames:reference.frames.map(f=>({...f,data:Array.from(f.data)}))}}
const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-webgpu']})
const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce',serviceWorkers:'block'})
const btn=n=>page.getByRole('button',{name:n,exact:true})
const menu=async()=>{await btn('Pause menu').click();await btn('Replay room').click()}
page.on('pageerror',e=>report.errors.push(e.message))
page.on('request',r=>{if(r.url().includes('elevenlabs.io'))report.providerRequests++})
await page.addInitScript(()=>{
  if(location.origin==='null')return
  localStorage.setItem('rookie-room-mix-v1',JSON.stringify({subtitles:true}))
  const check=window.visitAudio={runs:[],voices:[],captions:[],chunks:[]}
  const put=IDBObjectStore.prototype.put
  IDBObjectStore.prototype.put=function(v,...args){
    if(this.name==='replays'&&v.run?.before.match&&!v.run.name.endsWith(' · visit audio check')){
      const t=v.run.trace
      check.runs.push({hash:t.resultHash,initial:t.initial,settled:t.settled,events:t.events,shot:t.shot,sport:t.sport,frames:[],duration:t.duration})
    }
    return put.call(this,v,...args)
  }
  new PerformanceObserver(items=>{for(const e of items.getEntries())if(e.name==='rookie:commentary')check.voices.push({line:e.detail.line,at:Math.round(e.startTime)})}).observe({type:'mark'})
  new MutationObserver(()=>{const text=document.querySelector('.table-caption')?.textContent||''
    if(text!==(check.captions.at(-1)?.text||''))check.captions.push({text,at:Math.round(performance.now())})
  }).observe(document,{childList:true,characterData:true,subtree:true})
  const connect=AudioNode.prototype.connect
  AudioNode.prototype.connect=function(node,...args){
    if(this instanceof DynamicsCompressorNode&&node instanceof AudioDestinationNode&&!check.capture){
      const stream=this.context.createMediaStreamDestination()
      connect.call(this,stream)
      check.capture=new MediaRecorder(stream.stream,{mimeType:'audio/webm;codecs=opus',audioBitsPerSecond:96000})
      check.capture.ondataavailable=e=>{if(e.data.size)check.chunks.push(e.data)}
      check.capture.start(500);check.started=performance.now()
    }
    return connect.call(this,node,...args)
  }
})
try{
  await page.goto(url);await trainingTable(page);await menu()
  await installArchivedPosition(page,seed)
  await btn('Close dialog').click();await menu()
  await page.locator('.archives .setting').filter({hasText:name}).getByRole('button',{name:'Retry',exact:true}).click()
  const canvas=page.locator('.world canvas')
  for(let i=0;i<2;i++){
    if(i){
      for(let n=0;n<4&&await canvas.getAttribute('data-camera')!=='overhead';n++){
        await canvas.focus();await page.keyboard.press('c')
        await page.waitForFunction(()=>!document.querySelector('.world canvas[data-travelling]'))
      }
      assert.equal(await canvas.getAttribute('data-camera'),'overhead')
      // Aim the white from its actual new lie down the left middle pocket line.
      const white=report.cases[0].white
      const a=1.475244525557369,t=TABLES.snooker
      const half=Math.max(t.width/2+.18,(t.length/2+.18)/1.6)*1.065
      const distance=.53
      await page.mouse.click(720+(white.y+Math.cos(a)*distance+.00001)*450/half,450+(white.x-Math.sin(a)*distance)*450/half)
    }
    await page.locator('.strike').click()
    await page.waitForFunction(n=>window.visitAudio.runs.length>n,i)
    const trace=await page.evaluate(n=>window.visitAudio.runs[n],i)
    const after=adjudicateStroke(m,trace)
    const line=i?(baseline?'foul_finish':'won'):'fifty'
    await page.waitForFunction(line=>window.visitAudio.voices.some(e=>e.line===line),line)
    await page.waitForFunction(text=>document.querySelector('.table-caption')?.textContent===text,scripts[line])
    const timing=await page.evaluate(line=>({enqueuedMs:window.visitAudio.voices.find(e=>e.line===line).at-window.visitAudio.started,
      captionAfterStartMs:window.visitAudio.captions.findLast(e=>e.text).at-window.visitAudio.started}),line)
    const pots=trace.events.filter(e=>e.type==='pocket').map(e=>e.ball)
    assert.deepEqual(pots,[i?20:19]);assert.equal(after.foul,false)
    assert.equal(after.score.A,i?56:50);assert.equal(after.breakPoints,i?56:50)
    if(i)assert.equal(after.winner,'B')
    report.cases.push({pots,white:trace.settled.find(b=>b.id===0),score:after.score,breakPoints:after.breakPoints,winner:after.winner,
      reasons:after.reasons,line,text:scripts[line],timing,traceHash:trace.hash})
    m=after
    if(!i)await page.waitForFunction(()=>!document.querySelector('.table-caption'))
  }
  await page.waitForFunction(()=>!document.querySelector('.table-caption'))
  const beforeReview=await page.evaluate(()=>window.visitAudio.voices.length)
  await btn('Replay last shot').click()
  await page.waitForFunction(()=>!!document.querySelector('.replay-bar'))
  await page.waitForFunction(()=>!document.querySelector('.replay-bar'))
  assert.equal(await page.evaluate(()=>window.visitAudio.voices.length),beforeReview)
  report.replayRepeatedLines=0
  const sound=await page.evaluate(async()=>{
    const v=window.visitAudio
    await new Promise(resolve=>{v.capture.onstop=resolve;v.capture.stop()})
    const bytes=new Uint8Array(await new Blob(v.chunks).arrayBuffer())
    let s='';for(let i=0;i<bytes.length;i+=16000)s+=String.fromCharCode(...bytes.slice(i,i+16000))
    return btoa(s)
  })
  await writeFile(join(out,report.run+'-visit.webm'),Buffer.from(sound,'base64'))
  // Use normal archive retry for additional known positions. Each clone's
  // physical solution and scoring are recomputed by the shipping browser worker.
  report.additional=[]
  for(const id of ['free-ball','groups','early-eight']){
    const pool=id!=='free-ball',s=pool?'pool':'snooker',target=id==='free-ball'?18:id==='early-eight'?8:3
    const bs=createLayout(s,'guided').map(b=>b.id?{...b,id:target}:b)
    bs.push({id:pool?2:1,x:-.43,y:.09,pocketed:false})
    const state={...createPlayingMatch(s,false,true,true),isBreak:false,inHand:null}
    if(!pool){state.freeBall=true;state.reds=1}
    const declaration=pool?{}:{freeBall:18},a=guidedAim(s),p=38
    const t=await solve({sport:s,balls:bs,shot:{aimRadians:a,cueSpeedMps:powerToSpeed(p),tipSide:0,tipTop:0}})
    const label=id+' · visit audio check'
    const fixture={...seed,id:randomUUID(),name:label,sport:s,before:{...seed.before,balls:bs,
      match:state,draft:{angle:a,power:p,side:0,top:0},declaration},
      trace:{...t,frames:t.frames.map(f=>({...f,data:Array.from(f.data)}))}}
    await page.goto(url);await trainingTable(page);await menu();await installArchivedPosition(page,fixture)
    await btn('Close dialog').click();await menu()
    await page.locator('.archives .setting').filter({hasText:label}).getByRole('button',{name:'Retry',exact:true}).click()
    await page.locator('.strike').click()
    await page.waitForFunction(()=>window.visitAudio.runs.length===1)
    const played=await page.evaluate(()=>window.visitAudio.runs[0])
    const outcome=adjudicateStroke(state,played,declaration)
    const expected=id==='free-ball'?(baseline?'colour':null):id==='early-eight'?'foul_finish':'groups'
    if(expected)await page.waitForFunction(line=>window.visitAudio.voices.some(x=>x.line===line),expected)
    else await page.waitForTimeout(1800)
    const heard=await page.evaluate(()=>window.visitAudio.voices.map(e=>e.line))
    assert.deepEqual(heard,expected?[expected]:[])
    assert.deepEqual(played.events.filter(e=>e.type==='pocket').map(e=>e.ball),[target])
    if(id==='free-ball'){assert.equal(outcome.reds,1);assert.deepEqual(outcome.respots,[18])}
    if(id==='groups')assert.equal(outcome.groups.A,'solids')
    if(id==='early-eight')assert.equal(outcome.winner,'B')
    report.additional.push({id,target,traceHash:played.hash,score:outcome.score,winner:outcome.winner,
      reasons:outcome.reasons,respots:outcome.respots,remainingReds:pool?undefined:outcome.reds,heard})
  }
  assert.deepEqual(report.errors,[]);assert.equal(report.providerRequests,0)
  report.browser=browser.version()
  report.release=await page.evaluate(()=>document.querySelector('meta[name="rookie-build"]')?.content??'local Vite source')
  await writeFile(join(out,report.run+'-visit.json'),JSON.stringify(report,null,2)+'\n')
  console.log(report)
}catch(error){
  console.log('At failure',await page.evaluate(()=>({voice:window.visitAudio.voices,runs:window.visitAudio.runs.map(t=>t.events.filter(e=>e.type==='pocket').map(e=>e.ball)),text:document.body.innerText.slice(-1700)})))
  await page.screenshot({path:join(out,'diagnostic.jpg'),quality:75})
  throw error
}finally{await browser.close()}
