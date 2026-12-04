import type { CameraMode } from '../renderer/src'
type Point = { x: number; y: number }
type Picker = { pick: (x: number, y: number) => Point | null; cameraMoving?: () => boolean; sightMagnification?:()=>number }
type Gesture = {
  id: number
  x: number
  y: number
  previousX: number
  ray: number | null
  angle: number
  dragged: boolean
}
type Cursor = { pointerId: number; clientX: number; clientY: number; shiftKey: boolean }
function heading(p: Point | null, white: Point | undefined) {
  if (!p || !white || Math.hypot(white.x - p.x, white.y - p.y) < 0.035) return null
  return Math.atan2(white.x - p.x, p.y - white.y)
}
export function startAim(
  e: Cursor,
  view: Picker | null,
  white: Point | undefined,
  angle: number,
): Gesture | null {
  if (!view || view.cameraMoving?.()) return null
  return {
    id: e.pointerId,
    x: e.clientX,
    y: e.clientY,
    previousX: e.clientX,
    ray: heading(view.pick(e.clientX, e.clientY), white),
    angle,
    dragged: false,
  }
}
export function dragAim(
  g: Gesture,
  e: Cursor,
  view: Picker,
  white: Point | undefined,
  camera: CameraMode,
  fine: boolean,
): number | null {
  if (e.pointerId !== g.id || view.cameraMoving?.()) return null
  if (!g.dragged && Math.hypot(e.clientX - g.x, e.clientY - g.y) < 3) return null
  g.dragged = true
  const ray = heading(view.pick(e.clientX, e.clientY), white)
  let delta = -(e.clientX - g.previousX) * 0.0032 / (view.sightMagnification?.()??1)
  if (camera !== 'cue' && camera !== 'player' && ray !== null && g.ray !== null)
    delta = Math.atan2(Math.sin(ray - g.ray), Math.cos(ray - g.ray))
  g.angle += delta * (e.shiftKey || fine ? 0.08 : 1)
  g.ray = ray
  g.previousX = e.clientX
  return g.angle
}
export type AimGesture = Gesture
