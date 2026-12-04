import type { ShotTrace, Sport } from '../domain/index.ts'
import { adjudicate, clubMatch, clubNextFrame } from './club.ts'
import { otherSide, type Declaration, type Match, type Seat } from './model.ts'

// Individual frames in ROOKIE do not use aggregate points. Absence of this
// field on a stored frame selects the original last-black adjudicator.
export const INDIVIDUAL_FRAME = 'individual-frame-points-v1' as const
declare module './model.ts' {
  interface Match { snookerFramePolicy?: typeof INDIVIDUAL_FRAME }
}

export function createPlayingMatch(sport: Sport, doubles: boolean, casual: boolean, individualFrame: boolean) {
  const m = clubMatch(sport, doubles, casual)
  if (sport === 'snooker' && individualFrame) m.snookerFramePolicy = INDIVIDUAL_FRAME
  return m
}

export function nextPlayingFrame(m: Match, order?: Seat[]) {
  const next = clubNextFrame(m, order)
  if (m.snookerFramePolicy) next.snookerFramePolicy = m.snookerFramePolicy
  return next
}

function onlyBlack(m: Match) {
  return m.sport === 'snooker' && m.snookerFramePolicy === INDIVIDUAL_FRAME && !m.winner &&
    !m.pending.length && m.ballOn === 21 && m.reds === 0 && !m.removed.includes(21) &&
    [16, 17, 18, 19, 20].every(id => m.removed.includes(id))
}

export function canClaimFrame(m: Match) {
  return onlyBlack(m) && m.score[m.side] - m.score[otherSide(m.side)] > 7
}

export function claimFrame(m: Match): Match {
  if (!canClaimFrame(m)) throw new Error('FRAME_CLAIM_UNAVAILABLE')
  return { ...m, revision:m.revision+1, winner:m.side, reasons:['FRAME_CLAIMED'],
    respots:[], resetLayout:false, restoreLayout:undefined }
}

/** Section 2 rule 1(b,c). Section 3 rule 4 already resolves a black potted,
 * a foul on the black and a tie before the next player can come to the table. */
export function adjudicateStroke(m: Match, trace: ShotTrace, declaration: Declaration = {}): Match {
  const next = adjudicate(m,trace,declaration)
  const nonStriker = otherSide(next.side)
  if (onlyBlack(next) && next.score[nonStriker] - next.score[next.side] > 7)
    return { ...next, winner:nonStriker, reasons:[...next.reasons,'FRAME_AWARDED_ON_BLACK'] }
  return next
}
