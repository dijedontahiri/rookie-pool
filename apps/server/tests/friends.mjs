import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import pg from 'pg'
import WebSocket from 'ws'
import {startServer} from '../main.mjs'
import {client,command,result,snapshot,origin} from './clients.mjs'

async function member(port,name,pass={}){
  const ws=new WebSocket('ws://127.0.0.1:'+port+'/friends',{origin}),messages=[],listeners=new Set()
  ws.on('error',()=>{})
  ws.on('message',raw=>{messages.push(JSON.parse(raw));for(const wake of listeners)wake()})
  const after=(check,from=messages.length)=>new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{listeners.delete(wake);reject(Error('Friends update timed out: '+messages.slice(-4).map(m=>m.t+'/'+(m.message??'')).join(' ')))},9000)
    function wake(){const m=messages.slice(from).find(check);if(m){clearTimeout(timer);listeners.delete(wake);resolve(m)}}
    listeners.add(wake);wake()
  })
  await once(ws,'open');const send=m=>ws.send(JSON.stringify(m))
  send({t:'join',name,...pass});const id=await after(m=>m.t==='pass',0);await after(m=>m.t==='club',0)
  return {ws,send,after,messages,id:id.id,pass:{id:id.id,key:id.key}}
}
test('two consenting friends share live presence, enter one authoritative game and record its winner once across restart',{timeout:45000},async()=>{
  const adminUrl=new URL(process.env.ROOKIE_TEST_ADMIN_URL??'postgresql://127.0.0.1/postgres')
  assert(['localhost','127.0.0.1','[::1]'].includes(adminUrl.hostname))
  const db='rookie_friends_'+randomUUID().replaceAll('-',''),admin=new pg.Client({connectionString:adminUrl.href});await admin.connect()
  await admin.query('CREATE DATABASE '+db);const url=new URL(adminUrl);url.pathname='/'+db
  const launch=()=>startServer({databaseUrl:url.href,port:0,origins:[origin],leadMs:150})
  let app=await launch();const sockets=[]
  try{
    let [a,b]=await Promise.all(['Aster','Birch'].map(n=>member(app.port,n)));sockets.push(a.ws,b.ws)
    const next=(person,check)=>person.after(m=>m.t==='club'&&check(m))
    const request=next(b,m=>m.friends.some(f=>f.id===a.id&&f.relationship==='received'));a.send({t:'add',friend:b.id});const pending=await request
    assert.equal(pending.friends[0].presence,undefined)
    const mutual=next(a,m=>m.friends.some(f=>f.presence==='In club'));b.send({t:'accept',friend:a.id});await mutual
    const offer=next(b,m=>m.offer?.from===a.id);a.send({t:'invite',friend:b.id,sport:'pool'});const invite=await offer
    const seats=[a.after(m=>m.t==='table'),b.after(m=>m.t==='table')];b.send({t:'respond',offer:invite.offer.id,accept:true})
    const [ha,ga]=(await Promise.all(seats)).map(m=>m.access);assert.equal(ha.matchId,ga.matchId);assert.deepEqual([ha.seat,ga.seat],['A1','B1'])
    // A restart between the invitation and the first seat binding must preserve both grants.
    for(const ws of sockets)ws.close()
    await app.close();app=await launch()
    ;[a,b]=await Promise.all([member(app.port,'Aster',a.pass),member(app.port,'Birch',b.pass)])
    sockets.push(a.ws,b.ws)
    const recovered=await Promise.all([a,b].map(member=>member.after(m=>m.t==='table',0)))
    assert.deepEqual(recovered.map(m=>m.access.reconnectToken),[ha.reconnectToken,ga.reconnectToken])
    assert.deepEqual(recovered.map(m=>m.access.matchId),[ha.matchId,ha.matchId])
    const host=await client(app.port,ha),guest=await client(app.port,ga);sockets.push(host.ws,guest.ws)
    await Promise.all([host,guest].map(c=>result(c,command(c,'room.ready'))))
    await Promise.all([host,guest].map(c=>c.until(s=>s.authoritativePhase==='AIMING')))
    // Replacing a bound club socket retains Playing and never discloses a replacement seat token.
    a.ws.close();a=await member(app.port,'Aster',a.pass);sockets.push(a.ws)
    assert.equal((await a.after(m=>m.t==='club',0)).friends[0].presence,'Playing')
    assert(!a.messages.some(m=>m.t==='table'))
    const active=snapshot(host).rulesState.active==='A1'?host:guest
    const shot={aimRadians:0,cueSpeedMps:2.7,tipSide:0,tipTop:0,elevationRadians:0,declaration:{kind:'none'}}
    await result(active,command(active,'shot.commit',{shot}))
    await Promise.all([host,guest].map(c=>c.until(s=>s.lastShotId&&['AIMING','DECISION'].includes(s.authoritativePhase))))
    const rankings=[a,b].map(p=>next(p,m=>m.results.length===2))
    const concede=command(guest,'match.concede',{scope:'frame',confirmed:true})
    await result(guest,concede);await result(guest,concede)
    for(const board of await Promise.all(rankings)){
      assert.deepEqual(board.results.map(r=>[r.name,r.sport,r.played,r.wins]),[['Aster','pool',1,1],['Birch','pool',1,0]])
      assert.equal(board.friends[0].presence,'In club')
    }
    const again=next(a,m=>m.friends[0].presence==='Playing')
    await Promise.all([host,guest].map(c=>result(c,command(c,'match.rematch_vote'))));await again
    await Promise.all([host,guest].map(c=>c.until(s=>s.authoritativePhase==='AIMING')))
    const second=next(a,m=>m.results.every(r=>r.played===2))
    await result(host,command(host,'match.concede',{scope:'frame',confirmed:true}));await second
    const offline=next(a,m=>m.friends.some(f=>f.presence==='Offline'));b.ws.close();await offline
    for(const ws of sockets)ws.close();await app.close();app=await launch()
    const returned=await member(app.port,'Aster',a.pass);sockets.push(returned.ws)
    const saved=await returned.after(m=>m.t==='club',0);assert.equal(saved.results.find(r=>r.code===a.id).wins,1);assert.equal(saved.friends[0].presence,'Offline')
  }finally{for(const ws of sockets)ws.terminate();await app.close();await admin.query('DROP DATABASE '+db+' WITH (FORCE)');await admin.end()}
})
