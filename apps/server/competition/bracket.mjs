import { sha } from '../match.mjs'
export const pid = (round, slot) => round + '.' + slot
export function drawBracket(entries, seed) {
  const order = [...entries].sort((a, b) => sha(seed + '|' + a).localeCompare(sha(seed + '|' + b)))
  let size = 2,
    seeds = [1, 2]
  while (size < order.length) {
    size *= 2
    seeds = seeds.flatMap((n) => [n, size + 1 - n])
  }
  const pairs = {}
  for (let round = 1, count = size / 2; count >= 1; round++, count /= 2) {
    for (let i = 0; i < count; i++)
      pairs[pid(round, i)] = {
        id: pid(round, i),
        round,
        index: i,
        a: round === 1 ? (order[seeds[2 * i] - 1] ?? null) : null,
        b: round === 1 ? (order[seeds[2 * i + 1] - 1] ?? null) : null,
        room: null,
        removedRooms: [],
        winner: null,
        held: false,
        kind: null,
        decidedRevision: null,
      }
  }
  updateBracket(pairs)
  return pairs
}
export function updateBracket(pairs) {
  for (const p of Object.values(pairs).sort((a, b) => a.round - b.round || a.index - b.index)) {
    if (p.round === 1) {
      if (!p.a || !p.b) {
        p.winner = p.a ?? p.b
        p.kind = 'bye'
      }
      continue
    }
    const left = pairs[pid(p.round - 1, p.index * 2)],
      right = pairs[pid(p.round - 1, p.index * 2 + 1)]
    const a = left.winner,
      b = right.winner
    if (p.a === a && p.b === b) continue
    if (p.room) p.removedRooms.push(p.room)
    p.room = null
    p.held = false
    p.winner = null
    p.kind = null
    p.decidedRevision = null
    p.a = a
    p.b = b
  }
}
export function standings(records) {
  const ratings = new Map()
  for (const x of records) {
    const a = ratings.get(x.a) ?? { rating: 1200, played: 0 },
      b = ratings.get(x.b) ?? { rating: 1200, played: 0 }
    const expectation = 1 / (1 + 10 ** ((b.rating - a.rating) / 400))
    const change = Math.round(24 * ((x.winner === x.a ? 1 : 0) - expectation))
    ratings.set(x.a, { rating: a.rating + change, played: a.played + 1 })
    ratings.set(x.b, { rating: b.rating - change, played: b.played + 1 })
  }
  return [...ratings]
    .map(([entry, v]) => ({ entry, ...v }))
    .sort((a, b) => b.rating - a.rating || a.entry.localeCompare(b.entry))
}

export function upstreamHold(pairs, p) {
  if (p.held) return true
  if (p.round <= 1) return false
  return (
    upstreamHold(pairs, pairs[pid(p.round - 1, 2 * p.index)]) ||
    upstreamHold(pairs, pairs[pid(p.round - 1, 2 * p.index + 1)])
  )
}
