import { ArrowLeft, ArrowRight, Flag, RotateCcw } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { broadcastRecord, displayedWins, frameInSeries, snookerResult, type BroadcastRecord } from '../domain/match-broadcast'
import { explainRule } from '../practice/sport-text'
import type { Choice, Match } from '../rules/model'
import { seatName, sideName, type MatchPlayers } from './match-identity'
import { menuArrows } from './menu-keys'

export function RulingPanel({ match, players, choose, disabled }: {
  match: Match; players?: MatchPlayers; choose?: (choice: Choice) => void; disabled?: boolean
}) {
  const who = seatName(match, match.active, players)
  const draw = match.reasons.includes('RESPOTTED_BLACK_DRAW')
  const explanation = match.reasons.map(explainRule).join(' · ')
  return <section className="referee-card" aria-label="Referee decision">
    <header><Flag aria-hidden="true"/><strong>{draw ? 'Re-spotted black' : match.foul ? match.miss ? 'Foul and a miss' : 'Foul' : 'Break decision'}</strong>
      {match.penaltyPoints > 0 && <span>+{match.penaltyPoints} points</span>}</header>
    {explanation && <p>{explanation}</p>}
    <div className="decision-owner" role="status">{who} to choose</div>
    {choose && <div className="ruling-actions">{match.pending.map(choice =>
      <button key={choice} data-cue-command={'rule-' + choice.toLowerCase().replaceAll('_','-')} data-decision={choice}
        disabled={disabled} onClick={() => choose(choice)}>{choice === 'TAKE_TABLE' && match.freeBall ? 'Play with free ball available' : explainRule(choice)}<ArrowRight aria-hidden="true"/></button>
    )}</div>}
  </section>
}

export function FrameResult({ match, players, broadcast, next, nextLabel, disabled, replay, exit, focus = true, setup, exitLabel, seriesOver }: {
  match: Match; players?: MatchPlayers; broadcast?: BroadcastRecord; next?: () => void; nextLabel?: string
  disabled?: boolean; replay?: () => void; exit: () => void; focus?: boolean; setup?:()=>void; exitLabel?:string; seriesOver?:boolean
}) {
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!focus || ref.current?.closest('[inert]') || document.querySelector('dialog[open]')) return
    ref.current?.querySelector<HTMLButtonElement>('button:enabled')?.focus({ preventScroll: true })
  }, [focus, match.frame])
  if (!match.winner) return null
  const winnerName=sideName(match,match.winner,players)
  const pool = match.sport === 'pool', unit = pool ? 'Rack' : 'Frame'
  const record = broadcastRecord(match,broadcast)
  const wins = displayedWins(match,record)
  const frame = frameInSeries(match,record)
  const strokes = record.stats?.sport === 'pool' ? record.stats : null
  const snooker = pool ? null : snookerResult(match,record,!!seriesOver)
  const frameOnly = seriesOver && frame > 1 && snooker && record.stats?.sport !== 'snooker'
  const reason = match.reasons.includes('MATCH_CONCEDED')?'Match conceded':match.reasons.includes('CONCEDED') ? unit + ' conceded'
    : match.reasons.includes('FRAME_AWARDED_ON_BLACK') ? Math.abs(match.score.A-match.score.B) + ' points ahead with only black left'
    : match.reasons.includes('FINAL_BLACK') ? explainRule('FINAL_BLACK')
    : match.reasons.length ? explainRule(match.reasons[0]) : null
  return <section className="frame-result" ref={ref} aria-label={unit + ' result'} onKeyDown={e => menuArrows(e.nativeEvent,e.currentTarget)}>
    <div className="result-caption"><img className="result-mark" src="/club.svg" alt=""/>{seriesOver?'Match result':unit+' '+frame+' · Result'}</div>
    <h2 aria-live="polite" aria-atomic="true"><bdi>{winnerName}</bdi> {winnerName==='You'?'win':'wins'}</h2>
    {reason && <p>{reason}</p>}
    <table className="result-ledger" aria-label={pool || seriesOver && !frameOnly ? 'Match statistics' : 'Frame statistics and match score'}>
      <thead><tr className="ledger-head"><th scope="col">{match.doubles?'Team':'Player'}</th>
        {strokes && <><th scope="col">Shots</th><th scope="col">Fouls</th></>}
        {snooker && <><th scope="col">{seriesOver && !frameOnly && frame>1?'Match pts':'Frame pts'}</th><th scope="col">{frameOnly?'Frame high':'High break'}</th></>}
        <th scope="col">{pool?'Racks':'Frames'}</th>
      </tr></thead>
      <tbody>{(['A','B'] as const).map(side => <tr key={side} data-side={side} data-winner={match.winner === side}>
        <th scope="row" dir="auto">{sideName(match,side,players)}</th>
        {strokes && <><td data-stat="shots">{strokes.shots[side]}</td><td data-stat="fouls">{strokes.fouls[side]}</td></>}
        {snooker && <><td data-stat="points"><b>{snooker.points[side]}</b></td><td data-stat="high-break">{snooker.highs?.[side] ?? '–'}</td></>}
        <td data-stat="wins">{wins?.[side] ?? '–'}</td>
      </tr>)}</tbody>
    </table>
    <div className="interval-actions" data-match-tiles>
      {next && <button className="interval-primary" data-cue-command="rematch" disabled={disabled} onClick={next}>{nextLabel ?? 'Play next ' + unit.toLowerCase()}<ArrowRight/></button>}
      {replay && <button aria-label="Replay last shot" data-cue-command="replay" onClick={replay}><RotateCcw/>Replay last shot</button>}
      {setup&&<button data-cue-command="change-setup" onClick={setup}>Change setup</button>}
      <button data-cue-command="leave-match" onClick={exit}><ArrowLeft/>{exitLabel??'Back to clubhouse'}</button>
    </div>
  </section>
}
