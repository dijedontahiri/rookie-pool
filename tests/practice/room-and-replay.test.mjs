import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createLayout,guidedAim,powerToSpeed,TABLES } from '../../packages/domain/index.ts'
import { loadBilliards } from '../../packages/physics/solve.ts'
import { sampleShot,trackPoint } from '../../packages/physics/sample.ts'
import { replayPassage } from '../../packages/renderer/src/replay-director.ts'
import { contactFor } from '../../packages/renderer/src/sightline.ts'
import { roomPath,tableSounds } from '../../packages/audio/room.ts'
import { liveFraming } from '../../packages/renderer/src/live-framing.ts'

const artifact=await readFile(new URL('../../packages/physics/rookie-billiards.wasm',import.meta.url))
const simulate=await loadBilliards(Uint8Array.from(artifact).buffer)
const ball=(id,x,y)=>({id,x,y,pocketed:false})
const stroke=(sport,balls,aimRadians,cueSpeedMps)=>simulate({sport,balls,shot:{aimRadians,cueSpeedMps,tipSide:0,tipTop:0}})
for(const sport of ['pool','snooker']){
  test(sport+' shot clocks and camera stay on the recorded capture across seeks',async()=>{
    const trace=await stroke(sport,createLayout(sport,'guided'),guidedAim(sport),powerToSpeed(42))
    const cut=replayPassage(trace),event=trace.events.find(e=>e.type==='pocket')
    assert.equal(cut.kind,'pocket');assert.equal(cut.event,event)
    const first=cut.at(cut.start),late=cut.at(event.time)
    assert.deepEqual(late.impact,{x:event.x,y:event.y});assert.equal(late.pocket,event.pocket)
    assert.ok(Math.hypot(first.subject.x-late.subject.x,first.subject.y-late.subject.y)>.06)
    assert.deepEqual(cut.at(cut.start),first);assert.strictEqual(cut.at(cut.start,false),cut.at(event.time,false))
    assert.equal(cut.at(0),null);assert.equal(cut.at(cut.end),null)
    const track=trace.frames.find(t=>t.id===event.ball)
    for(const t of [0,.1,event.time-.03,event.time,trace.duration]){
      const sample=sampleShot(trace,t).find(b=>b.id===event.ball)
      assert.deepEqual(trackPoint(track,t),{x:sample.x,y:sample.y})
    }
    const sounds=tableSounds(trace)
    assert.equal(sounds.length,trace.events.filter(e=>e.type!=='settled').length)
    assert.equal(sounds[0].timeMs,0)
    for(const e of sounds)assert.deepEqual([e.timeMs,e.x,e.y],[trace.events[e.id].time*1000,trace.events[e.id].x,trace.events[e.id].y])
  })
  test(sport+' sights stop at resting contacts and release when aimed away',()=>{
    const {radius:r,width}=TABLES[sport],objects=[ball(0,0,.25),ball(1,2*r-.00001,.25)]
    const touching=contactFor(sport,objects,objects[0],1,0)
    assert.equal(touching.length,0);assert.equal(touching.ball.id,1)
    assert.ok(contactFor(sport,objects,objects[0],-1,0).length>.3)
    const frozen=ball(0,width/2-r,.24)
    assert.ok(contactFor(sport,[frozen],frozen,1,0).length<1e-9)
    assert.ok(contactFor(sport,[frozen],frozen,-1,0).length>.5)
  })
}
test('non-scoring replays select an actual break, bank, or contact and do not invent an event',async()=>{
  for(const [kind,balls,heading,speed] of [
    ['pack',createLayout('pool','rack'),0,powerToSpeed(82)],['bank',[ball(0,0,.3)],-Math.PI/2,1.8],
    ['contact',[ball(0,0,0),ball(1,0,.12)],0,.32], [null,[ball(0,0,0)],0,.17],
  ]){
    const trace=await stroke('pool',balls,heading,speed),passage=replayPassage(trace)
    assert.equal(passage?.kind??null,kind)
    if(passage){assert.ok(trace.events.includes(passage.event));assert.equal(passage.at(passage.end+.1),null)}
  }
})
test('wall arrivals follow the room size and listener orientation, preserving a dry first attack',()=>{
  const mic={x:.3,y:.8,height:.6,rightX:1,rightY:0,screenPan:-.3},source={x:-.48,y:.5}
  const pool=roomPath('pool',source,mic),snooker=roomPath('snooker',source,mic)
  const reversed=roomPath('pool',source,{...mic,rightX:-1,screenPan:.3})
  assert.equal(pool.pan,-.3);assert.equal(reversed.pan,.3)
  assert.equal(pool.reflections.length,2)
  for(const tap of pool.reflections){assert.ok(tap.delay>0&&tap.delay<.09);assert.ok(tap.gain>0&&tap.gain<.2)}
  assert.deepEqual(pool.reflections.map(t=>t.delay),reversed.reflections.map(t=>t.delay).reverse())
  assert.ok(snooker.reflections[0].delay>pool.reflections[0].delay)
})
test('Applied spin moves the rotation sights on the pinned trace, with repeatable picture and sound on seek',async()=>{
  for(const sport of ['snooker','pool']){
    const input={sport,balls:createLayout(sport,'guided'),shot:{aimRadians:guidedAim(sport),cueSpeedMps:2.8,tipSide:.47,tipTop:-.35}}
    const a=await simulate(input),b=await simulate(input),operator=liveFraming(a),again=liveFraming(b)
    assert.equal(a.resultHash,b.resultHash);assert.equal(operator(0),null);assert.equal(operator(a.duration),null)
    const rotation=time=>sampleShot(a,time).find(ball=>ball.id===0).q
    const q=rotation(.05),later=rotation(.125)
    assert.ok(Math.abs(Math.hypot(...q)-1)<.0001)
    assert.ok(Math.abs(q.reduce((dot,v,i)=>dot+v*later[i],0))<.995)
    for(const time of [.8,.4,1.1,.8])assert.deepEqual(operator(time),again(time))
    const sound=tableSounds(a);assert.equal(sound[0].tipOffset,Math.hypot(.47,-.35));assert.equal(sound[0].timeMs,0)
  }
  const mic={x:0,y:0,height:.6,rightX:1,rightY:0,screenPan:0},source={x:0,y:.25}
  const room=venue=>roomPath('snooker',source,{...mic,venue})
  assert.ok(room('arena').bandwidth<room('club').bandwidth&&room('club').bandwidth<room('foundry').bandwidth)
})
