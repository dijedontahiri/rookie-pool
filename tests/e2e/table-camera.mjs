import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { chromium } from 'playwright-core'

const url=process.env.ROOKIE_URL ?? 'http://127.0.0.1:4187'
const evidence=process.env.ROOKIE_BROADCAST_EVIDENCE
const browser=await chromium.launch({channel:'chrome',args:['--autoplay-policy=no-user-gesture-required','--enable-unsafe-webgpu']})
const errors=[]
try {
  const host=await browser.newPage({viewport:{width:1350,height:900},reducedMotion:'reduce'})
  host.on('pageerror',e=>errors.push(e.message))
  await host.addInitScript(()=>{
    window.cameraRequests=0;window.strokes=[]
    const post=Worker.prototype.postMessage
    Worker.prototype.postMessage=function(m,...rest){
      if (m?.shot) window.strokes.push(m.shot)
      return post.call(this,m,...rest)
    }
    Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async constraints=>{
      if (constraints.audio!==false) throw Error('Unexpected microphone request')
      window.cameraRequests++
      const tag=new Image();tag.src='/handset/sight.svg';await tag.decode()
      const cv=document.createElement('canvas');cv.width=640;cv.height=480
      const ctx=cv.getContext('2d');ctx.imageSmoothingEnabled=false
      const scene=window.marker={x:320,size:156,visible:true}
      const draw=()=>{ctx.fillStyle='#666';ctx.fillRect(0,0,640,480)
        if(scene.visible) ctx.drawImage(tag,scene.x-scene.size/2,240-scene.size/2,scene.size,scene.size)}
      draw()
      const stream=cv.captureStream(20),tick=setInterval(draw,45)
      window.cameraTracks=stream.getVideoTracks()
      const stop=window.cameraTracks[0].stop.bind(window.cameraTracks[0])
      window.cameraTracks[0].stop=()=>{clearInterval(tick);stop()}
      return stream
    }})
  })
  await host.goto(url)
  const entry=host.getByRole('button',{name:/Enter ROOKIE/i});if(await entry.count())await entry.click()
  for(const id of ['training','train-pool','drill-opening'])
    await host.locator('[data-cue-command='+id+']').click()
  await host.locator('.strike:enabled').waitFor()
  await host.getByRole('button',{name:'Pause menu',exact:true}).click()
  await host.getByRole('button',{name:'Phone cue',exact:true}).click()
  const link=await host.getByRole('link',{name:'Open phone controller link'}).getAttribute('href')
  const phone=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true})
  phone.on('pageerror',e=>errors.push(e.message))
  await phone.goto(link);await phone.getByText('Connected',{exact:true}).waitFor()
  assert.equal(await phone.evaluate(()=>isSecureContext),false)
  await phone.locator('#camera').click()
  await phone.locator('#desk-request').click()
  await host.getByRole('button',{name:'Use computer camera',exact:true}).waitFor()
  assert.equal(await host.evaluate(()=>window.cameraRequests),0)
  await host.getByRole('button',{name:'Use computer camera',exact:true}).click()
  await phone.locator('#desk-stroke:enabled').waitFor()
  const start=Number(await phone.locator('#aim').getAttribute('aria-valuenow'))
  await host.evaluate(()=>{window.marker.x+=32})
  await phone.waitForFunction(before=>Math.abs(Number(document.querySelector('#aim').getAttribute('aria-valuenow'))-before)>3,start)
  const after=Number(await phone.locator('#aim').getAttribute('aria-valuenow'))
  if (evidence) await phone.screenshot({path:path.join(evidence,'Phone-motion.jpg'),quality:90})
  const grip=await phone.locator('#desk-stroke').boundingBox()
  const hold=async()=>{await phone.mouse.move(grip.x+grip.width/2,grip.y+grip.height/2);await phone.mouse.down();await phone.locator('#desk-stroke[data-armed=true]').waitFor()}
  await hold()
  await host.evaluate(()=>{window.marker.visible=false})
  await phone.locator('#desk-stroke:disabled').waitFor()
  await phone.mouse.up();await host.evaluate(()=>{window.marker.visible=true})
  await phone.locator('#desk-stroke:enabled').waitFor()
  assert.equal(await host.evaluate(()=>window.strokes.length),0)
  await hold()
  await host.evaluate(()=>{window.marker.size=123})
  await phone.waitForFunction(()=>Number(document.querySelector('#power').value)>52)
  await host.evaluate(()=>{window.marker.size=156})
  await host.waitForFunction(()=>window.strokes.length===1)
  await phone.mouse.up()
  await phone.locator('#desk-touch').click()
  await host.waitForFunction(()=>window.cameraTracks.every(t=>t.readyState==='ended'))
  assert.equal(await phone.locator('#desk').evaluate(e=>e.open),false)
  assert.deepEqual(errors,[])
  const report={plainWiFi:true,hostPermissionBeforeCapture:true,aimChangeDegrees:after-start,lostMarkerCancels:true,
    stroke:await host.evaluate(()=>window.strokes[0]),shots:await host.evaluate(()=>window.strokes.length),
    cameraTracksStopped:true,pixels:'Controlled moving marker in a browser video stream',pageErrors:errors}
  if(evidence)await writeFile(path.join(evidence,'computer-camera.json'),JSON.stringify(report,null,2)+'\n')
  console.log(JSON.stringify(report))
} finally {await browser.close()}
