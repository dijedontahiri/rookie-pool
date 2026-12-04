/** A tap plays the dial. Past the engagement point a longer draw delivers a stronger stroke. */
export const engageMs = 200
const travelMs = 1120
export function pullPower(elapsedMs: number) {
  const travel = Math.min(1, Math.max(0, (elapsedMs - engageMs) / travelMs))
  return Math.round(1 + 99 * travel ** 1.18)
}
export function backswing(power: number) {
  return .025 + .185 * Math.min(1, Math.max(0, power / 100)) ** .85
}
/** A delivery starts at rest and arrives with the speed submitted to the solver. */
export function deliveryMs(distance:number,speed:number) {
  return Math.min(155,Math.max(48,1650*distance/speed),2500*distance/speed)
}
export function deliveryGap(distance:number,speed:number,elapsedMs:number) {
  const duration=deliveryMs(distance,speed),t=Math.min(1,Math.max(0,elapsedMs/duration))
  const slope=speed*duration/(1000*distance)
  return distance*(1-t)*(1+t+(slope-2)*t*t)
}
export type MeasuredStroke = { power: number; gap: number }
