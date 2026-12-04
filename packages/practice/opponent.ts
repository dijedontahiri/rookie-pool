import { TABLES, powerToSpeed, type Ball, type Shot, type ShotTrace } from '../domain/index.ts'
import { poolTargets, snookerTargets, canPlace, type Choice, type Match, type Declaration } from '../rules/index.ts'
import { adjudicateStroke } from '../rules/snooker-frame.ts'
import { openingDraft } from './opening.ts'
import { legalPosition } from './storage.ts'

type Point = {x:number;y:number}
type Candidate = {angle:number;power:number;side:number;top:number;declaration:Declaration;quality:number}
export type Difficulty = 'club'|'league'|'expert'
const levels={
  club:{pots:2,safeties:1,position:.5,angleError:.013,powerError:.065},
  league:{pots:4,safeties:2,position:1.9,angleError:.003,powerError:.012},
  expert:{pots:6,safeties:3,position:3.8,angleError:.0012,powerError:.007},
} as const
const distance=(a:Point,b:Point)=>Math.hypot(a.x-b.x,a.y-b.y)
const bearing=(a:Point,b:Point)=>Math.atan2(a.x-b.x,b.y-a.y)
/** Each target carries the declaration the computer must actually submit with its stroke. */
function targetChoices(m:Match, balls:readonly Ball[]) {
  const choices = new Map<number, Declaration>()
  if (m.sport === 'pool') {
    for (const id of poolTargets(m)) choices.set(id, {})
    if (!m.groups[m.side]) {
      for (const group of ['solids','stripes'] as const) {
        if (poolTargets(m,group).includes(8)) {
          choices.set(8, {temporaryClaim:group})
          break
        }
      }
    }
  } else if (m.ballOn === 'colour') {
    for (const id of [16,17,18,19,20,21]) choices.set(id, {nomination:id})
  } else {
    for (const id of snookerTargets(m,{})) choices.set(id, {})
    if (m.freeBall) for (const ball of balls) {
      if (ball.id && !ball.pocketed && !choices.has(ball.id)) choices.set(ball.id, {freeBall:ball.id})
    }
  }
  return choices
}
function clear(from:Point,to:Point,objects:Ball[],diameter:number) {
  const dx=to.x-from.x,dy=to.y-from.y,len=dx*dx+dy*dy
  if(len<1e-8)return false
  return objects.every(b=>{
    const t=Math.max(0,Math.min(1,((b.x-from.x)*dx+(b.y-from.y)*dy)/len))
    return Math.hypot(b.x-from.x-t*dx,b.y-from.y-t*dy)>diameter-.00015
  })
}
export function computerPlacement(m:Match,balls:Ball[]) {
  if(!m.inHand)return null
  const region=m.inHand
  const placeable=(p:Point)=>canPlace(m.sport,balls,p,region)&&legalPosition(m.sport,balls,0,p.x,p.y)
  const t=TABLES[m.sport],targets=targetChoices(m,balls)
  const eligible=balls.filter(b=>!b.pocketed&&targets.has(b.id))
  const white=balls.find(b=>!b.id&&!b.pocketed)
  const resting=white&&placeable(white)?white:null
  if(resting&&m.isBreak)return {x:resting.x,y:resting.y}
  // Compare the resting line with legal placements behind a real object-to-pocket
  // path. A small advantage is required to disturb a white that already plays well.
  let best:Point|null=null,score=-Infinity
  if(!m.isBreak){
    if(resting){
      const current=candidates(m,balls).pots[0]
      if(current){score=current.quality+.12;best={x:resting.x,y:resting.y}}
    }
    for(const ball of eligible){
      if(m.inHand==='kitchen'&&ball.y< -t.length/4)continue
      const others=balls.filter(b=>b.id&&b.id!==ball.id&&!b.pocketed)
      for(const pocket of t.pockets){
        if(!clear(ball,pocket,others,2*t.radius))continue
        const travel=distance(ball,pocket),ux=(pocket.x-ball.x)/travel,uy=(pocket.y-ball.y)/travel
        const ghost={x:ball.x-ux*2*t.radius,y:ball.y-uy*2*t.radius}
        for(const gap of [.32,.52,.78,1.08]){
          const p={x:ghost.x-ux*gap,y:ghost.y-uy*gap}
          const quality=potQuality(m,ball.id,1,gap,travel)
          if(quality<=score||!placeable(p)||!clear(p,ghost,others,2*t.radius))continue
          best=p;score=quality
        }
      }
    }
    if(best)return best
  }
  for(let iy=0;iy<31;iy++)for(let ix=0;ix<19;ix++){
    const p={x:(ix/18-.5)*(t.width-2*t.radius-.012),y:(iy/30-.5)*(t.length-2*t.radius-.012)}
    if(!placeable(p))continue
    let value=-10
    for(const b of eligible){
      if(clear(p,b,balls.filter(o=>!o.pocketed&&o.id!==0&&o.id!==b.id),2*t.radius))
        value=Math.max(value,1-Math.abs(distance(p,b)-.35))
    }
    if(value>score){score=value;best=p}
  }
  return best
}
function potQuality(m:Match,id:number,cosine:number,approach:number,travel:number){
  const value=m.sport==='pool'&&id===8?3:m.ballOn==='colour'?(id-16)*.06:0
  return 2*cosine-approach*.34-travel*.42+value
}
function candidates(m:Match,balls:Ball[]) {
  const cue=balls.find(b=>!b.id&&!b.pocketed)!,table=TABLES[m.sport],diameter=2*table.radius
  const available=balls.filter(b=>b.id&&!b.pocketed),allowed=targetChoices(m,balls)
  const pots:Candidate[]=[],escapes:Candidate[]=[]
  for(const ball of available){
    const base=allowed.get(ball.id)
    if (!base) continue
    const obstacles=available.filter(b=>b!==ball)
    const requiresCrossing=m.inHand==='kitchen'&&!m.isBreak&&ball.y< -table.length/4
    for(const pocket of requiresCrossing?[]:table.pockets){
      const travel=distance(ball,pocket),ux=(pocket.x-ball.x)/travel,uy=(pocket.y-ball.y)/travel
      const ghost={x:ball.x-ux*diameter,y:ball.y-uy*diameter},approach=distance(cue,ghost)
      const cosine=((ghost.x-cue.x)*ux+(ghost.y-cue.y)*uy)/approach
      if(cosine<.21||!clear(cue,ghost,obstacles,diameter)||!clear(ball,pocket,obstacles,diameter))continue
      const declaration=m.sport==='pool'&&(ball.id===8||m.poolCalls!=='black')?{...base,call:{ball:ball.id,pocket:pocket.id}}:base
      pots.push({angle:bearing(cue,ghost),power:Math.round(Math.min(64,23+6*approach+7*travel+13*(1-cosine))),
        side:0,top:.08,declaration,quality:potQuality(m,ball.id,cosine,approach,travel)})
    }
    const pocket=[...table.pockets].sort((a,b)=>distance(a,ball)-distance(b,ball))[0]
    const declaration=m.sport==='pool'?(ball.id===8?{...base,call:{ball:8,pocket:pocket.id}}:m.poolCalls==='black'?base:{safety:true}):base
    if(requiresCrossing){
      // A ball behind the head string can be contacted on the return from the far
      // cushion. A direct stroke to it is a known foul even if its pocket is open.
      const rail=table.length/2-table.radius,mirror={x:ball.x,y:2*rail-ball.y}
      const t=(rail-cue.y)/(mirror.y-cue.y),impact={x:cue.x+(mirror.x-cue.x)*t,y:rail}
      const open=clear(cue,impact,obstacles,diameter)&&clear(impact,ball,obstacles,diameter)
      escapes.push({angle:bearing(cue,mirror),power:64,side:0,top:0,declaration,quality:(open?2:-3)-distance(cue,mirror)})
      continue
    }
    const straight=clear(cue,ball,obstacles,diameter)
    escapes.push({angle:bearing(cue,ball),power:39,side:0,top:0,declaration,quality:(straight?4:0)-distance(cue,ball)})
    if(!straight)for(const edge of [-1,1]){
      const rail=edge*(table.width/2-table.radius),mirror={x:2*rail-ball.x,y:ball.y}
      const fraction=(rail-cue.x)/(mirror.x-cue.x),impact={x:rail,y:cue.y+(mirror.y-cue.y)*fraction}
      if(fraction>0&&fraction<1&&Math.abs(impact.y)>.10&&clear(cue,impact,obstacles,diameter)&&clear(impact,ball,obstacles,diameter))
        escapes.push({angle:bearing(cue,mirror),power:50,side:0,top:0,declaration,quality:2-distance(cue,mirror)})
    }
  }
  const order=(a:Candidate,b:Candidate)=>b.quality-a.quality
  return {pots:pots.sort(order),escapes:escapes.sort(order)}
}

