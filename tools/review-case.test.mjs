import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile,mkdtemp,writeFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {spawnSync} from 'node:child_process'
import {gunzipSync,gzipSync} from 'node:zlib'
import {randomUUID} from 'node:crypto'
import {reviewCase,digest} from './review-case.mjs'
import {loadBilliards} from '../packages/physics/solve.ts'
import {sampleShot} from '../packages/physics/sample.ts'
import {freshState,packageShot,transition} from '../apps/server/match.mjs'
import {wireDeclaration} from '../packages/protocol/index.ts'
import {shot,ball} from '../packages/physics/tests/corpus.mjs'
const wasm=await readFile(new URL('../packages/physics/rookie-billiards.wasm',import.meta.url))
const solve=await loadBilliards(Uint8Array.from(wasm).buffer)
async function fixture(sport){
  const room=freshState(randomUUID(),sport);room.currentShotId=randomUUID()
  const input={sport,shot:shot(0,2.1),balls:room.balls,rules:room.rulesState,declaration:{}}
  const trace=await solve(input),{bytes,hash,next}=await packageShot(room,input,trace)
  const receipt=JSON.parse(JSON.stringify({version:1,roomId:room.matchId,shotId:room.currentShotId,config:room.matchConfig,configFingerprint:room.configFingerprint,input,
    startAt:1700000000000,endAt:1700000000000+Math.ceil(trace.duration*1000),traceHash:hash,settlement:{balls:next.balls,rulesState:next.rulesState,authoritativePhase:next.authoritativePhase}}))
  return {bytes,receipt}
}
const pool=await fixture('pool'),snooker=await fixture('snooker')
const mutate=(original,edit)=>{const w=JSON.parse(gunzipSync(original));edit(w);return gzipSync(JSON.stringify(w))}
test('v1 retained singles pool and snooker samples, events and authority sporting settlement reproduce',async()=>{
  for(const {bytes,receipt} of [pool,snooker]){
    const result=await reviewCase(bytes,{receipt,expectedHash:digest(bytes),atSeconds:.1,events:true})
    assert.equal(result.traceStatus,'EXACT_MATCH');assert.equal(result.ruleStatus,'MATCHED');assert.ok(result.storedPose.balls.length>1);assert.equal(result.events.length,result.eventCount)
  }
})
test('an uncalled club pot and a declared open-table safety reproduce from the exact accepted wire stroke',async()=>{
  for(const casual of [false,true]){
    const room=freshState(randomUUID(),'pool','singles','disabled',casual?{poolCalls:'black'}:{})
    room.authoritativePhase='AIMING'
    Object.assign(room.rulesState,{isBreak:false,inHand:null,removed:casual?[]:[1,2,3,4,5,6,7]})
    room.balls=casual ? [ball(0,-.29,0),ball(3,.30,0),ball(10,-.4,.5)]
      : [ball(0,-.1,-.20),ball(8,-.1,.05),ball(10,.3,0)]
    const physical=casual ? shot(-Math.PI/2,1.95) : shot(0,2)
    const declaration=casual?{}:{safety:true,temporaryClaim:'solids'}
    const cmd={type:'shot.commit',commandId:randomUUID(),expectedRevision:room.revision,
      configFingerprint:room.configFingerprint,turnId:room.turnId,
      shot:{...physical,elevationRadians:0,declaration:wireDeclaration(declaration)}}
    const input=transition(room,room.rulesState.active,cmd,true)
    assert.deepEqual(input.declaration,declaration)
    const trace=await solve(input)
    const {bytes,hash,next}=await packageShot(room,input,trace)
    assert.equal(next.rulesState.foul,false)
    assert.deepEqual(next.rulesState.reasons,[casual?'OPEN_TABLE_POT':'SAFETY_DECLARED'])
    const receipt=JSON.parse(JSON.stringify({version:1,roomId:room.matchId,shotId:cmd.commandId,config:room.matchConfig,
      configFingerprint:room.configFingerprint,input,traceHash:hash,startAt:0,endAt:Math.ceil(trace.duration*1000),settlement:next}))
    const reviewed=await reviewCase(bytes,{receipt,expectedHash:hash})
    assert.equal(reviewed.ruleStatus,'MATCHED')
    assert.equal(reviewed.traceStatus,'EXACT_MATCH')
    if(casual){
      const different=structuredClone(receipt)
      delete different.input.rules.poolCalls
      await assert.rejects(reviewCase(bytes,{receipt:different}),/state differs from the match profile/)
    }
  }
})
test('rejects independent digest, event corruption, altered sampled path, and false sporting score',async()=>{
  await assert.rejects(reviewCase(pool.bytes,{expectedHash:'0'.repeat(64)}),/digest mismatch/)
  await assert.rejects(reviewCase(mutate(pool.bytes,w=>w.trace.events[0].energy=150)),/events differs/)
  const geometry=mutate(pool.bytes,w=>{const f=w.trace.frames[0],data=Buffer.from(f.data,'base64');data.writeDoubleLE(.001,8);f.data=data.toString('base64')})
  await assert.rejects(reviewCase(geometry),/trajectory differs/)
  const receipt=structuredClone(snooker.receipt);receipt.settlement.rulesState.score.A+=3
  await assert.rejects(reviewCase(snooker.bytes,{receipt}),/ruling differs/)
  const cfg=structuredClone(pool.receipt);cfg.config.assistance='fabricated';await assert.rejects(reviewCase(pool.bytes,{receipt:cfg}),/fingerprint differs/)
})
test('unknown historic physics pin exposes the recorded trajectory without re-adjudicating it',async()=>{
  const unknown=mutate(pool.bytes,w=>w.trace.physicsHash='f'.repeat(64))
  const original=await reviewCase(pool.bytes,{atSeconds:.4}),historical=await reviewCase(unknown,{atSeconds:.4})
  assert.deepEqual(historical.storedPose,original.storedPose);assert.equal(historical.traceStatus,'ARCHIVED_BUILD_REQUIRED')
  await assert.rejects(reviewCase(unknown,{atSeconds:99}),/outside the replay/)
  await assert.rejects(reviewCase(mutate(pool.bytes,w=>w.traceVersion=77)),/Unsupported replay codec/)
  await assert.rejects(reviewCase(mutate(pool.bytes,w=>w.trace.frames[0].data='////')),/Invalid keyframe encoding/)
})
test('ACC-032 maximum-speed side/top/draw samples keep angular interpolation unambiguous in each sport',async()=>{
  let pairs=0,minimumDot=1,maximumAngle=0,aboveHalfTurn=0
  for(const sport of ['pool','snooker'])for(const [side,top] of [[1,0],[-1,0],[0,1],[0,-1],[.7,.7],[-.7,-.7]]){
    const trace=await solve({sport,balls:[ball(0,.08,0)],shot:shot(.27,6.5,side,top)})
    const d=trace.frames[0].data
    for(let j=9;j<d.length;j+=9){
      const before=Array.from(d.slice(j-5,j-1)),after=Array.from(d.slice(j+4,j+8));assert.ok(Math.abs(Math.hypot(...after)-1)<1e-9)
      const dot=before.reduce((v,a,i)=>v+a*after[i],0);minimumDot=Math.min(minimumDot,dot);maximumAngle=Math.max(maximumAngle,2*Math.acos(Math.min(1,dot)))
      assert.ok(dot>-.5,'Each recorded interval stays comfortably below a full turn')
      const middle=sampleShot(trace,(d[j-9]+d[j])/2)[0].q
      assert.ok(Math.abs(Math.hypot(...middle)-1)<1e-9)
      const firstHalf=middle.reduce((n,v,i)=>n+v*before[i],0),secondHalf=middle.reduce((n,v,i)=>n+v*after[i],0)
      const expected=Math.sqrt((1+Math.min(1,dot))/2)
      assert.ok(Math.abs(firstHalf-expected)<1e-8&&Math.abs(secondHalf-expected)<1e-8,'Sampled rotation must maintain recorded spin direction at constant angular rate')
      if(dot<0)aboveHalfTurn++;pairs++
    }
  }
  assert.ok(aboveHalfTurn>0,'Corpus exercises actual greater-than-half-turn snooker intervals')
  console.log('Angular pairs',pairs,'over half turn',aboveHalfTurn,'minimum dot',minimumDot,'maximum step radians',maximumAngle)
})
test('release integrity recomputes recorded bytes and rejects a modified shell',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'rookie-release-test-'))
  try{
    await Promise.all([writeFile(join(dir,'index.html'),'<head></head>'),writeFile(join(dir,'test.wasm'),wasm)])
    const pack=spawnSync(process.execPath,[decodeURIComponent(new URL('./offline-pack.mjs',import.meta.url).pathname),dir],{encoding:'utf8'})
    assert.equal(pack.status,0,pack.stderr)
    const cli=new URL('./review-release.mjs',import.meta.url).pathname
    const check=()=>spawnSync(process.execPath,[decodeURIComponent(cli),dir],{encoding:'utf8'})
    const valid=check();assert.equal(valid.status,0,valid.stderr);assert.equal(JSON.parse(valid.stdout).eligibility,'REQUIRES_INDEPENDENT_REVIEW')
    await writeFile(join(dir,'index.html'),Buffer.from('tampered'));const bad=check();assert.equal(bad.status,1);assert.match(bad.stderr,/Asset integrity mismatch/)
  }finally{await rm(dir,{recursive:true,force:true})}
})
