import test from 'node:test'
import assert from 'node:assert/strict'
import {fork} from 'node:child_process'
import {once} from 'node:events'
import {randomUUID,createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {writeFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {cpus,release} from 'node:os'
import {performance,monitorEventLoopDelay} from 'node:perf_hooks'
import {canPlace} from '../packages/rules/geometry.ts'
import {TABLES} from '../packages/domain/index.ts'
import {startServer} from '../apps/server/main.mjs'
import {client,command,result,headers,origin,wait} from '../apps/server/tests/clients.mjs'
const waves=Number(process.env.ROOKIE_CAPACITY_WAVES??1)
assert(Number.isInteger(waves)&&waves>=1&&waves<=50)
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
if(process.argv[2]==='--authority'){
  const server=await startServer({port:0,databaseUrl:process.env.ROOKIE_CAPACITY_DATABASE,origins:[origin]})
  const delay=monitorEventLoopDelay({resolution:5});let start,cpu,base,peak,timer
  process.on('message',async kind=>{
    if(kind==='measure'){start=performance.now();cpu=process.cpuUsage();base=peak=process.memoryUsage.rss()
      timer=setInterval(()=>{peak=Math.max(peak,process.memoryUsage.rss())},20);delay.enable();process.send({ready:true})}
    if(kind==='metrics'){clearInterval(timer);delay.disable();const usage=process.cpuUsage(cpu)
      process.send({durationMs:Math.round(performance.now()-start),authorityUserCpuMs:Math.round(usage.user/1000),authoritySystemCpuMs:Math.round(usage.system/1000),rssStartMiB:base/1048576,rssPeakSampleMiB:peak/1048576,eventLoopP95ms:delay.percentile(95)/1e6,eventLoopP99ms:delay.percentile(99)/1e6,workers:server.authority.workers.slots.length})}
    if(kind==='stop'){clearInterval(timer);await server.close();process.disconnect()}
  })
  process.send({port:server.port})
}else test('ACC-061 local capacity preflight uses seven simultaneously active rooms, bounded workers and actual observer downloads',{timeout:65000+waves*12000},async()=>{
  const adminUrl=new URL(process.env.ROOKIE_TEST_ADMIN_URL??'postgresql://127.0.0.1/postgres')
  assert.ok(['localhost','127.0.0.1','[::1]'].includes(adminUrl.hostname))
  const {Client}=createRequire(new URL('../apps/server/package.json',import.meta.url))('pg')
  const admin=new Client({connectionString:adminUrl.href});await admin.connect()
  const dbName='rookie_capacity_qa_'+randomUUID().replaceAll('-',''),db=new URL(adminUrl);db.pathname='/'+dbName
  await admin.query('CREATE DATABASE '+dbName)
  const service=fork(fileURLToPath(import.meta.url),['--authority'],{env:{...process.env,ROOKIE_CAPACITY_DATABASE:db.href},execArgv:[],stdio:['ignore','inherit','inherit','ipc']})
  const clients=[];let exit,wsBytes=0
  const reply=async msg=>{const p=once(service,'message');service.send(msg);return (await p)[0]}
  try{
    const [{port}]=await once(service,'message')
    async function bind(auth){const c=await client(port,auth);assert.ok(!c.rejected,c.rejected);clients.push(c);return c}
    async function setup(i){
      const post=(path,body)=>headers(port,'POST',path,body)
      const host=await(await post('/api/rooms',{sport:i%2?'snooker':'pool',observerPolicy:'live'})).json()
      const path='/api/rooms/'+host.matchId,guest=await(await post(path+'/join',{inviteToken:host.inviteToken})).json()
      const a=await bind(host),b=await bind(guest),watchers=[]
      for(let j=0;j<(i===0?20:2);j++){const res=await post(path+'/watch',{watchToken:host.watchToken});assert.equal(res.status,200);watchers.push(await bind(await res.json()))}
      if(i===0){const res=await post(path+'/watch',{watchToken:host.watchToken});assert.equal(res.ok,false);assert.equal((await res.json()).code,'OBSERVER_CAPACITY')}
      const seats=[a,b],base=await a.until(e=>e.type==='snapshot'&&e.seats.every(s=>s.connected))
      await Promise.all(seats.map(c=>result(c,command(c,'room.ready',{},base))))
      const initial=await a.until(e=>e.type==='snapshot'&&e.authoritativePhase==='AIMING')
      const striker=initial.rulesState.active==='A1'?a:b;await striker.until(e=>e.type==='snapshot'&&e.authoritativePhase==='AIMING')
      return {seats,watchers,striker,roomId:host.matchId}
    }
    const rooms=await Promise.all(Array.from({length:7},(_,i)=>setup(i)))
    for(const c of clients)c.ws.on('message',b=>wsBytes+=b.byteLength)
    await reply('measure');let busy=0,httpBytes=0,httpDownloads=0
    const latencies=[]
    for(let wave=0;wave<waves;wave++)await Promise.all(rooms.map(async({seats,watchers})=>{
      const latest=seat=>seat.log.filter(m=>m.type==='snapshot').at(-1)
      let view=latest(seats[0])
      const active=()=>seats.find(c=>c.auth.seat===view.rulesState.active)
      if(view.authoritativePhase==='DECISION'){
        const preferred=['TAKE_TABLE','BALL_IN_HAND_KITCHEN','BALL_IN_HAND_PLAYING_SURFACE','RERACK_SELF_BREAK']
        const choice=preferred.find(c=>view.rulesState.pending.includes(c))??view.rulesState.pending[0]
        const ack=await result(active(),command(active(),'decision.choose',{choice},view))
        await Promise.all(seats.map(c=>c.until(m=>m.type==='snapshot'&&m.revision>=ack.acceptedRevision)))
        view=latest(seats[0])
      }
      assert.equal(view.authoritativePhase,'AIMING')
      const striker=active(),m=view.rulesState
      const cue=view.balls.find(b=>b.id===0)
      if(m.inHand&&(cue.pocketed||!canPlace(view.sport,view.balls,cue,m.inHand))){
        const table=TABLES[view.sport];let spot
        for(let y=-table.length/2+.04;y<table.length/2&&!spot;y+=.04){
          for(let x=-table.width/2+.04;x<table.width/2;x+=.04){
            if(canPlace(view.sport,view.balls,{x,y},m.inHand)){spot={x,y};break}
          }
        }
        assert(spot)
        const placed=await result(striker,command(striker,'cue.place',spot,view))
        await Promise.all(seats.map(c=>c.until(s=>s.type==='snapshot'&&s.revision>=placed.acceptedRevision)))
        view=latest(seats[0])
      }
      const declaration=m.sport==='pool'&&!m.isBreak?{kind:'pool-safety'}:m.sport==='snooker'&&m.ballOn==='colour'?{kind:'snooker-colour',ballId:16}:{kind:'none'}
      const shot=command(striker,'shot.commit',{shot:{aimRadians:wave===0?0:Math.sin(wave*1.83)*1.8,cueSpeedMps:wave===0?2.8:1.4+wave%3*.33,elevationRadians:0,tipSide:0,tipTop:0,declaration}},view)
      for(let attempt=0;;attempt++){
        const from=striker.log.length,t=performance.now();striker.send(shot)
        const ack=await striker.until(e=>e.commandId===shot.commandId&&(e.type==='command.rejected'||e.type==='command.accepted'),from)
        if(ack.type==='command.accepted'){latencies.push(performance.now()-t);break}
        assert.equal(ack.code,'BUSY');assert.ok(attempt<10);busy++;await wait(100)
      }
      await Promise.all([...seats,...watchers].map(async c=>{
        const shotReady=await c.until(e=>e.type==='shot.ready'&&e.shotId===shot.commandId)
        const res=await headers(port,'GET',shotReady.traceUrl,null,c.auth.reconnectToken);assert.equal(res.status,200)
        const content=Buffer.from(await res.arrayBuffer());assert.equal(sha(content),res.headers.get('x-trace-sha256'));httpDownloads++;httpBytes+=content.length
        await c.until(e=>e.type==='snapshot'&&e.lastShotId===shot.commandId)
      }))
    }))
    const metrics=await reply('metrics');assert.equal(httpDownloads,46*waves);assert.ok(metrics.workers<=2)
    const ledger=new Client({connectionString:db.href});await ledger.connect()
    try{const q=await ledger.query("SELECT count(*)::int AS n FROM rookie_private.events WHERE kind='shot.settled'");assert.equal(q.rows[0].n,7*waves)}finally{await ledger.end()}
    latencies.sort((a,b)=>a-b)
    const report={at:new Date().toISOString(),environment:'Apple loopback, PostgreSQL on the same machine, Node '+process.versions.node,cpu:cpus()[0].model,kernel:release(),scope:waves===1?'single private authority process; seven-shot burst, no WAN/TLS or rendering':'synchronized stroke waves through real rules and authority on one loopback host, without WAN, TLS or rendering',waves,rooms:rooms.length,players:14,liveObservers:32,fullRoomObservers:20,nextEnrollment:'OBSERVER_CAPACITY',settlements:7*waves,busyRetryResponses:busy,acceptedCommandMedianMs:+latencies[Math.floor(latencies.length/2)].toFixed(2),acceptedCommandP95Ms:+latencies[Math.floor(latencies.length*.95)].toFixed(2),acceptedCommandMaxMs:+latencies.at(-1).toFixed(2),httpTraceDownloads:httpDownloads,httpTracePayloadBytes:httpBytes,socketMessagePayloadBytes:wsBytes,...metrics}
    await writeFile(new URL(waves===1?'../docs/evidence/review/capacity-local.json':'../docs/evidence/review/capacity-sustained.json',import.meta.url),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report))
  }finally{
    clients.forEach(c=>c.ws.terminate());if(service.connected){exit=once(service,'exit');service.send('stop');await exit}
    await admin.query('DROP DATABASE '+dbName);await admin.end()
  }
})