/** Read the incoming table before exercising a right awarded by the actual referee. */
export function chooseComputerRuling(m:Match,balls:Ball[],difficulty:Difficulty):Choice {
  const offered=(choice:Choice)=>m.pending.includes(choice)
  if(!m.pending.length)throw Error('No ruling is pending')
  // Both rights are optional when the next stroke is declared. Accepting preserves the
  // full set of later legal strokes, including declining to nominate a free ball.
  if(offered('BALL_IN_HAND_PLAYING_SURFACE'))return 'BALL_IN_HAND_PLAYING_SURFACE'
  if(offered('TAKE_WITH_FREE_BALL'))return 'TAKE_WITH_FREE_BALL'
  if(!offered('TAKE_TABLE'))return m.pending[0]
  const white=balls.find(b=>!b.id&&!b.pocketed)
  const validWhite=white&&(!m.inHand||canPlace(m.sport,balls,white,m.inHand))
  if(!validWhite)return offered('BALL_IN_HAND_KITCHEN')?'BALL_IN_HAND_KITCHEN':'TAKE_TABLE'
  const {pots}=candidates(m,balls)
  const threshold={club:1.05,league:.76,expert:.48}[difficulty]
  if(pots.length&&pots[0].quality>=threshold)return 'TAKE_TABLE'
  if(offered('RERACK_SELF_BREAK'))return 'RERACK_SELF_BREAK'
  if(offered('BALL_IN_HAND_KITCHEN'))return 'BALL_IN_HAND_KITCHEN'
  if(offered('OPPONENT_PLAYS_LEFT')&&!m.inHand&&!m.freeBall)return 'OPPONENT_PLAYS_LEFT'
  return 'TAKE_TABLE'
}
/** Bound both the search and each preview to the same grounded solver used to play the stroke. */
export async function planComputer(m:Match,balls:Ball[],simulate:(shot:Shot)=>Promise<ShotTrace>,current:()=>boolean=()=>true,difficulty:Difficulty='league') {
  if(m.isBreak)return {...openingDraft(m.sport,balls),declaration:{},complex:false}
  const skill=levels[difficulty]
  const {pots,escapes}=candidates(m,balls)
  const shortlist=[...pots.slice(0,skill.pots),...escapes.slice(0,skill.safeties)]
  if(pots[0]&&difficulty!=='club')shortlist.push({...pots[0],power:Math.min(82,pots[0].power+10),top:0})
  // Repeatable execution for this layout and turn. The preview and the delivered stroke
  // share the same measured bearing, power and declaration, including each skill's spread.
  let seed=m.frame*911+m.revision*7919
  for(const b of balls)if(!b.pocketed)seed=Math.imul(seed^b.id^Math.round(b.x*1007),16777619)^Math.round(b.y*1013)
  const sample=()=>{seed=Math.imul(seed,1664525)+1013904223|0;return (seed>>>0)/0x80000000-1}
  const angleBias=sample()*skill.angleError,powerBias=sample()*skill.powerError
  let best:Candidate|undefined,bestScore=-Infinity,bestEscape=false
  for(const candidate of shortlist){
    if(!current())return null
    const escape=escapes.includes(candidate)
    const difficultyOfStroke=escape?1:Math.min(1,Math.max(.18,1-candidate.quality*.48))
    const shot={...candidate,angle:candidate.angle+angleBias*difficultyOfStroke,
      power:Math.max(1,Math.min(100,Math.round(candidate.power*(1+powerBias))))}
    const trace=await simulate({aimRadians:shot.angle,cueSpeedMps:powerToSpeed(shot.power),tipSide:shot.side,tipTop:shot.top})
    if(!current())return null
    const next=adjudicateStroke(m,trace,shot.declaration),cue=trace.settled.find(b=>!b.id)!
    let score=next.winner?(next.winner===m.side?1000:-1000):next.foul?-100-next.penaltyPoints:
      next.side===m.side?45+next.breakPoints:0
    if(!next.winner&&!next.foul&&!cue.pocketed){
      const allowed=targetChoices(next,trace.settled)
      const nearest=Math.min(TABLES[m.sport].length,...trace.settled.filter(b=>!b.pocketed&&allowed.has(b.id)).map(b=>distance(b,cue)))
      const blocked=trace.settled.filter(b=>!b.pocketed&&b.id&&allowed.has(b.id)).every(b=>
        !clear(cue,b,trace.settled.filter(o=>o.id&&o.id!==b.id&&!o.pocketed),2*TABLES[m.sport].radius))
      score+=skill.position*(next.side===m.side?2-nearest-(blocked?2:0):nearest+(blocked?2:0))
    }
    score+=.001*shot.quality
    if(score>bestScore){best=shot;bestScore=score;bestEscape=escape}
  }
  if(!best)return null
  return {...best,complex:!pots.length||m.freeBall||bestEscape||best.declaration.call?.ball===8}
}
