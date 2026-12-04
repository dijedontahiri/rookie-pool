import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {loadBilliards} from '../../packages/physics/solve.ts'
import {adjudicate,checkStroke,clubMatch,clubNextFrame,clubDecision} from '../../packages/rules/club.ts'
import {createPlayingMatch,canClaimFrame,claimFrame,adjudicateStroke} from '../../packages/rules/snooker-frame.ts'
import {poolTargets,canPlace,snookeredFrom} from '../../packages/rules/index.ts'
import {chooseComputerRuling,planComputer,computerPlacement} from '../../packages/practice/opponent.ts'
import {addressedColour} from '../../packages/practice/nomination.ts'
import {matchComment,practiceComment} from '../../packages/audio/commentary.ts'
import {TABLES,powerToSpeed} from '../../packages/domain/index.ts'
import {obstructedEight} from './obstructed-eight.mjs'

const solve=await loadBilliards(Uint8Array.from(await readFile(new URL('../../packages/physics/rookie-billiards.wasm',import.meta.url))).buffer)
const balls=(...points)=>points.map(([id,x,y])=>({id,x,y,pocketed:false}))
const state=(sport,casual)=>({...clubMatch(sport,false,casual),isBreak:false,inHand:null})
const board=balls([0,-.29,0],[3,.30,0],[10,-.4,.5],[8,.1,-.57])
const shot={aimRadians:-Math.PI/2,cueSpeedMps:1.95,tipSide:0,tipTop:0}
const trace=await solve({sport:'pool',balls:board,shot})
test('club pool assigns groups and continues after an ordinary pot without a call; old profile still requires one',()=>{
  const club=state('pool',true),official=state('pool',false)
  assert.equal(checkStroke(club,board,{}),null)
  assert.equal(checkStroke(official,board,{}),'DECLARATION_REQUIRED')
  const next=adjudicate(club,trace)
  assert.equal(next.groups.A,'solids');assert.equal(next.side,'A');assert.equal(next.poolCalls,'black')
  assert.deepEqual(next.reasons,['OPEN_TABLE_POT']);assert.equal(matchComment(club,next,trace),'groups')
  const miss=adjudicate(club,{...trace,events:trace.events.filter(e=>e.type!=='pocket').concat({type:'cushion',time:5,ball:3})})
  assert.equal(miss.side,'B');assert.ok(miss.reasons.includes('VISIT_ENDED'))
})
test('the eight requires an actual pocket choice and a scratch still loses',()=>{
  const m={...state('pool',true),groups:{A:'solids',B:'stripes'},removed:[1,2,3,4,5,6,7]}
  const t={...trace,initial:trace.initial.map(b=>b.id===3?{...b,id:8}:b).filter(b=>b.id!==8||b.y===0),
    events:trace.events.map(e=>({...e,ball:e.ball===3?8:e.ball,other:e.other===3?8:e.other}))}
  assert.deepEqual(poolTargets(m),[8]);assert.equal(checkStroke(m,t.initial,{}),'EIGHT_POCKET_REQUIRED')
  const d={call:{ball:8,pocket:'side-right'}}
  assert.equal(adjudicate(m,t,d).winner,'A')
  assert.equal(matchComment(m,adjudicate(m,t,d),t,true),'match_win')
  assert.equal(matchComment(m,adjudicate(m,t,d),t,false),'rack')
  assert.equal(matchComment(m,adjudicate(m,t,{call:{ball:8,pocket:'foot-right'}}),t,true),'foul_finish')
  assert.equal(adjudicate(m,t,{call:{ball:8,pocket:'foot-right'}}).winner,'B')
  assert.equal(adjudicate(m,{...t,events:[...t.events,{type:'pocket',time:4,ball:0,pocket:'head-left'}]},d).winner,'B')
  assert.equal(clubNextFrame({...m,winner:'A'}).poolCalls,'black')
  assert.equal(clubDecision({...m,pending:['RERACK_SELF_BREAK']},'RERACK_SELF_BREAK').poolCalls,'black')
})
for(const sport of ['snooker','pool'])test('computer previews in the real solver and scores a reachable '+sport+' pot',async()=>{
  const m=state(sport,true),layout=balls([0,-.26,.015],[1,.30,0],[sport==='pool'?8:21,-.15,.69])
  let previews=0
  const run=s=>solve({sport,balls:layout,shot:s})
  const c=await planComputer(m,layout,s=>{previews++;return run(s)})
  assert.ok(c&&previews<=7);assert.equal(checkStroke(m,layout,c.declaration),null)
  const t=await run({aimRadians:c.angle,cueSpeedMps:powerToSpeed(c.power),tipSide:c.side,tipTop:c.top})
  assert.ok(t.events.some(e=>e.type==='pocket'&&e.ball===1));const after=adjudicate(m,t,c.declaration)
  assert.equal(after.foul,false);assert.equal(after.side,'A')
  const hand={...m,inHand:sport==='pool'?'playing_surface':'D'},p=computerPlacement(hand,layout)
  assert.ok(p&&canPlace(sport,layout,p,hand.inHand))
  assert.equal(await planComputer(m,layout,()=>{throw Error('Cancelled search submitted work')},()=>false),null)
})
test('each difficulty assesses and submits the same legal, repeatable stroke within its own search budget',async()=>{
  const m=state('pool',true),executed=[]
  for(const [difficulty,maximum] of [['club',4],['league',7],['expert',10]]){
    const seen=[]
    const run=shot=>{seen.push(shot);return solve({sport:'pool',balls:board,shot})}
    const plan=await planComputer(m,board,run,()=>true,difficulty)
    assert.ok(seen.length>0&&seen.length<=maximum)
    assert.equal(checkStroke(m,board,plan.declaration),null)
    const submitted={aimRadians:plan.angle,cueSpeedMps:powerToSpeed(plan.power),tipSide:plan.side,tipTop:plan.top}
    assert.ok(seen.some(s=>s.aimRadians===submitted.aimRadians&&s.cueSpeedMps===submitted.cueSpeedMps&&s.tipSide===submitted.tipSide&&s.tipTop===submitted.tipTop))
    const again=await planComputer(m,board,s=>solve({sport:'pool',balls:board,shot:s}),()=>true,difficulty)
    assert.deepEqual(again,plan)
    executed.push(plan.angle)
  }
  assert.equal(new Set(executed).size,3)
})
test('only a visible first colour along the submitted line supplies an automatic nomination',()=>{
  const m={...state('snooker',false),ballOn:'colour'},d={}
  assert.deepEqual(addressedColour(m,balls([0,0,0],[19,0,1]),d,0),{nomination:19})
  assert.equal(addressedColour(m,balls([0,0,0],[10,0,.4],[19,0,1]),d,0),d)
  assert.equal(addressedColour(m,balls([0,0,0],[20,-TABLES.snooker.radius,.5],[21,TABLES.snooker.radius,.5]),d,0),d)
  assert.deepEqual(addressedColour(m,balls([0,0,0],[19,0,1]),{nomination:17},0),{nomination:17})
})

