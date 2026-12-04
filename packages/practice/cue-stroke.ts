import { TABLES, type Ball, type ShotTrace } from '../domain/index.ts'
import type { AimState } from '../renderer/src'

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))
const smooth = (x: number) => x * x * (3 - 2 * x)

/** The stick stays on the committed line. Its presentation can yield to a ball or rail, never move one. */
export function cueStroke(trace: ShotTrace, reduced = false) {
  const table = TABLES[trace.sport],
    r = table.radius,
    shot = trace.shot
  const white = trace.initial.find((b) => b.id === 0)!
  const dx = -Math.sin(shot.aimRadians),
    dy = Math.cos(shot.aimRadians)
  const side = shot.tipSide * r,
    height = shot.elevationRadians ? r*Math.sin(shot.elevationRadians) : shot.tipTop * r
  const depth = Math.sqrt(Math.max(r * r * 0.08, r * r - side * side - height * height))
  const tipX = white.x - dx * depth + dy * side,
    tipY = white.y - dy * depth - dx * side
  const strength = Math.sqrt(clamp(shot.cueSpeedMps / 6.5, 0, 1))
  const reach = reduced ? 0.024 : 0.032 + 0.114 * strength
  const peak = reduced ? 0.052 : 0.066 + 0.045 * strength
  const retract = peak + (reduced ? 0.008 : 0.04)
  const end = retract + (reduced ? 0.1 : 0.23 + 0.05 * strength)
  const base: AimState = {
    angle: shot.aimRadians,
    elevation:shot.elevationRadians,
    side: shot.tipSide,
    top: shot.tipTop,
    power: strength * strength,
    anchor: { x: white.x, y: white.y },
    guide: false,
    visible: true,
  }
  const boundary = (at: number, d: number, extent: number) =>
    Math.abs(d) < 1e-7 ? Infinity : ((d > 0 ? extent : -extent) - at) / d
  const railLimit = Math.max(
    0,
    Math.min(
      boundary(tipX, dx, table.width / 2 - 0.005),
      boundary(tipY, dy, table.length / 2 - 0.005),
    ),
  )

  function pose(time: number, balls: readonly Ball[]): AimState {
    if (time >= end) return { ...base, visible: false }
    if (time <= 0) return { ...base, pullback: 0 }
    const elapsed = clamp(time / peak, 0, 1)
    const back = smooth(clamp((time - retract) / (end - retract), 0, 1))
    let travel = reach * (1 - (1 - elapsed) ** 2) - (reach + (reduced ? 0.045 : 0.2)) * back
    if (travel > 0) {
      if(shot.elevationRadians)travel=Math.min(travel,(r+height-.005)/Math.tan(shot.elevationRadians))
      travel = Math.min(travel, railLimit)
      for (const b of balls) {
        if (b.pocketed) continue
        const x = b.x - tipX,
          y = b.y - tipY,
          along = x * dx + y * dy,
          lateral = x * dy - y * dx
        if (b.id === 0) {
          // A soft shot, jump to a later trace sample or immediate rebound can reduce the clearance.
          travel = Math.min(travel, 0.73 * ((b.x - white.x) * dx + (b.y - white.y) * dy))
        }
        if (along <= 0 || b.id === 0) continue
        const radial = r + 0.006,
          side2 = lateral * lateral
        if (side2 < radial * radial)
          travel = Math.min(travel, Math.max(0, along - Math.sqrt(radial * radial - side2)))
      }
    }
    return {
      ...base,
      pullback: -travel,
      lift: (reduced ? 0.012 : 0.045) * back,
      opacity: 1 - smooth(clamp((back - 0.38) / 0.62, 0, 1)),
    }
  }
  return { base, pose, retract, end }
}
