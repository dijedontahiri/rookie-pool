import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {randomUUID,createHash} from 'node:crypto'
import {once} from 'node:events'
import {readFile,writeFile} from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import pg from 'pg'
import {chromium} from 'playwright-core'
import {decodeTrace} from '../../../packages/protocol/index.ts'
import {browserTransport} from './browser-peer.mjs'
import {client,command,result,headers,origin} from './clients.mjs'

const repo=fileURLToPath(new URL('../../../',import.meta.url))
const native=process.env.ROOKIE_DRAIN_APP
const resources=native&&path.join(native,'Contents/Resources')
const entry=resources?path.join(resources,'Server/apps/server/native.mjs'):path.join(repo,'apps/server/native.mjs')
const game=resources?path.join(resources,'Game'):path.join(repo,'apps/web/dist')

async function ephemeralPort(){
  const probe=net.createServer()
  probe.listen(0,'127.0.0.1')
  await once(probe,'listening')
  const port=probe.address().port
  await new Promise(resolve=>probe.close(resolve))
  return port
}

async function startAuthority(databaseUrl,port){
  const child=spawn(process.execPath,[entry],{
    env:{...process.env,ROOKIE_NATIVE_CHILD:'1',ROOKIE_NATIVE_ORIGIN:origin,ROOKIE_GAME_RESOURCES:game,
      ROOKIE_DATABASE_URL:databaseUrl,ROOKIE_PORT:String(port)},stdio:['pipe','pipe','pipe'],
  })
  const exited=once(child,'exit')
  // Only surface lifecycle signals. Connection URLs and room credentials stay outside reports.
  try{
    const first=await Promise.race([once(child.stdout,'data').then(([chunk])=>chunk.toString().trim()),exited.then(()=>'EXIT')])
    assert.equal(first,'READY','Native authority startup')
  }catch(e){
    if(child.exitCode===null&&!child.signalCode)child.kill('SIGTERM')
    await exited;throw e
  }
  return {child,exited}
}