test('P13. On an open table the computer can claim an exhausted group and pocket the eight',async()=>{
  const table=balls([0,-.28,0],[8,.33,0])
  for(const casual of [false,true]){
    const m={...state('pool',casual),removed:[1,2,3,4,5,6,7,9,10,11,12,13,14,15]}
    let attempts=0
    const run=shot=>solve({sport:'pool',balls:table,shot})
    const choice=await planComputer(m,table,shot=>{attempts++;return run(shot)})
    assert.ok(attempts>0&&attempts<=7)
    assert.equal(choice.declaration.temporaryClaim,'solids')
    assert.deepEqual(choice.declaration.call,{ball:8,pocket:'side-right'})
    assert.equal(checkStroke(m,table,choice.declaration),null)
    const trace=await run({aimRadians:choice.angle,cueSpeedMps:powerToSpeed(choice.power),tipSide:choice.side,tipTop:choice.top})
    assert.equal(adjudicate(m,trace,choice.declaration).winner,'A')
    assert.deepEqual(m.groups,{A:null,B:null})
  }
})

test('a snookered computer nominates a real free ball and the same scored stroke respots the colour',async()=>{
  const table=balls([0,-.55,0],[1,-.55,.9],[16,-.55,.4],[17,.77,-1],[18,.25,.9],[19,.02,-.28],[20,.3,-1.1],[21,.64,0])
  const m={...state('snooker'),reds:1,removed:Array.from({length:14},(_,i)=>i+2),freeBall:true}
  assert.ok(snookeredFrom(table[0],table,[1]))
  let attempts=0
  const run=shot=>solve({sport:'snooker',balls:table,shot})
  const s=await planComputer(m,table,shot=>{attempts++;return run(shot)})
  assert.ok(attempts>0&&attempts<=7)
  assert.ok(s.declaration.freeBall>=16)
  assert.equal(checkStroke(m,table,s.declaration),null)
  assert.equal(checkStroke({...m,freeBall:false},table,s.declaration),'INVALID_FREE_BALL')
  const trace=await run({aimRadians:s.angle,cueSpeedMps:powerToSpeed(s.power),tipSide:s.side,tipTop:s.top})
  const next=adjudicate(m,trace,s.declaration)
  assert.equal(next.score.A,1)
  assert.equal(next.foul,false)
  assert.equal(next.ballOn,'colour')
  assert.equal(next.reds,1)
  assert.deepEqual(next.respots,[s.declaration.freeBall])
})

