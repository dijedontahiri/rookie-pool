import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createRequire} from 'node:module'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {chromium} from 'playwright-core'
import {startServer} from '../../apps/server/main.mjs'

const evidence=process.env.ROOKIE_BROADCAST_EVIDENCE
if(!evidence)throw Error('Set ROOKIE_BROADCAST_EVIDENCE to a capture directory.')
await mkdir(evidence,{recursive:true})
const baseline=process.argv.includes('--baseline')
const timingBaseline=process.argv.includes('--timing-baseline')
const pg=createRequire(new URL('../../apps/server/package.json',import.meta.url))('pg')
const database=new URL(process.env.ROOKIE_TEST_ADMIN_URL??'postgresql://127.0.0.1/postgres')
assert.ok(['localhost','127.0.0.1','[::1]'].includes(database.hostname))
const name='rookie_watch_'+randomUUID().replaceAll('-','')
const admin=new pg.Client({connectionString:database.href})
await admin.connect()
await admin.query('CREATE DATABASE '+name)
database.pathname='/'+name
const report={browser:null,baseline,errors:[]}
const viewers=[]
let server,browser,origin
const wait=async(fn,label,limit=85000)=>{
  const start=Date.now()
  while(Date.now()-start<limit){if(await fn())return;await new Promise(r=>setTimeout(r,60))}
  throw Error('Timed out waiting for '+label)
}
async function context(){
  const ctx=await browser.newContext({viewport:{width:1120,height:700},serviceWorkers:'block'})
  const page=await ctx.newPage()
  const person={ctx,page,snapshot:null,snapshots:[],ready:[],bound:null,bindings:0,hold:null,traceReads:0}
  viewers.push(person)
  page.on('pageerror',e=>report.errors.push(e.message))
  await page.addInitScript(()=>{localStorage.setItem('rookie-picture-quality','performance')})
  page.setDefaultTimeout(30000)
  page.on('websocket',ws=>ws.on('framereceived',frame=>{
    const m=JSON.parse(frame.payload)
    if(m.type==='session.bound'){person.bound={seat:m.seat,role:m.role,delay:m.delaySeconds};person.bindings++}
    if(m.type==='observer.wait')person.hold=Date.now()
    if(m.type==='snapshot'){
      person.snapshot=m
      person.snapshots.push({at:Date.now(),phase:m.authoritativePhase,revision:m.revision,binding:person.bindings,watchAt:m.watchAt})
    }
    if(m.type==='shot.ready')person.ready.push({at:Date.now(),start:m.playbackStartAt,end:m.settleNotBefore,id:m.shotId})
  }))
  page.on('response',r=>{if(r.ok()&&/\/api\/rooms\/[^/]+\/replays\/[^/]+$/.test(r.url()))person.traceReads++})
  return person
}
const click=(u,label)=>u.page.getByRole('button',{name:label,exact:true}).click()
const photo=(u,file)=>u.page.screenshot({path:join(evidence,file+'.jpg'),type:'jpeg',quality:88})
const scoreClearance=page=>page.evaluate(()=>{
  const score=document.querySelector('.score-ribbon').getBoundingClientRect()
  const controls=document.querySelector('.broadcast-timeline').getBoundingClientRect()
  return Math.round(controls.top-score.bottom)
})
async function watch(invite){
  const viewer=await context()
  await viewer.page.goto(invite)
  if(!report.invitation){
    await viewer.page.getByRole('button',{name:'Watch table'}).waitFor()
    report.invitation={heading:await viewer.page.locator('h1').innerText(),fields:await viewer.page.getByRole('textbox').count()}
    if(!baseline){assert.equal(report.invitation.fields,0);assert.equal(report.invitation.heading,'Match broadcast')}
  }
  await click(viewer,'Watch table')
  await wait(()=>viewer.bound?.role==='spectator','spectator bound')
  return viewer
}
try{
  server=await startServer({databaseUrl:database.href,port:0,staticRoot:process.env.ROOKIE_BROADCAST_WEB})
  origin='http://127.0.0.1:'+server.port
  browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-webgpu','--disable-background-timer-throttling','--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding']})
  report.browser=browser.version()
  const presentation={venue:'foundry',timber:'honey',cloth:'petrol'}
  const reply=await fetch(origin+'/api/rooms',{method:'POST',headers:{'Content-Type':'application/json',Origin:origin},body:JSON.stringify({sport:'pool',format:'singles',observerPolicy:'delayed',poolCalls:'black',presentation})})
  assert.equal(reply.status,201)
  const access={...await reply.json(),server:origin}
  const link=origin+'/#room='+access.matchId
  const viewer=await watch(link+'&watch='+access.watchToken)
  await wait(()=>viewer.hold,'delay hold')
  await viewer.page.locator('.private-panel').waitFor()
  report.hold={alert:await viewer.page.getByRole('alert').allTextContents(),status:await viewer.page.getByRole('status').allTextContents(),heading:await viewer.page.locator('h1').innerText()}
  if(!baseline){
    const timer=viewer.page.getByRole('timer')
    await timer.waitFor()
    report.hold.remaining=await timer.innerText()
    assert.match(report.hold.remaining,/^0:[0-4][0-9]$/)
  }
  await photo(viewer,'01-hold')
  const host=await context(),guest=await context()
  await host.page.addInitScript(a=>sessionStorage.setItem('rookie-private-room-v1',JSON.stringify({access:a,pending:null})),access)
  await Promise.all([host.page.goto(origin+'/#table='+access.matchId),guest.page.goto(link+'&invite='+access.inviteToken)])
  await Promise.all([click(host,'Resume my seat'),click(guest,'Join table')])
  for(const p of [host,guest])await click(p,'Ready')
  await wait(()=>host.snapshot?.authoritativePhase==='AIMING'&&guest.snapshot?.authoritativePhase==='AIMING','break ready')
  const actor=[host,guest].find(p=>p.bound.seat===host.snapshot.rulesState.active)
  await actor.page.locator('.online-court canvas').waitFor({state:'visible'})
  await actor.page.keyboard.press('Space')
  await wait(()=>actor.ready.length,'independent accepted break')
  await wait(()=>actor.snapshot?.lastShotId===actor.ready[0].id&&!actor.snapshot.currentShotId,'settled break')
  await click(actor,'Match menu')
  await click(actor,'Share last replay')
  const shared=await actor.page.locator('.shared-link').inputValue()
  await click(actor,'Concede rack')
  await click(actor,'Confirm concession')
  await wait(()=>!!actor.snapshot.rulesState.winner,'player result')
  assert.equal(viewer.snapshot?.rulesState.winner??null,null)
  const playerFinish=Date.now()
  await wait(()=>viewer.ready.length,'released break')
  const released=viewer.ready[0]
  report.shot={minimumDelay:viewer.bound.delay,deliveredAfterLiveEndMs:released.at-actor.ready[0].end,durationMs:released.end-released.start}
  assert.ok(released.at>=actor.ready[0].end+viewer.bound.delay*1000-10)
  await viewer.page.locator('.active-network-table canvas').waitFor({state:'visible'})
  await viewer.page.waitForFunction(()=>performance.getEntriesByName('rookie:network-first-motion').length>0)
  report.shot.onAir=await viewer.page.evaluate(()=>{
    const mark=name=>performance.getEntriesByName(name).at(-1)?.detail
    const cue=mark('rookie:sound-scheduled'),frame=mark('rookie:network-first-motion'),segment=mark('rookie:playback-segment')
    return {traceLeadMs:Math.round(segment.traceReadyLeadMs),cueLeadMs:cue?Math.round(cue.enqueueLeadMs):null,
      frameOffsetMs:Math.round(frame.sampleMs),audioAndPictureDeadline:!!cue&&cue.deadlinePerformanceMs===segment.deadlinePerformanceMs}
  })
  if(!baseline&&!timingBaseline){
    assert.ok(report.shot.onAir.traceLeadMs>0&&report.shot.onAir.cueLeadMs>0,'Viewer enqueued the impact before the broadcast break')
    assert.equal(report.shot.onAir.audioAndPictureDeadline,true)
  }
  if(!baseline){
    const countdown=await viewer.page.getByRole('timer').count()
    // The outgoing hold may already have been replaced by the table.
    assert.equal(countdown,0)
    await viewer.page.waitForTimeout(650)
    await click(viewer,'Pause broadcast')
    await viewer.page.getByRole('slider',{name:'Broadcast timeline'}).waitFor()
    await viewer.page.waitForFunction(()=>performance.getEntriesByName('rookie:broadcast-hold').length)
    const frozen=viewer.snapshot
    assert.equal(frozen.currentShotId,released.id)
    assert.equal(frozen.authoritativePhase,'PLAYBACK')
    assert.ok(frozen.watchAt>=released.start&&frozen.watchAt<released.end)
    report.holdDuringShot={offsetMs:frozen.watchAt-released.start,phase:frozen.authoritativePhase}
    report.holdDuringShot.scoreClearancePx=await scoreClearance(viewer.page)
    assert.ok(report.holdDuringShot.scoreClearancePx>=4)
    await photo(viewer,'03-held-stroke')
    const earlier=Math.max(.1,Math.round((released.start+200-frozen.broadcastFrom)/100)/10)
    await viewer.page.getByRole('slider',{name:'Broadcast timeline'}).fill(String(earlier))
    await wait(()=>viewer.snapshot.watchAt!==frozen.watchAt,'seek earlier into break')
    const selectedAt=viewer.snapshot.watchAt
    await viewer.page.getByRole('slider',{name:'Broadcast timeline'}).press('ArrowLeft')
    await wait(()=>viewer.snapshot.watchAt<selectedAt,'keyboard rewind')
    const wanted=viewer.snapshot.watchAt
    const mark=()=>viewer.page.evaluate(()=>performance.getEntriesByName('rookie:broadcast-hold').at(-1)?.detail)
    await viewer.page.waitForFunction(s=>Math.abs(performance.getEntriesByName('rookie:broadcast-hold').at(-1)?.detail.second-s)<.002,(wanted-released.start)/1000)
    report.seek={offsetMs:wanted-released.start,sampledSecond:(await mark()).second,keyboardStepMs:selectedAt-wanted}
    const socket=server.authority.observers.forRoom(access.matchId)
    assert.equal(socket.length,0,'Held observer should not consume future broadcast deliveries')
    const viewerSocket=[...server.authority.observers.sockets.values()].find(ws=>ws.seeking&&ws.actor.id===access.matchId)
    viewerSocket.terminate()
    await wait(()=>viewer.snapshots.some(s=>s.binding===2&&s.watchAt===wanted),'reconnected held observer')
    await viewer.page.getByRole('button',{name:'Play from here'}).waitFor()
    await viewer.page.setViewportSize({width:390,height:844})
    const controls=viewer.page.getByRole('group',{name:'Paused broadcast'})
    const boxes=await controls.locator('button,input').evaluateAll(nodes=>nodes.map(n=>{
      const b=n.getBoundingClientRect();return {left:b.left,right:b.right,width:b.width}
    }))
    assert.ok(boxes.every(b=>b.left>=0&&b.right<=390&&b.width>=44))
    report.seek.portraitScoreClearancePx=await scoreClearance(viewer.page)
    assert.ok(report.seek.portraitScoreClearancePx>=4)
    await photo(viewer,'06-portrait-hold')
    await viewer.page.setViewportSize({width:1120,height:700})
    report.seek.portraitWidths=boxes.map(b=>Math.round(b.width))
    report.seek.reconnected=true
  }
  const grant=await viewer.page.evaluate(()=>JSON.parse(sessionStorage.getItem('rookie-private-room-v1')).access.reconnectToken)
  let winner
  if(!baseline)await new Promise(r=>setTimeout(r,Math.max(0,released.end-Date.now())))
  await wait(async()=>{
    if(baseline)winner=viewer.snapshot?.rulesState.winner
    else{
      const receipt=await fetch(origin+'/api/rooms/'+access.matchId+'/observation',{headers:{Authorization:'Bearer '+grant}})
      assert.equal(receipt.status,200);winner=(await receipt.json()).rulesState?.winner
      if(!winner)await new Promise(r=>setTimeout(r,220))
    }
    return !!winner
  },'released result')
  report.finalDelayMs=Date.now()-playerFinish
  const late=await watch(link+'&watch='+access.watchToken)
  await wait(()=>!!late.snapshot?.rulesState.winner,'late spectator sees released result')
  await late.page.locator('.online-court .recovery').waitFor({state:'hidden'})
  await late.page.locator('.frame-result').waitFor()
  report.late={buttons:await late.page.locator('.online-court button:visible').allTextContents(),hasReplay:await late.page.getByRole('button',{name:/replay.*shot|watch.*replay/i}).count(),camera:await late.page.locator('canvas').first().getAttribute('data-camera')}
  await photo(late,'02-late-result')
  if(!baseline){
    assert.equal(report.late.hasReplay,1)
    assert.equal(late.traceReads,0,'Late viewer should download a complete trace only on request')
    await click(late,'Replay last shot')
    const replay=late.page.getByRole('slider',{name:'Private replay timeline'})
    await replay.waitFor()
    await replay.fill('0.4')
    await late.page.getByRole('button',{name:'Play',exact:true}).waitFor()
    assert.equal(late.traceReads,1)
    await late.page.locator('.score-ribbon').waitFor()
    assert.equal(await late.page.getByRole('button',{name:'Vote for rematch'}).count(),0)
    await photo(late,'04-late-instant-replay')
    await click(late,'Back to match');await late.page.locator('.frame-result').waitFor()
    report.late.verifiedTraceReads=late.traceReads
    const held=await viewer.page.evaluate(()=>performance.getEntriesByName('rookie:broadcast-hold').at(-1)?.detail)
    assert.equal(held.second,report.seek.sampledSecond)
    assert.equal(await viewer.page.locator('.frame-result').count(),0,'Held screen did not disclose the final result')
    await click(viewer,'Play from here')
    const historical=viewer.page.getByRole('slider',{name:'Private replay timeline'})
    await historical.waitFor()
    await viewer.page.waitForFunction(s=>Number(document.querySelector('input[aria-label="Private replay timeline"]')?.value)>s+.12,held.second)
    await click(viewer,'Back to match');await viewer.page.locator('.frame-result').waitFor()
    assert.equal(viewer.snapshot.rulesState.winner,winner)
    assert.equal(viewer.snapshot.watchAt,null)
    report.returnedToReleasedResult=true
  }
  await late.page.goto(shared)
  const film=late.page.getByRole('slider',{name:'Shared replay timeline'})
  await film.waitFor()
  const canvas=late.page.getByLabel('Read-only shot replay')
  report.sharedTable=await canvas.evaluate(el=>({venue:el.dataset.venue,timber:el.dataset.tableTimber,cloth:el.dataset.tableCloth}))
  if(!baseline){
    assert.deepEqual(report.sharedTable,presentation)
    const share=new URLSearchParams(new URL(shared).hash.slice(1))
    const metadata=await fetch(origin+'/api/rooms/'+share.get('room')+'/replays/'+share.get('replay')+'/meta',{headers:{Authorization:'Bearer '+share.get('grant')}})
    assert.equal(metadata.status,200)
    assert.equal(Object.hasOwn(await metadata.json(),'score'),false,'Sharing one stroke must not share the match scoreboard')
  }
  await film.fill('0.4')
  await photo(late,'05-shared-table')
  if(!baseline){
    // Historical authorities serve the verified stroke but have no presentation metadata endpoint.
    await late.page.route('**/replays/*/meta',route=>route.fulfill({status:404,body:''}))
    await late.page.reload()
    await film.waitFor()
    await film.fill('0.25')
    assert.equal(Number(await film.inputValue()),.25)
    report.legacyReplayWithoutMetadata=true
  }
  assert.deepEqual(report.errors,[])
  if(!baseline)assert.equal(report.hold.alert.length,0,'Authorized wait must be presented as part of the broadcast')
}finally{
  await writeFile(join(evidence,'broadcast.json'),JSON.stringify(report,null,2))
  await Promise.allSettled(viewers.map(v=>v.ctx.close()))
  await browser?.close();await server?.close()
  await admin.query('DROP DATABASE '+name+' WITH (FORCE)');await admin.end()
}
console.log(JSON.stringify(report))
