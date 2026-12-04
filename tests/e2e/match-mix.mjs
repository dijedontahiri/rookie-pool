import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {chromium} from 'playwright-core'

const url=process.env.ROOKIE_URL??'http://127.0.0.1:4176'
const out=process.env.ROOKIE_MIX_EVIDENCE
if(!out)throw Error('Set ROOKIE_MIX_EVIDENCE to the sound review directory')
await mkdir(out,{recursive:true})
const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-webgpu']})
const p=await browser.newPage({viewport:{width:1440,height:900}})
const command=id=>p.locator('[data-cue-command="'+id+'"]')
const report={browser:browser.version(),errors:[],providerRequests:0}
const delay=ms=>new Promise(r=>setTimeout(r,ms))
await p.addInitScript(()=>{
  const state=window.mixCheck={sources:[],marks:[],captions:[],chunks:[],running:new Set(),record:null,feed:null}
  const first=AudioNode.prototype.connect,start=AudioBufferSourceNode.prototype.start,stop=AudioBufferSourceNode.prototype.stop
  const knots=new WeakMap()
  AudioNode.prototype.connect=function(node,...rest){
    if(node instanceof AudioNode)knots.set(this,node)
    if(this instanceof DynamicsCompressorNode&&node instanceof AudioDestinationNode&&!state.feed){
      state.feed=this.context.createMediaStreamDestination()
      first.call(this,state.feed)
      state.record=new MediaRecorder(state.feed.stream,{mimeType:'audio/webm;codecs=opus',audioBitsPerSecond:128000})
      state.record.ondataavailable=e=>{if(e.data.size)state.chunks.push(e.data)}
      state.record.start(250);state.recordAt=performance.now()
    }
    return first.call(this,node,...rest)
  }
  AudioBufferSourceNode.prototype.start=function(...args){
    const t=performance.now(),nodes=[]
    let next=knots.get(this)
    for(let i=0;next&&i<9;i++,next=knots.get(next))nodes.push({kind:next.constructor.name,gain:next instanceof GainNode?next.gain.value:undefined})
    const sample={t:Math.round(t),duration:this.buffer?.duration??0,loop:this.loop,rate:this.playbackRate.value,nodes}
    state.sources.push(sample)
    if(this.loop){state.running.add(this);this.addEventListener('ended',()=>state.running.delete(this))}
    return start.apply(this,args)
  }
  AudioBufferSourceNode.prototype.stop=function(...args){
    state.running.delete(this)
    return stop.apply(this,args)
  }
  new PerformanceObserver(list=>{for(const e of list.getEntries())if(['rookie:commentary','rookie:impact','rookie:first-motion','rookie:room-start'].includes(e.name))state.marks.push({name:e.name,t:Math.round(e.startTime),detail:e.detail})}).observe({type:'mark'})
  new MutationObserver(()=>{
    const text=document.querySelector('.table-caption')?.textContent??''
    if((state.captions.at(-1)?.text??'')!==text)state.captions.push({t:Math.round(performance.now()),text})
  }).observe(document,{subtree:true,childList:true,characterData:true})
})
p.on('request',r=>{if(r.url().includes('elevenlabs.io'))report.providerRequests++})
p.on('pageerror',e=>report.errors.push(e.message))
p.setDefaultTimeout(30000)
async function settings(){
  await command('settings').click()
  await p.getByRole('tab',{name:'Audio',exact:true}).click()
}
async function launch(){
  await p.goto(url);await p.locator('#enter-rookie').waitFor();await delay(180)
  assert.equal(await p.evaluate(()=>window.mixCheck.sources.length),0)
  await p.locator('#enter-rookie').click()
  const skip=p.locator('#skip-rookie')
  if(await skip.isVisible())await skip.click()
}
async function lobbyTone(){
  await p.waitForFunction(()=>window.mixCheck.running.size===1&&Math.abs([...window.mixCheck.running][0].playbackRate.value-.94)<.001)
}
async function quietWindow(id){
  await delay(450)
  const first=await p.evaluate(()=>performance.now()-window.mixCheck.recordAt)
  await delay(1300)
  const last=await p.evaluate(()=>performance.now()-window.mixCheck.recordAt)
  report.quietWindows??={}
  report.quietWindows[id]=[Math.round(first),Math.round(last)]
}
async function silentEntry(kind){
  const ctx=await browser.newContext({viewport:{width:900,height:620}})
  const page=await ctx.newPage()
  try{
    await page.addInitScript(kind=>{
      if(kind==='master')localStorage.setItem('rookie-controls-v1',JSON.stringify({muted:true}))
      localStorage.setItem('rookie-room-mix-v1',JSON.stringify({subtitles:true,ui:kind==='menu'?0:1,lobby:kind!=='opt-out'}))
      window.entrySources=[]
      const start=AudioBufferSourceNode.prototype.start
      AudioBufferSourceNode.prototype.start=function(...args){window.entrySources.push({duration:this.buffer?.duration,loop:this.loop});return start.apply(this,args)}
    },kind)
    await page.goto(url);await page.locator('#enter-rookie').click()
    await page.locator('[data-cue-command="play"]').waitFor({state:'visible'})
    await delay(380)
    const sources=await page.evaluate(()=>window.entrySources)
    assert.ok(sources.every(s=>!s.loop))
    if(kind!=='opt-out')assert.ok(sources.every(s=>Math.abs((s.duration??0)-.479)>.002))
    assert.equal(await page.locator('.table-caption').count(),0)
    return {kind,loopSources:sources.filter(s=>s.loop).length,brandSources:sources.filter(s=>Math.abs(s.duration-.479)<.002).length,caption:false}
  }finally{await ctx.close()}
}
async function saveAudio(name){
  const capture=await p.evaluate(async()=>{
    const s=window.mixCheck
    if(!s.record)throw Error('The game audio capture has no compressor output')
    await new Promise(resolve=>{s.record.addEventListener('stop',resolve,{once:true});s.record.stop()})
    const blob=new Blob(s.chunks,{type:'audio/webm'});const bytes=new Uint8Array(await blob.arrayBuffer())
    let raw='';for(let pos=0;pos<bytes.length;pos+=16000)raw+=String.fromCharCode(...bytes.subarray(pos,pos+16000))
    return {b64:btoa(raw),sources:s.sources,marks:s.marks,captions:s.captions,recordAt:s.recordAt}
  })
  await writeFile(join(out,name+'.webm'),Buffer.from(capture.b64,'base64'))
  return {sources:capture.sources,marks:capture.marks,captions:capture.captions,recordAt:capture.recordAt}
}
try{
  await launch();await lobbyTone();await settings()
  await p.evaluate(()=>{for(let n=0;n<32;n++)performance.mark('rookie:audio-preview')})
  const preview=p.getByRole('button',{name:'Play audio preview'})
  await preview.click()
  await p.waitForFunction(()=>performance.getEntriesByName('rookie:audio-preview').length===1)
  await preview.click()
  await p.waitForFunction(()=>performance.getEntriesByName('rookie:audio-preview').length===2)
  const lobbySwitch=p.getByRole('switch',{name:'Lobby ambience',exact:true})
  await lobbySwitch.click()
  await p.waitForFunction(()=>window.mixCheck.running.size===0)
  await lobbySwitch.click()
  await lobbyTone()
  for(const [name,value] of [['Table effects','72'],['Menu sounds','45'],['Room ambience','80']])await p.getByRole('slider',{name,exact:true}).fill(value)
  await p.getByRole('switch',{name:'Commentary subtitles'}).click()
  await p.getByRole('button',{name:'Close dialog'}).click()
  await command('play').click()
  for(const id of ['sport-snooker','opponent-computer','venue-arena','start-match'])await command(id).click()
  const caption=p.locator('.table-caption')
  await caption.filter({hasText:'Welcome to ROOKIE twenty-seven'}).waitFor()
  await p.screenshot({path:join(out,'introduction-caption.jpg'),quality:88})
  await p.locator('.venue-intro button').click()
  await caption.waitFor({state:'hidden'})
  await p.waitForFunction(()=>window.mixCheck.running.size===1)
  await p.evaluate(()=>{
    Object.defineProperty(document,'hidden',{configurable:true,value:true})
    document.dispatchEvent(new Event('visibilitychange'))
  })
  assert.equal(await p.evaluate(()=>window.mixCheck.running.size),0)
  await p.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))})
  await p.waitForFunction(()=>window.mixCheck.running.size===1)
  report.simulatedTabVisibility='Loop stopped and resumed with document visibility changes'
  await quietWindow('arena')
  await p.locator('.world canvas').focus();await p.keyboard.press('Space')
  await p.waitForFunction(()=>window.mixCheck.marks.some(m=>m.name==='rookie:impact'))
  await delay(520)
  await p.keyboard.press('Escape');await command('resume-play').waitFor()
  assert.equal(await p.evaluate(()=>window.mixCheck.running.size),0)
  await delay(600);await command('resume-play').click()
  await p.waitForFunction(()=>window.mixCheck.running.size===1)
  await p.waitForFunction(()=>document.querySelector('.turn-announcement')?.textContent?.startsWith('Computer'))
  await p.locator('.world canvas').focus()
  await p.keyboard.press('p')
  await p.getByRole('button',{name:'Exit replay'}).waitFor()
  assert.equal(await p.evaluate(()=>window.mixCheck.running.size),0)
  await p.getByRole('button',{name:'Exit replay'}).click()
  await p.waitForFunction(()=>window.mixCheck.running.size===1)
  await p.keyboard.press('Escape');await command('resume-play').waitFor()
  await p.getByRole('button',{name:'Title screen',exact:true}).click()
  await command('play').waitFor({state:'visible'})
  await lobbyTone()
  report.lobby='One 0.94× source at the clubhouse, stopped by its own switch. Returning from the match stopped its venue source and started one lobby source.'
  const recent=await p.evaluate(()=>['rookie:commentary','rookie:audio-preview'].map(name=>performance.getEntriesByName(name).length))
  assert.deepEqual(recent,[0,0])
  report.timingHistory='The 33rd preview cleared its batch, two consecutive previews remained inspectable, and leaving the match released both timing histories.'
  await quietWindow('lobby')
  Object.assign(report,await saveAudio('real-table-mix'))
  await p.evaluate(()=>{location.hash='table=unavailable-local-fixture'})
  await p.getByRole('heading',{name:'Invitation needed'}).waitFor()
  assert.equal(await p.evaluate(()=>window.mixCheck.running.size),0)
  await p.getByRole('button',{name:'Back to clubhouse',exact:true}).click()
  await lobbyTone()
  report.privateRoute='Entering a private table route disposed the local lobby loop. Returning to the clubhouse restored a single loop.'
  const speech=report.marks.find(m=>m.name==='rookie:commentary'&&m.detail.line==='introduction')
  const visible=report.captions.find(c=>c.text.startsWith('Welcome'))
  assert.ok(speech&&visible)
  report.captionOffsetFromDispatchMs=visible.t-speech.t
  assert.ok(report.captionOffsetFromDispatchMs>=130&&report.captionOffsetFromDispatchMs<460)
  assert.ok(report.sources.some(source=>source.loop&&Math.abs(source.duration-5.7)<.01))
  assert.ok(report.sources.some(source=>source.nodes.some(node=>node.kind==='StereoPannerNode')))
  if(process.env.ROOKIE_MIX_OFFLINE==='1'){
    await settings();await p.getByRole('tab',{name:'System',exact:true}).click()
    const save=command('settings-offline')
    await save.click()
    await p.getByText('Saved for offline',{exact:true}).waitFor({timeout:90000})
    await p.waitForFunction(()=>!!navigator.serviceWorker.controller)
    const files=['audio/room_tone.wav','audio/brand_reveal.wav','audio/commentary/introduction.wav','audio/commentary/match_win.wav','audio/commentary/foul_finish.wav']
    const version=await p.evaluate(async paths=>{
      const cacheFiles=await Promise.all(paths.map(async path=>!!(await caches.match(new URL(path,document.baseURI)))))
      return {files:cacheFiles,build:document.querySelector('meta[name=rookie-build]')?.content}
    },files)
    assert.deepEqual(version.files,files.map(()=>true))
    report.offline={cached:files,build:version.build}
    await p.context().setOffline(true)
  }
  // Re-open the actual options and verify values made it through process-level storage.
  await p.reload();await p.locator('#enter-rookie').click();await settings()
  assert.equal(await p.getByRole('slider',{name:'Room ambience',exact:true}).inputValue(),'80')
  assert.equal(await p.getByRole('switch',{name:'Commentary subtitles'}).getAttribute('aria-checked'),'true')
  await p.getByRole('tab',{name:'Visual',exact:true}).click()
  await p.getByRole('switch',{name:'Stable shot camera'}).click()
  await p.getByRole('button',{name:'Close dialog'}).click();await command('play').click();await command('start-match').click()
  await caption.filter({hasText:'Welcome to ROOKIE twenty-seven'}).waitFor()
  await p.locator('.venue-intro').waitFor({state:'hidden'})
  await p.locator('.world canvas').focus();await p.keyboard.press('Space')
  await p.waitForFunction(()=>window.mixCheck.marks.some(m=>m.name==='rookie:impact'))
  await delay(1450)
  assert.equal(await p.locator('.world canvas').getAttribute('data-camera'),'broadcast')
  report.stableShotCamera='Player addressed the cue, then held fixed broadcast coverage during the break'
  report.uninterrupted=await saveAudio('full-match-mix')
  await p.keyboard.press('Escape');await command('resume-play').waitFor()
  await p.getByRole('button',{name:'Title screen',exact:true}).click()
  await settings()
  await p.locator('[data-option="effects"] button').click()
  await p.getByRole('button',{name:'Close dialog'}).click();await command('play').click()
  const beforeMute=await p.evaluate(()=>window.mixCheck.sources.length)
  await command('start-match').click()
  await caption.filter({hasText:'The reds are set'}).waitFor()
  assert.equal(await p.evaluate(()=>window.mixCheck.sources.length),beforeMute)
  report.mutedCaption=await caption.innerText()
  report.silentEntry=[]
  for(const kind of ['master','menu','opt-out'])report.silentEntry.push(await silentEntry(kind))
  assert.equal(report.providerRequests,0);assert.deepEqual(report.errors,[])
}catch(error){
  report.failure={message:error.message,screen:(await p.locator('body').innerText()).slice(0,500)}
  throw error
}finally{
  await writeFile(join(out,'game-mix.json'),JSON.stringify(report,null,2))
  await browser.close()
}
console.log('Gameplay sources',report.sources.length,'caption dispatch offset',report.captionOffsetFromDispatchMs)
