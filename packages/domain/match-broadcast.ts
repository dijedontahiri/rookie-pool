import { ballValue, type Match, type Declaration, type Side } from '../rules/model.ts'
import {sideName,type MatchPlayers} from './match-identity.ts'
import { snookerOutlook } from '../rules/snooker-outlook.ts'

type Totals = Record<Side, number>
type Breaks = Record<Side, number | null>
export type MatchStats =
  | { sport: 'pool'; shots: Totals; fouls: Totals }
  | { sport: 'snooker'; priorPoints: Totals; priorHighBreaks: Breaks }

export interface BroadcastRecord {
  frame: number
  // Wins before this frame. A historic room may predate the availability of this tally.
  wins: Record<Side, number> | null
  seriesStart?: Record<Side, number>
  /** A new race may start in a saved room whose lifetime wins are unknown. */
  seriesTally?: { firstFrame: number; wins: Totals }
  visit: number[] | null
  highBreaks?: Record<Side, number | null>
  /** Series statistics. Older recordings may not contain the preceding strokes or frames. */
  stats?: MatchStats
}
const emptyVisit = () => [0, 0, 0, 0, 0, 0, 0]
const zero = (): Totals => ({ A: 0, B: 0 })
const count = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0
const totals = (v?: Totals) => v && count(v.A) && count(v.B)
const bestBreak = (a: number | null, b: number | null) => a === null || b === null ? null : Math.max(a, b)

/** Called only when a new match is actually opened, including a confirmed rematch. */
export function startBroadcastSeries(m: Match, record?: BroadcastRecord): BroadcastRecord {
  const current = broadcastRecord(m, record)
  const stats: MatchStats = m.sport === 'pool'
    ? { sport: 'pool', shots: zero(), fouls: zero() }
    : { sport: 'snooker', priorPoints: zero(), priorHighBreaks: zero() }
  if (!record) return { ...current, stats }
  if (current.wins) return { ...current, seriesStart: { ...current.wins }, stats }
  return { ...current, seriesTally: { firstFrame: m.frame, wins: zero() }, stats }
}

function readableStats(m: Match, record: BroadcastRecord | null): MatchStats | undefined {
  const stats = record?.stats
  if (stats?.sport !== m.sport) return
  if (stats.sport === 'pool') {
    if (totals(stats.shots) && totals(stats.fouls) && stats.fouls.A <= stats.shots.A && stats.fouls.B <= stats.shots.B) return stats
  } else if (totals(stats.priorPoints) && stats.priorHighBreaks &&
      [stats.priorHighBreaks.A, stats.priorHighBreaks.B].every(n => n === null || count(n))) return stats
}

function snookerTotals(m: Match, record: BroadcastRecord, stats: Extract<MatchStats,{sport:'snooker'}>) {
  const highs = record.highBreaks
  return {
    points: { A: stats.priorPoints.A + m.score.A, B: stats.priorPoints.B + m.score.B },
    highs: { A: bestBreak(stats.priorHighBreaks.A, highs?.A ?? null), B: bestBreak(stats.priorHighBreaks.B, highs?.B ?? null) },
  }
}