test('an open scoring ball and a tied-up rack receive different rulings at every difficulty',async()=>{
  const {createLayout}=await import('../../packages/domain/index.ts')
  const m={...state('pool',true),pending:['TAKE_TABLE','RERACK_OPPONENT_BREAK','RERACK_SELF_BREAK']}
  const loosened=createLayout('pool','rack').map(b=>b.id===1?{...b,x:.32,y:0}:b)
  const easy=loosened.map(b=>b.id?b:{...b,x:-.29,y:0})
  for(const skill of ['club','league','expert']){
    assert.equal(chooseComputerRuling(m,createLayout('pool','rack'),skill),'RERACK_SELF_BREAK')
    assert.equal(chooseComputerRuling(m,easy,skill),'TAKE_TABLE')
  }
  const harder=loosened.map(b=>b.id?b:{...b,x:-.45,y:-.95})
  assert.equal(chooseComputerRuling(m,harder,'club'),'RERACK_SELF_BREAK')
  const ruling=chooseComputerRuling(m,harder,'expert')
  assert.equal(ruling,'TAKE_TABLE')
  const accepted=clubDecision(m,ruling),simulate=shot=>solve({sport:'pool',balls:harder,shot})
  const expert=await planComputer(accepted,harder,simulate,()=>true,'expert')
  const trace=await simulate({aimRadians:expert.angle,cueSpeedMps:powerToSpeed(expert.power),tipSide:expert.side,tipTop:expert.top})
  assert.deepEqual(adjudicateStroke(accepted,trace,expert.declaration).reasons,['OPEN_TABLE_POT'])
  const scratch={...m,inHand:'kitchen',pending:['TAKE_TABLE','BALL_IN_HAND_KITCHEN']}
  assert.equal(chooseComputerRuling(scratch,board.map(b=>({...b,pocketed:b.id===0})),'league'),'BALL_IN_HAND_KITCHEN')
})

test('the computer can return a difficult snooker leave, take a real scoring chance, or reserve the awarded free ball',()=>{
  const m={...state('snooker'),pending:['TAKE_TABLE','OPPONENT_PLAYS_LEFT'],offender:'A1',side:'B',active:'B1'}
  const hard=balls([0,-.5,-1.22],[1,.65,1.4],[18,-.44,-1.12],[21,.2,.3])
  const easy=balls([0,-.28,0],[1,.3,0],[18,-.44,-1.12],[21,.2,.3])
  assert.equal(chooseComputerRuling(m,hard,'league'),'OPPONENT_PLAYS_LEFT')
  const back=clubDecision(m,chooseComputerRuling(m,hard,'league'))
  assert.equal(back.active,'A1')
  assert.equal(chooseComputerRuling(m,easy,'league'),'TAKE_TABLE')
  const free={...m,inHand:'D',pending:[...m.pending,'TAKE_WITH_FREE_BALL']}
  const accepted=clubDecision(free,chooseComputerRuling(free,hard,'league'))
  assert.equal(accepted.freeBall,true);assert.equal(accepted.active,'B1')
})

test('optional ball in hand opens a called eight when a legal resting white is obstructed',async t=>{
  const {match:m,balls:table,foulStroke}=await obstructedEight(solve)
  assert.equal(m.active,'B1');assert.equal(m.inHand,'playing_surface')
  assert.equal(canPlace('pool',table,table[0],m.inHand),true)
  const position=computerPlacement(m,table)
  assert.ok(canPlace('pool',table,position,m.inHand))
  assert.ok(Math.hypot(position.x-table[0].x,position.y-table[0].y)>.16)
  async function play(balls){
    const simulate=shot=>solve({sport:'pool',balls,shot})
    const planned=await planComputer(m,balls,simulate)
    assert.equal(checkStroke(m,balls,planned.declaration),null)
    const shot=await simulate({aimRadians:planned.angle,cueSpeedMps:powerToSpeed(planned.power),tipSide:planned.side,tipTop:planned.top})
    const ruling=adjudicateStroke(m,shot,planned.declaration)
    return {winner:ruling.winner,call:planned.declaration.call,reason:ruling.reasons,trace:shot.resultHash}
  }
  const resting=await play(table)
  const placed=await play(table.map(b=>b.id?b:{...b,...position}))
  assert.equal(resting.winner,null);assert.equal(placed.winner,'B')
  assert.deepEqual(placed.call,{ball:8,pocket:'side-right'})
  t.diagnostic(JSON.stringify({foulStroke,resting,position,placed}))
  assert.deepEqual(computerPlacement({...m,inHand:null},table),null)
})

