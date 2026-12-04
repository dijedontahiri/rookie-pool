import { assertAvailable, ballValue, begin, isRed, otherSide, unique, visitEnds } from './model.ts';
import type { Choice, Declaration, Match, ShotFacts } from './model.ts';
export function snookerTargets(s: Match, d: Declaration): number[] {
  if (s.ballOn === 'red') return Array.from({length: s.sixRed ? 6 : 15},(_,i)=>i+1).filter(b => !s.removed.includes(b));
  if (s.ballOn === 'colour') return d.nomination !== undefined ? [d.nomination] : [];
  return [s.ballOn];
}
export function snookerShot(prev: Match, f: ShotFacts, d: Declaration): Match {
  assertAvailable(prev);
  const n=begin(prev), me=prev.side, them=otherSide(me);
  const targets=snookerTargets(prev,d), actual=targets[0];
  if (!actual) throw new Error('NOMINATION_REQUIRED');
  const value=ballValue(actual), nominee = prev.freeBall ? d.freeBall : undefined;
  const permitted=(id:number) => targets.includes(id) || id===nominee;
  const pots=f.pots.map(p=>p.ball), objects=pots.filter(id=>id>0);
  const off = unique([...objects,...f.offTable.filter(b=>b!==0)]);
  const redsOff=off.filter(isRed);
  const offenders:number[]=[];
  let penalty=0;
  const foul=(reason:string,involved=0) => {n.reasons.push(reason); penalty=Math.max(penalty,4,value,ballValue(involved));};
  const legalContact = f.touchingLegalPlayedAway || (
    f.first.length>0 && f.first.every(permitted) &&
    (nominee===undefined || f.first.includes(nominee)) &&
    (f.first.length === 1 || value === 1 || nominee !== undefined));
  if (!legalContact) {
    offenders.push(...f.first.filter(b=>!permitted(b) || b!==nominee && nominee!==undefined));
    foul('WRONG_FIRST_CONTACT',offenders.sort((a,b)=>b-a)[0]);
    if (f.first.length>1) for (const b of f.first) if (!permitted(b)) foul('SIMULTANEOUS_WRONG_CONTACT',b);
  }
  if (f.pushedBall !== undefined) foul('PUSH_STROKE',f.pushedBall);
  if (pots.includes(0)||f.offTable.includes(0)) { foul('SCRATCH'); n.inHand='D'; }
  for (const b of objects) if (!permitted(b)) foul('WRONG_BALL_POTTED',b);
  for (const b of f.offTable) if(b) foul('BALL_OFF_TABLE',b);
  for (const reason of f.fouls ?? []) foul(reason);
  if (f.snookeredByNominee && !objects.length &&
      ((nominee!==undefined && 21-prev.removed.length>2) || (prev.sixRed && prev.ballOn==='colour'))) foul('SNOOKER_BEHIND_NOMINEE');
  n.reasons=[...new Set(n.reasons)];
  n.isBreak=false;
  n.foul=penalty>0; n.penaltyPoints=penalty;
  n.reds=Math.max(0,prev.reds-redsOff.length);
  const colourAfterRed = prev.ballOn === 'colour';
  const clearing = !colourAfterRed && prev.ballOn !== 'red';
  const points = n.foul ? 0 : value===1 ? objects.length : objects.length ? value : 0;
  const removed=off.filter(b=>isRed(b) || (clearing && b===actual && !n.foul));
  n.respots=off.filter(b=>!removed.includes(b));
  n.removed=unique([...prev.removed,...removed]);
  n.missCount=0;
  n.warning=false;
  if (n.foul) {
    n.score[them]+=penalty;
    n.miss=Boolean(f.refereeMiss && !f.penaltyPointsException);
    n.offender=prev.active;
    const five=prev.sixRed && n.miss && prev.missCount>=4 && prev.warning;
    n.pending=['TAKE_TABLE','OPPONENT_PLAYS_LEFT'];
    if (n.miss && !five) {
      n.pending.push('REPLACE_AND_REPLAY');
      n.replacement={state:{...prev,replacement:undefined,restoreLayout:undefined},balls:(f.initialBalls??[]).map(b=>({...b}))};
      n.missCount=prev.missCount+1;
      n.warning=prev.sixRed ? n.missCount >=4 : !!f.fullBallPreviouslyAvailable && n.missCount>=2;
    }
    if (five) n.pending.push('BALL_IN_HAND_PLAYING_SURFACE');
    if (!prev.sixRed && n.miss && prev.missCount>=2 && prev.warning && f.fullBallPreviouslyAvailable) {
      n.winner=them; n.pending=[]; n.reasons.unshift('THREE_MISS_FRAME_AWARD');
    }
    n.freeBall=!!f.freeBallAvailable;
    visitEnds(n);
  } else if (points) {
    n.score[me]+=points; n.breakPoints+=points; n.reasons.push('LEGAL_POT');
  } else { n.reasons.push('VISIT_ENDED'); visitEnds(n); }

  if (clearing && actual===21 && (n.foul||points>0)) {
    n.pending=[]; n.replacement=undefined; n.freeBall=false;
    if (n.score.A!==n.score.B) {
      n.winner=n.score.A>n.score.B ? 'A' : 'B';
      n.reasons.push('FINAL_BLACK');
    } else {
      n.winner=null; n.ballOn=21;
      n.removed=n.removed.filter(b=>b!==21);
      n.respots=unique([...n.respots,21]); n.inHand='D'; n.breakPoints=0;
      n.pending=n.ring.map(seat=>('START_'+seat) as Choice);
      n.reasons.push('RESPOTTED_BLACK_DRAW');
    }
    return n;
  }
  if (prev.ballOn==='red' && points>0) n.ballOn='colour';
  else if (clearing) n.ballOn=points>0 && removed.includes(actual) ? Math.min(21,actual+1) : actual;
  else n.ballOn=n.reds>0 ? 'red' : 16;
  return n;
}