export function broadcastRecord(m: Match, stored?: BroadcastRecord | null): BroadcastRecord {
  const record = stored?.frame === m.frame ? stored : null
  const wins = record?.wins
  const validWins =
    wins &&
    Number.isSafeInteger(wins.A) &&
    Number.isSafeInteger(wins.B) &&
    wins.A >= 0 &&
    wins.B >= 0 &&
    wins.A + wins.B === m.frame - 1
  const visit = record?.visit
  const stats = readableStats(m, record)
  const series = record?.seriesTally
  const validSeries = series && count(series.firstFrame) && series.firstFrame >= 1 &&
    totals(series.wins) && series.wins.A + series.wins.B === m.frame - series.firstFrame
  const validVisit =
    visit?.length === 7 &&
    visit.every((n) => Number.isSafeInteger(n) && n >= 0) &&
    visit.reduce((total, n, i) => total + n * (i + 1), 0) === m.breakPoints
  function highBreak(side: Side): number | null {
    const current = m.side === side ? m.breakPoints : 0
    const saved = record?.highBreaks?.[side]
    if (typeof saved === 'number' && Number.isSafeInteger(saved) && saved >= current && saved <= m.score[side]) return saved
    // An old mid-frame snapshot only proves a record if every point came in this visit.
    return m.score[side] === current ? current : null
  }
  return {
    frame: m.frame,
    ...(validWins && record?.seriesStart && ['A','B'].every(key=>{
      const side=key as Side, count=record.seriesStart![side]
      return Number.isSafeInteger(count)&&count>=0&&count<=wins[side]
    })?{seriesStart:record.seriesStart}:{}),
    wins: validWins ? wins : m.frame === 1 ? { A: 0, B: 0 } : null,
    ...(validSeries && !validWins ? { seriesTally: series } : {}),
    visit: validVisit ? visit : m.breakPoints === 0 ? emptyVisit() : null,
    ...(stats ? { stats } : {}),
    ...(m.sport === 'snooker' ? { highBreaks: { A: highBreak('A'), B: highBreak('B') } } : {}),
  }
}
export function advanceBroadcast(
  previous: Match,
  next: Match,
  stored?: BroadcastRecord | null,
  declaration?: Declaration,
  action: 'stroke' | 'ruling' = 'ruling',
): BroadcastRecord {
  const before = broadcastRecord(previous, stored)
  let stats = before.stats
  if (next.frame !== previous.frame) {
    const wins =
      before.wins && previous.winner && next.frame === previous.frame + 1
        ? { ...before.wins, [previous.winner]: before.wins[previous.winner] + 1 }
        : null
    if (!previous.winner || next.frame !== previous.frame + 1) stats = undefined
    else if (stats?.sport === 'snooker') {
      const { points, highs } = snookerTotals(previous, before, stats)
      stats = { sport: 'snooker', priorPoints: points, priorHighBreaks: highs }
    }
    const series = before.seriesTally
    const seriesTally = series && previous.winner && next.frame === previous.frame + 1
      ? { firstFrame: series.firstFrame, wins: { ...series.wins, [previous.winner]: series.wins[previous.winner] + 1 } }
      : undefined
    return broadcastRecord(next, { frame: next.frame, wins, seriesStart:before.seriesStart, seriesTally, visit: emptyVisit(), stats })
  }
  if (action === 'stroke' && stats?.sport === 'pool') {
    const side = previous.side
    stats = { sport: 'pool', shots: { ...stats.shots, [side]: stats.shots[side] + 1 },
      fouls: next.foul ? { ...stats.fouls, [side]: stats.fouls[side] + 1 } : stats.fouls }
  }
  let visit = before.visit
  if (next.breakPoints === 0) visit = emptyVisit()
  else if (next.breakPoints !== previous.breakPoints) {
    const delta = next.breakPoints - previous.breakPoints
    const value =
      previous.ballOn === 'red'
        ? 1
        : previous.ballOn === 'colour'
          ? declaration?.nomination
            ? ballValue(declaration.nomination)
            : delta
          : ballValue(previous.ballOn)
    if (visit && value >= 1 && value <= 7 && delta > 0 && delta % value === 0) {
      visit = visit.slice()
      visit[value - 1] += delta / value
    } else visit = null
  }
  let highBreaks = before.highBreaks
  const striker = previous.side
  const potPoints = next.score[striker] - previous.score[striker]
  if (highBreaks && potPoints > 0 && !next.foul) {
    // The re-spotted-black draw closes the visit in the same scoring transition.
    const run = previous.breakPoints + potPoints
    const old = highBreaks[striker]
    if (old !== null || run >= previous.score[striker])
      highBreaks = { ...highBreaks, [striker]: Math.max(old ?? 0, run) }
  }
  return broadcastRecord(next, { ...before, visit, highBreaks, stats })
}

/** The rules' frame number persists across online rematches to keep draw and shot identities stable. */
export function frameInSeries(m: Match, record: BroadcastRecord) {
  if (record.seriesTally) return m.frame - record.seriesTally.firstFrame + 1
  return record.seriesStart ? m.frame - record.seriesStart.A - record.seriesStart.B : m.frame
}

export function snookerResult(m: Match, record: BroadcastRecord, seriesOver: boolean) {
  if (seriesOver && record.stats?.sport === 'snooker') return snookerTotals(m, record, record.stats)
  return { points: m.score, highs: record.highBreaks }
}
export function displayedWins(m: Match, record?: BroadcastRecord | null) {
  const {wins,seriesStart,seriesTally}=broadcastRecord(m,record)
  const known=seriesTally?.wins??wins
  if(!known)return null
  const tally={A:known.A-(seriesStart?.A??0),B:known.B-(seriesStart?.B??0)}
  if(m.winner)tally[m.winner]++
  return tally
}
export function seriesFinished(m:Match,record:BroadcastRecord|undefined,target:number){
  const tally=displayedWins(m,record)
  return !!(m.winner&&(target===1||m.reasons.includes('MATCH_CONCEDED')||tally&&tally[m.winner]>=target))
}
/** The arena displays live points during a snooker frame and frames won at the interval. */
export function matchReels(m: Match, record?: BroadcastRecord | null, players?:MatchPlayers) {
  const useFrames = m.sport === 'snooker' && m.winner ? displayedWins(m,record) : null
  const score = m.sport === 'pool' ? displayedWins(m, record) : useFrames ?? m.score
  return score ? { mode: 'match' as const, left: score.A, right: score.B,
    ...(useFrames ? { unit:'frames' as const } : {}),
    ...(players?{labels:[sideName(m,'A',players),sideName(m,'B',players)] as const}:{}) } : null
}
/** Ordinary scoring available from the current ball on, including a colour after the last red. */
export function pointsAvailable(m: Match): number | null {
  return snookerOutlook(m)?.ordinaryMaximumRemaining ?? null
}
