import type { PocketId, ShotEvent, ShotTrace } from '../../domain/index.ts'
import { trackPoint } from '../../physics/sample.ts'

export type ReplayCut = 'pocket' | 'pack' | 'bank' | 'contact'
type Point = { x: number; y: number }
export interface ReplayAngle {
  kind: ReplayCut
  ball: number
  pocket?: PocketId
  impact: Point
  subject: Point
  approach: Point
}
type ReplayLens = { setReplayAngle: (angle: ReplayAngle | null) => void }

/** Pick one readable passage of a resolved shot. Event order and saved coordinates also work for old replays. */
export function replayPassage(trace: ShotTrace) {
  const balls = trace.events.filter(e => e.type === 'ball')
  const pots = trace.events.filter(e => e.type === 'pocket' && e.pocket)
  const first = balls[0]
  const split = first && balls.filter(e => e.time - first.time < .15).length >= 5
  const bank = trace.events.reduce<ShotEvent | undefined>((best, e) =>
    e.type === 'cushion' && e.speed > (best?.speed ?? .13) ? e : best, undefined)
  const pot = pots.filter(e => e.ball !== 0).at(-1) ?? pots[0]
  const event = pot ?? (split ? first : bank ?? first)
  if (!event) return null
  const kind: ReplayCut = pot ? 'pocket' : split ? 'pack' : bank ? 'bank' : 'contact'
  const track = trace.frames.find(t => t.id === event.ball)
  if (!track) return null
  const impact = { x: event.x, y: event.y }
  const from = trackPoint(track, event.time - .14)
  const dx = impact.x - from.x, dy = impact.y - from.y, length = Math.hypot(dx, dy)
  const approach = length > .0005 ? { x: dx/length, y: dy/length }
    : { x: -Math.sin(trace.shot.aimRadians), y: Math.cos(trace.shot.aimRadians) }
  const start = Math.max(kind === 'pack' ? .04 : .14, event.time - (pot ? .90 : .48))
  const end = Math.min(trace.duration, event.time + (kind === 'pack' ? 1.04 : pot ? .53 : .73))
  const stationary: ReplayAngle = { kind, ball: track.id, pocket: pot?.pocket, impact, approach, subject: impact }
  const at = (time: number, tracking = true): ReplayAngle | null => {
    if (time < start || time >= end) return null
    if (!tracking || kind === 'pack') return stationary
    // Lead the sphere slightly, then keep the mouth or nose in shot as it goes past.
    const p = trackPoint(track, pot ? Math.min(time + .032, event.time) : time + .035)
    const x = p.x-impact.x, y = p.y-impact.y
    const weight = Math.min(pot ? .74 : .57, .41/Math.max(.001,Math.hypot(x,y)))
    return { ...stationary, subject: { x: impact.x+x*weight, y: impact.y+y*weight } }
  }
  return { start, end, kind, event, at }
}

/** Local, private and shared replays use this seekable cut list. Live player tracking follows its own continuous shot. */
export function replayDirector(trace: ShotTrace, view: ReplayLens) {
  const passage = replayPassage(trace)
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  let current: ReplayAngle | null = null
  return (time: number | null) => {
    const next = time === null ? null : passage?.at(time,!motion.matches) ?? null
    if (current !== next) { current = next; view.setReplayAngle(next) }
  }
}
