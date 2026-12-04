import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createLayout,powerToSpeed} from '../../packages/domain/index.ts'
import {loadBilliards} from '../../packages/physics/solve.ts'
import {openingDraft} from '../../packages/practice/opening.ts'
import {makeSetup,evaluate} from '../../packages/practice/drills.ts'
import {liveFraming} from '../../packages/renderer/src/live-framing.ts'
import {backswing,pullPower,engageMs} from '../../packages/practice/measured-stroke.ts'
import {initialMatch,settleMatch} from '../../packages/rules/index.ts'

const wasm=await readFile(new URL('../../packages/physics/rookie-billiards.wasm',import.meta.url))
const solve=await loadBilliards(Uint8Array.from(wasm).buffer)
test('the opening visit clears from actual consecutive leaves with the grounded worker artifact',async()=>{
  const setup=makeSetup('pool','opening')
  assert.equal(setup.balls.length,8)
  const visit=[
    [setup.angle,42,[[1,'foot-right']]],
    [2.635695173022568,42,[[8,'side-left']]],
    [.6202318527948665,42,[[10,'side-left']]],
    [-.6135146052380788,60,[[3,'foot-left']]],
    [2.107926229463467,42,[[2,'head-left'],[5,'head-left']]],
    [-.14725852730945752,42,[[12,'foot-left']]],
  ]
  let balls=setup.balls,remaining=7
  for(const [angle,power,expected] of visit){
    const trace=await solve({sport:'pool',balls,shot:{aimRadians:angle,cueSpeedMps:powerToSpeed(power),tipTop:0,tipSide:0}})
    const pots=trace.events.filter(e=>e.type==='pocket').map(e=>[e.ball,e.pocket])
    assert.deepEqual(pots,expected)
    remaining-=pots.length
    assert.equal(evaluate('opening',trace,null).complete,remaining===0)
    const framing=liveFraming(trace)
    assert.equal(framing(0),null);assert.equal(framing(trace.duration),null)
    const middle=framing(trace.duration/2)
    assert.ok(middle&&Math.abs(middle.x)<.058&&Math.abs(middle.y)<.115)
    balls=trace.settled
    assert.equal(balls.filter(b=>b.id&&!b.pocketed).length,remaining)
    assert.ok(!balls.find(b=>!b.id).pocketed)
  }
})
test('measured stroke strength and cue travel increase together and saturate at full draw',()=>{
  assert.equal(pullPower(engageMs),1)
  let previous=0
  for(let elapsed=engageMs;elapsed<=engageMs+1200;elapsed+=8){
    const power=pullPower(elapsed)
    assert.ok(power>=previous&&power<=100&&backswing(power)>=backswing(previous));previous=power
  }
  assert.equal(pullPower(1320),100);assert.equal(pullPower(16000),100)
  assert.ok(Math.abs(backswing(100)-.210)<1e-12)
})
async function opening(sport,balls){
  const {angle,power,side,top}=openingDraft(sport,balls)
  return solve({sport,balls,shot:{aimRadians:angle,cueSpeedMps:powerToSpeed(power),tipSide:side,tipTop:top}})
}

test('pool break finds the apex after renumbering and spreads both halves of the rack',async()=>{
  const balls=createLayout('pool','rack').reverse().map(b=>({...b,id:b.id===1?12:b.id===12?1:b.id}))
  const trace=await opening('pool',balls)
  const first=trace.events.find(e=>e.type==='ball')
  assert.equal(first.ball,0);assert.equal(first.other,12)
  const spread=trace.settled.filter(b=>b.id&&Math.abs(b.x)>.32)
  assert(spread.some(b=>b.x<0)&&spread.some(b=>b.x>0))
  assert.equal(settleMatch(initialMatch('pool'),trace,{}).foul,false)
})

test('snooker opening feathers an outside red and returns the white to baulk on both sides',async()=>{
  for(const mirror of [false,true]){
    const balls=createLayout('snooker','rack').map(b=>!b.id&&mirror?{...b,x:-b.x}:b)
    const trace=await opening('snooker',balls)
    const first=trace.events.find(e=>e.type==='ball')
    assert.equal(first.ball,0);assert(first.other>0&&first.other<=15)
    const white=trace.settled.find(b=>!b.id)
    assert(!white.pocketed&&white.y<-1.05)
    assert(trace.events.filter(e=>e.type==='cushion'&&!e.ball).length>=2)
    assert.equal(settleMatch(initialMatch('snooker'),trace,{}).foul,false)
  }
})
