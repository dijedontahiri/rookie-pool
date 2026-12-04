import { ballValue, otherSide, type Match } from './model.ts'

/** Maximum pot points on this visit, assuming no future fouls. A pending ruling
 * can change both the striker and the available balls, so wait for the decision. */
export function snookerOutlook(m: Match) {
  if (m.sport !== 'snooker' || m.winner || m.pending.length) return null
  const on = m.ballOn
  const ordinaryMaximumRemaining = typeof on === 'number'
    ? (ballValue(on) + 7) * (8 - ballValue(on)) / 2
    : 8 * m.reds + 27 + (on === 'colour' ? 7 : 0)

  let extra = 0
  if (m.freeBall) {
    // In a normalized clearance, only higher colours are still on the table.
    const firstSurrogate = typeof on === 'number' ? on + 1 : 16
    const hasSurrogate = [16, 17, 18, 19, 20, 21].some(id => id >= firstSurrogate && !m.removed.includes(id))
    if (hasSurrogate) extra = on === 'red' ? 8 : typeof on === 'number' ? ballValue(on) : 0
  }
  const maximumWithCurrentFreeBall = ordinaryMaximumRemaining + extra
  const deficit = m.score[otherSide(m.side)] - m.score[m.side]
  return {
    ordinaryMaximumRemaining,
    maximumWithCurrentFreeBall,
    // On the only black, one score or infringement ends the frame. Seeking
    // several penalties to bridge a larger deficit is no longer possible.
    penaltyPointsNeededToTie: on === 21 && deficit > 7 ? null : Math.max(0, deficit - maximumWithCurrentFreeBall),
  }
}
