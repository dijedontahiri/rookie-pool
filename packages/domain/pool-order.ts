import type {Ball} from './index.ts'

/** Keep this sequence stable so a retained match seed recreates its original numbered rack. */
export function arrangePoolNumbers(balls: readonly Ball[], seed: number, frame: number): Ball[] {
  let state = seed ^ Math.imul(frame, 0x9e3779b9)
  function nextIndex(count: number) {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0
    return Math.floor((state / 4294967296) * count)
  }
  function shuffle(ids: number[]) {
    for (let i = ids.length - 1; i > 0; i--) {
      const j = nextIndex(i + 1)
      const previous = ids[i]
      ids[i] = ids[j]
      ids[j] = previous
    }
    return ids
  }
  const solids = shuffle([1, 2, 3, 4, 5, 6, 7])
  const stripes = shuffle([9, 10, 11, 12, 13, 14, 15])
  const corners = [solids.pop()!, stripes.pop()!]
  if (nextIndex(2)) corners.reverse()
  const others = shuffle([...solids, ...stripes])
  return balls.map(ball => {
    // In the unnumbered setup, 6 and 15 mark the two foot-row corner slots.
    switch (ball.id) {
      case 0:
      case 8: return {...ball}
      case 6: return {...ball, id: corners[0]}
      case 15: return {...ball, id: corners[1]}
      default: return {...ball, id: others.pop()!}
    }
  }).sort((a,b) => a.id-b.id)
}
