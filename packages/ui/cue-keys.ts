export const commands = {
  left: ['Aim left', 'ArrowLeft'],
  right: ['Aim right', 'ArrowRight'],
  stronger: ['Increase power', 'ArrowUp'],
  softer: ['Decrease power', 'ArrowDown'],
  shoot: ['Shoot', 'Space'],
  sight: ['Hold to sight down cue', 'Z'],
  fine: ['Toggle fine aim', 'F'],
  follow: ['Topspin', 'W'],
  draw: ['Backspin', 'S'],
  leftSpin: ['Left spin', 'A'],
  rightSpin: ['Right spin', 'D'],
  centre: ['Centre the tip', 'X'],
  target: ['Select target ball', 'E'],
  call: ['Call or nominate', 'Q'],
  safety: ['Declare safety', 'V'],
  place: ['Place the white', 'B'],
  camera: ['Change camera', 'C'],
  guide: ['Toggle aim guide', 'G'],
  clean: ['Score and table controls', 'H'],
  replay: ['Watch last shot', 'P'],
  retry: ['Retry last local shot', 'R'],
  mute: ['Mute effects', 'M'],
} as const
export type CueAction = keyof typeof commands
export type Bindings = Record<CueAction, string>
export const cueActions = Object.keys(commands) as CueAction[]
export const defaultKeys = Object.fromEntries(
  cueActions.map((action) => [action, commands[action][1]]),
) as Bindings
export const keyGroups: { name: string; actions: CueAction[] }[] = [
  { name: 'Stroke', actions: ['left', 'right', 'stronger', 'softer', 'shoot', 'sight', 'target', 'fine'] },
  { name: 'Cue tip', actions: ['follow', 'draw', 'leftSpin', 'rightSpin', 'centre'] },
  { name: 'Match', actions: ['call', 'safety', 'place'] },
  { name: 'Table', actions: ['camera', 'guide', 'clean', 'replay', 'retry', 'mute'] },
]
const glyphs: Record<string, string> = {
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Space: 'Space',
}
export const keyLabel = (key: string) => glyphs[key] ?? key
export function keyName(key: string) {
  return key === ' ' || key === 'Spacebar' ? 'Space' : key.length === 1 ? key.toUpperCase() : key
}
export const bindable = (key: string) =>
  /^(?:[A-Z0-9]|Arrow(?:Left|Right|Up|Down)|Space|[.,;'])$/.test(key)
export function readKeymap(raw: string | null): Bindings {
  if (raw)
    try {
      const saved = JSON.parse(raw)
      const used=new Set(Object.values(saved))
      const values = cueActions.map((a) => saved[a] ?? (used.has(defaultKeys[a])
        ? [...'ZJKLUTYION1234567890'].find(key=>!used.has(key)) : defaultKeys[a]))
      if (
        values.every((k) => typeof k === 'string' && bindable(k)) &&
        new Set(values).size === values.length
      )
        return Object.fromEntries(cueActions.map((a, i) => [a, values[i]])) as Bindings
    } catch {}
  return { ...defaultKeys }
}
export function assignKey(current: Bindings, action: CueAction, key: string): Bindings {
  if (!bindable(key)) return current
  const other = cueActions.find((a) => current[a] === key)
  return { ...current, ...(other ? { [other]: current[action] } : {}), [action]: key }
}
export type ShotDraft = { angle: number; power: number; side: number; top: number }
type Motion = { axis: keyof ShotDraft; sign: number }
const motion: Partial<Record<CueAction, Motion>> = {
  left: { axis: 'angle', sign: 1 },
  right: { axis: 'angle', sign: -1 },
  stronger: { axis: 'power', sign: 1 },
  softer: { axis: 'power', sign: -1 },
  follow: { axis: 'top', sign: 1 },
  draw: { axis: 'top', sign: -1 },
  leftSpin: { axis: 'side', sign: -1 },
  rightSpin: { axis: 'side', sign: 1 },
}
export const isMotion = (action: CueAction) => !!motion[action]
const emptyDelta = (): ShotDraft => ({ angle: 0, power: 0, side: 0, top: 0 })
export const fineAimStep = 0.00045
const delay = 0.16,
  ramp = 0.38
// Integral of a linear speed ramp, in elapsed seconds. The same hold has the same
// displacement at 30, 60 or 120 Hz and does not depend on OS key repeat.
function travel(seconds: number, initial: number, fast: number) {
  const t = Math.max(0, seconds - delay),
    r = Math.min(ramp, t)
  return initial * r + ((fast - initial) * r * r) / (2 * ramp) + Math.max(0, t - ramp) * fast
}
export function keyDelta(
  action: CueAction,
  fine: boolean,
  from: number,
  to: number,
  tap = false,
): ShotDraft {
  const delta = emptyDelta(),
    direction = motion[action]
  if (!direction) return delta
  const axis = direction.axis
  const [step, low, high] =
    axis === 'angle'
      ? fine
        ? [fineAimStep, 0.014, 0.085]
        : [0.006, 0.4, 2.45]
      : axis === 'power'
        ? [1, 23, 64]
        : [0.08, 0.43, 1.15]
  delta[axis] = direction.sign * (tap ? step : travel(to, low, high) - travel(from, low, high))
  return delta
}
export function moveDraft(current: ShotDraft, delta: ShotDraft) {
  const side = current.side + delta.side,
    top = current.top + delta.top
  const norm = Math.max(1, Math.hypot(side, top) / 0.82),
    angle = current.angle + delta.angle
  return {
    angle: delta.angle ? Math.atan2(Math.sin(angle), Math.cos(angle)) : current.angle,
    power: Math.max(1, Math.min(100, current.power + delta.power)),
    side: side / norm,
    top: top / norm,
  }
}