test('an object behind the head string is played on the return from the far cushion',async()=>{
  const m={...state('pool',true),inHand:'kitchen',groups:{A:'solids',B:'stripes'},removed:[1,2,3,4,5,6,7],revision:5}
  const table=balls([0,.01,-.75],[8,.01,-1.04],[12,.51,.33])
  const simulate=shot=>solve({sport:'pool',balls:table,shot})
  const planned=await planComputer(m,table,simulate)
  const trace=await simulate({aimRadians:planned.angle,cueSpeedMps:powerToSpeed(planned.power),tipSide:planned.side,tipTop:planned.top})
  assert.equal(trace.events[1].type,'cushion')
  assert.equal(trace.events[2].type,'ball')
  assert.equal(trace.events[2].other,8)
  assert.equal(adjudicateStroke(m,trace,planned.declaration).foul,false)
})

for(const sport of ['pool','snooker'])test('two computer seats finish a complete '+sport+' game through the grounded rules',async(t)=>{
  const {createLayout}=await import('../../packages/domain/index.ts')
  const {respotBalls}=await import('../../packages/rules/index.ts')
  let m=createPlayingMatch(sport,false,true,true),table=createLayout(sport,'rack'),strokes=0,fouls=0,visits=0
  const applyTable=()=>{
    if(m.resetLayout)table=createLayout(sport,'rack')
    if(m.restoreLayout)table=m.restoreLayout.map(b=>({...b}))
    if(m.respots.length)table=respotBalls(sport,table,m.respots)
  }
  while(!m.winner && strokes<140){
    // The referee settles respots before offering the incoming player a decision.
    // A later decision clears the transient respot list, as on the real table.
    applyTable()
    while(m.pending.length){m=clubDecision(m,chooseComputerRuling(m,table,'league'));applyTable()}
    if(canClaimFrame(m)){m=claimFrame(m);break}
    const cue=table.find(b=>!b.id)
    if(m.inHand&&(!m.isBreak||cue.pocketed||!canPlace(sport,table,cue,m.inHand))){
      const place=computerPlacement(m,table)
      assert.ok(place,'a legal placement is available');Object.assign(cue,place,{pocketed:false})
    }
    const run=shot=>solve({sport,balls:table,shot})
    const reply=await planComputer(m,table,run)
    assert.ok(reply,'the opponent found a stroke with '+m.ballOn+' on')
    assert.equal(checkStroke(m,table,reply.declaration),null)
    const trace=await run({aimRadians:reply.angle,cueSpeedMps:powerToSpeed(reply.power),tipSide:reply.side,tipTop:reply.top})
    table=trace.settled.map(b=>({...b}))
    const next=adjudicateStroke(m,trace,reply.declaration)
    visits+=Number(m.side!==next.side);fouls+=Number(next.foul);strokes++;m=next
  }
  assert.ok(m.winner,'the match reached a sporting result');assert.ok(strokes>=3)
  t.diagnostic(JSON.stringify({sport,strokes,visits,fouls,winner:m.winner,score:m.score}))
})

test('bank and stop calls distinguish a bed cushion from a pocket jaw and a returning white',()=>{
  const fixture={...trace,events:[{type:'ball',time:.25,ball:0,other:3},{type:'pocket',time:.8,ball:3}],
    frames:[{id:0,data:Float64Array.from([0,-.2,0,0,0,0,0,1,0,.25,0,0,0,0,0,0,1,0,.55,.006,0,0,0,0,0,1,0,.8,0,0,0,0,0,0,1,0])}],
    settled:balls([0,0,0])}
  assert.equal(practiceComment(fixture,true),'holding')
  const moving=structuredClone(fixture)
  moving.frames[0].data[19]=.18
  assert.equal(practiceComment(moving,true),null)
  const contact=kind=>({...moving,events:[...moving.events,{type:'cushion',time:.6,ball:3,other:TABLES.pool.cushions.findIndex(r=>r.kind===kind)}]})
  assert.equal(practiceComment(contact('jaw'),true),null)
  assert.equal(practiceComment(contact('rail'),true),'bank')
  assert.equal(practiceComment(contact('rail'),false),null)
  assert.equal(practiceComment({...fixture,events:[...fixture.events,{type:'pocket',time:1,ball:0}]},true),null)
})
test('a baulk safety requires a legal change of visit, the white in baulk and distance to every red',()=>{
  const before=state('snooker',true),after={...before,side:before.side==='A'?'B':'A',foul:false,ballOn:'red'}
  const quiet={...trace,sport:'snooker',events:[],settled:balls([0,.10,-1.6],[1,.04,1.02])}
  assert.equal(matchComment(before,after,quiet),'baulk')
  assert.equal(matchComment(before,after,{...quiet,settled:[...quiet.settled,...balls([2,0,-.1])]}),null)
  assert.equal(matchComment(before,{...after,foul:true,penaltyPoints:4},quiet),'foul')
})
