import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { startServer } from '../main.mjs'
import { configFor, expectedFingerprint, fingerprints } from '../match.mjs'
import { createLayout, guidedAim, powerToSpeed } from '../../../packages/domain/index.ts'
import { LEGACY_GROUNDED_HASH } from '../../../packages/physics/pins.ts'
import { INDIVIDUAL_FRAME } from '../../../packages/rules/snooker-frame.ts'
import { client, command, headers, origin, result } from './clients.mjs'

test('historical and new individual-frame profiles recover under their own fingerprints',()=>{
  const config={...configFor('snooker',1701,'doubles','delayed',{}),physicsModuleHash:LEGACY_GROUNDED_HASH}
  assert.equal(fingerprints(config),'bbeb69a7732acb0173bc3842dc8b1d3b64c85e9d408ee6790eca043458b94484')
  const current=configFor('snooker',1701,'doubles','delayed')
  assert.notEqual(fingerprints(current),fingerprints(config))
  const room={sport:'snooker',matchConfig:current,rulesState:{snookerFramePolicy:INDIVIDUAL_FRAME}}
  assert.equal(expectedFingerprint(room),fingerprints(current))
  assert.equal(expectedFingerprint({...room,rulesState:{}}),null)
  assert.equal(expectedFingerprint({...room,matchConfig:{...current,snookerFramePolicy:'unknown'}}),null)
  assert.equal(expectedFingerprint({...room,matchConfig:config,rulesState:{}}),fingerprints(config))
})

test('two connected players settle the pink, only the striker may claim, and retrying the claim never creates another frame result', {timeout:30000}, async()=>{
  const url=new URL(process.env.ROOKIE_TEST_ADMIN_URL??'postgresql://127.0.0.1/postgres')
  assert.ok(['localhost','127.0.0.1','[::1]'].includes(url.hostname))
  const admin=new pg.Client({connectionString:url.href})
  await admin.connect()
  const name='rookie_black_test_'+randomUUID().replaceAll('-','')
  await admin.query('CREATE DATABASE '+name)
  const db=new URL(url);db.pathname='/'+name
  let app
  const clients=[]
  try{
    app=await startServer({databaseUrl:db.href,port:0,origins:[origin]})
    const enroll=async(path,body)=>{const r=await headers(app.port,'POST',path,body);assert.ok(r.ok);return r.json()}
    const host=await enroll('/api/rooms',{sport:'snooker',format:'singles'})
    const guest=await enroll('/api/rooms/'+host.matchId+'/join',{inviteToken:host.inviteToken})
    // Only this isolated database's starting position is seeded. Both commands use
    // normal WebSocket authorization, the worker, playback schedule and PostgreSQL.
    const pool=app.authority.db.pool
    const r=(await pool.query('SELECT state FROM rookie_private.rooms WHERE id=$1',[host.matchId])).rows[0].state
    const side=r.rulesState.side, opponent=side==='A'?'B':'A'
    Object.assign(r.rulesState,{isBreak:false,inHand:null,reds:0,ballOn:20,
      score:{[side]:38,[opponent]:36},removed:Array.from({length:19},(_,i)=>i+1)})
    r.balls=createLayout('snooker','guided').map(b=>({...b,id:b.id?20:0}))
    r.balls.push({id:21,x:-.35,y:-.5,pocketed:false})
    await pool.query('UPDATE rookie_private.rooms SET state=$2 WHERE id=$1',[host.matchId,r])
    for(const auth of [host,guest]) clients.push(await client(app.port,auth))
    const snap=(p,f)=>p.until(e=>e.type==='snapshot'&&f(e))
    const ready=await snap(clients[0],s=>s.seats.every(seat=>seat.connected))
    await Promise.all(clients.map(p=>result(p,command(p,'room.ready',{},ready))))
    const opening=await Promise.all(clients.map(p=>snap(p,s=>s.authoritativePhase==='AIMING')))
    assert.ok(opening.every(s=>!s.allowedActions.includes('match.claim_frame')))
    const striker=clients.find(p=>p.auth.seat===r.rulesState.active),other=clients.find(p=>p!==striker)
    await result(striker,command(striker,'match.claim_frame'),'INVALID_DECISION')
    await result(striker,command(striker,'shot.commit',{shot:{aimRadians:guidedAim('snooker'),cueSpeedMps:powerToSpeed(42),
      tipSide:0,tipTop:0,elevationRadians:0,declaration:{kind:'none'}}}))
    const cleared=await Promise.all(clients.map(p=>snap(p,s=>s.authoritativePhase==='AIMING'&&s.rulesState.ballOn===21)))
    assert.deepEqual(cleared[0].rulesState.score,{[side]:44,[opponent]:36})
    assert.deepEqual(cleared[0].rulesState,cleared[1].rulesState)
    assert.equal(cleared[clients.indexOf(striker)].allowedActions.includes('match.claim_frame'),true)
    assert.equal(cleared[clients.indexOf(other)].allowedActions.includes('match.claim_frame'),false)
    await result(other,command(other,'match.claim_frame'),'NOT_STRIKER')
    const claim=command(striker,'match.claim_frame'),ack=await result(striker,claim)
    const ends=await Promise.all(clients.map(p=>snap(p,s=>s.authoritativePhase==='FINISHED')))
    assert.deepEqual(ends[0].rulesState,ends[1].rulesState)
    assert.equal(ends[0].rulesState.winner,side)
    assert.deepEqual(ends[0].rulesState.reasons,['FRAME_CLAIMED'])
    const again=await result(striker,claim)
    assert.equal(again.acceptedRevision,ack.acceptedRevision)
    const tally=await pool.query("SELECT count(*)::int AS n FROM rookie_private.events WHERE room_id=$1 AND kind='match.claim_frame'",[host.matchId])
    assert.equal(tally.rows[0].n,1)
    await Promise.all(clients.map((p,i)=>result(p,command(p,'match.rematch_vote',{},ends[i]))))
    for(const p of clients){
      const next=await snap(p,s=>s.rulesState.frame===2)
      assert.equal(next.rulesState.snookerFramePolicy,INDIVIDUAL_FRAME)
      assert.deepEqual(next.broadcast.highBreaks,{A:0,B:0})
    }
  }finally{
    for(const p of clients)p.ws.terminate()
    await app?.close();await admin.query('DROP DATABASE '+name);await admin.end()
  }
})
