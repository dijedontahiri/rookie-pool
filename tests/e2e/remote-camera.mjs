import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createRequire} from 'node:module'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {chromium} from 'playwright-core'
import {startServer} from '../../apps/server/main.mjs'

const pg=createRequire(new URL('../../apps/server/package.json',import.meta.url))('pg')
const ui=process.env.ROOKIE_URL??'http://127.0.0.1:4176'
const output=process.env.ROOKIE_DIRECTOR_EVIDENCE
const audioCheck=process.env.ROOKIE_AUDIO_RECONNECT==='1'
if(!output)throw Error('Set ROOKIE_DIRECTOR_EVIDENCE')
await mkdir(output,{recursive:true})
const uri=new URL(process.env.ROOKIE_TEST_ADMIN_URL??'postgresql://127.0.0.1/postgres')
assert.ok(['localhost','127.0.0.1','[::1]'].includes(uri.hostname))
const db='rookie_camera_'+randomUUID().replaceAll('-','')
const admin=new pg.Client({connectionString:uri.href})
await admin.connect()
await admin.query('CREATE DATABASE '+db)
uri.pathname='/'+db
let server,browser,origin
const report={matches:[],errors:[]}
const pause=n=>new Promise(resolve=>setTimeout(resolve,n))
async function wait(condition,label,ms=20000){
  const end=performance.now()+ms
  while(performance.now()<end){if(condition())return;await pause(50)}
  throw Error('Waiting for '+label)
}
async function post(path,body){
  const r=await fetch(origin+path,{method:'POST',headers:{'Content-Type':'application/json',Origin:new URL(ui).origin},body:JSON.stringify(body)})
  assert.ok(r.ok,'room service '+r.status)
  return {...await r.json(),server:origin}
}
const camera=(c,phase)=>c.page.waitForFunction(phase=>{const canvas=document.querySelector('.online-court canvas');return canvas?.dataset.camera===phase&&!canvas.dataset.travelling},phase)
async function enter(access){
  const ctx=await browser.newContext({viewport:{width:1000,height:650},serviceWorkers:'block'})
  const page=await ctx.newPage()
  const c={ctx,page,seat:null,snap:null,previews:[],impacts:[],bindings:0}
  page.setDefaultTimeout(35000)
  page.on('pageerror',e=>report.errors.push(e.message))
  page.on('websocket',ws=>ws.on('framereceived',frame=>{
    try{
      const m=JSON.parse(frame.payload)
      if(m.type==='session.bound'){c.seat=m.seat;c.bindings++}
      if(m.type==='snapshot')c.snap=m
      if(m.type==='cue.preview')c.previews.push({seat:m.seat,revision:m.revision,angle:m.angle})
      if(m.type==='shot.ready')c.impacts.push(m.shotId)
    }catch{}
  }))
  await page.addInitScript(access=>{
    localStorage.setItem('rookie-picture-quality','performance')
    sessionStorage.setItem('rookie-private-room-v1',JSON.stringify({access,pending:null}))
  },access)
  if(audioCheck)await page.addInitScript(()=>{
    localStorage.setItem('rookie-room-mix-v1',JSON.stringify({subtitles:true}))
    const log=window.roomSound={started:0,stopped:0,voices:[]}
    const start=AudioBufferSourceNode.prototype.start,stop=AudioBufferSourceNode.prototype.stop
    AudioBufferSourceNode.prototype.start=function(...args){if(this.loop)log.started++;return start.apply(this,args)}
    AudioBufferSourceNode.prototype.stop=function(...args){if(this.loop)log.stopped++;return stop.apply(this,args)}
    new PerformanceObserver(list=>{for(const e of list.getEntries())if(e.name==='rookie:commentary')log.voices.push(e.detail.line)}).observe({type:'mark'})
  })
  await page.goto(ui+'/#table='+access.matchId)
  await page.getByRole('button',{name:access.role==='spectator'?'Resume broadcast':'Resume my seat'}).click()
  await wait(()=>c.snap,'bound snapshot')
  return c
}
async function play(format,sport){
  const clients=[]
  try{
    const a=await post('/api/rooms',{sport,format,observerPolicy:'live',...(sport==='pool'?{poolCalls:'black'}:{})})
    clients.push(await enter(a))
    const seatCount=format==='singles'?2:4
    for(let i=1;i<seatCount;i++)clients.push(await enter(await post('/api/rooms/'+a.matchId+'/join',{inviteToken:a.inviteToken})))
    const players=[...clients]
    const observer=await enter(await post('/api/rooms/'+a.matchId+'/watch',{watchToken:a.watchToken}))
    clients.push(observer)
    for(const p of players){
      await p.page.getByRole('button',{name:'Ready',exact:true}).click()
      await wait(()=>p.snap?.seats.some(s=>s.seat===p.seat&&s.ready),'confirmed ready')
    }
    await wait(()=>clients.every(p=>p.snap?.authoritativePhase==='AIMING'),'all seats ready')
    const actor=players.find(p=>p.seat===p.snap.rulesState.active)
    const waiting=players.filter(p=>p!==actor)
    if(audioCheck&&format==='singles'){
      const returning=waiting[0]
      await returning.page.waitForFunction(()=>window.roomSound.started>0&&!!document.querySelector('.table-caption'))
      const before=await returning.page.evaluate(()=>structuredClone(window.roomSound))
      server.authority.connections.get(server.authority.key(a.matchId,returning.seat)).terminate()
      await returning.page.waitForFunction(n=>window.roomSound.stopped>n&&!document.querySelector('.table-caption'),before.stopped)
      await wait(()=>returning.bindings===2&&returning.snap?.authoritativePhase==='AIMING','resumed transport')
      await returning.page.waitForFunction(n=>window.roomSound.started>n,before.started)
      const after=await returning.page.evaluate(()=>structuredClone(window.roomSound))
      assert.deepEqual(after.voices,before.voices)
      report.reconnectedAudio={seat:returning.seat,before,after}
    }
    await Promise.all([camera(actor,'stance'),...waiting.map(p=>camera(p,'broadcast')),camera(observer,'broadcast')])
    await waiting[0].page.getByRole('button',{name:'Watch from seat'}).click()
    await camera(waiting[0],'seated')
    await actor.page.locator('.online-court canvas').focus()
    await actor.page.keyboard.down('ArrowLeft');await pause(300);await actor.page.keyboard.up('ArrowLeft')
    await wait(()=>waiting.every(p=>p.previews.length&&p.previews.at(-1).angle!==0),'cue setup received on each waiting screen')
    await pause(550)
    const bearing=waiting[0].previews.at(-1)
    assert.equal(bearing.seat,actor.seat)
    assert.ok(waiting.every(p=>p.previews.at(-1).angle===bearing.angle))
    assert.equal(observer.previews.length,0)
    await camera(actor,'stance')
    await Promise.all(waiting.slice(1).map(p=>camera(p,'broadcast')))
    await camera(observer,'broadcast')
    await waiting[0].page.screenshot({path:join(output,format+'-seat.jpg'),quality:88})
    await actor.page.keyboard.press('Space')
    await wait(()=>clients.every(p=>p.impacts.length),'same stroke reached every independent client')
    await camera(waiting[0],'seated')
    assert.ok(clients.every(p=>p.impacts[0]===actor.impacts[0]))
    await wait(()=>players.every(p=>p.snap.lastShotId===actor.impacts[0]&&!['SIMULATING','PLAYBACK'].includes(p.snap.authoritativePhase)),'authoritative settlement',45000)
    const next=actor.snap.rulesState.active
    if(next!==actor.seat){
      await camera(actor,'broadcast')
      await camera(players.find(p=>p.seat===next),'stance')
    }
    const views=await Promise.all(clients.map(async c=>({seat:c.seat??'observer',camera:await c.page.locator('.online-court canvas').getAttribute('data-camera'),cueMessages:c.previews.length})))
    report.matches.push({format,sport,actor:actor.seat,next,views,observedBearing:bearing.angle,independentSessions:clients.length,revision:actor.snap.revision})
  }finally{await Promise.all(clients.map(c=>c.ctx.close()))}
}
try{
  server=await startServer({databaseUrl:uri.href,origins:[new URL(ui).origin],port:0})
  origin='http://127.0.0.1:'+server.port
  browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-webgpu','--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding','--disable-background-timer-throttling']})
  report.browser=browser.version()
  await play('singles','snooker')
  await play('doubles','pool')
  assert.deepEqual(report.errors,[])
}finally{
  await writeFile(join(output,'remote-director.json'),JSON.stringify(report,null,2))
  await browser?.close();await server?.close()
  await admin.query('DROP DATABASE '+db+' WITH (FORCE)');await admin.end()
}
console.log(report.matches)
