import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import path from 'node:path'
import {chromium} from 'playwright-core'

const url=process.env.ROOKIE_URL??'http://127.0.0.1:4187'
const out=process.env.ROOKIE_BROADCAST_EVIDENCE
if(!out)throw Error('Set ROOKIE_BROADCAST_EVIDENCE to a capture directory')
await mkdir(out,{recursive:true})
const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-webgpu']})
const errors=[],report={},button=(p,name)=>p.getByRole('button',{name,exact:true})
const capture=(p,name)=>p.screenshot({path:path.join(out,name+'.jpg'),quality:88})
async function page(options={}){
  const ctx=await browser.newContext({viewport:{width:1440,height:900},reducedMotion:'reduce',...options})
  const p=await ctx.newPage();p.setDefaultTimeout(25000)
  p.on('pageerror',e=>errors.push(e.message))
  await p.addInitScript(()=>{
    window.played=[];window.searchState=[];window.boards=[];window.strokes=[]
    const obs=new PerformanceObserver(records=>{for(const m of records.getEntries())if(m.name==='rookie:impact'||m.name==='rookie:commentary')window.played.push([m.name,m.detail])})
    obs.observe({entryTypes:['mark']})
    const send=Worker.prototype.postMessage
    Worker.prototype.postMessage=function(m,...args){if(m?.shot)window.strokes.push({sport:m.sport,count:m.balls.length,shot:m.shot});return send.call(this,m,...args)}
    const orig=window.WebSocket
    window.WebSocket=class extends orig{constructor(...args){super(...args);this.addEventListener('message',e=>{if(typeof e.data!=='string')return
      try{const m=JSON.parse(e.data);if(m.state)window.searchState.push(m.state)
        if(m.type==='snapshot')window.boards.push({id:m.matchId,side:m.rulesState.side,phase:m.authoritativePhase,shot:m.lastShotId,rev:m.revision,poolCalls:m.rulesState.poolCalls,score:m.rulesState.score})
      }catch{}})}}
  })
  return p
}
try{
  const p=await page()
  await p.goto(url);report.release=await p.locator('meta[name=rookie-build]').getAttribute('content');await p.locator('[data-cue-command=enter-snooker]').click()
  await p.locator('.strike:enabled').waitFor();await p.keyboard.press('ArrowLeft');await p.keyboard.press('ArrowRight')
  await capture(p,'Snooker-television')
  await p.keyboard.down('z');await p.waitForTimeout(390);await capture(p,'Cue-eye');await p.keyboard.up('z')
  await p.keyboard.press('Space')
  await p.waitForFunction(()=>window.played.some(([k])=>k==='rookie:commentary'))
  await p.waitForFunction(()=>window.played.filter(([k])=>k==='rookie:impact').length>=2)
  report.computer=await p.evaluate(()=>({opening:window.strokes[0],solverRequests:window.strokes.length,events:window.played}))
  assert.equal(report.computer.opening.sport,'snooker');assert.equal(report.computer.opening.count,22)
  await p.keyboard.press('Escape');await button(p,'Title screen').click()
  await button(p,'Phone cue').click()
  const link=await p.getByRole('link',{name:'Open phone controller link'}).getAttribute('href')
  const phone=await page({viewport:{width:390,height:844},isMobile:true,hasTouch:true})
  await phone.goto(link);await phone.getByText('Connected',{exact:true}).waitFor()
  assert.equal(await phone.evaluate(()=>window.isSecureContext),false)
  await phone.locator('[data-cue=return-table]').click()
  await phone.locator('[data-cue=enter-pool]').click()
  await phone.waitForFunction(()=>!document.querySelector('#shoot').disabled)
  await phone.locator('#camera').click();await phone.getByText(/Touch is ready to play/).waitFor()
  assert.equal(await phone.locator('#https-link').isVisible(),false)
  await capture(phone,'Phone-camera-help')
  await button(phone,'Play with touch').click()
  const bounds=await phone.locator('#shoot').boundingBox(),x=bounds.x+bounds.width/2,y=bounds.y+bounds.height/2
  await phone.mouse.move(x,y);await phone.mouse.down();await phone.mouse.move(x,y-101,{steps:6});await phone.mouse.up()
  await p.waitForFunction(()=>window.strokes.some(s=>s.sport==='pool'))
  const phoneShot=await p.evaluate(()=>window.strokes.find(s=>s.sport==='pool'))
  report.phone={plainWiFi:true,untrustedCameraLinkHidden:true,stroke:phoneShot}
  assert.equal(phoneShot.count,16);assert.ok(Math.abs(phoneShot.shot.cueSpeedMps-(.15+6.35*.75**1.45))<.08)
  await phone.close();await p.close()
  const host=await page(),guest=await page()
  await host.goto(url+'/#quick=1')
  await button(host,'Open table on my Wi-Fi').click()
  const address=await host.getByRole('textbox',{name:'Open on the other device'}).inputValue()
  await guest.goto(address);assert.notEqual(new URL(address).hostname,new URL(url).hostname)
  assert.equal(await guest.evaluate(()=>window.isSecureContext),false)
  await button(host,'Find opponent').click();await host.getByText('Waiting for another player…').waitFor()
  await button(host,'Cancel search').click();await button(host,'Find opponent').click()
  await host.getByText('Waiting for another player…').waitFor();await button(guest,'Find opponent').click()
  await Promise.all([button(host,'Ready').click(),button(guest,'Ready').click()])
  await Promise.all([host,guest].map(p=>p.waitForFunction(()=>window.boards.at(-1)?.phase==='AIMING')))
  const first=await host.evaluate(()=>window.boards.at(-1))
  assert.equal(first.id,await guest.evaluate(()=>window.boards.at(-1).id));assert.equal(first.poolCalls,'black')
  const shooter=first.side==='A'?host:guest
  await shooter.locator('.strike:enabled').waitFor();await shooter.locator('canvas').first().focus();await shooter.keyboard.press('Space')
  await Promise.all([host,guest].map(p=>p.waitForFunction(()=>window.boards.at(-1)?.shot&&['AIMING','DECISION'].includes(window.boards.at(-1).phase),{},{timeout:45000})))
  const final=await host.evaluate(()=>window.boards.at(-1)),peer=await guest.evaluate(()=>window.boards.at(-1))
  assert.equal(peer.shot,final.shot);assert.deepEqual(peer.score,final.score)
  report.matchmaking={differentOrigins:true,manualReadyBoth:true,cancelledAndRejoined:true,sameShot:true,settlement:final}
  await capture(guest,'WiFi-match')
  const nextShooter=final.side==='A'?host:guest
  if(final.phase==='DECISION')await nextShooter.locator('[data-decision=TAKE_TABLE]').click()
  await nextShooter.locator('.strike:enabled').waitFor()
  assert.equal(await nextShooter.getByRole('dialog',{name:/call a (ball|pocket)/i}).count(),0)
  await nextShooter.locator('canvas').first().focus();await nextShooter.keyboard.press('Space')
  await Promise.all([host,guest].map(p=>p.waitForFunction(previous=>{
    const s=window.boards.at(-1)
    return s?.shot && s.shot!==previous && ['AIMING','DECISION','FINISHED'].includes(s.phase)
  },final.shot,{timeout:45000})))
  const second=await host.evaluate(()=>window.boards.at(-1).shot)
  assert.equal(second,await guest.evaluate(()=>window.boards.at(-1).shot))
  report.matchmaking.ordinaryStrokeWithoutCall=true
  await guest.close();await host.close()
  const off=await page()
  await off.goto(url+'/?backend=webgl2');await button(off,'Settings').click()
  await off.getByRole('tab',{name:'System',exact:true}).click()
  await off.getByRole('button',{name:/^Save for offline/}).click();await off.getByRole('button',{name:/^Saved for offline/}).waitFor({timeout:80000})
  await off.context().setOffline(true);await off.reload();await off.locator('[data-cue-command=enter-snooker]').click()
  await off.locator('.strike:enabled').waitFor();await off.locator('canvas').first().focus();await off.keyboard.press('Space')
  await off.waitForFunction(()=>window.played.some(([k])=>k==='rookie:commentary')&&window.played.some(([k])=>k==='rookie:impact')&&performance.getEntriesByName('rookie:first-motion').length>0)
  report.offline=await off.evaluate(()=>({online:navigator.onLine,played:window.played,backend:document.querySelector('canvas').dataset.graphics}))
  assert.equal(report.offline.online,false);assert.equal(report.offline.backend,'WebGL 2')
  await off.close();assert.deepEqual(errors,[])
  report.pageErrors=errors
  await writeFile(path.join(out,'play-check.json'),JSON.stringify(report,null,2)+'\n')
  console.log(JSON.stringify(report))
}finally{await browser.close()}
