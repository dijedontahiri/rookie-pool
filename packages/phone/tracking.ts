export type Point = { x: number; y: number }
export type Sight = { x: number; y?: number; size: number; angle?: number }
export type Movement = { delta?: number; power?: number; fire?: boolean }
export const MARKER_ID = 37

/** Reject small, edge-on or clipped tags. Size is the square root of projected area. */
export function measureMarker(
  points: Point[],
  width: number,
  height: number,
): Sight | null {
  if (
    points.length !== 4 ||
    points.some(
      (p) =>
        !Number.isFinite(p.x + p.y) ||
        p.x < 2 ||
        p.y < 2 ||
        p.x > width - 2 ||
        p.y > height - 2,
    )
  )
    return null
  const edges = points.map((p, i) =>
    Math.hypot(p.x - points[(i + 1) % 4].x, p.y - points[(i + 1) % 4].y),
  )
  if (Math.min(...edges) < 13 || Math.max(...edges) > 1.9 * Math.min(...edges))
    return null
  const area =
    Math.abs(
      points.reduce(
        (sum, p, i) =>
          sum + p.x * points[(i + 1) % 4].y - p.y * points[(i + 1) % 4].x,
        0,
      ),
    ) / 2
  return {
    x: points.reduce((sum, p) => sum + p.x, 0) / (4 * width),
    y: points.reduce((sum, p) => sum + p.y, 0) / (4 * height),
    angle: Math.atan2(points[1].y - points[0].y, points[1].x - points[0].x),
    size: Math.sqrt(area) / width,
  }
}

/** The phone measures relative yaw and depth from the screen tag. No world-scale calibration is assumed. */
export class OpticalCue {
  private seen = 0
  private lastTime = -Infinity
  private x = 0
  private emitted = 0
  private size = 0
  private base = 0
  private peak = 0
  private releasedFrames = 0
  private regripping = false
  locked = false
  armed = false
  power = 0
  regrip(held: boolean) {
    this.regripping = held
    this.centre()
  }
  centre() {
    this.emitted = this.x
    this.cancel()
  }
  cancel() {
    this.armed = false
    this.peak = 0
    this.releasedFrames = 0
    this.power = 0
  }
  lose() {
    this.seen = 0
    this.locked = false
    this.lastTime = -Infinity
    this.cancel()
  }
  arm() {
    if (!this.locked || this.regripping) return false
    this.cancel()
    this.base = this.size
    this.armed = true
    return true
  }
  sample(sight: Sight | null, now: number, sensitivity: number): Movement {
    if (!sight || !Number.isFinite(sight.size + sight.x) || sight.size <= 0) {
      this.lose()
      return {}
    }
    if (
      now - this.lastTime > 180 ||
      (this.seen && Math.abs(this.x - sight.x) > 0.21)
    )
      this.lose()
    const elapsed = Math.max(1, now - this.lastTime)
    this.lastTime = now
    const weight = this.seen ? 1 - Math.exp(-elapsed / 48) : 1
    this.x += weight * (sight.x - this.x)
    this.size += weight * (sight.size - this.size)
    if (++this.seen <= 3) {
      this.emitted = this.x
      this.locked = this.seen === 3
      return {}
    }
    if (this.regripping) {
      this.emitted = this.x
      return {}
    }
    if (this.armed) {
      this.emitted = this.x
      const draw = Math.max(0, this.base / this.size - 1)
      this.peak = Math.max(this.peak, draw)
      const value = Math.min(100, Math.round(10 + this.peak * 230))
      const movement: Movement = {}
      if (this.peak > 0.035 && value !== this.power) {
        this.power = value
        movement.power = value
      }
      this.releasedFrames =
        this.peak >= 0.095 && draw <= this.peak * 0.42
          ? this.releasedFrames + 1
          : 0
      if (this.releasedFrames >= 2) {
        this.cancel()
        movement.fire = true
      }
      return movement
    }
    const delta = (this.x - this.emitted) * sensitivity
    if (Math.abs(delta) < 0.0013) return {}
    this.emitted = this.x
    return { delta: Math.max(-0.32, Math.min(0.32, delta)) }
  }
}
