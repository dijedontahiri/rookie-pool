export type CueInput =
  | { kind: 'aim'; delta: number }
  | { kind: 'power'; value: number }
  | { kind: 'spin'; side: number; top: number }
  | { kind: 'shoot' }
  | { kind: 'choice'; id: string; text?:string }
export type CueChoice = { id: string; label: string; selected?:boolean; field?:string }
export type CueRequirement = 'place'|'colour'|'free'|'call'
export type CueGame = {sport:'pool'|'snooker';target:string;region?:'D'|'kitchen'|'playing_surface';striker?:string}
export type CueBalls=[number,number,number][]
export type CueTable={sport:'pool'|'snooker';score:string;target:string;balls:CueBalls;guide?:'short'|'full'|'off'}
export function validCueBalls(value:unknown):value is CueBalls{
  return Array.isArray(value)&&value.length<=22&&value.every(b=>Array.isArray(b)&&b.length===3&&b.every(Number.isInteger)&&range(b[0],0,21)&&Math.abs(b[1])<2200&&Math.abs(b[2])<2200)
}
function validTable(t:CueTable|undefined){
  return t===undefined||!!t&&['pool','snooker'].includes(t.sport)&&typeof t.score==='string'&&t.score.length<=50&&typeof t.target==='string'&&t.target.length<=40&&(t.guide===undefined||['short','full','off'].includes(t.guide))&&validCueBalls(t.balls)
}
export type CueStatus = {
  game?:CueGame
  required?:CueRequirement
  table?:CueTable
  choices: CueChoice[]
  bearing?: number
  ack?: number
  rev: number
  aim: boolean
  shoot: boolean
  label: string
  power: number
  side: number
  top: number
}
export const range = (n: unknown, min: number, max: number): n is number =>
  typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max
export function validInput(value: unknown): value is CueInput {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  switch (v.kind) {
    case 'aim':
      return range(v.delta, -0.55, 0.55)
    case 'power':
      return range(v.value, 1, 100)
    case 'spin':
      return (
        range(v.side, -0.82, 0.82) &&
        range(v.top, -0.82, 0.82) &&
        Math.hypot(v.side, v.top) <= 0.821
      )
    case 'choice':
      return typeof v.id === 'string' && /^[a-z0-9-]{1,48}$/.test(v.id) &&
        (v.text === undefined || typeof v.text === 'string' && v.text.length<=40 && !/[\u0000-\u001f\u007f]/.test(v.text))
    case 'shoot':
      return true
    default:
      return false
  }
}
export function validStatus(value: unknown): value is CueStatus {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  const game = v.game as CueGame | undefined
  return (
    (game === undefined || !!game && ['pool','snooker'].includes(game.sport) && typeof game.target==='string' && game.target.length<=40 &&
      (game.region===undefined||['D','kitchen','playing_surface'].includes(game.region)) &&
      (game.striker===undefined||typeof game.striker==='string'&&Array.from(game.striker).length<=22)) &&
    (v.required===undefined||v.required==='place'||v.required==='colour'||v.required==='free'||v.required==='call') &&
    validTable(v.table as CueTable|undefined) && Array.isArray(v.choices) &&
    v.choices.length <= 16 &&
    v.choices.every(
      (c) =>
        c &&
        typeof c.id === 'string' &&
        /^[a-z0-9-]{1,48}$/.test(c.id) &&
        typeof c.label === 'string' &&
        c.label.length <= 100 && (c.selected === undefined || typeof c.selected === 'boolean') &&
        (c.field === undefined || typeof c.field === 'string' && c.field.length<=40),
    ) &&
    Number.isSafeInteger(v.rev) &&
    (v.bearing === undefined || range(v.bearing, -Math.PI, Math.PI)) &&
    (v.ack === undefined || (Number.isSafeInteger(v.ack) && Number(v.ack) >= 0)) &&
    typeof v.aim === 'boolean' &&
    typeof v.shoot === 'boolean' &&
    typeof v.label === 'string' &&
    v.label.length <= 90 &&
    range(v.power, 1, 100) &&
    range(v.side, -0.82, 0.82) &&
    range(v.top, -0.82, 0.82)
  )
}
