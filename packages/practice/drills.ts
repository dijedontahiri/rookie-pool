import { createLayout, guidedAim, TABLES, type Ball, type Sport } from '../domain/index.ts'
import type { ShotTrace } from '../domain/index.ts'

export type { PracticeZone as Zone } from '../domain/index.ts'
import type { PracticeZone as Zone } from '../domain/index.ts'
type Point = readonly [number,number]
type Drill = {
  id:string; name:string; category:string; brief:string; points?:Point[]; zone?:Point
  goal:'pot'|'zone'|'pot-zone'|'rail-zone'|'escape'|'clear'|'jump'; target?:number; sport?:Sport
}
export const drills: Drill[] = [
  {id:'guided',name:'Straight pot',category:'Fundamentals',brief:'Line up the object ball and send it into the corner.',goal:'pot'},
  {id:'long',name:'Long pot',category:'Fundamentals',brief:'Keep the cue straight over a longer distance.',points:[[-.45,-.56],[.36,.32]],goal:'pot'},
  {id:'half',name:'Half-ball cut',category:'Potting',brief:'Aim across the object ball to cut it into the corner.',points:[[-.51,-.10],[.43,.49]],goal:'pot'},
  {id:'thin',name:'Thin cut',category:'Potting',brief:'Find a thin contact and pocket the object ball.',points:[[.64,-.35],[.38,.44]],goal:'pot'},
  {id:'stop',name:'Stop shot',category:'Cue control',brief:'Pot the object ball and stop the white inside the ring.',points:[[-.35,-.35],[.36,.36]],zone:[.36,.36],goal:'pot-zone'},
  {id:'follow',name:'Follow through',category:'Cue control',brief:'Use top spin to follow the object ball into the target zone.',points:[[-.43,-.43],[.20,.20]],zone:[.53,.53],goal:'pot-zone'},
  {id:'draw',name:'Draw back',category:'Cue control',brief:'Pot the ball with backspin and draw the white into the ring.',points:[[-.39,-.39],[.20,.20]],zone:[-.23,-.23],goal:'pot-zone'},
  {id:'rail',name:'One rail',category:'Position play',brief:'Send the white off a cushion and finish inside the ring.',points:[[-.35,-.48]],zone:[-.20,.39],goal:'rail-zone'},
  {id:'pair',name:'Two-ball clearance',category:'Position play',brief:'Clear both balls while keeping the white on the table.',points:[[-.36,-.36],[.38,.38],[-.45,.46]],goal:'clear'},
  {id:'safety',name:'Safety return',category:'Position play',brief:'Contact the object ball and leave the white in the baulk-end ring.',points:[[-.22,-.42],[.22,.16]],zone:[.15,-.70],goal:'zone'},
  {id:'escape',name:'Escape shot',category:'Position play',brief:'Use a cushion first to get around the blocker and hit ball one.',points:[[-.3,-.50],[-.3,.42],[-.3,-.29]],goal:'escape'},
  {id:'sequence',name:'Three-ball run',category:'Potting',brief:'Clear all three object balls without scratching.',points:[[-.35,-.35],[.34,.34],[-.48,.66],[.52,-.54]],goal:'clear'},
  {id:'jump',name:'Jump shot',sport:'pool',category:'Cue elevation',brief:'Jump over the two and make first contact with the one.',goal:'jump'},
]
export function drillById(id:string) { return drills.find(d=>d.id===id) }
/** A legal 8-ball second-ball break. The cue path clears the apex before meeting the next row. */
export function makeSideBreak() {
  const balls=createLayout('pool','rack')
  const cue=balls.find(b=>b.id===0)!,apex=balls.find(b=>b.id===1)!
  const {width,radius}=TABLES.pool
  cue.x=width/2-.18
  const dx=cue.x-apex.x,dy=apex.y-cue.y
  const apexClearance=2*radius*1.13
  const angle=Math.atan2(dx,dy)-Math.asin(apexClearance/Math.hypot(dx,dy))
  return {layout:{version:1 as const,sport:'pool' as const,name:'Side break',balls,angle},power:86}
}
export function makeSetup(sport:Sport,id:string) {
  if(id==='rack') return {balls:createLayout(sport,'rack'),angle:0,zone:null}
  if(id==='jump'&&sport==='pool')return {balls:[{id:0,x:0,y:-.85,pocketed:false},{id:1,x:0,y:.42,pocketed:false},{id:2,x:0,y:-.55,pocketed:false}],angle:0,zone:null}
  if(id==='opening'&&sport==='pool'){
    const balls=createLayout(sport,'guided')
    // An open practice visit. The one has the familiar corner cut; the rest are live
    // objects with ordinary contacts and remain where the player leaves them.
    for(const [id,x,y] of [[2,-.32,.94],[3,.39,-.54],[5,-.45,-.78],[8,-.04,.42],[10,.12,-.93],[12,-.44,.04]])
      balls.push({id,x,y,pocketed:false})
    return {balls,angle:guidedAim(sport),zone:null}
  }
  const d = drillById(id) || drills[0]
  if(!d.points) return {balls:createLayout(sport,'guided'),angle:guidedAim(sport),zone:null}
  const {width,length} = TABLES[sport]
  const ball = ([x,y]:Point,i:number):Ball=>({id:i,x:x*width/2,y:y*length/2,pocketed:false})
  const balls = d.points.map(ball)
  if(sport==='snooker'&&id==='sequence') balls[2].id=20
  const target = balls[1]
  const pocketX = width/2, pocketY=length/2
  let angle=0
  if(target){
    const dx=pocketX-target.x,dy=pocketY-target.y
    const ghostRadius=2*TABLES[sport].radius/Math.hypot(dx,dy)
    angle=Math.atan2(balls[0].x-(target.x-dx*ghostRadius),target.y-dy*ghostRadius-balls[0].y)
  }
  const zone=d.zone?{x:d.zone[0]*width/2,y:d.zone[1]*length/2,radius:width*.11}:null
  return {balls,angle,zone}
}
export function evaluate(id:string,trace:ShotTrace,zone:Zone|null) {
  const drill=drillById(id)
  const scratch=trace.events.some(e=>e.type==='pocket'&&e.ball===0)
  const pots=trace.events.filter(e=>e.type==='pocket'&&e.ball!==0)
  if(scratch) return {complete:false,text:'Scratch. Place the cue ball to continue.'}
  if(id==='opening'){
    const remaining=trace.settled.filter(b=>b.id&&!b.pocketed).length
    return {complete:remaining===0,text:remaining===0?'Table cleared.':remaining+' '+(remaining===1?'ball':'balls')+' left.'}
  }
  if(!drill) return {complete:false,text:pots.length?`${pots.length} ${pots.length===1?'ball':'balls'} potted.`:'Table settled.'}
  const cue=trace.settled.find(b=>b.id===0)!
  const distance=zone?Math.hypot(cue.x-zone.x,cue.y-zone.y):Infinity
  const inside=zone!==null&&distance<=zone.radius
  const contacts=trace.events.filter(e=>e.type==='ball'&&(e.ball===0||e.other===0))
  const first=contacts[0]
  const rail=trace.events.find(e=>e.type==='cushion'&&e.ball===0)
  let complete=false
  switch(drill.goal){
    case 'pot': complete=pots.some(p=>p.ball===1&&p.pocket==='foot-right'); break
    case 'zone': complete=inside&&!!first; break
    case 'pot-zone': complete=inside&&pots.some(p=>p.ball===1&&p.pocket==='foot-right'); break
    case 'rail-zone': complete=inside&&trace.events.filter(e=>e.type==='cushion'&&!e.ball).length===1; break
    case 'escape': complete=!!rail&&!!first&&rail.time<first.time&&(first.ball===1||first.other===1); break
    case 'clear': complete=trace.settled.every(b=>!b.id||b.pocketed); break
    case 'jump': {
      complete=trace.shot.capability==='pool-jump-practice-v1'&&!!first&&(first.other===1||first.ball===1)
      return {complete,text:complete?'Clean jump. First contact on the one.':first?'The two caught the white. Change elevation or pace.':'The white missed the one.'}
    }
  }
  const message=zone?`White finished ${Math.round(distance*100)} cm from the target centre.`:pots.length?`${pots.length} ${pots.length===1?'ball':'balls'} potted.`:first?'Contact made. No pot.':'No object-ball contact.'
  return {complete,text:complete?'Drill complete. '+message:message}
}
