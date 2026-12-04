import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import pg from 'pg'
import {startServer} from '../main.mjs'
import {client,command,result,snapshot,headers,origin,wait} from './clients.mjs'

test('four ready seats, private live viewing, four rematch votes and a real 45-second spectator horizon',{timeout:80000},async()=>{
  const adminUrl=new URL(process.env.ROOKIE_TEST_ADMIN_URL??'postgresql://127.0.0.1/postgres')
  assert(['localhost','127.0.0.1','[::1]'].includes(adminUrl.hostname))
  const admin=new pg.Client({connectionString:adminUrl.href});await admin.connect()
  const name='rookie_g4_test_'+randomUUID().replaceAll('-','')
  await admin.query('CREATE DATABASE '+name);const url=new URL(adminUrl.href);url.pathname='/'+name
  let app=await startServer({databaseUrl:url.href,port:0,origins:[origin],leadMs:180});const port=app.port
  const all=[]
  const link=async auth=>{const c=await client(port,auth);all.push(c);return c}
  const post=(p,b)=>headers(port,'POST',p,b)
  const get=(p,t)=>headers(port,'GET',p,null,t)
  const hostIdentity={name:'Vale',country:'mk'},partnerIdentity={name:'Ito',country:'jp'}
  async function setup(sport,policy){
    const host=await(await post('/api/rooms',{sport,format:'doubles',observerPolicy:policy,player:hostIdentity})).json()
    const id=host.matchId
    const players={A1:await link(host)}
    for(const seat of ['A2','B2','B1']){
      const auth=await(await post('/api/rooms/'+id+'/join',{inviteToken:host.inviteToken,seat,...(seat==='A2'?{player:partnerIdentity}:{})})).json()
      assert.equal(auth.seat,seat);players[seat]=await link(auth)
    }
    assert.equal((await post('/api/rooms/'+id+'/watch',{watchToken:host.inviteToken})).status,403)
    const watch=await(await post('/api/rooms/'+id+'/watch',{watchToken:host.watchToken})).json();assert.equal(watch.role,'spectator')
    const observer=await link(watch)
    for(const seat of ['A1','B1','A2','B2']){
      const p=players[seat]
      await p.until(e=>e.type==='snapshot'&&e.seats.every(s=>s.connected))
      const ack=await result(p,command(p,'room.ready'))
      await Promise.all(Object.values(players).map(c=>c.until(e=>e.type==='snapshot'&&e.revision>=ack.acceptedRevision)))
    }
    assert.equal(snapshot(players.A1).authoritativePhase,'AIMING')
    return {host,players,observer,id}
  }
  async function stroke(players){
    const state=snapshot(players.A1),striker=players[state.rulesState.active]
    const partner=players[state.rulesState.active[0]+(state.rulesState.active[1]==='1'?'2':'1')]
    const fields={shot:{aimRadians:0,cueSpeedMps:3.5,tipSide:0,tipTop:0,elevationRadians:0,declaration:{kind:'none'}}}
    await result(partner,command(partner,'shot.commit',fields),'NOT_STRIKER')
    const msg=command(striker,'shot.commit',fields);await result(striker,msg)
    const ready=await striker.until(e=>e.type==='shot.ready'&&e.shotId===msg.commandId)
    return {striker,ready}
  }
  async function advance(room,settled){
    const seats=Object.values(room.players),{A1:a1,A2:a2}=room.players
    const options={scope:'match',confirmed:true}
    await a1.until(e=>e.type==='snapshot'&&e.revision===settled.revision)
    const vote=await result(a1,command(a1,'match.concede',options))
    await a2.until(e=>e.type==='snapshot'&&e.revision===vote.acceptedRevision)
    assert.notEqual(snapshot(a2).authoritativePhase,'FINISHED')
    await result(a2,command(a2,'match.concede',options))
    await Promise.all(seats.map(c=>c.until(e=>e.type==='snapshot'&&e.authoritativePhase==='FINISHED')))
    for(const who of ['A1','A2','B1','B2']){
      const c=room.players[who],ack=await result(c,command(c,'match.rematch_vote'))
      await Promise.all(seats.map(p=>p.until(e=>e.type==='snapshot'&&e.revision>=ack.acceptedRevision)))
      assert.equal(snapshot(c).authoritativePhase,who==='B2'?'AIMING':'FINISHED')
      assert.equal(snapshot(c).lastShotId,who==='B2'?null:settled.lastShotId)
    }
  }
  try{
    const delayed=await setup('pool','delayed')
    const {ready,striker}=await stroke(delayed.players)
    assert.equal((await get(ready.traceUrl,delayed.observer.auth.reconnectToken)).status,403)
    assert.equal((await get(ready.traceUrl+'/chunks/0',delayed.observer.auth.reconnectToken)).status,403)
    assert.equal((await get(ready.traceUrl+'/meta',delayed.observer.auth.reconnectToken)).status,403)
    const obsRoute='/api/rooms/'+delayed.id+'/observation'
    const waiting=await(await get(obsRoute,delayed.observer.auth.reconnectToken)).json()
    assert.equal(waiting.type,'observer.wait');assert.equal(waiting.broadcast,undefined);assert.equal(waiting.seats,undefined)
    assert(!delayed.observer.log.some(e=>JSON.stringify(e).includes(hostIdentity.name)))
    assert.equal((await get(obsRoute+'?at='+String(Date.now()+100000),delayed.observer.auth.reconnectToken)).status,400)
    const attack=command(striker,'shot.commit',{shot:{}});delayed.observer.send(attack)
    const denied=await delayed.observer.until(e=>e.type==='command.rejected'&&e.commandId===attack.commandId)
    assert.equal(denied.code,'NOT_PLAYER');assert.equal(denied.currentRevision,null)
    assert(!delayed.observer.log.some(e=>['snapshot','shot.ready','shot.settled'].includes(e.type)))
    const src=await striker.until(e=>e.type==='snapshot'&&e.lastShotId===ready.shotId,0,15000)
    assert.notEqual(src.rulesState.nextSeats[striker.auth.seat[0]],striker.auth.seat)
    striker.send({type:'replay.share',shotId:ready.shotId})
    const share=await striker.until(e=>e.type==='replay.shared')
    assert.equal((await get(ready.traceUrl,share.token)).status,403)
    await wait(650)
    await advance(delayed,src)
    assert.equal((await get(ready.traceUrl,share.token)).status,403)
    // Independent snooker room verifies the alternate-visit and live-view paths during the delayed room's hold.
    const live=await setup('snooker','live');const turn=snapshot(live.players.A1)
    await live.observer.until(e=>e.type==='snapshot'&&e.authoritativePhase==='AIMING')
    const second=await stroke(live.players)
    const liveReady=await live.observer.until(e=>e.type==='shot.ready'&&e.shotId===second.ready.shotId)
    assert.equal(liveReady.playbackStartAt,second.ready.playbackStartAt);assert.equal((await get(liveReady.traceUrl,live.observer.auth.reconnectToken)).status,200)
    const settled=await second.striker.until(e=>e.type==='snapshot'&&e.lastShotId===second.ready.shotId)
    assert.equal(settled.rulesState.ringIndex,(turn.rulesState.ringIndex+1)%4)
    await advance(live,settled)
    const nextFrame=await live.observer.until(e=>e.type==='snapshot'&&e.rulesState.frame===2)
    assert.deepEqual(nextFrame.broadcast.wins,{A:0,B:1})
    assert.equal(nextFrame.lastShotId,null)
    assert.deepEqual(snapshot(live.players.A1).broadcast,nextFrame.broadcast)
    const returningPlayer=await link(live.players.A1.auth)
    const recovered=await returningPlayer.until(e=>e.type==='snapshot'&&e.rulesState.frame===2)
    assert.deepEqual(recovered.broadcast,nextFrame.broadcast)
    const credentials=delayed.observer.auth;delayed.observer.ws.terminate()
    const watcher=await link(credentials);assert(watcher.log.some(e=>e.type==='observer.wait'))
    const released=await watcher.until(e=>e.type==='shot.ready'&&e.shotId===ready.shotId,0,62000)
    assert(released.serverTime>=ready.settleNotBefore+45000)
    assert(released.playbackStartAt>=ready.settleNotBefore+45000)
    assert(released.playbackStartAt>released.serverTime,'The delayed audience can prepare a fully eligible trace before cue impact')
    assert.equal((await get(released.traceUrl,watcher.auth.reconnectToken)).status,200)
    assert.equal((await get(released.traceUrl+'/chunks/0',watcher.auth.reconnectToken)).status,200)
    assert.equal((await get(released.traceUrl,share.token)).status,200)
    assert.equal((await get(released.traceUrl+'/meta',share.token)).status,200)
    assert(!watcher.log.some(e=>e.type==='snapshot'&&e.lastShotId===ready.shotId))
    const score=await watcher.until(e=>e.type==='snapshot'&&e.lastShotId===ready.shotId)
    assert.deepEqual(score.seats.find(s=>s.seat==='A1').player,hostIdentity)
    assert.deepEqual(score.seats.find(s=>s.seat==='A2').player,partnerIdentity)
    assert(score.serverTime>=released.settleNotBefore);assert.deepEqual(score.rulesState,src.rulesState);assert.deepEqual(score.broadcast,src.broadcast)
    const fresh=await watcher.until(e=>e.type==='snapshot'&&e.rulesState.frame===2)
    assert.equal(fresh.lastShotId,null)
    const prior=await (await get(obsRoute+'?at='+score.serverTime,watcher.auth.reconnectToken)).json()
    assert.equal(prior.rulesState.frame,1)
    assert.equal(prior.lastShotId,ready.shotId)
    watcher.send({type:'spectator.seek',at:ready.playbackStartAt});const history=await watcher.until(e=>e.type==='observer.wait',watcher.log.length)
    assert.equal(history.type,'observer.wait')
    // Restore the pre-change room shape. A real authority restart repairs only the cross-frame pointer.
    await app.authority.db.pool.query("UPDATE rookie_private.rooms SET state=jsonb_set(state,'{lastShotId}',to_jsonb($2::text)) WHERE id=$1",[delayed.id,ready.shotId])
    all.forEach(c=>c.ws.terminate())
    await app.close()
    app=await startServer({databaseUrl:url.href,port,origins:[origin],leadMs:180})
    const resumed=await link(delayed.players.A1.auth)
    assert.equal(snapshot(resumed).rulesState.frame,2)
    assert.equal(snapshot(resumed).lastShotId,null)
    assert.equal((await get(share.traceUrl,share.token)).status,200)
  }finally{
    all.forEach(c=>c.ws.terminate());await app.close();await admin.query('DROP DATABASE '+name);await admin.end()
  }
})
