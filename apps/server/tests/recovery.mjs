import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import pg from 'pg'
import {startServer} from '../main.mjs'
import {mkdtemp,writeFile,mkdir,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {freshState,projectBoard,configFor,fingerprints,layout} from '../match.mjs'
import {recoverShot} from '../recover.mjs'
import {client,command,result,snapshot,headers,origin} from './clients.mjs'

test('respotted black draw has identical evidence when the same durable shot is recomputed',()=>{
  const room=freshState(randomUUID(),'snooker','doubles');room.currentShotId=randomUUID()
  const m={...room.rulesState,pending:['START_A1','START_B1','START_A2','START_B2'],reasons:['RESPOTTED_BLACK_DRAW'],revision:101}
  const first=projectBoard(room,structuredClone(m),room.balls),again=projectBoard(JSON.parse(JSON.stringify(room)),structuredClone(m),room.balls)
  assert.deepEqual(first.drawReceipt,again.drawReceipt);assert.equal(first.rulesState.active,again.rulesState.active)
  assert.equal(first.drawReceipt.shotId,room.currentShotId);assert.equal(first.drawReceipt.side,first.rulesState.side)
})
test('stopped authority retries a pre-version accepted shot, voids without penalty and safely suspends a future rack version',{timeout:45000},async()=>{
  const adminUrl=new URL(process.env.ROOKIE_TEST_ADMIN_URL??'postgresql://127.0.0.1/postgres')
  assert(['localhost','127.0.0.1','[::1]'].includes(adminUrl.hostname))
  const name='rookie_recover_test_'+randomUUID().replaceAll('-',''),db=new URL(adminUrl);db.pathname='/'+name
  const admin=new pg.Client({connectionString:adminUrl.href});await admin.connect();await admin.query('CREATE DATABASE '+name)
  let app,port=0;const sockets=[]
  const staticRoot=await mkdtemp(path.join(tmpdir(),'rookie-static-test-'))
  await mkdir(path.join(staticRoot,'assets'))
  async function writeVersion(id){
    const name='assets/main-'+id+'.js'
    await writeFile(path.join(staticRoot,name),'const generation="'+id+'"')
    await writeFile(path.join(staticRoot,'index.html'),'<meta name="rookie-build" content="'+id+'"><script src="/'+name+'"></script>')
    await writeFile(path.join(staticRoot,'offline.json'),JSON.stringify({id,entries:[{url:name}]}))
    return '/'+name
  }
  const v1=await writeVersion('1111111111111111')
  async function start(){app=await startServer({databaseUrl:db.href,port,staticRoot,origins:[origin],publicOrigin:'https://table.example.invalid'});port=app.port}
  const post=(p,b)=>headers(port,'POST',p,b)
  async function join(auth){const c=await client(port,auth);sockets.push(c.ws);return c}
  try{
    await start()
    // Exercise proxy-facing Host and HTTPS Origin through a real local TCP socket. An actual TLS proxy is external.
    const http=await import('node:http')
    async function viaProxy(hostHeader,originHeader){
      return await new Promise((resolve,reject)=>{const req=http.get({host:'127.0.0.1',port,path:'/api/health',headers:{Host:hostHeader,Origin:originHeader}},res=>{res.resume();resolve(res.statusCode)});req.on('error',reject)})
    }
    assert.equal(await viaProxy('table.example.invalid','https://table.example.invalid'),200)
    assert.equal(await viaProxy('127.0.0.1:'+port,'https://table.example.invalid'),403)
    assert.equal(await viaProxy('table.example.invalid','https://other.example.invalid'),403)
    const remote=route=>'http://127.0.0.1:'+port+route
    assert((await(await fetch(remote('/'))).text()).includes(v1))
    assert.equal((await fetch(remote(v1))).status,200)
    const v2=await writeVersion('2222222222222222')
    assert((await(await fetch(remote('/'))).text()).includes(v2))
    assert.equal((await fetch(remote(v2))).status,200)
    assert.equal((await fetch(remote(v1))).status,404)
    await writeFile(path.join(staticRoot,'index.html'),'<title>Incomplete new shell</title>')
    assert.equal((await fetch(remote('/'))).status,503)
    await writeVersion('2222222222222222')
    const fixtures=[]
    for(const mode of ['retry','void']){
      const host=await(await post('/api/rooms',{sport:'pool'})).json()
      if(mode==='retry'){
        // A pre-upgrade room fixture. The API enrollment, acceptance, worker fault,
        // stopped-server recovery, full Wasm replay and retry below stay real.
        const fixture=await app.authority.room(app.authority.db.pool,host.matchId)
        const cfg=configFor('pool',fixture.matchConfig.rackSeed,'singles','disabled',{})
        fixture.matchConfig=cfg;fixture.configFingerprint=fingerprints(cfg);fixture.balls=layout('pool',cfg.rackSeed,1)
        await app.authority.db.pool.query('UPDATE rookie_private.rooms SET state=$2 WHERE id=$1',[host.matchId,fixture])
      }
      const guest=await(await post('/api/rooms/'+host.matchId+'/join',{inviteToken:host.inviteToken})).json()
      const a=await join(host),b=await join(guest)
      const base=await a.until(e=>e.type==='snapshot'&&e.seats.every(s=>s.connected))
      await Promise.all([a,b].map(c=>result(c,command(c,'room.ready',{},base))))
      const initial=await a.until(e=>e.type==='snapshot'&&e.authoritativePhase==='AIMING')
      const c=initial.rulesState.active==='A1'?a:b
      await c.until(e=>e.type==='snapshot'&&e.authoritativePhase==='AIMING')
      // Induce an actual rejected worker promise after acceptance. PostgreSQL, WS, and recovery run normally.
      app.authority.workers.reserve=()=>({run:async()=>{throw Error('Injected worker exit')},release(){}})
      const shot=command(c,'shot.commit',{shot:{aimRadians:0,cueSpeedMps:3.5,elevationRadians:0,tipSide:0,tipTop:0,declaration:{kind:'none'}}})
      const ack=await result(c,shot)
      const suspended=await c.until(e=>e.type==='snapshot'&&e.authoritativePhase==='SUSPENDED')
      assert.equal(suspended.recoveryReason,'SIMULATION_FAILED');assert.deepEqual(suspended.rulesState,initial.rulesState)
      assert.deepEqual(suspended.balls,initial.balls);assert.equal(suspended.currentShotId,shot.commandId)
      fixtures.push({c,mode,id:host.matchId,shot,ack,before:initial})
    }
    const f=fixtures[0]
    await assert.rejects(recoverShot(db.href,f.id,f.shot.commandId,'retry'),/already owns/)
    const futureHost=await(await post('/api/rooms',{sport:'pool'})).json()
    const futureRoom=await app.authority.room(app.authority.db.pool,futureHost.matchId)
    futureRoom.matchConfig.poolRackProfile='fixture-future-pool-rack'
    futureRoom.configFingerprint=fingerprints(futureRoom.matchConfig)
    await app.authority.db.pool.query('UPDATE rookie_private.rooms SET state=$2 WHERE id=$1',[futureHost.matchId,futureRoom])
    await app.close();app=null
    for(const f of fixtures)await recoverShot(db.href,f.id,f.shot.commandId,f.mode)
    await start()
    const unsupported=await join(futureHost)
    const held=await unsupported.until(e=>e.type==='snapshot'&&e.authoritativePhase==='SUSPENDED')
    assert.equal(held.recoveryReason,'VERSION_UNAVAILABLE')
    assert.equal(held.configFingerprint,futureRoom.configFingerprint)
    assert.deepEqual(held.matchConfig,futureRoom.matchConfig)
    assert.deepEqual(held.rulesState,futureRoom.rulesState)
    assert.deepEqual(held.balls,futureRoom.balls)
    for(const f of fixtures){
      const c=await join(f.c.auth)
      const end=await c.until(e=>e.type==='snapshot'&&(f.mode==='retry'?e.lastShotId===f.shot.commandId:e.authoritativePhase==='AIMING'))
      assert.deepEqual(end.matchConfig,f.before.matchConfig)
      assert.equal(end.configFingerprint,f.before.configFingerprint)
      if(f.mode==='retry')assert(!Object.hasOwn(end.matchConfig,'poolRackProfile'))
      const copy=await result(c,f.shot);assert.equal(copy.acceptedAt,f.ack.acceptedAt)
      const from=c.log.length;c.send({type:'command.status',commandId:f.shot.commandId})
      const receipt=await c.until(e=>e.type==='command.accepted'&&!!e.stage,from)
      assert.equal(receipt.stage,f.mode==='retry'?'settled':'void')
      const count=await app.authority.db.pool.query("SELECT count(*) AS n FROM rookie_private.events WHERE room_id=$1 AND kind='shot.settled'",[f.id])
      assert.equal(count.rows[0].n,f.mode==='retry'?'1':'0')
      if(f.mode==='void'){assert.deepEqual(end.rulesState,f.before.rulesState);assert.deepEqual(end.balls,f.before.balls)}
    }
  }finally{
    sockets.forEach(ws=>ws.terminate());await app?.close();await admin.query('DROP DATABASE '+name);await admin.end();await rm(staticRoot,{recursive:true,force:true})
  }
})
