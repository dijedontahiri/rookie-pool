import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {chromium} from 'playwright-core'

const out=process.env.ROOKIE_CONTROLLER_EVIDENCE
if(!out)throw Error('Set ROOKIE_CONTROLLER_EVIDENCE for the controller screenshots and results.')
await mkdir(out,{recursive:true})
const gameURL=process.env.ROOKIE_URL??'http://127.0.0.1:4176'
const hostBrowser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-webgpu']})
const remoteBrowser=await chromium.launch({channel:'chrome'})
const motion=process.env.ROOKIE_REDUCED_MOTION==='1'?'reduce':'no-preference'
const host=await hostBrowser.newPage({viewport:{width:1440,height:900},reducedMotion:motion})
const handsetContext=await remoteBrowser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce'})
const phone=await handsetContext.newPage(),touch=await handsetContext.newCDPSession(phone)
const errors=[]
for(const page of [host,phone]){page.setDefaultTimeout(18000);page.on('pageerror',e=>errors.push(e.message))}
const button=(page,name)=>page.getByRole('button',{name,exact:true})
const ready=()=>phone.waitForFunction(()=>!document.querySelector('#shoot').disabled)
const photo=(page,name)=>page.screenshot({path:join(out,name+'.jpg'),quality:90})
const impactCount=()=>host.evaluate(()=>window.afterImpact.length)
async function pressShoot(){
  const b=await phone.locator('#shoot').boundingBox()
  assert(b)
  const x=b.x+b.width/2,y=b.y+b.height/2
  await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]})
  return {x,y}
}
async function end(type='touchEnd'){
  await touch.send('Input.dispatchTouchEvent',{type,touchPoints:[]})
}
async function noImpact(label){
  await host.waitForTimeout(360)
  assert.equal(await impactCount(),0,label)
}
async function command(id){await host.locator('[data-cue-command="'+id+'"]').filter({visible:true}).first().click()}
const report={host:'Chromium',hostMotion:motion,handset:'Separate Android-size Chromium touch process at 390 × 844, same Mac and LAN listener',checked:[]}
try{
  await phone.addInitScript(()=>{
    const Native=WebSocket,send=Native.prototype.send
    window.statePackets=[];window.ballMessages=0
    window.WebSocket=class extends Native{
      constructor(...args){
        super(...args);window.testHandsetWire=this
        this.addEventListener('message',e=>{
          const m=JSON.parse(e.data)
          if(m.t==='state')window.statePackets.push(m.state)
          if(m.t==='motion')window.ballMessages++
        })
      }
      send(data){
        const m=JSON.parse(data)
        if(m.t==='input'&&m.input.kind==='shoot')window.shotSent=performance.timeOrigin+performance.now()
        send.call(this,data)
      }
    }
    document.addEventListener('pointerup',e=>{if(e.target.closest('#shoot'))window.releaseAt=performance.timeOrigin+performance.now()},true)
  })
  await host.addInitScript(()=>{
    window.afterImpact=[];window.strokeStarts=[]
    new PerformanceObserver(list=>{
      for(const e of list.getEntries()){
        if(e.name==='rookie:impact')requestAnimationFrame(()=>window.afterImpact.push(performance.timeOrigin+performance.now()))
        if(e.name==='rookie:stroke-input'){
          const start={accepted:performance.timeOrigin+e.startTime,nextFrame:0}
          window.strokeStarts.push(start)
          requestAnimationFrame(()=>{start.nextFrame=performance.timeOrigin+performance.now()})
        }
      }
    }).observe({type:'mark',buffered:true})
  })
  await host.goto(gameURL)
  const entry=host.getByRole('button',{name:/Enter ROOKIE/i})
  if(await entry.count())await entry.click()
  await button(host,'Phone cue').first().click()
  await host.locator('.manual-pair summary').click()
  const pin=await host.locator('.manual-pair strong').textContent()
  const invitation=await host.getByRole('link',{name:'Open phone controller link'}).getAttribute('href')
  await button(host,'Continue on this screen').click()
  await button(host,'Phone cue').first().click()
  if(!(await host.locator('.manual-pair').getAttribute('open')!==null))await host.locator('.manual-pair summary').click()
  assert.equal(await host.locator('.manual-pair strong').textContent(),pin)
  await button(host,'Continue on this screen').click()
  await command('training');await command('train-pool');await command('drill-opening')
  await host.waitForFunction(()=>!!document.querySelector('button.strike:enabled'))
  await phone.goto(new URL(invitation).origin);await phone.locator('#phone-pin').fill(pin);await button(phone,'Pair phone').click();await ready()
  assert.equal(await phone.locator('canvas').count(),0)
  await photo(phone,'After-controller');await photo(host,'After-main-table')
  report.checked.push('Dismissing and reopening preserves the code; the desktop can enter a drill while the same code is pending')
  await button(phone,'Fine aim').tap();assert.equal(await button(phone,'Fine aim').getAttribute('aria-pressed'),'true')
  await phone.locator('#nudge-left').tap();await phone.locator('#nudge-right').tap()
  await phone.locator('#spin-open').tap();await phone.locator('#spin').tap({position:{x:85,y:50}})
  await phone.waitForFunction(()=>parseFloat(document.querySelector('#spin i').style.top)<48)
  await phone.locator('#centre').tap();await phone.locator('#spin-done').tap()
  const originCamera=await host.locator('canvas').first().getAttribute('data-camera')
  await phone.locator('#view').tap()
  await host.waitForFunction(before=>document.querySelector('canvas').dataset.camera!==before,originCamera)
  report.checked.push('Fine aim, tip contact, centre reset and camera switch through the actual controller')
  await pressShoot();await phone.evaluate(()=>window.testHandsetWire.close())
  await phone.locator('#link').getByText('Reconnecting',{exact:true}).waitFor()
  await phone.locator('#link').getByText('Connected',{exact:true}).waitFor();await ready();await end()
  await noImpact('Held touch fired across reconnection')
  report.checked.push('Release of a touch held through a real WebSocket disconnect/reconnect produced zero impacts')
  let p=await pressShoot()
  await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:p.x,y:p.y-32}]})
  await phone.waitForFunction(()=>document.querySelector('#shoot').dataset.draw)
  await end('touchCancel');await noImpact('Cancelled draw fired')
  assert.equal(await phone.locator('#shoot').getAttribute('data-draw'),null)
  report.checked.push('Pointer cancellation drops the drawn power and produces zero impacts')
  p=await pressShoot();await phone.setViewportSize({width:844,height:390})
  await phone.waitForFunction(()=>matchMedia('(orientation:landscape)').matches);await end();await noImpact('Rotation fired the old touch')
  assert.equal(await phone.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
  await photo(phone,'Landscape-controller')
  await phone.setViewportSize({width:390,height:844});await ready()
  await pressShoot();await host.getByRole('button',{name:'Pause menu'}).click()
  await phone.locator('[data-cue=resume-play]').waitFor()
  await host.getByRole('button',{name:/Resume play/i}).click();await ready();await end();await noImpact('Turn-state change fired the old touch')
  report.checked.push('Landscape and a pause/resume revision both cancel the old touch')
  await pressShoot()
  await phone.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))})
  await end();await noImpact('Background return fired the old touch')
  report.checked.push('Controlled page visibility change cancels a press')
  const timings=[],accepted=[],firstFrame=[]
  for(let i=0;i<6;i++){
    await ready();const n=await impactCount();await pressShoot();await end()
    await host.waitForFunction(n=>window.afterImpact.length>n,n)
    const times=await Promise.all([phone.evaluate(()=>({released:window.releaseAt,sent:window.shotSent})),host.evaluate(()=>window.afterImpact.at(-1))])
    const start=await host.evaluate(()=>window.strokeStarts.at(-1))
    accepted.push(Number((start.accepted-times[0].released).toFixed(1)))
    firstFrame.push(Number((start.nextFrame-times[0].released).toFixed(1)))
    timings.push(Number((times[1]-times[0].released).toFixed(1)))
    await host.waitForFunction(()=>Number(document.querySelector('.pot-count')?.textContent)===1||document.body.innerText.includes('Drill complete.'))
    if(i<5){
      const retry=host.locator('[data-cue-command=retry]').first()
      await retry.evaluate(b=>b.click())
      await host.waitForFunction(()=>Number(document.querySelector('.pot-count')?.textContent)===0)
    }
  }
  assert.equal(await impactCount(),6)
  assert.equal(await phone.evaluate(()=>window.ballMessages),0)
  assert.equal(await phone.evaluate(()=>window.statePackets.some(s=>s.table?.balls)),false)
  report.checked.push('Six deliberate strokes each potted once; current controller receives zero ball layouts or motion updates')
  const median=values=>{const ordered=[...values].sort((a,b)=>a-b);return Math.round((ordered[2]+ordered[3])*5)/10}
  report.latency={method:'touch release to first host animation callback following marked impact, on one Mac over its private LAN address; includes game and render scheduling, excludes physical display scanout',ms:timings,medianMs:median(timings),touchToMainHostCommandMs:accepted,hostCommandMedianMs:median(accepted),touchToFirstPreparationFrameMs:firstFrame,preparationFrameMedianMs:median(firstFrame)}
  await phone.locator('#options').click();await phone.locator('#exit').click()
  await phone.locator('#link').getByText('Disconnected',{exact:true}).waitFor()
  assert.deepEqual(errors,[]);report.errors=errors;report.browser=hostBrowser.version();report.release=await host.locator('meta[name=rookie-build]').getAttribute('content').catch(()=>null)
  await writeFile(join(out,'controller-checks.json'),JSON.stringify(report,null,2)+'\n')
  console.log(report)
}catch(e){console.error('Host:',(await host.locator('body').innerText()).slice(-500).replace(/\b\d{6}\b/g,'[code]'));console.error('Phone:',(await phone.locator('body').innerText()).slice(-350).replace(/\b\d{6}\b/g,'[code]'));throw e}
finally{await Promise.all([hostBrowser.close(),remoteBrowser.close()])}
