import { TABLES, type Ball, type PocketId, type PracticeZone, type ShotTrace } from '../domain/index.ts'

type Station = {
  name: string
  pocket: PocketId
  number: number
  white: [number, number]
  object: [number, number]
}

// Positions are metres from the centre spot. Every run uses the same three leaves.
export const runStations: readonly Station[] = [
  { name: 'Corner opener', pocket: 'foot-right', number: 1, white: [-.12, -.24], object: [.29, .58] },
  { name: 'Middle cut', pocket: 'side-left', number: 3, white: [.26, -.32], object: [-.25, -.08] },
  { name: 'Long finish', pocket: 'head-right', number: 8, white: [-.38, .73], object: [.24, -.70] },
]

export type PocketRun = {
  station: number
  attempt: 1 | 2
  scores: number[]
  feedback: string
  previousLine?: PracticeZone['previousLine']
}

export const newPocketRun = (): PocketRun => ({ station: 0, attempt: 1, scores: [], feedback: '' })
export const runPoints = (run: PocketRun) => run.scores.reduce((sum, n) => sum + n, 0)
export const runFinished = (run: PocketRun) => run.scores.length === runStations.length

export function runSetup(run: PocketRun) {
  const station = runStations[run.station]
  const balls: Ball[] = [
    { id: 0, x: station.white[0], y: station.white[1], pocketed: false },
    { id: station.number, x: station.object[0], y: station.object[1], pocketed: false },
  ]
  const [cue, object] = balls
  const pocket = TABLES.pool.pockets.find(p => p.id === station.pocket)!
  // Start facing the object. The player chooses the amount of cut and the pace.
  return {
    balls, angle: Math.atan2(cue.x - object.x, object.y - cue.y),
    zone: { x: pocket.x, y: pocket.y, radius: .082, pocket: true, previousLine:run.previousLine },
  }
}

function readMiss(station:Station,trace:ShotTrace) {
  const contact=trace.events.find(e=>e.type==='ball'&&(e.ball===station.number||e.other===station.number))
  const track=trace.frames.find(b=>b.id===station.number)?.data
  if(!contact||!track)return {detail:'The white missed the '+station.number+'.',line:undefined}
  const nextImpact=trace.events.find(e=>e.time>contact.time&&(e.type==='ball'||e.type==='cushion'||e.type==='pocket')&&
    (e.ball===station.number||e.other===station.number))
  const pocket=TABLES.pool.pockets.find(p=>p.id===station.pocket)!
  const [x,y]=station.object
  let closest=Infinity,dx=0,dy=0
  for(let i=0;i<track.length;i+=9){
    if(track[i+8])break
    const px=track[i+1],py=track[i+2]
    closest=Math.min(closest,Math.hypot(px-pocket.x,py-pocket.y))
    if(track[i]>=contact.time&&track[i]<=(nextImpact?.time??Infinity)&&Math.hypot(dx,dy)<.50){
      dx=px-x;dy=py-y
    }
  }
  const length=Math.hypot(dx,dy),scale=length>.50?.50/length:1
  return {detail:'Closest approach '+Math.round(closest*100)+' cm.',line:length>.045?{x,y,dx:dx*scale,dy:dy*scale}:undefined}
}

export function scoreRunStroke(run: PocketRun, trace: ShotTrace): PocketRun {
  if (run.feedback) return run
  const station=runStations[run.station],{number,pocket}=station
  const drops = trace.events.filter(e => e.type === 'pocket')
  const scratch = drops.some(e => e.ball === 0)
  const object = drops.find(e => e.ball === number)
  const made = !scratch && object?.pocket === pocket
  const points = made ? 3 - run.attempt : 0
  const scores = made || run.attempt === 2 ? [...run.scores, points] : run.scores
  const miss=!made?readMiss(station,trace):null
  const feedback = made ? (points === 2 ? 'First try. +2' : 'Recovered. +1')
    : scratch ? 'Scratch. The white went in.'
    : object ? 'Wrong pocket.' : 'Pocket missed. '+miss!.detail
  return { ...run, scores, feedback, previousLine:miss?.line }
}

export function nextRunStation(run: PocketRun): PocketRun {
  if (runFinished(run)) return newPocketRun()
  const retry = run.scores.length === run.station
  return { station: retry ? run.station : run.station + 1, attempt: retry ? 2 : 1, scores: run.scores, feedback: '',
    previousLine:retry?run.previousLine:undefined }
}
