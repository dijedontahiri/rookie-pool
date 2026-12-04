import type { Player } from '../club/career'
import type { Match, Seat, Side } from '../rules/model'

export type MatchPlayers = Partial<Record<Seat, Player>>
export function seatName(m: Match, seat: Seat, players?: MatchPlayers) {
  return players?.[seat]?.name ?? (m.doubles ? 'Player ' + seat : 'Player ' + seat[0])
}
export function sideName(m: Match, side: Side, players?: MatchPlayers) {
  return m.doubles ? 'Team ' + side : seatName(m, side === 'A' ? 'A1' : 'B1', players)
}
