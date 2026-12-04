import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {startServer} from '../../apps/server/main.mjs';
import {TABLES,powerToSpeed} from '../../packages/domain/index.ts';
import {loadBilliards} from '../../packages/physics/solve.ts';
import {canPlace} from '../../packages/rules/geometry.ts';
import {poolTargets} from '../../packages/rules/index.ts';
import {enterRookie,openPrivateSetup,setOnlinePower} from './entry.mjs';

let url=process.env.ROOKIE_URL??'http://127.0.0.1:4175',service=process.env.ROOKIE_MATCH_SERVICE??'http://127.0.0.1:4191';
const output=process.env.ROOKIE_ONLINE_EVIDENCE;
if(!output)throw Error('Set ROOKIE_ONLINE_EVIDENCE to an evidence directory');
await mkdir(output,{recursive:true});
const engine=await loadBilliards(Uint8Array.from(await readFile(new URL('../../packages/physics/rookie-billiards.wasm',import.meta.url))).buffer);
const browserServer=await chromium.launchServer({
  channel:'chrome', host:'127.0.0.1', headless:true,
  args:['--disable-background-timer-throttling','--disable-renderer-backgrounding'],
});
if(process.platform==='darwin'){
  // The detached macOS crash reporter can retain stderr after the browser itself has exited.
  // Playwright finishes deleting the temporary profile when the child's pipes close.
  const chrome=browserServer.process();
  chrome.once('exit',()=>chrome.stderr?.destroy());
}
let browser,localServer,databaseAdmin,ownedDatabase;
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label,timeout=30000){const start=Date.now();while(Date.now()-start<timeout){if(fn())return;await pause(60);}throw Error('Timed out '+label);}
const logs=[],errors=[];
let observedRelease=null;
async function person(){
  const context=await browser.newContext({viewport:{width:1280,height:800},deviceScaleFactor:1,reducedMotion:'reduce'});
  await context.addInitScript(()=>{const start=AudioBufferSourceNode.prototype.start;window.testSounds=[];AudioBufferSourceNode.prototype.start=function(when,...rest){window.testSounds.push(Date.now()+1000*((when??this.context.currentTime)-this.context.currentTime));return start.call(this,when,...rest);};});
  const page=await context.newPage(),user={page,context,snapshot:null,seat:null,readyShots:[],receivedTrace:[],errors:[],history:[],waited:false};
  page.on('pageerror',e=>errors.push(String(e)));
  page.on('websocket',ws=>ws.on('framereceived',({payload})=>{try{const m=JSON.parse(payload);
    if(m.type==='snapshot'){user.snapshot=m;user.history.push({at:Date.now(),revision:m.revision,shot:m.currentShotId,settled:m.lastShotId});}
    if(m.type==='session.bound'){user.seat=m.seat;user.role=m.role;}if(m.type==='observer.wait')user.waited=true;
    if(m.type==='shot.ready'){
      user.readyShots.push({id:m.shotId,start:m.playbackStartAt,end:m.settleNotBefore,at:Date.now()});
      if(m.traceGzip){if(m.observer||user.role==='spectator')errors.push('Observer received a player trace attachment');user.receivedTrace.push(m.shotId);}
    }
    if(m.type==='command.rejected')user.errors.push(m.code);
  }catch{}}));
  page.on('response',r=>{if(r.url().includes('/replays/')&&r.status()===200)user.receivedTrace.push(r.url().slice(r.url().lastIndexOf('/')+1));});
  return user;
}
const activate=(p,name)=>p.getByRole('button',{name,exact:true}).click();
async function showControls(page){
  const controls=page.getByRole('button',{name:'Score and table controls',exact:true})
  await controls.waitFor()
  if(await controls.getAttribute('aria-pressed')==='false')await controls.click()
}
async function aimOverhead(user){
  assert.equal(user.seat,user.snapshot.rulesState.active);
  const camera=user.page.locator('.table-tools .camera-cycle');
  for(let i=0;i<4&&await camera.getAttribute('aria-label')!=='Camera: Overhead';i++)await camera.click();
  await user.page.locator('.online-court canvas[data-camera="overhead"]:not([data-travelling])').waitFor();
}
async function privateEntry(user){
  await user.page.goto(url);
  const stamp=await user.page.evaluate(()=>document.querySelector('meta[name="rookie-build"]')?.content);
  const release=stamp??process.env.ROOKIE_BUILD_KIND??'development';
  if(observedRelease!==null)assert.equal(release,observedRelease);
  observedRelease=release;
  await openPrivateSetup(user.page);
}
async function openRoom(host,guest,sport){
  await privateEntry(host);
  if(sport==='snooker')await activate(host.page,'Snooker');
  else {await host.page.getByText('Pool rules',{exact:true}).click();await host.page.getByLabel('Tournament calls on every shot').check();}
  await activate(host.page,'Match service');
  await host.page.getByLabel('Service address').fill(service);
  await activate(host.page,'Create table');
  await host.page.locator('summary[aria-label="Show player invitation"]').click();
  const field=host.page.locator('.invite-link');await field.waitFor();const invite=await field.inputValue();
  await privateEntry(guest);await activate(guest.page,'Join with an invitation');await guest.page.getByPlaceholder('Paste an invitation').fill(invite);
  await activate(guest.page,'Join table');await until(()=>guest.snapshot?.seats.length===2&&guest.seat,'guest joined');
  if(process.env.ROOKIE_READY_RACE==='1'){
    await Promise.all([activate(host.page,'Ready'),activate(guest.page,'Ready')]);
  }else{
    await activate(host.page,'Ready');
    await until(()=>guest.snapshot?.seats.some(s=>s.seat===host.seat&&s.ready),'first ready acknowledged');
    await activate(guest.page,'Ready');
  }
  try{await until(()=>host.snapshot?.authoritativePhase==='AIMING'&&guest.snapshot?.authoritativePhase==='AIMING','both accepted',13000);}
  catch(e){console.log('ready diagnostics',JSON.stringify([host,guest].map(u=>({seat:u.seat,revision:u.snapshot?.revision,phase:u.snapshot?.authoritativePhase,seats:u.snapshot?.seats,errors:u.errors}))));throw e;}
  await Promise.all([host,guest].map(async p=>{
    const recovery=p.page.locator('.online-court .recovery')
    try{await recovery.waitFor({state:'hidden',timeout:45000})}
    catch(e){throw Error('Online court did not open: '+await recovery.innerText()+' · '+errors.join(', '),{cause:e})}
    await showControls(p.page);
  }));
}
const tablePoint=(s,point)=>{const t=TABLES[s.sport],half=Math.max(t.width/2+.18,(t.length/2+.18)/(1280/800))*1.065,k=800/(2*half);
  return {px:Math.round(640+(point.y+.00001)*k),py:Math.round(400+point.x*k),k};};
