import type { Match } from '../rules/model.ts'
import { TABLES, type ShotTrace } from '../domain/index.ts'
import { trackPosition } from '../physics/sample.ts'
import type lines from './commentary-lines.json'

export type CommentaryLine=keyof typeof lines
export function openingComment(sport:Match['sport'],frame:number):CommentaryLine|null {
  if(frame!==1)return null
  return sport==='snooker'?'opening_snooker':'opening_pool'
}
function cleanLongPot(trace:ShotTrace):boolean {
  const table=TABLES[trace.sport], cue=trace.initial.find(b=>b.id===0)
  const first=trace.events.find(e=>e.type==='ball'&&(e.ball===0||e.other===0))
  const target=first&&(first.ball===0?first.other:first.ball)
  const object=trace.initial.find(b=>b.id===target)
  const drop=trace.events.find(e=>e.type==='pocket'&&e.ball===target)
  const pocket=drop&&table.pockets.find(p=>p.id===drop.pocket)
  if(!cue||!object||!first||!drop||!pocket)return false
  // A long address or a long object-ball run can make a long pot. A second
  // contact, bank or rattle is a different shot from the recorded line.
  const length=Math.max(Math.hypot(first.x-cue.x,first.y-cue.y),Math.hypot(drop.x-object.x,drop.y-object.y))
  if(length<(trace.sport==='snooker'?1.65:1.3))return false
  if(trace.events.some(e=>e!==first&&e.time<=drop.time&&
    (e.type==='cushion'&&e.ball===target||e.type==='ball'&&(e.ball===target||e.other===target))))return false
  const [x1,y1,x2,y2]=pocket.drop
  const fromCentre=Math.hypot(drop.x-(x1+x2)/2,drop.y-(y1+y2)/2)
  return fromCentre<=Math.hypot(x2-x1,y2-y1)/6
}
function pocketDetail(trace:ShotTrace):CommentaryLine|null {
  const table=TABLES[trace.sport]
  const drops=trace.events.filter(e=>e.type==='pocket'&&e.ball!==0)
  if(!drops.length)return null
  if(drops.some(drop=>trace.events.some(e=>e.type==='cushion'&&e.ball===drop.ball&&e.time<drop.time&&
    e.other!==undefined&&table.cushions[e.other]?.kind==='rail')))return 'bank'
  const hit=trace.events.find(e=>e.type==='ball'&&(e.ball===0||e.other===0))
  const white=trace.frames.find(t=>t.id===0)
  const finish=trace.settled.find(b=>b.id===0)
  if(hit&&white&&finish&&!finish.pocketed){
    const start=trackPosition(white,hit.time)
    // A draw shot can return to the impact point. Check the full path after contact.
    const limit=table.radius*.72
    if(Math.hypot(finish.x-start.x,finish.y-start.y)<limit){
      let held=true
      for(let i=0;i<white.data.length&&held;i+=9){
        if(white.data[i]>=hit.time)held=Math.hypot(white.data[i+1]-start.x,white.data[i+2]-start.y)<limit
      }
      if(held)return 'holding'
    }
  }
  return null
}
export function practiceComment(trace:ShotTrace,completed:boolean):CommentaryLine|null {
  if(!completed||trace.events.some(e=>e.type==='pocket'&&e.ball===0))return null
  return pocketDetail(trace)
}
export function matchComment(before:Match,after:Match,trace:ShotTrace,matchWon=false):CommentaryLine|null {
  if(after.winner){
    const opponentWon=after.winner!==before.side
    if(opponentWon&&(after.foul||before.sport==='pool'))return 'foul_finish'
    // A legal pink or black can close an individual frame on points for the
    // opponent. A player can also foul the final black and still lead on points.
    if(opponentWon||after.foul)return 'won'
    return matchWon?'match_win':before.sport==='pool'?'rack':'won'
  }
  const drops=trace.events.filter(e=>e.type==='pocket')
  if(drops.some(e=>e.ball===0))return 'scratch'
  if(after.foul)return after.penaltyPoints===4?'foul':null
  const retained=before.side===after.side
  if(before.sport==='snooker'){
    if(retained&&after.breakPoints>=100&&before.breakPoints<100)return 'century'
    if(retained&&after.breakPoints>=50&&before.breakPoints<50)return 'fifty'
    if(after.ballOn===21&&before.ballOn!==21&&!after.reds)return 'black'
  }
  if(before.sport==='pool'&&!before.groups[before.side]&&after.groups[before.side])return 'groups'
  if(before.isBreak)return before.sport==='snooker'?'frame':after.reasons.some(r=>r==='DRY_BREAK'||r==='LEGAL_BREAK_POT')?'break':null
  if(retained&&cleanLongPot(trace))return 'long'
  if(retained){const detail=pocketDetail(trace);if(detail)return detail}
  if(before.sport==='snooker'&&!retained&&after.ballOn==='red'&&!drops.length){
    const white=trace.settled.find(b=>b.id===0&&!b.pocketed)
    const reds=trace.settled.filter(b=>b.id>0&&b.id<16&&!b.pocketed)
    if(white&&reds.length&&white.y<-.5*TABLES.snooker.length+.737&&
      reds.every(b=>Math.hypot(b.x-white.x,b.y-white.y)>TABLES.snooker.length*.48))return 'baulk'
  }
  if(retained&&before.ballOn==='red'&&after.ballOn==='colour'&&drops.some(e=>e.ball>=1&&e.ball<=15))return 'colour'
  return null
}
export function commentaryEnabled(){try{return localStorage.getItem('rookie-commentary')!=='off'}catch{return true}}
export const DEFAULT_COMMENTARY_LEVEL=.9
let voiceLevel=DEFAULT_COMMENTARY_LEVEL
export function commentaryLevel(){
  try{
    const stored=localStorage.getItem('rookie-voice-level')
    if(stored!==null&&Number.isFinite(Number(stored)))voiceLevel=Math.min(1,Math.max(0,Number(stored)))
  }catch{}
  return voiceLevel
}
export function saveCommentaryLevel(value:number){
  if(!Number.isFinite(value))return
  voiceLevel=Math.min(1,Math.max(0,value))
  try{localStorage.setItem('rookie-voice-level',String(voiceLevel))}catch{}
}
