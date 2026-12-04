import type { Ball, ShotTrace, Sport } from '../domain/index.ts'
import { decideMatch, initialMatch, nextFrame, poolTargets, settleMatch, validateShot, type Choice, type Declaration, type Match, type Seat } from './index.ts'

// An absent field is the original pinned rules contract, including saved rooms and replays.
declare module './model.ts' {
  interface Match { poolCalls?: 'black' }
}
export function clubMatch(sport:Sport, doubles=false, casual=false) {
  const state=initialMatch(sport,doubles)
  if(sport==='pool' && casual) state.poolCalls='black'
  return state
}
export function needsPoolCall(m:Match,d:Declaration={}) {
  return m.sport==='pool' && !m.isBreak && (m.poolCalls!=='black'||poolTargets(m,d.temporaryClaim).includes(8))
}
export function checkStroke(m:Match,balls:readonly Ball[],d:Declaration) {
  const issue=validateShot(m,balls,d)
  if(issue==='DECLARATION_REQUIRED' && m.poolCalls==='black')
    return needsPoolCall(m,d)?'EIGHT_POCKET_REQUIRED':null
  return issue
}
function keepProfile(before:Match,after:Match) {
  if(before.poolCalls==='black') after.poolCalls='black'
  return after
}
export function clubDecision(m:Match,choice:Choice) {return keepProfile(m,decideMatch(m,choice))}
export function clubNextFrame(m:Match,order?:Seat[]) {return keepProfile(m,nextFrame(m,order))}
export function adjudicate(m:Match,trace:ShotTrace,d:Declaration={}) {
  if(m.poolCalls!=='black'||m.isBreak||needsPoolCall(m,d)||d.safety||d.call) return keepProfile(m,settleMatch(m,trace,d))
  const legal=poolTargets(m,d.temporaryClaim)
  const made=trace.events.find(e=>e.type==='pocket'&&e.pocket&&legal.includes(e.ball))
  // The house game credits the first legally pocketed group ball. Feed its pocket to the
  // existing foul/group adjudicator; the submitted stroke and replay retain their actual declaration.
  const credit:Declaration=made?.pocket?{...d,call:{ball:made.ball,pocket:made.pocket}}:{...d,safety:true}
  const next=settleMatch(m,trace,credit)
  next.reasons=next.reasons.map(r=>r==='CALLED_POT'?'LEGAL_POT':r==='SAFETY_DECLARED'?'VISIT_ENDED':r==='GROUPS_ASSIGNED'?'OPEN_TABLE_POT':r)
  return keepProfile(m,next)
}
