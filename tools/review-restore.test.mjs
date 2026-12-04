import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createRequire} from 'node:module'
import {promisify} from 'node:util'
import {execFile} from 'node:child_process'
import {mkdtemp,mkdir,rm,stat,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {startServer} from '../apps/server/main.mjs'
import {client,command,result,headers,origin} from '../apps/server/tests/clients.mjs'
const run=promisify(execFile),{Client}=createRequire(new URL('../apps/server/package.json',import.meta.url))('pg')
test('ACC-060 a real PostgreSQL dump taken while an accepted shot is pending restores and settles exactly once',{timeout:50000},async()=>{
  const adminUrl=new URL(process.env.ROOKIE_TEST_ADMIN_URL??'postgresql://127.0.0.1/postgres')
  assert.ok(['localhost','127.0.0.1','[::1]'].includes(adminUrl.hostname),'This test creates disposable databases on loopback only')
  const root=process.env.ROOKIE_TEST_TMPDIR||tmpdir();await mkdir(root,{recursive:true})
  const scratch=await mkdtemp(join(root,'rookie-restore-drill-')),dump=join(scratch,'pending.dump')
  const admin=new Client({connectionString:adminUrl.href});await admin.connect()
  const dbs=[],sockets=[];let original,restored,unblock
  async function newDB(){
    const name='rookie_restore_qa_'+randomUUID().replaceAll('-',''),url=new URL(adminUrl);url.pathname='/'+name
    await admin.query('CREATE DATABASE '+name);dbs.push(name);return url
  }
  const start=db=>startServer({databaseUrl:db.href,port:0,origins:[origin]})
  async function bind(app,auth){const c=await client(app.port,auth);sockets.push(c.ws);return c}
  async function state(app,room,shot){
    const q=await app.authority.db.pool.query(`SELECT s.stage,s.trace_hash AS hash,s.next_state->'rulesState' AS rules,s.next_state->'balls' AS balls,
      (SELECT count(*)::int FROM rookie_private.events WHERE room_id=$1 AND kind='shot.settled') AS settlements,
      (SELECT count(*)::int FROM rookie_private.commands WHERE room_id=$1 AND id=$2) AS receipts FROM rookie_private.shots s WHERE room_id=$1 AND id=$2`,[room,shot]);return q.rows[0]
  }
  try{
    const src=await newDB(),dst=await newDB();original=await start(src)
    const host=await(await headers(original.port,'POST','/api/rooms',{sport:'pool'})).json()
    const join=await(await headers(original.port,'POST','/api/rooms/'+host.matchId+'/join',{inviteToken:host.inviteToken})).json()
    const a=await bind(original,host),b=await bind(original,join),base=await a.until(e=>e.type==='snapshot'&&e.seats.every(s=>s.connected))
    await Promise.all([a,b].map(c=>result(c,command(c,'room.ready',{},base))))
    const initial=await a.until(e=>e.type==='snapshot'&&e.authoritativePhase==='AIMING')
    const striker=initial.rulesState.active==='A1'?a:b;await striker.until(e=>e.type==='snapshot'&&e.authoritativePhase==='AIMING')
    const pending=new Promise(ok=>{unblock=ok}),reserve=original.authority.workers.reserve.bind(original.authority.workers)
    original.authority.workers.reserve=()=>{const t=reserve();return t&&{...t,run:async(...v)=>{await pending;return t.run(...v)}}}
    const shot=command(striker,'shot.commit',{shot:{aimRadians:0,cueSpeedMps:1.4,elevationRadians:0,tipSide:0,tipTop:0,declaration:{kind:'none'}}})
    const ack=await result(striker,shot),startState=await state(original,host.matchId,shot.commandId)
    assert.equal(startState.stage,'accepted');assert.equal(startState.settlements,0)
    await run('pg_dump',['--format=custom','--no-owner','--no-acl','--schema=rookie_private','--file',dump,src.href])
    const dumpBytes=(await stat(dump)).size;await run('pg_restore',['--exit-on-error','--single-transaction','--no-owner','--no-acl','--dbname',dst.href,dump])
    unblock();await striker.until(e=>e.type==='snapshot'&&e.lastShotId===shot.commandId&&e.authoritativePhase!=='PLAYING')
    const reference=await state(original,host.matchId,shot.commandId);assert.equal(reference.stage,'settled')
    const startAt=Date.now();restored=await start(dst)
    const resumed=await bind(restored,striker.auth);await resumed.until(e=>e.type==='snapshot'&&e.lastShotId===shot.commandId&&e.authoritativePhase!=='PLAYING')
    const repeated=await result(resumed,shot);assert.equal(repeated.acceptedAt,ack.acceptedAt)
    const observed=await state(restored,host.matchId,shot.commandId);assert.deepEqual(observed,reference);assert.equal(observed.settlements,1);assert.equal(observed.receipts,1)
    const data={date:new Date().toISOString(),tool:(await run('pg_dump',['--version'])).stdout.trim(),source:'Fresh synthetic two-seat WebSocket room in disposable local database',stageAtBackup:startState.stage,
      dumpBytes,restoreToSettledAndReconnectedMs:Date.now()-startAt,originalTraceSha256:reference.hash,restoredTraceSha256:observed.hash,originalAcceptanceReused:true,identicalPostRulingTableAndRules:true,settlements:observed.settlements,commitReceipts:observed.receipts}
    await writeFile(new URL('../docs/evidence/review/restore-drill.json',import.meta.url),JSON.stringify(data,null,2)+'\n');console.log(JSON.stringify(data))
  }finally{
    unblock?.();sockets.forEach(s=>s.terminate());await Promise.allSettled([original?.close(),restored?.close()])
    try{for(const db of dbs.reverse())await admin.query('DROP DATABASE '+db)}finally{await admin.end();await rm(scratch,{recursive:true,force:true})}
  }
})
