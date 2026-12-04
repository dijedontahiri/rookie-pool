import { TABLES } from '../domain/index.ts';
import type { Ball, ShotTrace } from '../domain/index.ts';
import { poolShot, poolTargets } from './pool.ts';
import { snookerShot, snookerTargets } from './snooker.ts';
import { canPlace, clearWitnessInD, respotBalls, snookeredFrom, snookerObstruction } from './geometry.ts';
import { begin, initialMatch, otherSide, partner, seatSide, setSeat } from './model.ts';
import type { Choice, Declaration, Match, Seat, ShotFacts, Side } from './model.ts';
export * from './model.ts';
export * from './geometry.ts';
export { poolTargets, snookerTargets };

export function validateShot(s: Match, balls: readonly Ball[], d: Declaration, actor: Seat=s.active, revision=s.revision): string | null {
  if (revision !== s.revision) return 'STALE_REVISION';
  if (actor !== s.active) return 'NOT_ACTIVE_SHOOTER';
  if (s.winner || s.pending.length) return 'SHOT_UNAVAILABLE';
  const cue=balls.find(b=>b.id===0);
  if (!cue || cue.pocketed || (s.inHand && !canPlace(s.sport,balls,cue,s.inHand))) return 'INVALID_PLACEMENT';
  if (s.sport==='pool' && !s.isBreak) {
    if (d.temporaryClaim && (s.groups[s.side] || !poolTargets(s,d.temporaryClaim).includes(8))) return 'INVALID_GROUP_CLAIM';
    if (!d.safety && !d.call) return 'DECLARATION_REQUIRED';
    if (d.safety && d.call) return 'AMBIGUOUS_DECLARATION';
    if (d.call && (!poolTargets(s,d.temporaryClaim).includes(d.call.ball) ||
        !TABLES.pool.pockets.some(p=>p.id===d.call!.pocket) ||
        !balls.some(b=>b.id===d.call!.ball && !b.pocketed))) return 'INVALID_CALL';
  }
  if (s.sport==='snooker') {
    if (s.ballOn==='colour' && (!d.nomination || d.nomination<16 || d.nomination>21 ||
        !balls.some(b=>b.id===d.nomination && !b.pocketed))) return 'NOMINATION_REQUIRED';
    if (d.freeBall!==undefined && (!s.freeBall || !Number.isInteger(d.freeBall) || d.freeBall<=0 ||
        snookerTargets(s,d).includes(d.freeBall) || !balls.some(b=>b.id===d.freeBall && !b.pocketed))) return 'INVALID_FREE_BALL';
  }
  return null;
}
export function factsFromTrace(trace: ShotTrace): ShotFacts {
  const impacts=trace.events.filter(e=>e.type==='ball' && (e.ball===0 || e.other===0));
  const firstTime=impacts[0]?.time ?? Infinity;
  const first=impacts.filter(e=>Math.abs(e.time-firstTime)<1e-7).map(e=>e.ball===0 ? e.other! : e.ball);
  const rails=trace.events.filter(e=>e.type==='cushion');
  return {first, pots:trace.events.filter(e=>e.type==='pocket').map(e=>({ball:e.ball,pocket:e.pocket})),
    offTable:[], railAfterContact:rails.some(e=>e.time>=firstTime), distinctObjectRails:[...new Set(rails.map(e=>e.ball).filter(b=>b>0))],
    initialBalls:trace.initial};
}
export function settleFacts(s:Match,f:ShotFacts,d:Declaration={}):Match {
  return s.sport==='pool' ? poolShot(s,f,d) : snookerShot(s,f,d);
}
export function settleMatch(s: Match, trace: ShotTrace, d: Declaration={}): Match {
  if (trace.sport!==s.sport) throw new Error('WRONG_TABLE');
  const err=validateShot(s,trace.initial,d);
  if (err) throw new Error(err);
  const facts=factsFromTrace(trace);
  if (s.sport==='pool' && s.inHand==='kitchen' && !s.isBreak) {
    const line=-TABLES.pool.length/4;
    const initialTarget=trace.initial.find(b=>facts.first.includes(b.id) && b.y>=line);
    const firstTime=trace.events.find(e=>e.type==='ball' && (e.ball===0||e.other===0))?.time??trace.duration;
    const track=trace.frames.find(b=>b.id===0)?.data;
    let crossed=false;
    if (track) for(let i=0;i<track.length && track[i]<=firstTime;i+=9) if(track[i+2]>=line) crossed=true;
    if(!initialTarget && !crossed) facts.fouls=['BAD_PLAY_FROM_KITCHEN'];
  }
  if (s.sport==='snooker') {
    const cue=trace.initial.find(b=>b.id===0)!;
    const legal=snookerTargets(s,d);
    const touching=trace.initial.filter(b=>!b.pocketed && b.id>0 && Math.abs(Math.hypot(b.x-cue.x,b.y-cue.y)-2*TABLES.snooker.radius)<2e-6);
    const dx=-Math.sin(trace.shot.aimRadians),dy=Math.cos(trace.shot.aimRadians);
    for (const b of touching) {
      const direction=(b.x-cue.x)*dx+(b.y-cue.y)*dy;
      if (direction<=0 && (d.freeBall===undefined ? legal.includes(b.id) : b.id===d.freeBall)) facts.touchingLegalPlayedAway=true;
      if(direction>0 && (legal.includes(b.id)||b.id===d.freeBall)) facts.pushedBall=b.id;
    }
  }
  let n=settleFacts(s,facts,d);
  if (s.sport==='snooker' && !n.winner) {
    const final=respotBalls('snooker',trace.settled,n.respots);
    const cue=final.find(b=>b.id===0 && !b.pocketed);
    const nominee=d.freeBall??(s.sixRed && s.ballOn==='colour'?d.nomination:undefined);
    if(!n.foul && nominee!==undefined && cue && n.side!==s.side){
      const obstruction=snookerObstruction(cue,final,snookerTargets(n,{}));
      if(obstruction.effective.includes(nominee)){
        facts.snookeredByNominee=true;
        n=settleFacts(s,facts,d);
      }
    }
    if(n.foul && n.pending.includes('TAKE_TABLE')){
      const legal=snookerTargets(n,{});
      if(n.inHand==='D'){
        if(!clearWitnessInD(final,legal))n.pending.push('TAKE_WITH_FREE_BALL');
      } else if(cue)n.freeBall=snookeredFrom(cue,final,legal);
    }
  }
  return n;
}
export function decideMatch(s: Match, choice: Choice, actor: Seat=s.active, revision=s.revision): Match {
  if(revision!==s.revision || actor!==s.active || !s.pending.includes(choice)) throw new Error('INVALID_DECISION');
  const n:Match={...s, revision:s.revision+1, pending:[], reasons:[choice], respots:[], removed:[...s.removed],
    replacement:undefined, restoreLayout:undefined as Ball[]|undefined, resetLayout:false};
  if(choice==='REPLACE_AND_REPLAY') {
    if(!s.replacement) throw new Error('MISSING_REPLACEMENT');
    return {...s.replacement.state, score:{...s.score}, revision:n.revision, reasons:[choice], restoreLayout:s.replacement.balls.map(b=>({...b})),
      pending:[], foul:false, breakPoints:0, freeBall:false, missCount:s.missCount, warning:s.warning, replacement:undefined};
  }
  if (choice==='RERACK_SELF_BREAK'||choice==='RERACK_OPPONENT_BREAK') {
    const side=choice==='RERACK_SELF_BREAK'?s.side:otherSide(s.side);
    const fresh=initialMatch(s.sport,s.doubles,s.sixRed);
    Object.assign(fresh,{frame:s.frame,openingSide:s.openingSide,openingSeats:s.openingSeats,nextSeats:{...s.nextSeats},revision:n.revision,
      resetLayout:true,reasons:[choice]});
    setSeat(fresh,s.nextSeats[side]); return fresh;
  }
  if(choice==='TAKE_WITH_FREE_BALL')n.freeBall=true;
  if(choice==='OPPONENT_PLAYS_LEFT') {
    if(!s.offender) throw new Error('MISSING_OFFENDER');
    setSeat(n,s.offender); n.freeBall=false;
  }
  if(choice==='SPOT_EIGHT_AND_CONTINUE'||choice==='SPOT_EIGHT_WITH_BALL_IN_HAND_KITCHEN'){
    n.respots=[8]; n.removed=n.removed.filter(b=>b!==8);
  }
  if(choice==='BALL_IN_HAND_KITCHEN'||choice==='SPOT_EIGHT_WITH_BALL_IN_HAND_KITCHEN') n.inHand='kitchen';
  if(choice==='BALL_IN_HAND_PLAYING_SURFACE'){n.inHand='playing_surface';n.freeBall=false;}
  if(choice.startsWith('START_')) { setSeat(n,choice.slice(6) as Seat); n.inHand='D'; }
  n.missCount=0; n.warning=false;
  return n;
}
export function nextFrame(s:Match, order?:Seat[]):Match {
  if(!s.winner) throw new Error('FRAME_IN_PROGRESS');
  const fresh=initialMatch(s.sport,s.doubles,s.sixRed);
  const side=otherSide(s.openingSide);
  fresh.frame=s.frame+1;fresh.revision=s.revision+1;fresh.openingSide=side;
  fresh.openingSeats={...s.openingSeats};
  if(s.doubles && s.sport==='pool' && fresh.frame>2) fresh.openingSeats[side]=partner(s.openingSeats[side]);
  const seats=order??s.ring;
  if(seats.length!==fresh.ring.length || new Set(seats).size!==seats.length ||
    seats.some((seat,i)=>!fresh.ring.includes(seat)||seatSide(seat)===seatSide(seats[(i+1)%seats.length]))) throw new Error('INVALID_ORDER');
  fresh.ring=[...seats]; fresh.nextSeats={...fresh.openingSeats};
  const selected=s.sport==='pool' ? fresh.openingSeats[side] : seats.find(v=>seatSide(v)===side)!;
  setSeat(fresh,selected); fresh.resetLayout=true;
  return fresh;
}
export function approveStalemate(s:Match):Match {
  if(s.winner) throw new Error('FRAME_FINISHED');
  const frame=initialMatch(s.sport,s.doubles,s.sixRed);
  Object.assign(frame,{frame:s.frame,revision:s.revision+1,ring:[...s.ring],openingSide:s.openingSide,
    openingSeats:{...s.openingSeats},nextSeats:{...s.nextSeats},resetLayout:true,reasons:['STALEMATE_RERACK']});
  setSeat(frame,s.sport==='pool'?s.nextSeats[s.openingSide]:s.ring.find(v=>seatSide(v)===s.openingSide)!);
  return frame;
}

export function validatePartnerAction(s:Match, actor:Seat, action:'TACTICAL_PING'|'TAKE_OVER_PARTNER', strict=true):string|null {
  if (action==='TAKE_OVER_PARTNER') return 'TAKEOVER_UNAVAILABLE';
  if (!s.doubles || seatSide(actor)!==s.side) return 'NOT_ACTIVE_TEAM';
  if (s.sport==='snooker' && strict && actor!==s.active && !s.winner) return 'CONSULTATION_WINDOW_CLOSED';
  return null;
}
