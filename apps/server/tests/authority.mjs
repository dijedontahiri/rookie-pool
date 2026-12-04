import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import pg from 'pg'
import {startServer} from '../main.mjs'
import {ShotWorkers} from '../workers.mjs'
import {decodeTrace} from '../../../packages/protocol/index.ts'

import {client,command,result,snapshot,headers,origin} from './clients.mjs'
test('bounded worker admission releases unused tickets without creating idle jobs',async()=>{
  const pool=new ShotWorkers(1,0),a=pool.reserve();assert(a);assert.equal(pool.reserve(),null);a.release();a.release();const b=pool.reserve();assert(b);b.release();assert.equal(pool.slots.length,0);await pool.close()
})
test('durable two-seat authority, original-ID recovery, read-only replay grants and one scheduled settlement through restart',{timeout:45000},async()=>{
  // This test always creates and owns a unique, disposable database in the configured local cluster.
  const adminUrl=new URL(process.env.ROOKIE_TEST_ADMIN_URL??'postgresql://127.0.0.1/postgres')
  assert(['localhost','127.0.0.1','[::1]'].includes(adminUrl.hostname))
  const admin=new pg.Client({connectionString:adminUrl.href});await admin.connect()
  const dbname='rookie_g3_test_'+randomUUID().replaceAll('-','')
  await admin.query('CREATE DATABASE '+dbname)
  const url=new URL(adminUrl.href);url.pathname='/'+dbname
  let app=await startServer({databaseUrl:url.href,port:0,origins:[origin],leadMs:300}),port=app.port
  const opened=[]
  try{
    const post=(path,b)=>headers(port,'POST',path,b)
    const identity={name:'Alex Vale',country:'mk'}
    assert.equal((await post('/api/rooms',{sport:'pool',player:{name:'Alex',country:'invalid'}})).status,400)
    const host=await (await post('/api/rooms',{sport:'pool',player:identity})).json()
    assert.equal(host.seat,'A1')
    assert.equal((await post('/api/rooms/'+host.matchId+'/join',{inviteToken:'invalid'})).status,403)
    const guest=await(await post('/api/rooms/'+host.matchId+'/join',{inviteToken:host.inviteToken})).json()
    assert.equal(guest.seat,'B1')
    assert.equal((await post('/api/rooms/'+host.matchId+'/join',{inviteToken:host.inviteToken})).status,409)
    let a=await client(port,host,{confirm:false});opened.push(a)
    // Simulate binding response lost: the original token is briefly usable again.
    a.ws.terminate();a=await client(port,host);opened.push(a)
    const b0=await client(port,guest);opened.push(b0);let b=b0
    await a.until(e=>e.type==='snapshot'&&e.seats.every(s=>s.connected))
    assert.equal((await client(port,host)).rejected,'ACCESS_DENIED')
    await result(a,command(a,'room.ready',{configFingerprint:'a'.repeat(64)}),'CONFIG_MISMATCH')
    const baseline=snapshot(a)
    assert.deepEqual(baseline.seats.find(s=>s.seat==='A1').player,identity)
    assert.equal(baseline.seats.find(s=>s.seat==='B1').player,undefined)
    await Promise.all([a,b].map(c=>result(c,command(c,'room.ready',{},baseline))))
    await Promise.all([a,b].map(c=>c.until(e=>e.type==='snapshot'&&e.authoritativePhase==='AIMING')))
    const striker=snapshot(a).rulesState.active==='A1'?a:b,other=striker===a?b:a
    const fields={shot:{aimRadians:0,cueSpeedMps:4.2,tipSide:0,tipTop:0,elevationRadians:0,declaration:{kind:'none'}}}
    await result(other,command(other,'shot.commit',fields),'NOT_STRIKER')
    await result(striker,command(striker,'cue.place',{x:0,y:0}),'ILLEGAL_PLACEMENT')
    await result(striker,command(striker,'shot.commit',{shot:{...fields.shot,tipSide:1,elevationRadians:0}}),'INVALID_TIP_OFFSET')
    await result(striker,command(striker,'shot.commit',{...fields,expectedRevision:0}),'STALE_REVISION')
    const commit=command(striker,'shot.commit',fields)
    const ack=await result(striker,commit),again=await result(striker,commit)
    assert.equal(ack.acceptedRevision,again.acceptedRevision);assert.equal(ack.acceptedAt,again.acceptedAt)
    await result(striker,{...commit,shot:{...fields.shot,cueSpeedMps:2}},'DUPLICATE_PAYLOAD_CONFLICT')
    const ready=await striker.until(e=>e.type==='shot.ready')
    assert.equal(Object.hasOwn(ready,'traceGzip'),false,'A legacy player socket receives its existing authenticated trace URL')
    const inFlight=await striker.until(e=>e.type==='snapshot'&&e.authoritativePhase==='PLAYBACK')
    await result(striker,command(striker,'shot.commit',fields,inFlight),'WRONG_PHASE')
    const response=await headers(port,'GET',ready.traceUrl,null,striker.auth.reconnectToken)
    assert.equal(response.status,200)
    const binary=await response.arrayBuffer(),decoded=await decodeTrace(binary,ready.traceHash)
    assert(decoded.events.some(e=>e.type==='ball'));assert(decoded.frames[0].data instanceof Float64Array)
    assert.equal((await headers(port,'GET',ready.traceUrl,null,host.inviteToken)).status,403)
    const chunks=[]
    for(let i=0;i<ready.chunkCount;i++){const res=await headers(port,'GET',ready.traceUrl+'/chunks/'+i,null,striker.auth.reconnectToken);chunks.push(Buffer.from(await res.arrayBuffer()))}
    assert.deepEqual(Buffer.concat(chunks),Buffer.from(binary))
    const authA=a.auth,authB=b.auth
    await app.close();app=await startServer({databaseUrl:url.href,port,origins:[origin]})
    a=await client(port,authA);b=await client(port,authB);opened.push(a,b)
    const end=await a.until(e=>e.type==='snapshot'&&e.lastShotId===commit.commandId&&e.currentShotId===null,0,18000)
    assert(end.serverTime>=ready.settleNotBefore)
    assert.deepEqual(end.balls,decoded.settled)
    const resumed=striker.auth.seat==='A1'?a:b
    await result(resumed,commit)
    const count=await app.authority.db.pool.query("SELECT count(*) AS n FROM rookie_private.events WHERE room_id=$1 AND kind='shot.settled'",[host.matchId])
    assert.equal(count.rows[0].n,'1')
    resumed.send({type:'replay.share',shotId:commit.commandId})
    const shared=await resumed.until(e=>e.type==='replay.shared')
    assert.equal((await headers(port,'GET',shared.traceUrl,null,shared.token)).status,200)
    const meta=await(await headers(port,'GET',shared.traceUrl+'/meta',null,shared.token)).json()
    assert.equal(meta.traceHash,ready.traceHash);assert.equal(meta.byteLength,ready.byteLength);assert.equal(meta.sport,'pool')
    assert(shared.fragment.includes(shared.token))
    const ownAgain=resumed.log.length;resumed.send({type:'replay.share',shotId:commit.commandId})
    const sameLink=await resumed.until(e=>e.type==='replay.shared',ownAgain);assert.equal(sameLink.token,shared.token)
    assert.equal((await client(port,{matchId:host.matchId,reconnectToken:shared.token})).rejected,'ACCESS_DENIED')
    await a.until(e=>e.type==='snapshot'&&e.lastShotId===commit.commandId&&e.seats.every(v=>v.connected))
    await result(a,command(a,'match.concede',{scope:'frame',confirmed:true}))
    await Promise.all([a,b].map(c=>c.until(e=>e.type==='snapshot'&&e.authoritativePhase==='FINISHED')))
    const resultWindow=snapshot(a)
    await result(a,command(a,'match.rematch_vote',{expectedRevision:baseline.revision},resultWindow),'STALE_REVISION')
    await Promise.all([a,b].map(c=>result(c,command(c,'match.rematch_vote',{},resultWindow))))
    const rematch=await a.until(e=>e.type==='snapshot'&&e.rulesState.frame===2)
    assert.equal(rematch.authoritativePhase,'AIMING');assert.equal(rematch.rulesState.winner,null)
  }finally{
    for(const c of opened)c.ws.terminate()
    await app.close();await admin.query('DROP DATABASE '+dbname);await admin.end()
  }
})
