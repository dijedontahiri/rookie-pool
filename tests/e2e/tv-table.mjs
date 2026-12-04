import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import path from 'node:path'
import {chromium} from 'playwright-core'

const base=process.env.ROOKIE_URL??'http://127.0.0.1:4196'
const output=process.env.ROOKIE_TV_EVIDENCE
if(!output)throw Error('Set ROOKIE_TV_EVIDENCE to an evidence directory.')
await mkdir(output,{recursive:true})
const args=['--window-size=1440,900','--force-device-scale-factor=1','--enable-unsafe-webgpu','--autoplay-policy=no-user-gesture-required']
const desktop=await chromium.launch({channel:'chrome',args:[...args,'--enable-usermedia-screen-capturing','--auto-select-tab-capture-source-by-title=ROOKIE','--auto-accept-this-tab-capture','--allow-http-screen-capture']})
const receivers=await chromium.launch({channel:'chrome',args})
const host=await desktop.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'})
const tv=await receivers.newPage({viewport:{width:1280,height:720}})
const phone=await receivers.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true})
const errors=[],report={}
const button=(p,name)=>p.getByRole('button',{name,exact:true})
const shotReady=()=>host.waitForFunction(()=>document.querySelector('main:not(.front-end):not(.introducing) .strike:enabled')&&!document.querySelector('dialog[open]'))
const receiverPicture=state=>tv.waitForFunction(wantTable=>{
  const video=document.querySelector('video'),sample=document.createElement('canvas')
  sample.width=64;sample.height=40
  const ctx=sample.getContext('2d')
  ctx.drawImage(video,0,0,64,40)
  const pixels=ctx.getImageData(0,0,64,40).data
  let cloth=0
  for(let i=0;i<pixels.length;i+=4){
    const [r,g,b]=pixels.subarray(i,i+3)
    if(b>95&&g>75&&b>g&&g>r*1.35)cloth++
  }
  return wantTable?cloth>650:cloth<100
},state,{timeout:18000})
for(const p of [host,tv,phone]){p.setDefaultTimeout(22000);p.on('pageerror',e=>errors.push(e.message))}
const photo=(p,file)=>p.screenshot({path:path.join(output,file+'.jpg'),quality:90})
try{
  await host.goto(base)
  if(await host.locator('#enter-rookie').count())await host.locator('#enter-rookie').click()
  await button(host,'TV mode').waitFor()
  report.build=await host.locator('meta[name=rookie-build]').getAttribute('content')
  await photo(host,'Clubhouse')
  await button(host,'TV mode').click()
  const displayUrl=await host.getByRole('link',{name:'Open TV display'}).getAttribute('href')
  const pin=await host.locator('.cast-pin').innerText()
  await tv.goto(displayUrl);await tv.getByLabel('TV code').fill(pin);await button(tv,'Connect TV').click()
  await button(host,'Share game').click()
  await tv.waitForFunction(()=>{const v=document.querySelector('video');return v.videoWidth>100&&v.currentTime>.12},{},{timeout:35000})
  report.tv=await tv.locator('video').evaluate(v=>({width:v.videoWidth,height:v.videoHeight,audioTracks:v.srcObject.getAudioTracks().length,decoded:v.getVideoPlaybackQuality().totalVideoFrames}))
  await host.locator('.casting-tabs').getByRole('button',{name:'Phone cue'}).click()
  const url=await host.getByRole('link',{name:'Open phone controller link'}).getAttribute('href')
  await host.locator('.manual-pair summary').click()
  const digits=await host.locator('.manual-pair strong').innerText()
  await phone.addInitScript(()=>{
    window.remoteState=null;window.motionPackets=0
    const Native=window.WebSocket
    window.WebSocket=class extends Native{
      constructor(...args){super(...args);this.addEventListener('message',event=>{
        const m=JSON.parse(event.data);if(m.t==='motion')window.motionPackets++;if(m.t==='state')window.remoteState=m.state
      })}
    }
  })
  await phone.goto(new URL(url).origin)
  await phone.locator('#phone-pin').fill(digits);await button(phone,'Pair phone').click()
  await phone.getByText('Connected',{exact:true}).waitFor()
  for (const choice of ['return-table','play','sport-pool','start-match']) await phone.locator('[data-cue='+choice+']').click()
  await shotReady();await phone.waitForFunction(()=>!document.querySelector('#shoot').disabled&&window.remoteState?.game?.target==='Break')
  assert.equal(await phone.locator('#remote-table').count(),0)
  report.phone={manualPair:true,plainWiFi:await phone.evaluate(()=>!isSecureContext),target:'Break',duplicateTable:false}
  await photo(phone,'Phone-cue');await photo(host,'Pool-at-address')
  await receiverPicture(true)
  await host.getByRole('button',{name:'Pause menu'}).click()
  await receiverPicture(false)
  await phone.locator('[data-cue=resume-play]').waitFor()
  assert(await phone.locator('#shoot').isDisabled())
  await phone.locator('[data-cue=resume-play]').click()
  await shotReady()
  await phone.waitForFunction(()=>!document.querySelector('#shoot').disabled)
  report.phone.resumedPausedTable=true
  await receiverPicture(true)
  report.tv.pauseAndReturnDisplayed=true
  await photo(tv,'TV-at-address')
  await tv.evaluate(()=>{
    const video=document.querySelector('video'),canvas=document.createElement('canvas')
    canvas.width=1440;canvas.height=900
    const ctx=canvas.getContext('2d'),stream=canvas.captureStream(0),picture=stream.getVideoTracks()[0]
    // An idle WebRTC sender repeats its last decoded picture on the display. Record that
    // picture too, so the encoder's first changing frame is not mistaken for the TV's first frame.
    const paint=()=>{ctx.drawImage(video,0,0,canvas.width,canvas.height);picture.requestFrame()}
    const sound=video.srcObject.getAudioTracks()[0].clone()
    stream.addTrack(sound)
    const recorder=new MediaRecorder(stream,{videoBitsPerSecond:4500000})
    window.clip=new Promise(resolve=>{
      const chunks=[]
      recorder.ondataavailable=e=>chunks.push(e.data)
      recorder.onstop=()=>{
        picture.stop();sound.stop()
        const reader=new FileReader()
        reader.onload=()=>resolve(reader.result.slice(reader.result.lastIndexOf(',')+1))
        reader.readAsDataURL(new Blob(chunks,{type:recorder.mimeType}))
      }
    })
    recorder.start(250);paint()
    const timer=setInterval(paint,1000/30)
    window.stopClip=()=>{clearInterval(timer);recorder.stop()}
  })
  await tv.evaluate(async()=>{
    const ctx=new AudioContext();await ctx.resume()
    const stream=document.querySelector('video').srcObject
    const input=ctx.createMediaStreamSource(new MediaStream(stream.getAudioTracks()))
    const analyser=ctx.createAnalyser();analyser.fftSize=4096;input.connect(analyser)
    let high=0,frame=0
    const samples=new Float32Array(analyser.fftSize)
    function sample(){analyser.getFloatTimeDomainData(samples);for(const value of samples)high=Math.max(high,Math.abs(value));frame=requestAnimationFrame(sample)}
    sample();window.receivedPeak=()=>{cancelAnimationFrame(frame);input.disconnect();void ctx.close();return high}
  })
  await tv.waitForTimeout(700)
  await phone.locator('#shoot').click()
  await host.waitForFunction(()=>performance.getEntriesByName('rookie:impact').length)
  await tv.waitForTimeout(3600);await tv.evaluate(()=>window.stopClip())
  const film=Buffer.from(await tv.evaluate(()=>window.clip),'base64');assert(film.length>16000);await writeFile(path.join(output,'TV-break.webm'),film)
  report.tv.audioPeak=await tv.evaluate(()=>window.receivedPeak())
  assert(report.tv.audioPeak>.01,'The receiver got a silent TV track')
  report.tv.afterStroke=await tv.locator('video').evaluate(v=>v.getVideoPlaybackQuality().totalVideoFrames)
  assert(report.tv.afterStroke>report.tv.decoded+10)
  report.phone.ballMotionPackets=await phone.evaluate(()=>window.motionPackets)
  assert.equal(report.phone.ballMotionPackets,0)
  await phone.locator('#options').click();await phone.locator('#exit').click();await phone.getByText('Disconnected',{exact:true}).waitFor()
  const decoded=await tv.locator('video').evaluate(v=>v.getVideoPlaybackQuality().totalVideoFrames)
  await tv.waitForFunction(n=>document.querySelector('video').getVideoPlaybackQuality().totalVideoFrames>n,decoded)
  report.tv.survivedPhoneExit=await tv.locator('video').evaluate(v=>v.srcObject.getVideoTracks()[0].readyState==='live')
  assert(report.tv.survivedPhoneExit)
  await phone.close();await tv.close()
  await host.keyboard.press('Escape');await button(host,'Title screen').click()
  await host.locator('[data-cue-command=training]').click();await host.locator('[data-cue-command=train-pool]').click()
  await host.locator('[data-cue-command=drill-jump]').click();await shotReady()
  await host.getByRole('slider',{name:'Cue elevation'}).fill('48')
  await photo(host,'Jump-address')
  const previous=await host.evaluate(()=>performance.getEntriesByName('rookie:impact').at(-1)?.startTime??-1)
  await host.locator('canvas').first().focus();await host.keyboard.press('Space')
  await host.waitForFunction(n=>(performance.getEntriesByName('rookie:impact').at(-1)?.startTime??-1)>n,previous)
  await host.getByText('Clean jump. First contact on the one.',{exact:true}).waitFor({state:'attached'})
  report.jump={elevationDegrees:48,firstContact:1}
  const cold=await desktop.newPage({viewport:{width:1280,height:780},reducedMotion:'reduce'})
  await cold.addInitScript(()=>{AudioContext.prototype.resume=()=>new Promise(()=>{});const original=window.fetch;window.fetch=(resource,...args)=>String(resource).includes('/audio/')?new Promise(()=>{}):original(resource,...args)})
  await cold.goto(base);if(await cold.locator('#enter-rookie').count())await cold.locator('#enter-rookie').click();for(const id of ['play','sport-pool','start-match'])await cold.locator('[data-cue-command='+id+']').click();await cold.locator('.strike:enabled').waitFor()
  await cold.locator('canvas').first().focus();await cold.keyboard.press('Space')
  await cold.waitForFunction(()=>performance.getEntriesByName('rookie:impact').length)
  report.blockedAudioFirstImpactMs=await cold.evaluate(()=>performance.getEntriesByName('rookie:impact').at(-1).startTime-performance.getEntriesByName('rookie:stroke-input').at(-1).startTime)
  assert(report.blockedAudioFirstImpactMs<725,'Opening shot waited on blocked audio')
  assert.deepEqual(errors,[])
  await writeFile(path.join(output,'cast-and-controls.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report))
}catch(e){
  console.log('Current state',JSON.stringify(await Promise.all([host,tv,phone].map(p=>p.isClosed()?'closed':p.locator('body').innerText().then(s=>s.replace(/\b\d{6}\b/g,'[pin]').slice(-900)).catch(()=>'')))),errors)
  throw e
}finally{await receivers.close();await desktop.close()}