function cursor(s,angle){
  const cue=s.balls.find(b=>!b.id),dx=-Math.sin(angle),dy=Math.cos(angle),t=TABLES[s.sport];
  for(const distance of [.72,.54,.36,.24,.16]){
    const x=cue.x+dx*distance,y=cue.y+dy*distance;
    if(Math.abs(x)>t.width*.49||Math.abs(y)>t.length*.49)continue;
    const {px,py,k}=tablePoint(s,{x,y});
    return {px,py,angle:Math.atan2(cue.x-(py-400)/k,(px-640)/k-.00001-cue.y)};
  }
  return null;
}
async function searchShot(s,breakShot){
  const t=TABLES[s.sport],cue=s.balls.find(b=>!b.id),objects=s.balls.filter(b=>b.id&&!b.pocketed);
  const nearest=[...objects].filter(b=>s.sport==='pool'||b.id<=15).sort((a,b)=>Math.hypot(a.x-cue.x,a.y-cue.y)-Math.hypot(b.x-cue.x,b.y-cue.y))[0];
  const qs=[];
  if(breakShot){
    const ideal=Math.atan2(cue.x-nearest.x,nearest.y-cue.y);
    for(const offset of [0,.004,-.004,.012,-.012,.022,-.022,.033,-.033,.045,-.045])for(const power of [92,100,81,74])qs.push({angle:ideal+offset,power});
  }else{
    const legal=poolTargets(s.rulesState);
    for(const b of objects.filter(b=>legal.includes(b.id)))for(const p of t.pockets){
      const dist=Math.hypot(p.x-b.x,p.y-b.y),gx=b.x-2*t.radius*(p.x-b.x)/dist,gy=b.y-2*t.radius*(p.y-b.y)/dist;
      const ideal=Math.atan2(cue.x-gx,gy-cue.y);
      for(const offset of [0,.002,-.002])for(const power of [54,72,86])qs.push({angle:ideal+offset,power,target:b.id,pocket:p.id});
    }
  }
  let first=null;
  for(const q of qs){
    const pos=cursor(s,q.angle);if(!pos)continue;
    const shot={aimRadians:pos.angle,cueSpeedMps:powerToSpeed(q.power),tipTop:0,tipSide:0};
    const trace=await engine({sport:s.sport,balls:s.balls,shot}),pots=trace.events.filter(e=>e.type==='pocket');
    const result={...q,...pos,pots:pots.map(p=>p.ball)};
    if(!first)first=result;
    if(!pots.some(e=>e.ball===0||e.ball===8)&&pots.some(e=>breakShot?e.ball>0:e.ball===q.target&&e.pocket===q.pocket))return result;
  }
  return breakShot?first:null;
}
async function fire(actor,other,plan){
  assert(plan);
  const s=actor.snapshot;
  await aimOverhead(actor);
  const beforeAudio=await Promise.all([actor,other].map(p=>p.page.evaluate(()=>{performance.clearMarks('rookie:sound-scheduled');performance.clearMarks('rookie:network-first-motion');return window.testSounds.length;})));
  if(plan.target){
    const revision=s.revision;
    await activate(actor.page,'Call shot');
    await actor.page.locator('[data-target="ball-'+plan.target+'"]').click();
    assert.equal(await actor.page.locator('.mouth-target').count(),6);
    assert.equal(await other.page.locator('.mouth-target').count(),0);
    await actor.page.locator('[data-target="'+plan.pocket+'"]').click();
    assert.equal(actor.snapshot.revision,revision);
    await actor.page.waitForTimeout(300);
  }
  if(plan.safety)await activate(actor.page,'Safety');
  await setOnlinePower(actor.page,plan.power);
  await actor.page.mouse.click(plan.px,plan.py);
  await activate(actor.page,'Shoot online');
  try{
    await until(()=>actor.readyShots.some(r=>r.id!==s.lastShotId)&&actor.snapshot.revision>s.revision,'authoritative shot prepared',14000);
  }catch(error){
    console.log('Prepare diagnostics',JSON.stringify({seat:actor.seat,phase:actor.snapshot?.authoritativePhase,revision:actor.snapshot?.revision,initialRevision:s.revision,
      readyCount:actor.readyShots.length,commandErrors:actor.errors,allowedActions:actor.snapshot?.allowedActions,
      status:await actor.page.locator('.online-turn').innerText().catch(()=>''),pageErrors:errors}));
    throw error;
  }
  try{
    await until(()=>actor.snapshot.lastShotId&&actor.snapshot.lastShotId!==s.lastShotId&&
      ['AIMING','DECISION','FINISHED'].includes(actor.snapshot.authoritativePhase)&&other.snapshot.lastShotId===actor.snapshot.lastShotId,'both settlements',30000);
  }catch(error){
    console.log('Settlement diagnostic',JSON.stringify([actor,other].map(u=>({seat:u.seat,revision:u.snapshot?.revision,
      phase:u.snapshot?.authoritativePhase,ready:u.readyShots.length,rejections:u.errors,history:u.history.slice(-6).map(h=>h.revision)}))));
    throw error;
  }
  assert.deepEqual(actor.snapshot.balls,other.snapshot.balls);assert.deepEqual(actor.snapshot.rulesState,other.snapshot.rulesState);
  const id=actor.snapshot.lastShotId;
  assert(actor.readyShots.some(r=>r.id===id)&&other.readyShots.some(r=>r.id===id));
  const potIds=actor.snapshot.balls.filter(b=>b.pocketed&&!s.balls.find(x=>x.id===b.id)?.pocketed).map(b=>b.id);
  const sync=await Promise.all([actor,other].map(async(p,i)=>{
    const start=p.readyShots.find(r=>r.id===id).start,sound=await p.page.evaluate(index=>window.testSounds.slice(index),beforeAudio[i]);
    const error=sound.length?Math.round(sound[0]-start):null;
    const marks=await p.page.evaluate(()=>{
      const cue=performance.getEntriesByName('rookie:sound-scheduled').at(-1),motion=performance.getEntriesByName('rookie:network-first-motion').at(-1);
      const cueAt=cue?performance.timeOrigin+cue.startTime+(cue.detail.audioTime-cue.detail.contextTime)*1000:null;
      return {cueAt,motion:motion?.detail?.wallMs??(motion?Date.now()+motion.startTime-performance.now():null)};});
    return {seat:p.seat,scheduledSources:sound.length,firstSourceFromStartMs:error,
      cueFromStartMs:marks.cueAt===null?null:Math.round(marks.cueAt-start),firstMotionFromStartMs:marks.motion===null?null:Math.round(marks.motion-start),
      envelopeLeadMs:start-p.readyShots.find(r=>r.id===id).at};
  }));
  for(const t of sync){
    assert(t.cueFromStartMs!==null&&Math.abs(t.cueFromStartMs)<100,'cue scheduled near authoritative start for '+t.seat);
    assert(t.firstMotionFromStartMs!==null,'actual trace presented for '+t.seat);
  }
  if(potIds.some(i=>i>0))await actor.page.screenshot({path:join(output,s.sport+'-network-pot.jpg'),type:'jpeg',quality:85});
  logs.push({sport:s.sport,actor:actor.seat,revision:actor.snapshot.revision,
    ...(plan.target?{onTableCall:{ball:plan.target,pocket:plan.pocket,visibleOnlyToActor:true}}:{}),
    audio:sync,ballStateHash:createHash('sha256').update(JSON.stringify(actor.snapshot.balls)).digest('hex'),newPots:potIds});
  console.log('settled',s.sport,actor.seat,'revision',actor.snapshot.revision,'potted',potIds,'timing',sync);
  return potIds;
}
async function resume(user){
  const id=user.snapshot.matchId,seat=user.seat,revision=user.snapshot.revision;user.snapshot=null;
  await user.page.reload();await user.page.getByRole('heading',{name:'Return to your table'}).waitFor();await activate(user.page,'Resume my seat');
  await until(()=>user.snapshot?.matchId===id&&user.snapshot.revision>=revision&&user.seat===seat,'resumed seat');
  await user.page.locator('.online-court .recovery').waitFor({state:'hidden',timeout:45000});
  await showControls(user.page);
  logs.push({recoveredSeat:seat,revision:user.snapshot.revision});
}
async function choosePending(user){
  const m=user.snapshot.rulesState;
  if(m.pending.length){await user.page.locator('.online-choices button').first().click();await until(()=>user.snapshot.authoritativePhase==='AIMING','resolved decision');}
}
async function placeForPot(actor){
  const s=actor.snapshot,m=s.rulesState,t=TABLES.pool;
  if(!m.inHand)return false;
  for(const b of s.balls.filter(b=>poolTargets(m).includes(b.id)&&!b.pocketed))for(const p of t.pockets){
    const d=Math.hypot(b.x-p.x,b.y-p.y),distance=.19;
    const point={x:b.x+distance*(b.x-p.x)/d,y:b.y+distance*(b.y-p.y)/d};
    if(!canPlace('pool',s.balls,point,m.inHand))continue;
    const projected={...s,balls:s.balls.map(v=>v.id===0?{...v,...point,pocketed:false}:v)};
    if(!await searchShot(projected,false))continue;
    await activate(actor.page,'Place white');await actor.page.waitForTimeout(300);
    const {px,py}=tablePoint(s,point);await actor.page.mouse.click(px,py);
    await until(()=>actor.snapshot.revision>s.revision,'legal ball placement');return true;
  }return false;
}
async function joinInvite(user,invite,requestedSeat){
  await privateEntry(user);await activate(user.page,'Join with an invitation');
  await user.page.getByPlaceholder('Paste an invitation').fill(invite);
  if(requestedSeat)await user.page.getByRole('group',{name:'Team and seat'}).getByRole('button',{name:new RegExp('^'+requestedSeat)}).click();
  await activate(user.page,requestedSeat?'Join table':'Watch table');
  await until(()=>requestedSeat?user.seat===requestedSeat:user.role==='spectator','requested role');
}
async function doubles(){
  for(const sport of (process.env.ROOKIE_NETWORK_SPORTS??'pool,snooker').split(',')){
    const policy=sport==='pool'?'live':'delayed';
    const seats=await Promise.all(Array.from({length:4},person)),watch=await person(),host=seats[0];
    try{
      console.log('creating doubles',sport,policy);
      await privateEntry(host);
      if(sport==='snooker')await activate(host.page,'Snooker');
      else {await host.page.getByText('Pool rules',{exact:true}).click();await host.page.getByLabel('Tournament calls on every shot').check();}
      await activate(host.page,'Doubles');await activate(host.page,policy==='live'?'Private live':'Delayed broadcast');
      await activate(host.page,'Match service');await host.page.getByLabel('Service address').fill(service);
      await activate(host.page,'Create table');await host.page.locator('summary[aria-label="Show player invitation"]').click();
      await host.page.locator('summary[aria-label="Show spectator invitation"]').click();await host.page.locator('.watch-link').waitFor();
      const playerInvite=await host.page.locator('.invite-link').inputValue(),observerInvite=await host.page.locator('.watch-link').inputValue();
      await host.page.locator('summary[aria-label="Show player invitation"]').click();
      await host.page.locator('summary[aria-label="Show spectator invitation"]').click();
      await watch.page.goto(url)
      await enterRookie(watch.page)
      await activate(watch.page,'Settings')
      await watch.page.getByRole('tab',{name:'Visual',exact:true}).click()
      const indicator=watch.page.getByRole('button',{name:'HUD layout, Striker indicator'})
      for(let i=0;i<3&&!await indicator.isVisible();i++)await activate(watch.page,'Next HUD layout')
      await indicator.waitFor()
      await activate(watch.page,'Close dialog')
      await Promise.all([joinInvite(seats[1],playerInvite,'B1'),joinInvite(seats[2],playerInvite,'A2'),joinInvite(seats[3],playerInvite,'B2'),joinInvite(watch,observerInvite)]);
      await until(()=>seats.every(u=>u.snapshot?.seats.every(s=>s.joined&&s.connected)),'all four joined');
      if(policy==='delayed')await until(()=>watch.waited,'server withholding unreleased broadcast');
      await Promise.all(seats.slice(0,3).map(u=>activate(u.page,'Ready')));
      await until(()=>host.snapshot.seats.filter(s=>s.ready).length===3,'three ready participants');
      assert.equal(host.snapshot.authoritativePhase,'LOBBY');
      assert.equal(await host.page.locator('.team-sheet').count(),2);
      assert.equal(await host.page.locator('.lineup-seat').count(),4);
      await host.page.getByText('3 of 4 ready',{exact:true}).waitFor();
      await host.page.screenshot({path:join(output,sport+'-ready.jpg'),quality:86,mask:[host.page.locator('.invite-link:visible,.watch-link:visible')],maskColor:'#1e3439'});
      await activate(seats[3].page,'Ready');
      await until(()=>seats.every(u=>u.snapshot?.authoritativePhase==='AIMING'),'all four simultaneous Ready');
      await Promise.all(seats.map(async u=>{
        await u.page.locator('.online-court .recovery').waitFor({state:'hidden',timeout:45000});
        await showControls(u.page);
      }));
      if(policy==='live')await watch.page.locator('.online-court .recovery').waitFor({state:'hidden',timeout:45000});
      assert.match(await host.page.locator('.rotation-line').innerText(),sport==='pool'?/Next team stroke/:/Next team visit/);
      const used=new Set(),timing=[];
      for(let i=0;i<8&&used.size<4;i++){
        const active=seats.find(u=>u.seat===host.snapshot.rulesState.active);await choosePending(active);
        const m=active.snapshot.rulesState;
        let plan;
        if(m.isBreak)plan=await searchShot(active.snapshot,true);
        else{
          if(sport==='snooker'&&m.ballOn==='colour'){await activate(active.page,'Nominate colour');await activate(active.page,'Black');}
          const cue=active.snapshot.balls.find(b=>!b.id),angle=Math.atan2(cue.x,-cue.y)+.45;
          plan={...cursor(active.snapshot,angle)??cursor(active.snapshot,0),power:15,safety:sport==='pool'};
        }
        const peer=seats.find(p=>p!==active);
        await fire(active,peer,plan);
        const id=active.snapshot.lastShotId,server=active.readyShots.find(v=>v.id===id);
        await until(()=>seats.every(p=>p.snapshot.lastShotId===id),'all four settled');
        for(const p of seats)assert.deepEqual(p.snapshot.balls,active.snapshot.balls);
        used.add(active.seat);timing.push({id,server,actor:active.seat});
        if(policy==='delayed')assert(!watch.history.some(h=>h.shot===id||h.settled===id),'no immediate shot ID or settlement on delayed connection');
      }
      assert.equal(used.size,4,'each doubles seat shoots');
      const last=timing.at(-1).id;
      await until(()=>watch.snapshot?.lastShotId===last,'spectator settlement on their feed',85000);
      assert.deepEqual(watch.snapshot.balls,host.snapshot.balls);assert.deepEqual(watch.snapshot.allowedActions,[]);
      assert.equal(await watch.page.locator('html').getAttribute('data-hud-layout'),'instruments')
      const spectatorScore=await watch.page.locator('.score-ribbon[data-observer]').boundingBox()
      assert(spectatorScore&&spectatorScore.width>180&&spectatorScore.height>16)
      assert.equal(await watch.page.locator('.striker-marker').count(),0)
      assert.equal(await watch.page.getByRole('button',{name:'Shoot online'}).count(),0);
      await showControls(watch.page);
      await watch.page.getByText(policy==='delayed'?'45s minimum delay':'Live observer',{exact:true}).waitFor();
      const observerRevision=watch.snapshot.revision;
      await activate(watch.page,'Replay last shot');
      await watch.page.getByRole('slider',{name:'Private replay timeline'}).fill('0.30');
      await activate(watch.page,'Replay speed');
      assert.match(await watch.page.getByRole('button',{name:'Replay speed'}).innerText(),/0.5/);
      await activate(watch.page,'Back to match');
      assert.equal(watch.snapshot.revision,observerRevision);
      await watch.page.waitForTimeout(150);
      const releases=timing.map(({id,server,actor})=>{
        const obs=watch.readyShots.find(r=>r.id===id);assert(obs,'watcher received scheduled trace');
        if(policy==='delayed'){assert(obs.start>=server.end+45000,'full trace withheld by duration and horizon');assert(obs.at>=server.end+45000-5,'no early ready message');}
        else assert.equal(obs.start,server.start);
        return {actor,observerReadyAfterPlayerStartMs:obs.at-server.start,observerStartAfterPlayerEndMs:obs.start-server.end};
      });
      await watch.page.screenshot({path:join(output,sport+'-'+policy+'-observer.jpg'),type:'jpeg',quality:85});
      // Both partners must confirm the concession, then all four must agree on a rematch.
      const reporters=seats.filter(u=>u.seat[0]==='A');
      for(const [n,u] of reporters.entries()){
        await activate(u.page,'Match menu');await activate(u.page,sport==='pool'?'Concede rack':'Concede frame');await activate(u.page,'Confirm concession');
        if(n===0){await until(()=>u.snapshot.seats.some(s=>s.seat===u.seat&&s.concede),'first partner confirmed');assert.notEqual(u.snapshot.authoritativePhase,'FINISHED');}
      }
      await until(()=>seats.every(p=>p.snapshot.authoritativePhase==='FINISHED'),'team concession');
      const frame=host.snapshot.rulesState.frame;
      await host.page.locator('.frame-result').getByText('Team B wins').waitFor();
      await host.page.getByText((sport==='pool'?'Rack':'Frame')+' conceded',{exact:true}).waitFor();
      await host.page.screenshot({path:join(output,sport+'-result.jpg'),quality:87});
      await Promise.all(seats.slice(0,3).map(p=>activate(p.page,'Vote for rematch')));
      await host.page.getByRole('button',{name:'Rematch votes 3/4'}).waitFor();
      assert.equal(host.snapshot.authoritativePhase,'FINISHED');
      await activate(seats[3].page,'Vote for rematch');
      await until(()=>seats.every(p=>p.snapshot.rulesState.frame===frame+1),'all four simultaneous rematch votes');
      logs.push({sport,format:'doubles',choiceOfSeat:seats.map(p=>p.seat),shooters:[...used],allSettledBallsMatched:true,observer:policy,observerHasNoStrokeControls:true,observerReviewedLastShot:true,releases,
        concededByBothPartners:true,unanimousRematch:true});
      for(const u of [...seats,watch]){assert.deepEqual(u.errors,[]);assert(u.receivedTrace.length>0);}
    }finally{await Promise.all([...seats,watch].map(p=>p.context.close()));}
  }
}
async function sharedReplay(actor){
  const revision=actor.snapshot.revision,sport=actor.snapshot.sport;
  await activate(actor.page,'Match menu');await activate(actor.page,'Share last replay');
  const field=actor.page.locator('.shared-link');await field.waitFor();const href=await field.inputValue();
  const reader=await person();
  try{
    await reader.page.goto(href);const timeline=reader.page.getByRole('slider',{name:'Shared replay timeline'});
    await timeline.waitFor({timeout:45000});
    await activate(reader.page,'Play replay');
    await reader.page.waitForFunction(()=>Number(document.querySelector('input[aria-label="Shared replay timeline"]').value)>.1);
    await activate(reader.page,'Pause replay');await timeline.fill('0.25');
    assert.equal(Number(await timeline.inputValue()),.25);
    await activate(reader.page,'Replay camera: broadcast');await reader.page.getByRole('button',{name:'Replay camera: overhead'}).waitFor();
    assert.equal(await reader.page.getByRole('button',{name:'Shoot online'}).count(),0);
    assert.equal(await reader.page.getByRole('button',{name:'Match menu'}).count(),0);
    assert.equal(reader.snapshot,null);
    await reader.page.screenshot({path:join(output,sport+'-shared-replay.jpg'),type:'jpeg',quality:84});
    await reader.page.setViewportSize({width:390,height:844});
    const speed=reader.page.getByRole('button',{name:'Replay speed',exact:true});
    await speed.click();
    assert.equal(await speed.innerText(),'0.5×');
    await timeline.fill('0');
    await activate(reader.page,'Play replay');
    const rate=await timeline.evaluate(async slider=>{
      const began=performance.now(),from=Number(slider.value);
      await new Promise(resolve=>setTimeout(resolve,500));
      return (Number(slider.value)-from)*1000/(performance.now()-began);
    });
    assert(rate>.40&&rate<.60,'Unexpected half-speed replay advance '+rate);
    await activate(reader.page,'Pause replay');
    await activate(reader.page,'Leave replay');await reader.page.locator('[data-cue-command="play"]').waitFor();
    assert.equal(actor.snapshot.revision,revision);
    logs.push({sport,sharedReplayOpenedFreshContext:true,played:true,scrubSeconds:.25,camera:'overhead',measuredHalfSpeed:rate,leftFromPortrait:true,leftToClubhouse:true,seatAccess:false,authoritativeRevisionUnchanged:true});
  }finally{await reader.context.close();}
  await activate(actor.page,'Return to play');
}
async function singles(){
  for(const sport of (process.env.ROOKIE_NETWORK_SPORTS??'pool,snooker').split(',')){
    const pair=await Promise.all([person(),person()]);console.log('creating private match',sport);await openRoom(pair[0],pair[1],sport);console.log('both courts ready',sport);
    const current=()=>pair.find(p=>p.seat===pair[0].snapshot.rulesState.active),opponent=p=>pair.find(x=>x!==p);
    let a=current(),b=opponent(a);
    const breakShot=await searchShot(a.snapshot,true);
    const potIds=await fire(a,b,breakShot);
    logs.push({sport,openingListenerHadNoCourtGesture:true});
    await a.page.screenshot({path:join(output,sport+'-network-settled.jpg'),type:'jpeg',quality:85});
    await activate(b.page,'Replay last shot');const beforeReview=b.snapshot.revision;
    await b.page.getByRole('slider',{name:'Private replay timeline'}).fill('0.28');
    await activate(b.page,'Back to match');assert.equal(b.snapshot.revision,beforeReview);
    logs.push({sport,replayScrubbedWithoutCommand:true});
    await resume(b);
    await until(()=>a.snapshot.seats.every(s=>s.connected),'peer reconnect acknowledged');
    const used=new Set([a.seat]);let potted=potIds.some(id=>id>0);
    for(let turn=0;turn<5&&(!used.has(b.seat)||(sport==='pool'&&!potted));turn++){
      const actor=current(),other=opponent(actor);await choosePending(actor);
      let plan=sport==='pool'?await searchShot(actor.snapshot,false):null;
      if(!plan&&!potted&&sport==='pool'&&await placeForPot(actor))plan=await searchShot(actor.snapshot,false);
      if(!plan||(!used.has(b.seat)&&actor.seat===a.seat&&potted)){
        const cue=actor.snapshot.balls.find(x=>!x.id);
        const angle=Math.atan2(cue.x,-cue.y)+.45;
        const pos=cursor(actor.snapshot,angle)??cursor(actor.snapshot,0);
        plan={...pos,power:15,safety:sport==='pool'&&!actor.snapshot.rulesState.isBreak};
      }
      const ids=await fire(actor,other,plan);potted||=ids.some(id=>id>0);used.add(actor.seat);
    }
    assert.equal(used.size,2,'Both seats must commit through the live controls');
    if(sport==='pool')assert(potted,'Pool must show an actual authoritative object-ball pot');
    await sharedReplay(a);
    const frame=pair[0].snapshot.rulesState.frame;
    await activate(pair[0].page,'Match menu');await activate(pair[0].page,sport==='pool'?'Concede rack':'Concede frame');await activate(pair[0].page,'Confirm concession');
    await until(()=>pair.every(p=>p.snapshot.authoritativePhase==='FINISHED'),'frame conceded through match menu');
    assert.equal(pair[0].snapshot.rulesState.winner,pair[1].snapshot.rulesState.winner);assert(pair[0].snapshot.rulesState.winner);
    await activate(pair[0].page,'Vote for rematch');await until(()=>pair[1].snapshot.seats.some(s=>s.seat===pair[0].seat&&s.rematch),'first rematch vote');
    assert.equal(pair[1].snapshot.authoritativePhase,'FINISHED');
    await activate(pair[1].page,'Vote for rematch');await until(()=>pair.every(p=>p.snapshot.rulesState.frame===frame+1),'unanimous new frame');
    logs.push({sport,finishedByConfirmedConcession:true,newFrameAfterBothVotes:frame+1});
    for(const p of pair){assert.deepEqual(p.errors,[]);assert(p.receivedTrace.length>0);await p.context.close();}
  }
}
try{
  if(process.argv.includes('--local')){
    const database=new URL(process.env.ROOKIE_TEST_ADMIN_URL??'postgresql://127.0.0.1/postgres');
    assert(['127.0.0.1','localhost','[::1]'].includes(database.hostname),'Use a local test cluster.');
    const {Client}=createRequire(new URL('../../apps/server/package.json',import.meta.url))('pg');
    databaseAdmin=new Client({connectionString:database.href});
    await databaseAdmin.connect();
    const name='rookie_browser_match_'+randomUUID().replaceAll('-','');
    await databaseAdmin.query('CREATE DATABASE '+name);
    ownedDatabase=name;
    database.pathname='/'+name;
    localServer=await startServer({databaseUrl:database.href,port:0});
    url=service='http://127.0.0.1:'+localServer.port;
  }
  browser=await chromium.connect(browserServer.wsEndpoint());
  if(process.env.ROOKIE_TEAM_ROOMS==='1')await doubles();else await singles();
  assert.deepEqual(errors,[]);
  await writeFile(join(output,process.env.ROOKIE_TEAM_ROOMS==='1'?'doubles-browser.json':'online-browser.json'),JSON.stringify({executedAt:new Date().toISOString(),build:observedRelease,browser:await browser.version(),contexts:'Independent storage, WebSocket connections, tokens and audio contexts',shots:logs,errors},null,2));
}finally{
  await browserServer.close();
  await localServer?.close();
  if(ownedDatabase)await databaseAdmin.query('DROP DATABASE '+ownedDatabase+' WITH (FORCE)');
  await databaseAdmin?.end();
}
