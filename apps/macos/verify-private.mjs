import {spawn} from 'node:child_process'
import {access,mkdir,readFile,rm,mkdtemp,writeFile} from 'node:fs/promises'
import {setTimeout as delay} from 'node:timers/promises'
import {randomUUID} from 'node:crypto'
import {createRequire} from 'node:module'
import assert from 'node:assert/strict'
import net from 'node:net'
import path from 'node:path'
import {chromium} from 'playwright-core'
import {powerToSpeed} from '../../packages/domain/index.ts'

const {Client}=createRequire(new URL('../server/package.json',import.meta.url))('pg')
const base='/Volumes/External SSD/ROOKIE'
const appPath=process.argv.slice(2).find(arg=>!arg.startsWith('--'))||path.join(base,'ROOKIE.app')
const both=process.argv.includes('--both'),wireless=process.argv.includes('--wifi')
await access(path.join(appPath,'Contents','MacOS','ROOKIE'))
await access(base)
await mkdir(path.join(base,'qa-tmp'),{recursive:true})
const adminUrl=new URL(process.env.ROOKIE_TEST_ADMIN_URL||'postgresql://localhost/postgres?host=%2Ftmp')
assert(['127.0.0.1','localhost','[::1]'].includes(adminUrl.hostname))
const admin=new Client({connectionString:adminUrl.href})
await admin.connect()

