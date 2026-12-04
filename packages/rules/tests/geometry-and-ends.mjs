import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createLayout, TABLES, guidedAim, powerToSpeed} from '../../domain/index.ts';
import {loadBilliards} from '../../physics/solve.ts';
import {canPlace, clearWitnessInD, respotBalls, snookeredFrom, snookerObstruction, initialMatch, settleMatch, settleFacts, decideMatch, nextFrame} from '../index.ts';
import {adjudicateStroke, canClaimFrame, claimFrame, createPlayingMatch, nextPlayingFrame} from '../snooker-frame.ts';

const ball=(id,x,y,pocketed=false)=>({id,x,y,pocketed});
const geometry=TABLES.snooker,baulk=-geometry.length/2+.737;
const bytes=await readFile(new URL('../../physics/rookie-billiards.wasm',import.meta.url));
const solve=await loadBilliards(Uint8Array.from(bytes).buffer);
const shot=sport=>({aimRadians:guidedAim(sport),tipSide:0,tipTop:0,cueSpeedMps:powerToSpeed(42)});
const facts=()=>({first:[],pots:[],offTable:[],distinctObjectRails:[],railAfterContact:false});

test('WPA kitchen excludes the line; snooker D includes its boundary and rejects overlap',()=>{
  assert.equal(canPlace('pool',[],{x:0,y:-TABLES.pool.length/4},'kitchen'),false);
  assert.equal(canPlace('pool',[],{x:0,y:-TABLES.pool.length/4-.001},'kitchen'),true);
  assert.equal(canPlace('snooker',[],{x:.292,y:baulk},'D'),true);
  assert.equal(canPlace('snooker',[],{x:0,y:baulk+.001},'D'),false);
  assert.equal(canPlace('snooker',[ball(1,0,baulk)],{x:.01,y:baulk},'D'),false);
});
test('table placement admits a tangent ball, checks radius clearance and excludes all six pocket drops',async()=>{
  for(const sport of ['pool','snooker']){
    const t=TABLES[sport],edge=t.width/2-t.radius;
    const white=ball(0,edge,-t.length*.3),object=ball(1,edge-2*t.radius,white.y);
    assert.ok(canPlace(sport,[white,object],white,'playing_surface'));
    assert.equal(canPlace(sport,[object],{x:white.x-.0001,y:white.y},'playing_surface'),false);
    assert.equal(canPlace(sport,[],{x:edge+.0001,y:white.y},'playing_surface'),false);
    for(const pocket of t.pockets)assert.equal(canPlace(sport,[],pocket,'playing_surface'),false,pocket.id);
    const trace=await solve({sport,balls:[white,object],shot:{aimRadians:0,tipSide:0,tipTop:0,cueSpeedMps:.8}});
    assert.ok(trace.duration>0&&trace.events.at(-1).type==='settled');
  }
});
test('Free-ball visibility tests both extreme edges, ignores other reds, and resolves nearest snookering ball',()=>{
  const at={x:0,y:0};const on=ball(1,0,1);
  const blockers=[ball(16,.071,.50),ball(21,.065,.59)];
  assert.deepEqual(snookerObstruction(at,[on,...blockers],[1]),{snookered:true,effective:[16]});
  assert.equal(snookeredFrom(at,[on,ball(2,.071,.50)],[1,2]),false);
  assert.equal(snookeredFrom(at,[on,ball(16,.12,.50)],[1]),false);
  assert(clearWitnessInD([on,ball(16,.071,.50)],[1]));
});
test('Occupied colour spots fall back to an analytic gap on the longitudinal line with no contact',()=>{
  const spots=createLayout('snooker','rack').filter(b=>b.id>=16);
  const occupied=spots.map((b,i)=>({...b,id:i+1}));
  const pink=spots.find(b=>b.id===20);
  const result=respotBalls('snooker',occupied,[20]),placed=result.find(b=>b.id===20);
  assert.equal(placed.x,pink.x);assert(placed.y>pink.y+2*geometry.radius);
  assert(placed.y<pink.y+2*geometry.radius+.00002);
  assert(result.every(b=>b.id===20||Math.hypot(placed.x-b.x,placed.y-b.y)>2*geometry.radius));
});
test('Touching snooker ball played away without a newly emitted collision is a legal non-scoring visit',async()=>{
  const s=initialMatch('snooker');s.isBreak=false;s.inHand=null;
  const trace=await solve({sport:'snooker',balls:[ball(0,0,0),ball(1,0,2*geometry.radius)],shot:{aimRadians:Math.PI,cueSpeedMps:.18,tipTop:0,tipSide:0}});
  const n=settleMatch(s,trace,{});assert.equal(n.foul,false);assert.equal(n.side,'B');
});
test('A real first stroke on each full local rack/frame advances one revision and preserves the input rules state',async()=>{
  for(const sport of ['pool','snooker']){
    const s=initialMatch(sport,true);
    const trace=await solve({sport,balls:createLayout(sport,'rack'),shot:{aimRadians:0,cueSpeedMps:4.1,tipTop:0,tipSide:0}});
    const n=settleMatch(s,trace);assert.equal(n.revision,1);assert.equal(s.revision,0);assert.equal(s.isBreak,true);assert.equal(n.isBreak,false);
    if(sport==='pool')assert.equal(n.nextSeats.A,'A2');
    else assert(n.side==='B'||n.breakPoints>0);
  }
});
test('A real called eight ends a doubles rack; the next rack alternates breaking side',async()=>{
  const s=initialMatch('pool',true);
  Object.assign(s,{isBreak:false,inHand:null,groups:{A:'solids',B:'stripes'},removed:[1,2,3,4,5,6,7]});
  const balls=createLayout('pool','guided').slice(0,2).map(b=>b.id===1?{...b,id:8}:b);
  const trace=await solve({sport:'pool',balls,shot:shot('pool')});
  assert(trace.events.some(e=>e.type==='pocket'&&e.ball===8&&e.pocket==='foot-right'));
  const n=settleMatch(s,trace,{call:{ball:8,pocket:'foot-right'}});assert.equal(n.winner,'A');
  const frame=nextFrame(n);assert.equal(frame.openingSide,'B');assert.equal(frame.active,'B1');assert(frame.resetLayout);
  const third=nextFrame({...frame,winner:'B'});assert.equal(third.active,'A2');
});
test('A real final black pot ties, respots, and permits a new opening seat without breaking visit order',async()=>{
  const s=initialMatch('snooker',true);
  Object.assign(s,{isBreak:false,inHand:null,ballOn:21,reds:0,score:{A:60,B:67},removed:Array.from({length:20},(_,i)=>i+1)});
  const balls=createLayout('snooker','guided').slice(0,2).map(b=>b.id===1?{...b,id:21}:b);
  const trace=await solve({sport:'snooker',balls,shot:shot('snooker')});
  assert(trace.events.some(e=>e.type==='pocket'&&e.ball===21));
  const n=settleMatch(s,trace);assert.deepEqual(n.score,{A:67,B:67});assert.equal(n.winner,null);assert.deepEqual(n.respots,[21]);assert.equal(n.inHand,'D');
  const r=decideMatch(n,'START_B2');assert.equal(r.active,'B2');assert.equal(r.ringIndex,3);
  const placed=respotBalls('snooker',trace.settled,n.respots);assert(!placed.find(b=>b.id===21).pocketed);
  const end=settleMatch({...r,inHand:null},trace);assert.equal(end.winner,'B');
});
test('A miss replacement restores reds, balls on, striker and table coordinates while retaining the awarded penalty',()=>{
  const s=initialMatch('snooker',true);const balls=createLayout('snooker','rack');
  const n=settleFacts(s,{...facts(),first:[19],pots:[{ball:2}],initialBalls:balls,refereeMiss:true});
  assert.equal(n.reds,14);const r=decideMatch(n,'REPLACE_AND_REPLAY');
  assert.equal(r.reds,15);assert.equal(r.active,'A1');assert.equal(r.score.B,5);assert.deepEqual(r.restoreLayout,balls);
  r.restoreLayout[0].x+=.25;assert.notEqual(r.restoreLayout[0].x,balls[0].x);
});