test('ACC-059 graceful SIGTERM on accepted and scheduled work preserves both seats and one outcome',{timeout:65000},async()=>{
  const adminUrl=new URL(process.env.ROOKIE_TEST_ADMIN_URL??'postgresql://127.0.0.1/postgres')
  assert(['localhost','127.0.0.1','[::1]'].includes(adminUrl.hostname))
  const name='rookie_drain_test_'+randomUUID().replaceAll('-','')
  const dbUrl=new URL(adminUrl);dbUrl.pathname='/'+name
  const admin=new pg.Client({connectionString:adminUrl.href});await admin.connect()
  const port=await ephemeralPort(), stops=[], sockets=[]
  let db,server,browser
  async function start(){server=await startAuthority(dbUrl.href,port)}
  async function stop(stage){
    const t=performance.now()
    assert(server.child.kill('SIGTERM'))
    assert.deepEqual(await server.exited,[0,null])
    server=null
    const available=await fetch('http://127.0.0.1:'+port+'/api/health',{signal:AbortSignal.timeout(600)}).then(()=>true,()=>false)
    assert.equal(available,false)
    const lease=await db.query("SELECT pg_try_advisory_lock(hashtext(current_database()),hashtext('rookie-private-authority-v1')) AS acquired")
    assert(lease.rows[0].acquired)
    await db.query('SELECT pg_advisory_unlock_all()')
    stops.push({stage,signal:'SIGTERM',exitCode:0,listenerClosed:true,leaseReleased:true,elapsedMs:Math.round(performance.now()-t)})
  }
  async function seats(auth){
    const joined=await Promise.all(auth.map(async seat=>{
      const transport=await browserTransport(browser,port);sockets.push(transport)
      const c=await client(port,seat,{transport});assert(!c.rejected);return c
    }))
    await Promise.all(joined.map(c=>c.until(e=>e.type==='snapshot'&&e.seats.every(s=>s.connected))))
    return joined
  }
  const post=(url,b)=>headers(port,'POST',url,b)
  const acceptance=e=>[e.type,e.acceptedAt,e.acceptedRevision,e.commandId,e.matchId]
  const scheduleFields=e=>[e.shotId,e.traceHash,e.traceUrl,e.playbackStartAt,e.settleNotBefore,e.byteLength,e.chunkCount]
  try{
    await admin.query('CREATE DATABASE '+name)
    db=new pg.Client({connectionString:dbUrl.href});await db.connect()
    browser=await chromium.launch({channel:'chrome',headless:true})
    await start()
    const host=await(await post('/api/rooms',{sport:'pool'})).json()
    const guest=await(await post('/api/rooms/'+host.matchId+'/join',{inviteToken:host.inviteToken})).json()
    let clients=await seats([host,guest])
    const base=await clients[0].until(e=>e.type==='snapshot'&&e.seats.every(s=>s.connected))
    await Promise.all(clients.map(c=>result(c,command(c,'room.ready',{},base))))
    const initial=await clients[0].until(e=>e.type==='snapshot'&&e.authoritativePhase==='AIMING')
    const active=initial.rulesState.active==='A1'?0:1
    const player=clients[active];await player.until(e=>e.type==='snapshot'&&e.authoritativePhase==='AIMING')
    const shot=command(player,'shot.commit',{shot:{aimRadians:0,cueSpeedMps:4.2,tipSide:0,tipTop:0,elevationRadians:0,declaration:{kind:'none'}}})
    const original=await result(player,shot)
    await stop('accepted')
    const ledger=async()=>(await db.query('SELECT stage,input,trace_hash,start_at,end_at FROM rookie_private.shots WHERE room_id=$1 AND id=$2',[host.matchId,shot.commandId])).rows[0]
    const accepted=await ledger()
    assert.equal(accepted.stage,'accepted','Stop during cold worker startup must precede schedule commit')
    assert.equal(accepted.input.rules.active,initial.rulesState.active)
    assert.deepEqual(accepted.input.balls,initial.balls)
    assert.equal(accepted.trace_hash,null)
    assert.equal(accepted.start_at,null)
    await start()
    clients=await seats(clients.map(c=>c.auth))
    assert.deepEqual(acceptance(await result(clients[active],shot)),acceptance(original))
    const readies=await Promise.all(clients.map(c=>c.until(e=>e.type==='shot.ready'&&e.shotId===shot.commandId)))
    const schedule=readies[0]
    assert.deepEqual(scheduleFields(readies[1]),scheduleFields(schedule))
    assert(Date.now()<schedule.settleNotBefore,'Restart while the persisted playback is active')
    await stop('scheduled')
    const persisted=await ledger()
    assert.equal(persisted.stage,'scheduled')
    assert.deepEqual(persisted.input,accepted.input)
    assert.equal(persisted.trace_hash,schedule.traceHash)
    assert.equal(Number(persisted.start_at),schedule.playbackStartAt)
    assert.equal(Number(persisted.end_at),schedule.settleNotBefore)
    await start()
    clients=await seats(clients.map(c=>c.auth))
    const repeated=await Promise.all(clients.map(c=>c.until(e=>e.type==='shot.ready'&&e.shotId===shot.commandId)))
    assert(repeated.every(r=>r.traceHash===schedule.traceHash&&r.playbackStartAt===schedule.playbackStartAt&&r.settleNotBefore===schedule.settleNotBefore))
    const finals=await Promise.all(clients.map(c=>c.until(e=>e.type==='snapshot'&&e.lastShotId===shot.commandId&&e.currentShotId===null,0,23000)))
    assert.deepEqual(finals[0].balls,finals[1].balls)
    assert.deepEqual(finals[0].rulesState,finals[1].rulesState)
    assert(finals.every(s=>s.serverTime>=schedule.settleNotBefore))
    const traces=await Promise.all(clients.map(async c=>{
      const response=await headers(port,'GET',schedule.traceUrl,null,c.auth.reconnectToken)
      assert.equal(response.status,200)
      return response.arrayBuffer()
    }))
    assert.deepEqual(Buffer.from(traces[0]),Buffer.from(traces[1]))
    const trace=await decodeTrace(traces[0],schedule.traceHash)
    assert.deepEqual(trace.settled,finals[0].balls)
    assert.deepEqual(acceptance(await result(clients[active],shot)),acceptance(original))
    const settled=await ledger()
    assert.equal(settled.stage,'settled');assert.deepEqual(settled.input,accepted.input)
    assert.deepEqual([settled.trace_hash,settled.start_at,settled.end_at],[persisted.trace_hash,persisted.start_at,persisted.end_at])
    const {rows}=await db.query(`SELECT kind,count(*)::int AS n FROM rookie_private.events WHERE room_id=$1 AND
      ((kind='shot.commit' AND detail->>'commandId'=$2) OR (kind IN ('shot.scheduled','shot.settled') AND detail->>'shotId'=$2)) GROUP BY kind`,[host.matchId,shot.commandId])
    const counts=Object.fromEntries(rows.map(x=>[x.kind,x.n]))
    assert.deepEqual(counts,{'shot.commit':1,'shot.scheduled':1,'shot.settled':1})
    const next=finals[0].rulesState.active==='A1'?0:1
    const action=finals[next].rulesState.pending.includes('TAKE_TABLE')?'decision.choose':'match.concede'
    const follow=command(clients[next],action,action==='decision.choose'?{choice:'TAKE_TABLE'}:{scope:'frame',confirmed:true},finals[next])
    await result(clients[next],follow)
    await Promise.all(clients.map(c=>c.until(e=>e.type==='snapshot'&&e.revision>finals[next].revision)))
    const receipt={gate:'ACC-059',date:new Date().toISOString(),platform:process.platform+' '+process.arch,
      target:native?'packaged macOS game authority':'source native entry point',release:JSON.parse(await readFile(path.join(game,'offline.json'),'utf8')).id,
      authorityFileSha256:createHash('sha256').update(await readFile(entry)).digest('hex'),chrome:browser.version(),
      isolatedBrowserSeats:2,rotatedSeatReconnects:4,stops,oldIdReturnedOriginalAcceptance:true,
      immutableInputRestored:true,playbackTimestampsPreserved:true,sameReplayBytesForBothSeats:true,exactSettledBoardAndRules:true,
      ledgerEvents:counts,followingSeatCommand:action}
    console.log('Drain verified',receipt.target,receipt.release,JSON.stringify(counts))
    if(process.env.ROOKIE_DRAIN_EVIDENCE)await writeFile(process.env.ROOKIE_DRAIN_EVIDENCE,JSON.stringify(receipt,null,2)+'\n')
  }finally{
    if(server){server.child.kill('SIGTERM');await server.exited}
    for(const socket of sockets)socket.terminate()
    await browser?.close();await db?.end()
    await admin.query('DROP DATABASE IF EXISTS '+name+' WITH (FORCE)');await admin.end()
  }
})
