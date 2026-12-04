import test from 'node:test';
import './pocket-spin.mjs';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Worker} from 'node:worker_threads';
import {once} from 'node:events';
import {createHash} from 'node:crypto';
import {loadBilliards,validateShot} from '../solve.ts';
import {sampleShot} from '../sample.ts';
import {PHYSICS_HASH,GEOMETRY_HASHES,PARAMETER_HASHES} from '../pins.ts';
import {createLayout,TABLES,POOL_RACK_CURRENT,POOL_RACK_LEGACY} from '../../domain/index.ts';
import {readLayout} from '../../practice/storage.ts';
import {makeSideBreak} from '../../practice/drills.ts';
import {corpus,shot,scenario,ball} from './corpus.mjs';
const bytes=await readFile(new URL('../rookie-billiards.wasm',import.meta.url));
const solve=await loadBilliards(Uint8Array.from(bytes).buffer);
const traces=Object.fromEntries(await Promise.all(corpus().map(async ([name,request])=>[name,await solve(request)])));
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
test('ACC-003/004 – exact dimensions, physics bytes, oriented geometry and independent profile pins',()=>{
  assert.equal(createHash('sha256').update(bytes).digest('hex'),PHYSICS_HASH);
  for(const [sport,t] of Object.entries(TABLES)) {
    const {slideFriction,rollDrag,spinDrag,ballRestitution,railRestitution,...geometry}=t;
    assert.equal(hash(geometry),GEOMETRY_HASHES[sport]);assert.equal(hash({slideFriction,rollDrag,spinDrag,ballRestitution,railRestitution}),PARAMETER_HASHES[sport]);
    assert.equal(t.pockets.length,6); assert.equal(t.cushions.filter(c=>c.kind==='rail').length,6);
    assert.equal(t.radius*2,sport==='pool'?0.05715:0.0525);
    for(const l of t.cushions.filter(c=>c.kind==='rail')) assert.ok((l.bx-l.ax)*(-l.ay)-(l.by-l.ay)*(-l.ax)>0);
  }
});
test('Versioned pool rack centres preserve legacy geometry and all 30 new tangent contacts through layout exchange',()=>{
  const diameter=2*TABLES.pool.radius;
  for(const [setup, gap, fingerprint] of [
    [POOL_RACK_LEGACY,.00008,'35f21c0eda23cd2b51acacd9ae4e0f67f4034d5b02598621a22e89197b351494'],
    [POOL_RACK_CURRENT,0,'c52ee411cb4cda86c78a2869d45f61a937c0ec82effcdd3b72a696683fe1e945'],
  ]){
    const balls=createLayout('pool','rack',setup),objects=balls.slice(1);
    assert.equal(hash(balls),fingerprint);
    let neighbours=0;
    for(const [index,a] of objects.entries())for(const b of objects.slice(index+1)){
      const distance=Math.hypot(a.x-b.x,a.y-b.y);
      assert(distance>=diameter+gap-1e-12);
      if(Math.abs(distance-diameter-gap)<1e-12)neighbours++;
    }
    assert.equal(neighbours,30);
    assert.deepEqual(objects[0],{id:1,x:0,y:TABLES.pool.length/4,pocketed:false});
    assert.equal(objects.find(b=>b.id===8).x,0);
    const saved=JSON.stringify({version:1,sport:'pool',name:'Opening',balls,angle:0});
    assert.deepEqual(readLayout(JSON.parse(saved)).balls,balls);
  }
  const full=makeSideBreak().layout,saved=JSON.parse(JSON.stringify(full));
  assert.deepEqual(readLayout(saved),full);
  saved.balls[9].x+=.000001;saved.balls[9].y-=.000001;
  assert.throws(()=>readLayout(saved),/overlapping/);
  assert.deepEqual(createLayout('pool','rack'),createLayout('pool','rack',POOL_RACK_CURRENT));
  assert.equal(hash(createLayout('snooker','rack')),'fe4faef8648c9c76fa520999e81213943578ea7e6c05686ade8392d3fb8a472c');
});
test('ACC-005 – first pot at the selected foot-right corner in both sports',()=>{
  for(const sport of ['pool','snooker']){
    const trace=traces[`${sport}/guided`]; const pots=trace.events.filter(e=>e.type==='pocket');
    assert.deepEqual(pots.map(e=>[e.ball,e.pocket]),[[1,'foot-right']]);assert.equal(trace.settled[0].pocketed,false);
    assert.equal(trace.events[0].time,0);assert.equal(trace.events[0].type,'cue');assert.equal(trace.events.at(-1).type,'settled');
    assert.deepEqual(sampleShot(trace,trace.duration),trace.settled);
    const fall=sampleShot(trace,pots[0].time+0.085).find(b=>b.id===1);assert.ok(fall.z<TABLES[sport].radius && !fall.pocketed);
  }
});
test('ACC-006 – bounded maximum-speed rack, grazing TOI and simultaneous/frozen first contact',()=>{
  for(const sport of ['pool','snooker']){
    const t=traces[`${sport}/maximum-rack`];assert.ok(t.events.filter(e=>e.type==='ball').length>=10);validateShot({sport,balls:t.settled,shot:shot()});
    for(const f of t.frames)for(const n of f.data)assert.ok(Number.isFinite(n));
  }
  const simultaneous=traces['simultaneous pair'].events.filter(e=>e.type==='ball'&&e.ball===0);
  assert.deepEqual(simultaneous.slice(0,2).map(e=>e.other),[1,2]);assert.equal(simultaneous[0].time,simultaneous[1].time);
  assert.equal(traces['frozen pair'].events.find(e=>e.type==='ball').time,0);
  assert.ok(traces['grazing cut'].events.some(e=>e.type==='ball'&&e.other===1));
});
test('ACC-007 – draw reverses, follow advances and side spin changes a bank',()=>{
  const y=key=>traces[key].settled[0].y;
  assert.ok(y('top/-1')<-.2 && Math.abs(y('top/0')-.043)<.03 && y('top/1')>.25);
  assert.ok(y('side/-1')>y('side/0')+.15 && y('side/1')<y('side/0')-.15);
});
test('ACC-008 – side-jaw deflection, shelf commitment and a refused mouth entry',()=>{
  for(const speed of [.65,4]){
    const t=traces[`side-jaw/${speed}/0.032`];assert.ok(t.events.some(e=>e.type==='cushion'&&TABLES.pool.cushions[e.other].kind==='jaw'));
    assert.ok(t.events.some(e=>e.type==='pocket'&&e.pocket==='side-right'));
    assert.equal(traces[`side-jaw/${speed}/0.05`].settled[0].pocketed,false);
  }
});
test('Reject invalid speed, overlapping IDs/positions, elevated shots, NaN and out-of-disk tip input',async()=>{
  const start=[ball(0,0,0)];
  for(const s of [shot(NaN),shot(0,0),shot(0,6.51),shot(0,1,1,1),{...shot(),elevationRadians:.01}])await assert.rejects(solve(scenario('pool',start,s)));
  for(const balls of [[...start,ball(1,0,0)],[...start,ball(0,.3,0)],[ball(0,.634,.25)]])await assert.rejects(solve(scenario('pool',balls,shot())));
});
test('Shared corpus Node worker returns identical complete trace hashes over repeated dispatch',async()=>{
  const worker=new Worker(new URL('../node-worker.mjs',import.meta.url));
  try {let id=0;for(const [name,request] of corpus()){
    const pending=once(worker,'message');worker.postMessage({id:++id,request});const [{result,error}]=await pending;
    assert.ok(!error,error);assert.equal(result.resultHash,traces[name].resultHash);
  }} finally{await worker.terminate();}
});
test('4,000 seeded rack approaches at varying angle, velocity and spin yield finite legal settled positions',async()=>{
  let seed=812921;const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  for(const sport of ['pool','snooker'])for(let k=0;k<2000;k++){
    const side=random()*2-1,top=Math.sqrt(1-side*side)*(random()*2-1);
    const s=shot((random()-.5)*(k%2?.45:6.28),.1+random()*6.4,side,top);
    const t=await solve(scenario(sport,createLayout(sport,'rack'),s));
    assert.ok(t.duration>0 && t.duration<84 && t.events.every(e=>Number.isFinite(e.time)));
    if(!t.settled[0].pocketed) validateShot(scenario(sport,t.settled,s));
    else {
      // Every remaining ball must still fit the legal cushion and overlap checks after a scratch.
      const live=t.settled.filter(b=>!b.pocketed);if(live.length)validateShot(scenario(sport,live.map((b,i)=>({...b,id:i})),s));
    }
  }
});
test('2,000 seeded legal layouts preserve table bounds and separation across both sports',async()=>{
  let seed=123456789;
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  for(const sport of ['pool','snooker'])for(let k=0;k<1000;k++){
    const t=TABLES[sport], count=1+Math.floor(random()*(sport==='pool'?16:22)), balls=[];
    while(balls.length<count){
      const b=ball(balls.length,(random()-.5)*(t.width-2.1*t.radius),(random()-.5)*(t.length-2.1*t.radius));
      if(balls.every(a=>Math.hypot(a.x-b.x,a.y-b.y)>=2.001*t.radius))balls.push(b);
    }
    const side=random()*2-1, top=(random()*2-1)*Math.sqrt(1-side*side);
    const stroke=shot((random()*2-1)*Math.PI,0.01+6.49*random(),side,top);
    const trace=await solve(scenario(sport,balls,stroke));
    const live=trace.settled.filter(b=>!b.pocketed).map((b,id)=>({...b,id}));
    if(live.length)validateShot(scenario(sport,live,stroke));
  }
});
test('pool elevation clears or hits the blocker by available height, lands on slate and reproduces byte-for-byte',async()=>{
  const {makeSetup,evaluate}=await import('../../practice/drills.ts')
  const {powerToSpeed}=await import('../../domain/index.ts')
  const {LEGACY_GROUNDED_HASH}=await import('../pins.ts')
  const {tableSounds}=await import('../../audio/room.ts')
  const layout=makeSetup('pool','jump').balls,r=TABLES.pool.radius
  const stroke=(power,elevation=Math.PI/4)=>({sport:'pool',balls:layout,shot:{capability:'pool-jump-practice-v1',elevationRadians:elevation,aimRadians:0,cueSpeedMps:powerToSpeed(power),tipSide:0,tipTop:0}})
  const jump=await solve(stroke(53)),weak=await solve(stroke(25))
  assert(evaluate('jump',jump,null).complete);assert(!evaluate('jump',weak,null).complete)
  assert.equal(weak.events.find(e=>e.type==='ball').other,2)
  const landing=jump.events.find(e=>e.type==='landing'),track=jump.frames[0].data
  const apex=Math.max(...track.filter((_,i)=>i%9===3))-r
  assert(apex>.075&&apex<.090);assert(landing.time>.24&&landing.time<.28)
  assert.equal(jump.events.find(e=>e.type==='ball').other,1)
  assert.equal((await solve(stroke(53))).resultHash,jump.resultHash)
  assert(jump.settled.every(b=>b.pocketed||Math.abs(b.z-r)<1e-8))
  assert(jump.parametersHash!==PARAMETER_HASHES.pool)
  assert.equal(tableSounds(jump).filter(s=>s.kind==='landing').length,jump.events.filter(s=>s.type==='landing').length)
  const legacy=await loadBilliards(Uint8Array.from(await readFile(new URL('../legacy-grounded.wasm',import.meta.url))).buffer,LEGACY_GROUNDED_HASH)
  for(const [name,request] of corpus())assert.equal((await legacy(request)).resultHash,traces[name].resultHash,name)
  await assert.rejects(legacy(stroke(53)),/grounded/)
  await assert.rejects(solve(stroke(70)),/rail/)
  const wrong=stroke(45);wrong.sport='snooker';await assert.rejects(solve(wrong),/pool stroke/)
  assert(tableSounds(traces['pool/break']??await solve({sport:'pool',balls:createLayout('pool','rack'),shot:{aimRadians:0,cueSpeedMps:5.2,tipSide:0,tipTop:0}})).some(s=>s.kind==='rack'))
})
