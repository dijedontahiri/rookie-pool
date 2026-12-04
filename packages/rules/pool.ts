import { assertAvailable, begin, groupOf, otherSide, partner, setSeat, unique } from './model.ts';
import type { Declaration, Group, Match, ShotFacts } from './model.ts';

function groupCount(state: Match, group: Group): number {
  return 7 - state.removed.filter(id => groupOf(id) === group).length;
}
export function poolTargets(state: Match, claim?: Group): number[] {
  const group = state.groups[state.side] ?? (claim && groupCount(state, claim) === 0 ? claim : null);
  if (group && groupCount(state,group) === 0) return [8];
  return Array.from({length:15}, (_,i) => i+1).filter(b => b !== 8 && !state.removed.includes(b) && (!group || groupOf(b) === group));
}
export function poolShot(prev: Match, f: ShotFacts, d: Declaration): Match {
  assertAvailable(prev);
  const n = begin(prev);
  const me = prev.side, them = otherSide(me);
  const pots = f.pots.map(p => p.ball);
  const objects = pots.filter(b => b !== 0);
  const fouls = [...(f.fouls ?? [])];
  if (pots.includes(0) || f.offTable.includes(0)) fouls.push('SCRATCH');
  if (f.offTable.some(b => b !== 0)) fouls.push('BALL_OFF_TABLE');
  const allowed = poolTargets(prev,d.temporaryClaim);
  if (!prev.isBreak) {
    // Simultaneous hits judged impossible to distinguish are resolved in the shooter's favour (WPA 3.2).
    if (!f.first.some(id => allowed.includes(id))) fouls.push('WRONG_FIRST_CONTACT');
    if (!objects.length && !f.railAfterContact) fouls.push('NO_RAIL_AFTER_CONTACT');
  }
  n.reasons = [...new Set(fouls)];
  n.foul = !!n.reasons.length;
  n.isBreak = false;
  n.removed = unique([...prev.removed, ...objects, ...f.offTable.filter(b => b > 0)]);
  n.score = {A:0,B:0};
  if (prev.doubles) n.nextSeats[me] = partner(prev.active);
  let possession = me;
  if (prev.isBreak) {
    const eight = objects.includes(8);
    if (eight) {
      if (n.foul) {
        possession = them;
        n.pending = ['SPOT_EIGHT_WITH_BALL_IN_HAND_KITCHEN','RERACK_SELF_BREAK'];
      } else n.pending = ['SPOT_EIGHT_AND_CONTINUE','RERACK_SELF_BREAK'];
      n.reasons.push('EIGHT_ON_BREAK');
    } else if (n.foul) {
      possession = them;
      if (f.offTable.includes(8)) n.respots = [8];
      n.pending = ['TAKE_TABLE','BALL_IN_HAND_KITCHEN'];
      if (pots.includes(0) || f.offTable.includes(0)) n.inHand = 'kitchen';
    } else if (!objects.length) {
      possession = them;
      if (new Set(f.distinctObjectRails.filter(b => b > 0)).size < 4) {
        n.pending = ['TAKE_TABLE','RERACK_SELF_BREAK','RERACK_OPPONENT_BREAK'];
        n.reasons.push('INSUFFICIENT_BREAK_SPREAD');
      } else n.reasons.push('DRY_BREAK');
    } else n.reasons.push('LEGAL_BREAK_POT');
  } else {
    const called = !d.safety && d.call && allowed.includes(d.call.ball) && f.pots.some(p => p.ball === d.call!.ball && p.pocket === d.call!.pocket);
    if (objects.includes(8) || f.offTable.includes(8)) {
      const reason = f.offTable.includes(8) ? 'EIGHT_OFF_TABLE' : !allowed.includes(8) ? 'EARLY_EIGHT'
        : n.foul ? 'EIGHT_WITH_FOUL' : !called ? 'EIGHT_WRONG_POCKET' : 'CALLED_EIGHT';
      n.winner = reason === 'CALLED_EIGHT' ? me : them;
      n.reasons.unshift(reason);
    } else if (n.foul) {
      possession = them;
      n.inHand = 'playing_surface';
    } else if (called) {
      if (!n.groups[me]) {
        const group = groupOf(d.call!.ball)!;
        n.groups[me] = group;
        n.groups[them] = group === 'solids' ? 'stripes' : 'solids';
        n.reasons.push('GROUPS_ASSIGNED');
      } else n.reasons.push('CALLED_POT');
    } else {
      possession = them;
      n.reasons.push(d.safety ? 'SAFETY_DECLARED' : 'VISIT_ENDED');
    }
  }
  n.removed = n.removed.filter(b => !n.respots.includes(b));
  for (const side of ['A','B'] as const)
    if (n.groups[side]) n.score[side] = 7-groupCount(n,n.groups[side]!);
  setSeat(n,n.nextSeats[possession]);
  return n;
}
