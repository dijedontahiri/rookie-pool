/** Offline integration test driver. Shot choices use public geometry. Every accepted stroke is solved by the shipped Wasm. */
import {readFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {createLayout,TABLES} from '../../domain/index.ts'
import {loadBilliards} from '../../physics/solve.ts'
import {poolTargets,snookerTargets,canPlace,validateShot,decideMatch,respotBalls} from '../index.ts'
import {createPlayingMatch,adjudicateStroke} from '../snooker-frame.ts'

const bytes=await readFile(new URL('../../physics/rookie-billiards.wasm',import.meta.url))
const simulate=await loadBilliards(Uint8Array.from(bytes).buffer)
const sq=(n)=>n*n
function blocked(balls,start,end,skip,r){
  const dx=end.x-start.x,dy=end.y-start.y,l=dx*dx+dy*dy
  return balls.some(b=>{
    if(b.pocketed||skip.includes(b.id))return false
    const t=Math.max(0,Math.min(1,((b.x-start.x)*dx+(b.y-start.y)*dy)/l))
    return sq(b.x-start.x-dx*t)+sq(b.y-start.y-dy*t)<sq(r)
  })
}
function seated(balls,pos){return balls.map(b=>b.id===0?{...b,...pos,pocketed:false}:b)}
export async function playPhysicalMatch(sport,transport={}){
  const table=TABLES[sport],r=table.radius
  let state=transport.initial?.rulesState??createPlayingMatch(sport,true,false,true),balls=transport.initial?.balls??createLayout(sport,'rack')
  let seed=53,probes=0,strokes=0,potCount=0,endReason=''
  const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296}
  function declarations(){
    if(sport==='pool')return poolTargets(state).map(ball=>({ball,d:{}}))
    if(state.ballOn==='colour')return balls.filter(b=>b.id>=16&&!b.pocketed).map(b=>({ball:b.id,d:{nomination:b.id}}))
    return snookerTargets(state,{}).map(ball=>({ball,d:{}}))
  }
  async function solve(placed,angle,speed,d){
    assert.equal(validateShot(state,placed,d),null)
    if (Math.abs(angle)>Math.PI) angle=Math.atan2(Math.sin(angle),Math.cos(angle))
    probes++
    const trace=await simulate({sport,balls:placed,shot:{aimRadians:angle,cueSpeedMps:speed,tipTop:0,tipSide:0}})
    return {trace,n:adjudicateStroke(state,trace,d),setup:placed,angle,speed,d}
  }
  for(;strokes<330&&!state.winner;strokes++){
    const cue=balls.find(b=>b.id===0)
    let placed=balls
    if(state.inHand&&!canPlace(sport,balls,cue,state.inHand)||cue.pocketed){
      const region=state.inHand;assert(region)
      for(let i=0;i<5000;i++){
        const pos={x:(random()-.5)*table.width*.94,y:(random()-.5)*table.length*.94}
        if(canPlace(sport,balls,pos,region)){placed=seated(balls,pos);break}
      }
      assert(!placed.find(b=>b.id===0).pocketed)
    }
    const valid=declarations(),candidates=[]
    let accepted=null
    if(state.isBreak){
      accepted=await solve(placed,sport==='pool'?0:-.041,sport==='pool'?5.9:4.3,{})
    }else{
      for(const {ball,d} of valid){
        const target=balls.find(b=>b.id===ball&&!b.pocketed);if(!target)continue
        for(const pocket of table.pockets){
          const pocketDistance=Math.hypot(pocket.x-target.x,pocket.y-target.y)
          const nx=(pocket.x-target.x)/pocketDistance,ny=(pocket.y-target.y)/pocketDistance
          if(blocked(placed,target,pocket,[0,ball],2*r-.0005))continue
          const ghost={x:target.x-2*r*nx,y:target.y-2*r*ny}
          const options=[placed]
          if(state.inHand){
            for(const length of [.15,.27,.5]){
              const pos={x:ghost.x-nx*length,y:ghost.y-ny*length}
              if(canPlace(sport,placed,pos,state.inHand))options.unshift(seated(placed,pos))
            }
          }
          for(const setup of options){
            const white=setup.find(b=>b.id===0)
            const dx=ghost.x-white.x,dy=ghost.y-white.y
            const dist=Math.hypot(dx,dy)
            const alignment=(dx*nx+dy*ny)/dist
            if(!Number.isFinite(alignment)||alignment<.18||blocked(setup,white,ghost,[0,ball],2*r-.0005))continue
            candidates.push({setup,ball,angle:Math.atan2(-dx,dy),dist,pocketDistance,alignment,
              d:sport==='pool'?{call:{ball,pocket:pocket.id}}:d})
          }
        }
      }
      candidates.sort((a,b)=>b.alignment-a.alignment+.12*(a.dist+a.pocketDistance-b.dist-b.pocketDistance))
      outer:for(const c of candidates.slice(0,14)){
        for(const speed of [1.9,2.9,4.2])for(const adjust of [0,-.002,.002]){
          const outcome=await solve(c.setup,c.angle+adjust,speed,c.d)
          if(!outcome.n.foul&&outcome.trace.events.some(e=>e.type==='pocket'&&e.ball===c.ball)&&
              (!outcome.n.winner||outcome.n.winner===state.side)&&
              (outcome.n.winner||outcome.n.side===state.side)){
            accepted=outcome;break outer
          }
        }
      }
      if(!accepted){
        const white=placed.find(b=>b.id===0)
        const targets=valid.map(t=>({...t,target:placed.find(b=>b.id===t.ball&&!b.pocketed)})).filter(t=>t.target)
        const visible=targets.filter(({ball,target})=>!blocked(placed,white,target,[0,ball],2*r))
        const possible=visible.length?visible:targets
        const {target,d}=possible[Math.floor(random()*possible.length)]
        const angle=Math.atan2(white.x-target.x,target.y-white.y)+(random()-.5)*1.4*r/Math.max(.12,Math.hypot(white.x-target.x,white.y-target.y))
        accepted=await solve(placed,angle,1.5+random()*3.5,sport==='pool'?{safety:true}:d)
      }
    }
    let {n,trace}=accepted
    await transport.stroke?.(state,accepted)
    potCount+=trace.events.filter(e=>e.type==='pocket'&&e.ball>0).length
    balls=respotBalls(sport,trace.settled,n.respots)
    if(n.pending.length){
      const choose=['TAKE_TABLE','SPOT_EIGHT_AND_CONTINUE','SPOT_EIGHT_WITH_BALL_IN_HAND_KITCHEN','START_A1'].find(c=>n.pending.includes(c))
      assert(choose);await transport.decision?.(n,choose);n=decideMatch(n,choose);balls=respotBalls(sport,balls,n.respots)
    }
    if(n.winner)endReason=n.reasons[0]
    state=n
  }
  assert(state.winner,`${sport} incomplete after ${strokes} strokes and ${probes} probes`)
  return {sport,winner:state.winner,strokes,physicalObjectPots:potCount,finalScore:state.score,endReason,simulationProbes:probes}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  for(const sport of ['pool','snooker'])console.log(JSON.stringify(await playPhysicalMatch(sport)))
}