test('P02 and P11. Both groups on the break stay open. The last solid and the eight in one stroke lose in either pocket order',()=>{
  const pots=ids=>ids.map(ball=>({ball,pocket:'foot-right'}));
  const open=settleFacts(initialMatch('pool'),{...facts(),first:[1],pots:pots([1,9])});
  assert.deepEqual(open.groups,{A:null,B:null});assert.equal(open.side,'A');
  const m={...open,removed:[1,2,3,4,5,6],groups:{A:'solids',B:'stripes'}};
  for(const order of [[7,8],[8,7]]){
    const n=settleFacts(m,{...facts(),first:[7],pots:pots(order)},{call:{ball:7,pocket:'foot-right'}});
    assert.equal(n.winner,'B');assert.ok(n.reasons.includes('EARLY_EIGHT'));
  }
});

test('P08. A real kitchen stroke hitting a near-side ball directly fouls. First contact on a ball on the string is legal',async()=>{
  const s={...initialMatch('pool'),isBreak:false,inHand:'kitchen'};
  const line=-TABLES.pool.length/4;
  for(const [y,bad] of [[line-.15,true],[line,false]]){
    const balls=[ball(0,0,line-.42),ball(1,0,y)];
    const trace=await solve({sport:'pool',balls,shot:{aimRadians:0,cueSpeedMps:3,tipTop:0,tipSide:0}});
    const n=settleMatch(s,trace,{safety:true});
    assert.equal(n.reasons.includes('BAD_PLAY_FROM_KITCHEN'),bad);
    assert.equal(n.foul,bad);
    if(bad)assert.equal(n.inHand,'playing_surface');
  }
});

test('S17. With only black left a lead above seven settles differently for striker and non-striker. Historical frames keep their ruling',async()=>{
  const balls=createLayout('snooker','guided').map(b=>({...b,id:b.id?20:0}));
  balls.push(ball(21,-.35,-.5));
  const trace=await solve({sport:'snooker',balls,shot:shot('snooker')});
  const play=(a,b,current=true)=>{
    const m={...createPlayingMatch('snooker',true,false,current),isBreak:false,inHand:null,reds:0,
      ballOn:20,score:{A:a,B:b},removed:Array.from({length:19},(_,i)=>i+1)};
    return adjudicateStroke(m,trace);
  };
  const lost=play(30,44);
  assert.equal(lost.score.A,36);assert.equal(lost.winner,'B');assert.ok(lost.reasons.includes('FRAME_AWARDED_ON_BLACK'));
  assert.equal(play(30,44,false).winner,null);
  const seven=play(30,43);
  assert.equal(seven.winner,null);assert.equal(canClaimFrame(seven),false);
  const ahead=play(38,36);
  assert.equal(ahead.winner,null);assert.equal(canClaimFrame(ahead),true);
  const won=claimFrame(ahead);assert.equal(won.winner,'A');assert.equal(won.revision,ahead.revision+1);
  assert.equal(won.breakPoints,6);assert.deepEqual(won.score,{A:44,B:36});
  assert.throws(()=>claimFrame(won),/UNAVAILABLE/);assert.equal(canClaimFrame(play(38,36,false)),false);
  assert.equal(nextPlayingFrame(won).snookerFramePolicy,won.snookerFramePolicy);
});
