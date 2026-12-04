import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {randomUUID} from 'node:crypto'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {chromium} from 'playwright-core'
import {startServer} from '../../apps/server/main.mjs'
import {client,command,headers,origin,result,snapshot} from '../../apps/server/tests/clients.mjs'

const pg=createRequire(new URL('../../apps/server/package.json',import.meta.url))('pg')
const ui=process.env.ROOKIE_URL??'http://127.0.0.1:4176/',out=process.env.ROOKIE_AUDIO_VISIT_EVIDENCE
const input=process.env.ROOKIE_AUDIO_REVIEW_INPUT??'pointer'
assert(['pointer','keyboard'].includes(input))
assert(out,'Set ROOKIE_AUDIO_VISIT_EVIDENCE to a review directory')
await mkdir(out,{recursive:true})
const adminURL=new URL(process.env.ROOKIE_TEST_ADMIN_URL??'postgresql://127.0.0.1/postgres')
assert(['localhost','127.0.0.1','[::1]'].includes(adminURL.hostname))
const db='rookie_audio_spectator_'+randomUUID().replaceAll('-','')
const admin=new pg.Client({connectionString:adminURL.href})
let app,browser,page;const players=[],messages=[],errors=[]
await admin.connect();await admin.query('CREATE DATABASE '+db);adminURL.pathname='/'+db
try{
  app=await startServer({databaseUrl:adminURL.href,origins:[origin,new URL(ui).origin],port:0})
  const network='http://127.0.0.1:'+app.port
  async function post(route,body){
    const r=await headers(app.port,'POST',route,body);assert(r.ok)
    return {...await r.json(),server:network}
  }
  const host=await post('/api/rooms',{sport:'snooker',format:'singles',observerPolicy:'delayed'})
  const guest=await post('/api/rooms/'+host.matchId+'/join',{inviteToken:host.inviteToken})
  const observer=await post('/api/rooms/'+host.matchId+'/watch',{watchToken:host.watchToken})
  for(const a of [host,guest])players.push(await client(app.port,a))
  browser=await chromium.launch({channel:'chrome'})
  page=await browser.newPage({viewport:{width:1100,height:720},serviceWorkers:'block'})
  page.on('pageerror',e=>errors.push(e.message))
  page.on('websocket',socket=>socket.on('framereceived',({payload})=>{
    try{const {type,lastShotId,shotId,playbackStartAt,authoritativePhase}=JSON.parse(payload)
      messages.push({type,at:Date.now(),lastShotId,shotId,playbackStartAt,authoritativePhase})
    }catch{}
  }))
  await page.addInitScript(a=>{
    if(location.origin==='null')return
    sessionStorage.setItem('rookie-private-room-v1',JSON.stringify({access:a,pending:null}))
    localStorage.setItem('rookie-room-mix-v1',JSON.stringify({subtitles:true}))
    window.viewerAudio=[]
    new PerformanceObserver(l=>{for(const e of l.getEntries())if(e.name==='rookie:commentary')
      window.viewerAudio.push({line:e.detail.line,at:performance.timeOrigin+e.startTime})}).observe({type:'mark'})
  },observer)
  await page.goto(new URL('/#table='+host.matchId,ui).href)
  const release=await page.evaluate(()=>document.querySelector('meta[name="rookie-build"]')?.content??'local Vite source')
  if(process.env.ROOKIE_EXPECT_RELEASE)assert.equal(release,process.env.ROOKIE_EXPECT_RELEASE)
  await page.getByRole('button',{name:'Resume broadcast'}).click()
  for(const p of players){
    await p.until(e=>e.type==='snapshot'&&e.seats.every(s=>s.connected))
    const ack=await result(p,command(p,'room.ready'))
    await Promise.all(players.map(c=>c.until(e=>e.type==='snapshot'&&e.revision>=ack.acceptedRevision)))
  }
  // Leave a quiet address between ready-up and delivery so a new spectator
  // can initialize the broadcast court when the delayed opening arrives.
  await page.waitForTimeout(6500)
  const state=snapshot(players[0]),actor=players.find(p=>p.auth.seat===state.rulesState.active)
  const stroke=command(actor,'shot.commit',{shot:{aimRadians:Math.PI/2,cueSpeedMps:1.2,tipSide:0,tipTop:0,elevationRadians:0,declaration:{kind:'none'}}})
  await result(actor,stroke)
  const physical=await actor.until(e=>e.type==='shot.ready'&&e.shotId===stroke.commandId)
  const judged=await actor.until(e=>e.type==='snapshot'&&e.lastShotId===stroke.commandId)
  assert.equal(judged.rulesState.penaltyPoints,4)
  assert.equal(judged.rulesState.foul,true)
  const earliest=physical.settleNotBefore+45_000
  await page.waitForTimeout(Math.max(0,earliest-Date.now()-700))
  assert.equal(await page.evaluate(()=>window.viewerAudio.length),0)
  assert.equal(messages.filter(s=>s.shotId===stroke.commandId).length,0)
  await page.waitForFunction(()=>window.viewerAudio.some(e=>e.line==='foul'),null,{timeout:20000})
  await page.getByText('Four points to the other player.',{exact:true}).waitFor()
  const spoken=await page.evaluate(()=>window.viewerAudio)
  const observation=messages.find(e=>e.type==='shot.ready'&&e.shotId===stroke.commandId)
  const finished=messages.find(e=>e.type==='snapshot'&&e.lastShotId===stroke.commandId)
  assert(observation.at>=earliest-5);assert(finished.at>=observation.playbackStartAt)
  assert(spoken[0].at>=finished.at-20)
  const replay=page.getByRole('button',{name:'Replay last shot'})
  let pointerTarget
  if(input==='pointer'){
    await page.mouse.move(550,360)
    pointerTarget=await replay.evaluate(b=>{
      const r=b.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2
      return {width:r.width,height:r.height,buttonOwnsCentre:b.contains(document.elementFromPoint(x,y))}
    })
    assert(pointerTarget.buttonOwnsCentre,'The released replay button must receive a real pointer at its centre')
    await page.screenshot({path:join(out,'snooker-observer-replay.jpg'),quality:83})
    await replay.click()
  }else{await replay.focus();await page.keyboard.press('Enter')}
  const timeline=page.getByRole('slider',{name:'Private replay timeline'})
  await timeline.fill('0.30')
  const back=page.getByRole('button',{name:'Back to match'})
  if(input==='pointer')await back.click()
  else{await back.focus();await page.keyboard.press('Enter')}
  await page.waitForTimeout(350)
  assert.deepEqual(await page.evaluate(()=>window.viewerAudio),spoken)
  assert.deepEqual(errors,[])
  const proof={release,browser:browser.version(),sport:'snooker',role:'45-second delayed spectator',seats:2,input,pointerTarget,
    sourceFoulPoints:judged.rulesState.penaltyPoints,observerReadyFromServerSettleMs:observation.at-physical.settleNotBefore,
    observerSettleFromServerSettleMs:finished.at-physical.settleNotBefore,
    voiceFromObserverSettleMs:Math.round(spoken[0].at-finished.at),line:spoken[0].line,
    spokenBeforeObserverRelease:0,replayRepeatedLines:0,errors}
  await writeFile(join(out,'delayed-snooker-'+input+'.json'),JSON.stringify(proof,null,2)+'\n')
  console.log(proof)
}catch(e){
  console.log('Audience diagnostics',messages.filter(e=>e.type!=='time.pong').slice(-15).map(e=>[e.type,e.authoritativePhase,Boolean(e.shotId),Boolean(e.lastShotId)]),
    page?await page.evaluate(()=>({voices:window.viewerAudio,body:document.body.innerText,marks:performance.getEntriesByType('mark').map(m=>m.name).slice(-14)})):null,errors)
  throw e
}finally{
  await browser?.close();for(const p of players)p.ws.terminate();await app?.close()
  await admin.query('DROP DATABASE '+db);await admin.end()
}
