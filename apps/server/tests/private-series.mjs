import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { startServer } from '../main.mjs'
import { expectedFingerprint } from '../match.mjs'
import { displayedWins, seriesFinished } from '../../../packages/domain/match-broadcast.ts'
import { client, command, headers, origin, result, snapshot } from './clients.mjs'

test('an agreed private series survives restart, keeps its dress, and starts a fresh tally only after unanimous votes', {timeout:35_000}, async()=>{
  const adminUrl=new URL(process.env.ROOKIE_TEST_ADMIN_URL??'postgresql://127.0.0.1/postgres')
  assert.ok(['localhost','127.0.0.1','[::1]'].includes(adminUrl.hostname))
  const admin=new pg.Client({connectionString:adminUrl.href})
  await admin.connect()
  const name='rookie_series_'+randomUUID().replaceAll('-','')
  await admin.query('CREATE DATABASE '+name)
  const db=new URL(adminUrl);db.pathname='/'+name
  const launch=()=>startServer({databaseUrl:db.href,port:0,origins:[origin]})
  let app, players=[]
  try{
    app=await launch()
    const post=(path,body)=>headers(app.port,'POST',path,body)
    const presentation={venue:'foundry',timber:'honey',cloth:'sage'}
    for(const invalid of [{targetWins:0},{targetWins:2.5},{presentation:{...presentation,venue:'missing'}},{presentation:{...presentation,cloth:'speed'}}]){
      const response=await post('/api/rooms',{sport:'snooker',...invalid})
      assert.equal(response.status,400)
    }
    const created=await post('/api/rooms',{sport:'snooker',format:'doubles',targetWins:2,presentation})
    assert.equal(created.status,201)
    const host=await created.json(),seats=[host]
    for(const seat of ['B1','A2','B2']){
      const response=await post('/api/rooms/'+host.matchId+'/join',{inviteToken:host.inviteToken,seat})
      assert.ok(response.ok);seats.push(await response.json())
    }
    const connectAll=async credentials=>{
      players=[]
      for(const auth of credentials)players.push(await client(app.port,auth))
      await allAt(s=>s.seats.every(seat=>seat.connected))
    }
    const allAt=async condition=>Promise.all(players.map(p=>p.until(e=>e.type==='snapshot'&&condition(e))))
    const at=(frame,phase)=>allAt(s=>s.rulesState.frame===frame&&s.authoritativePhase===phase)
    const together=async(type,s)=>Promise.all(players.map(p=>result(p,command(p,type,{},s))))
    const concede=async(frame,firstScope,lastScope)=>{
      const one=players.find(p=>p.auth.seat==='A1'),two=players.find(p=>p.auth.seat==='A2')
      const accepted=await result(one,command(one,'match.concede',{scope:firstScope,confirmed:true}))
      await two.until(s=>s.type==='snapshot'&&s.revision>=accepted.acceptedRevision)
      assert.equal(snapshot(two).authoritativePhase,'AIMING')
      const last=command(two,'match.concede',{scope:lastScope,confirmed:true})
      const win=await result(two,last)
      const ended=await at(frame,'FINISHED')
      assert.equal((await result(two,last)).acceptedRevision,win.acceptedRevision)
      assert.deepEqual(ended[0].rulesState,ended[3].rulesState)
      assert.equal(ended[0].rulesState.winner,'B')
      return ended[0]
    }
    await connectAll(seats)
    const initial=snapshot(players[0])
    for(const p of players){
      const seen=snapshot(p)
      assert.deepEqual(seen.matchConfig.presentation,presentation)
      assert.equal(seen.matchConfig.targetWins,2)
      assert.equal(expectedFingerprint(seen),seen.configFingerprint)
    }
    await together('room.ready',initial);await at(1,'AIMING')
    const first=await concede(1,'match','frame')
    assert.deepEqual(first.rulesState.reasons,['CONCEDED'])
    assert.deepEqual(displayedWins(first.rulesState,first.broadcast),{A:0,B:1})
    assert.equal(seriesFinished(first.rulesState,first.broadcast,2),false)
    const tokens=players.map(p=>p.auth)
    players.forEach(p=>p.ws.terminate())
    await app.close();app=await launch();await connectAll(tokens)
    const afterRestart=snapshot(players[0])
    assert.deepEqual(afterRestart.matchConfig,initial.matchConfig)
    assert.deepEqual(afterRestart.broadcast,first.broadcast)
    await together('match.rematch_vote',afterRestart);await at(2,'AIMING')
    const second=await concede(2,'frame','frame')
    assert.deepEqual(displayedWins(second.rulesState,second.broadcast),{A:0,B:2})
    assert.equal(seriesFinished(second.rulesState,second.broadcast,2),true)
    for(const p of players.slice(0,3))await result(p,command(p,'match.rematch_vote',{},second))
    assert.equal(snapshot(players[2]).rulesState.frame,2)
    await result(players[3],command(players[3],'match.rematch_vote',{},second))
    const [fresh]=await at(3,'AIMING')
    assert.deepEqual(displayedWins(fresh.rulesState,fresh.broadcast),{A:0,B:0})
    assert.deepEqual(fresh.broadcast.wins,{A:0,B:2})
    const abandoned=await concede(3,'match','match')
    assert.equal(seriesFinished(abandoned.rulesState,abandoned.broadcast,2),true)
    assert.ok(abandoned.rulesState.reasons.includes('MATCH_CONCEDED'))
    assert.deepEqual(displayedWins(abandoned.rulesState,abandoned.broadcast),{A:0,B:1})
    await together('match.rematch_vote',abandoned)
    const [fourth]=await at(4,'AIMING')
    assert.deepEqual(displayedWins(fourth.rulesState,fourth.broadcast),{A:0,B:0})
    assert.deepEqual(fourth.broadcast.wins,{A:0,B:3})
  }finally{
    players.forEach(p=>p.ws.terminate())
    await app?.close()
    await admin.query('DROP DATABASE '+name);await admin.end()
  }
})
