import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {matchComment,openingComment} from '../commentary.ts'
import {TABLES,createLayout,guidedAim,powerToSpeed} from '../../domain/index.ts'
import {loadBilliards} from '../../physics/solve.ts'
import {createPlayingMatch,adjudicateStroke} from '../../rules/snooker-frame.ts'

const solve=await loadBilliards(Uint8Array.from(await readFile(new URL('../../physics/rookie-billiards.wasm',import.meta.url))).buffer)
const points=(...rows)=>rows.map(([id,x,y])=>({id,x,y,pocketed:false}))
function table(reds=1){return {...createPlayingMatch('snooker',false,true,true),isBreak:false,inHand:null,reds}}
function stroke(balls,angle,power,top=0,sport='snooker'){
  return solve({sport,balls,shot:{aimRadians:angle,cueSpeedMps:powerToSpeed(power),tipTop:top,tipSide:0}})
}
test('only the opening frame or rack receives its pre-match welcome',()=>{
  assert.equal(openingComment('pool',1),'opening_pool');assert.equal(openingComment('snooker',1),'opening_snooker')
  assert.equal(openingComment('snooker',2),null);assert.equal(openingComment('pool',3),null)
})
test('the scoring player can make the final scoring stroke and lose on points',async()=>{
  const balls=points([0,.12,-.22],[19,.61,-.1],[20,-.62,-.05],[21,.48,1.1])
  const before={...table(0),score:{A:45,B:65},breakPoints:45,ballOn:19,removed:Array.from({length:18},(_,i)=>i+1)}
  const blue=await stroke(balls,-1.3383202493063526,48),fifty=adjudicateStroke(before,blue)
  assert.equal(matchComment(before,fifty,blue),'fifty');assert.equal(fifty.breakPoints,50)
  const pink=await stroke(blue.settled,1.475244525557369,48),end=adjudicateStroke(fifty,pink)
  assert.deepEqual(pink.events.filter(e=>e.type==='pocket').map(e=>e.ball),[20])
  assert.deepEqual(end.reasons,['LEGAL_POT','FRAME_AWARDED_ON_BLACK']);assert.equal(end.winner,'B')
  assert.equal(matchComment(fifty,end,pink,true),'won')
})
test('a foul on the last black can still leave its striker leading',async()=>{
  const before={...table(0),score:{A:67,B:55},ballOn:21,removed:Array.from({length:20},(_,i)=>i+1)}
  const trace=await stroke(points([0,0,-.25],[21,0,1]),Math.PI/2,23)
  const end=adjudicateStroke(before,trace)
  assert.equal(end.winner,'A');assert.equal(end.foul,true);assert.equal(matchComment(before,end,trace),'won')
})
test('red-down requires an actual red to fall when a nominated free ball scores as a red',async()=>{
  const balls=createLayout('snooker','guided').map(b=>b.id?{...b,id:18}:b)
  balls.push(...points([1,-.52,.09]))
  const before={...table(),freeBall:true},trace=await stroke(balls,guidedAim('snooker'),38)
  const after=adjudicateStroke(before,trace,{freeBall:18})
  assert.equal(after.score.A,1);assert.equal(after.reds,1);assert.deepEqual(after.respots,[18])
  assert.equal(matchComment(before,after,trace),null)
})
test('the long-pot line requires a direct pot through the centre, including long white-ball travel',async()=>{
  const t=TABLES.snooker,p=t.pockets.find(p=>p.id==='foot-right')
  const x=.58,y=1.48,l=Math.hypot(p.x-x,p.y-y),dx=(p.x-x)/l,dy=(p.y-y)/l
  const balls=points([0,x-1.8*dx,y-1.8*dy],[1,x,y]),before=table()
  for(const [offset,expected] of [[0,'long'],[.002,'colour']]){
    const tr=await stroke(balls,-Math.atan2(dx,dy)+offset,65,-.7),after=adjudicateStroke(before,tr)
    assert.deepEqual(tr.events.filter(e=>e.type==='pocket').map(e=>e.ball),[1])
    assert.equal(matchComment(before,after,tr),expected)
  }
})
