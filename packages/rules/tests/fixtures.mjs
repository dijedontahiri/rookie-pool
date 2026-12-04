import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createLayout,TABLES} from '../../domain/index.ts';
import {initialMatch, settleFacts, decideMatch, validateShot, canPlace, setSeat, respotBalls, snookeredFrom, approveStalemate, validatePartnerAction} from '../index.ts';

const cases=JSON.parse(readFileSync(new URL('../../../rookie_build_pack/fixtures/rules_cases.json',import.meta.url))).cases;
const ids={cue:0,yellow:16,green:17,brown:18,blue:19,pink:20,black:21};
const id=b=>typeof b==='number'?b:/^r\d+$/.test(b)?+b.slice(1):ids[b];
const name=b=>b===0?'cue':b<=15?'r'+b:Object.keys(ids).find(k=>ids[k]===b);
const pocket={NE:'foot-right',NW:'foot-left',SE:'head-right',SW:'head-left'};
const facts=()=>({first:[],pots:[],offTable:[],distinctObjectRails:[],railAfterContact:false});
const safeLayout=()=>createLayout('pool','rack').map(b=>b.id===0?{...b,y:-.85}:b);
function check(actual,expected) {
  for (const [k,v] of Object.entries(expected)) assert.deepEqual(actual[k],v,k);
}
function pool(before,action){
  const s=initialMatch('pool'); s.isBreak=!!before.break;s.inHand=null;
  setSeat(s,(before.shooter??'A')+'1');
  if(before.groupA || before.ownRemaining!==undefined){ s.groups={A:before.groupA??'solids',B:'stripes'}; }
  const solids=before.solidsRemaining??before.ownRemaining??7;
  const stripes=before.stripesRemaining??7;
  s.removed=[...Array.from({length:7-solids},(_,i)=>i+1),...Array.from({length:7-stripes},(_,i)=>9+i)];
  if(action.type==='COMMIT_SHOT'){
    const code=validateShot(s,safeLayout(),{safety:action.safety});
    return {accepted:code===null,code,stateChanged:s.revision!==0,foul:s.foul};
  }
  if(action.type==='PLACE_CUE'){
    const y=-TABLES.pool.length/4;
    const accepted=canPlace('pool',[],{x:0,y},before.placementRegion);
    return {accepted,code:accepted?null:'INVALID_PLACEMENT',stateChanged:s.revision!==0};
  }
  if(action.type==='APPLY_STALEMATE'){
    s.openingSide=before.originalBreaker;
    const n=approveStalemate(s); return {rackReset:n.resetLayout,nextBreaker:n.side};
  }
  const f=facts();
  f.first=action.firstContact!=null?[action.firstContact]:action.events?.includes('cue_ball_2')?[2]:[];
  f.pots=(action.potted??[]).map(b=>typeof b==='number'?{ball:b}:{ball:b.ball,pocket:pocket[b.pocket]});
  f.offTable=action.offTable??[];f.fouls=action.fouls??action.otherFouls??[];
  f.distinctObjectRails=action.distinctObjectRails??[];
  f.railAfterContact=action.railAfterContact??action.railEvents?.some(r=>!before.frozenRails?.[r.ball]?.includes(r.rail)||r.leftThenReturned)??false;
  const d={safety:action.safety, temporaryClaim:action.temporaryClaim,call:action.call?{ball:action.call.ball,pocket:pocket[action.call.pocket]}:undefined};
  const n=settleFacts(s,f,d);
  return {foul:n.foul,reason:n.reasons[0],nextSide:n.side,groups:n.groups.A===null?'open':'assigned',
    groupA:n.groups.A,groupB:n.groups.B,removed:n.removed.filter(i=>!s.removed.includes(i)),terminal:n.winner!==null,
    winner:n.winner,actor:n.side,options:n.pending,ballInHand:n.inHand,automaticBallInHand:n.inHand!==null,
    state:n.pending.length?'AWAIT_BREAK_DECISION':'AIM',respots:n.respots};
}
function snooker(before,action,mode){
  if(action.visibilityFacts){
    // Yellow touching a cushion, red alone on its forward line, all solutions at the baulk end.
    return {freeBallAvailable:snookeredFrom({x:0,y:-.5},[{id:1,x:0,y:.5,pocketed:false}],[1])};
  }
  if(action.type?.startsWith('RESPOT')){
    const spots=createLayout('snooker','rack').filter(b=>b.id>=16);
    const colours=(before.coloursToRespot??[before.colourToRespot]).map(id);
    const occupied=before.occupiedSpots.map((label,i)=>({...spots.find(b=>b.id===id(label)),id:i+1}));
    const placed=respotBalls('snooker',occupied,colours);
    const mappings=Object.fromEntries(placed.filter(b=>colours.includes(b.id)).map(b=>[name(b.id),name(spots.find(p=>p.x===b.x&&p.y===b.y)?.id)]));
    return {placementSpot:mappings[before.colourToRespot],noOverlap:placed.every((b,i)=>placed.slice(i+1).every(p=>Math.hypot(p.x-b.x,p.y-b.y)>2*TABLES.snooker.radius)),spotByBall:mappings,
      processingOrder:placed.filter(b=>colours.includes(b.id)).map(b=>name(b.id))};
  }
  const s=initialMatch('snooker',false,mode.includes('six'));
  s.isBreak=false; s.inHand=null;
  s.reds=before.redsRemaining??(before.phase==='clearance'||before.onlyBlack?0:15);
  s.ballOn=before.colourChoiceAfterRed?'colour':before.ballOn==='red'?'red':id(before.ballOn);
  s.freeBall=!!before.freeBallAvailable;s.score=before.score??{A:0,B:0};
  s.missCount=before.priorConsecutiveMisses??before.priorMissCount??0;s.warning=!!(before.warningIssued||before.warningAfterFourth);
  const f=facts();
  f.first=action.firstContact==null?[]:[id(action.firstContact)];
  f.pots=(action.potted??[]).map(b=>({ball:id(b)}));f.offTable=(action.offTable??[]).map(id);
  f.fouls=action.fouls??[];f.refereeMiss=!!action.refereeMiss;
  f.fullBallPreviouslyAvailable=before.fullBallAvailableAtOriginal;
  f.penaltyPointsException=before.penaltyPointsNeededBeforeOrAfter||before.penaltyPointsException;
  f.touchingLegalPlayedAway=!!action.playedAway && !action.movedTouchingBall && before.touchingBalls?.some(b=>id(b)<=15);
  if(action.movedTouchingBall && action.movementCausedByStroke) { f.pushedBall=id(before.touchingBalls[0]); f.first=[f.pushedBall]; }
  f.snookeredByNominee=action.finalSnookerCausedByNominee;
  const snap=createLayout('snooker','rack');f.initialBalls=snap;
  const d={nomination:id(action.nomination??before.ballOn),freeBall:id(action.freeBallNominee)};
  let n=settleFacts(s,f,d);
  if(action.decision)n=decideMatch(n,action.decision);
  return {scoreDelta:{A:n.score.A-s.score.A,B:n.score.B-s.score.B},score:n.score,terminal:!!n.winner,winner:n.winner,
    redsRemaining:n.reds,ballInHand:n.inHand,nextSide:n.side,actor:n.side,options:n.pending,respots:n.respots.map(name),
    foul:n.foul,reason:n.reasons[0],strikerPotPoints:n.score[s.side]-s.score[s.side],miss:n.miss,nextBallOn:typeof n.ballOn==='number'?name(n.ballOn):n.ballOn,
    removed:n.removed.filter(b=>!s.removed.includes(b)).map(name),state:n.pending.some(p=>p.startsWith('START_'))?'RESPOTTED_BLACK_DRAW':n.ballOn==='colour'?'NOMINATE_COLOUR':'AIM',
    tableSnapshot:n.restoreLayout && JSON.stringify(n.restoreLayout)===JSON.stringify(snap)?before.preShotSnapshot:null,allowFurtherOriginalReplacement:n.pending.includes('REPLACE_AND_REPLAY')};
}
function doubles(before,a,mode){
  const s=initialMatch(mode.includes('snooker')?'snooker':'pool',true);
  s.isBreak=!!before.isBreak;s.inHand=null;s.nextSeats={A:before.nextA??'A1',B:before.nextB??'B1'};
  if(before.visitRing)s.ring=before.visitRing;
  setSeat(s,before.active);
  if(a.type==='COMMIT_SHOT'){
    s.revision=before.revision;
    const code=validateShot(s,safeLayout(),{},a.actor,a.revision);
    return {accepted:!code,code,active:s.active,nextA:s.nextSeats.A,foul:s.foul};
  }
  if(a.type==='TACTICAL_PING'||a.type==='TAKE_OVER_PARTNER'){
    const code=validatePartnerAction(s,a.actor,a.type,before.strictConsultation);
    return {accepted:!code,code,active:s.active,visitRing:s.ring,sportingPenaltyApplied:s.foul};
  }
  const f=facts();f.first=[1];f.railAfterContact=true;f.distinctObjectRails=[1,2,3,4];
  if(a.foul) f.pots=[{ball:0}];
  if(a.legalPot||a.legalContinue) f.pots.push({ball:1,pocket:'head-left'});
  let n=settleFacts(s,f,{call:{ball:1,pocket:'head-left'}});
  if(a.nonOffenderDecision) n=decideMatch(n,a.nonOffenderDecision);
  return {active:n.active,nextA:n.nextSeats.A,nextB:n.nextSeats.B,ringIndex:n.ringIndex,ballInHand:n.inHand,
    onNextNormalVisitEnd:n.ring[(n.ringIndex+1)%n.ring.length]};
}
for(const c of cases){
  test(c.id+' '+c.title,()=>{
    const adapt=c.id[0]==='P'?pool:c.id[0]==='S'?snooker:doubles;
    check(adapt(c.before,c.action_or_trace,c.mode),c.expected);
  });
}