async function verify(){
  const scratch=await mkdtemp(path.join(base,'qa-tmp','mac-private-'))
  const database='rookie_native_test_'+randomUUID().replaceAll('-','')
  const dbUrl=new URL(adminUrl);dbUrl.pathname='/'+database
  let app,ended,browser,db
  async function until(probe,what,seconds=45){
    const deadline=Date.now()+seconds*1000
    while(Date.now()<deadline){
      const value=await probe()
      if(value)return value
      if(app?.exitCode!==null||app?.signalCode)throw Error('Native app closed before '+what)
      await delay(120)
    }
    throw Error('Timed out waiting for '+what)
  }
  try{
    const probe=net.createServer()
    await new Promise((resolve,reject)=>probe.once('error',reject).listen(Number(process.env.ROOKIE_VERIFY_PORT||0),'127.0.0.1',resolve))
    const port=probe.address().port
    await new Promise(resolve=>probe.close(resolve))
    await admin.query('CREATE DATABASE '+database)
    db=new Client({connectionString:dbUrl.href});await db.connect()
    app=spawn(path.join(appPath,'Contents/MacOS/ROOKIE'),['--verify',scratch,'--verify-private',...(wireless?['--verify-wifi']:[])],{
      env:{...process.env,ROOKIE_DATABASE_URL:dbUrl.href,ROOKIE_NATIVE_QA_PORT:String(port)},stdio:'ignore',
    })
    ended=new Promise(resolve=>app.once('exit',resolve))
    const invite=await until(()=>readFile(path.join(scratch,'qa-join.tmp'),'utf8').catch(()=>null),'room invitation')
    if(wireless)assert.match(new URL(invite).hostname,/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/)
    browser=await chromium.launch({channel:'chrome',headless:true})
    const guest=await browser.newPage()
    // Only capture public projected seat state and settled shot identifiers. Bearer frames remain in memory.
    let opener
    const settled=new Set()
    guest.on('websocket',ws=>ws.on('framereceived',({payload})=>{
      if(typeof payload!=='string')return
      const msg=JSON.parse(payload)
      if(msg.type==='snapshot'&&msg.authoritativePhase==='AIMING'&&msg.rulesState?.isBreak)opener??=msg.rulesState.active
      if(msg.type==='shot.settled')settled.add(msg.shotId)
    }))
    await guest.goto(invite).catch(()=>{throw Error('Guest failed to open the private invitation')})
    await guest.getByRole('button',{name:'Join table',exact:true}).click()
    await guest.getByRole('button',{name:'Ready',exact:true}).click()
    await guest.locator('.online-court[data-seat=B1]').waitFor()
    await until(()=>opener,'public opening draw')
    assert(['A1','B1'].includes(opener))
    if(opener==='B1'){
      const power=guest.getByRole('slider',{name:'Online shot power'})
      await guest.locator('.active-network-table .strike:enabled').waitFor()
      if(!await power.isVisible())await guest.getByRole('button',{name:'Power and spin',exact:true}).click()
      await power.focus();await power.press('Home')
      assert.equal(await power.inputValue(),'1')
      await guest.locator('.online-court[data-active=B1] button.strike:enabled').click()
    }
    const nativeShot=await until(()=>readFile(path.join(scratch,'qa-native-stroke.tmp'),'utf8').catch(()=>null),'native physical stroke',65)
    assert(/^[\w-]{16,80}$/.test(nativeShot))
    await until(()=>settled.has(nativeShot),'guest settlement for the native stroke')
    await guest.locator('.last-shot[data-shot-id="'+nativeShot+'"]').waitFor({timeout:12000})
    // Match the independent UI and wire observations to the durable seat, command and settlement.
    const {rows}=await db.query(`SELECT s.id,c.seat,s.stage,s.input->'rules'->>'active' AS turn,
      (s.input->'shot'->>'cueSpeedMps')::float8 AS speed,s.next_state->'rulesState'->'reasons' AS reasons,
      (SELECT count(*)::int FROM rookie_private.events e WHERE e.room_id=s.room_id AND e.kind='shot.settled'
       AND e.detail->>'shotId'=s.id) AS settlements
      FROM rookie_private.shots s JOIN rookie_private.commands c ON c.room_id=s.room_id AND c.id=s.id
      ORDER BY (c.ack->>'acceptedRevision')::int`)
    assert.deepEqual(rows.map(r=>r.seat),opener==='B1'?['B1','A1']:['A1'])
    assert.equal(rows.at(-1).id,nativeShot)
    assert(rows.every(r=>r.stage==='settled'&&r.turn===r.seat&&r.settlements===1))
    if(opener==='B1'){
      assert(Math.abs(rows[0].speed-powerToSpeed(1))<1e-8)
      assert(rows[0].reasons.includes('INSUFFICIENT_BREAK_SPREAD'))
    }
    await writeFile(path.join(scratch,'qa-guest-confirmed.tmp'),'confirmed',{mode:0o600})
    await Promise.race([ended,delay(9000).then(()=>{if(app.exitCode===null)throw Error('Native app failed to exit')})])
    const receipt=JSON.parse(await readFile(path.join(scratch,'mac-private.json'),'utf8'))
    assert.equal(receipt.wirelessInvitation,wireless);assert(receipt.passed);assert.equal(receipt.openingSeat,opener)
    assert.equal(receipt.nativeAcceptedRerackChoice,opener==='B1')
    const accessible=await fetch('http://127.0.0.1:'+port+'/api/health',{signal:AbortSignal.timeout(500)}).then(()=>true,()=>false)
    assert.equal(accessible,false)
    return {...receipt,guest:'Independent Chrome context',settledSeatSequence:rows.map(r=>r.seat),
      exactlyOnceDurableSettlements:true,guestObservedNativeSettlement:true,childListenerClosedOnQuit:true,
      ...(port===4191?{verifiedDefaultPort:port}:{})}
  }finally{
    if(app&&app.exitCode===null&&!app.signalCode){app.kill('SIGTERM');await Promise.race([ended,delay(4000)])}
    await browser?.close();await db?.end()
    await admin.query('DROP DATABASE IF EXISTS '+database+' WITH (FORCE)')
    await rm(scratch,{recursive:true,force:true})
  }
}

try{
  const samples=[],seen=new Set()
  for(let i=0;i<(both?20:1);i++){
    const receipt=await verify()
    samples.push(receipt);seen.add(receipt.openingSeat);console.log('Verified opening draw',receipt.openingSeat,'settled seats',receipt.settledSeatSequence.join(', '))
    if(!both||seen.size===2)break
  }
  if(both)assert.equal(seen.size,2,'Both natural opening draws did not occur within 20 rooms')
  const pack=JSON.parse(await readFile(path.join(appPath,'Contents/Resources/Game/offline.json'),'utf8'))
  await mkdir('docs/evidence/native',{recursive:true})
  const summary={...samples.at(-1),release:pack.id,verifiedOpeningSeats:[...seen].sort(),
    draws:samples.map(s=>({openingSeat:s.openingSeat,settledSeatSequence:s.settledSeatSequence,nativeAcceptedRerackChoice:s.nativeAcceptedRerackChoice}))}
  await writeFile('docs/evidence/native/private.json',JSON.stringify(summary,null,2)+'\n')
}finally{await admin.end()}
