import { Fragment, type CSSProperties } from 'react'
import type { Sport } from '../domain'
import {
  broadcastRecord,
  displayedWins,
  frameInSeries,
  type BroadcastRecord,
} from '../domain/match-broadcast'
import { snookerOutlook } from '../rules/snooker-outlook'
import { needsPoolCall } from '../rules/club'
import { colourName, groupOf, partner, poolTargets, type Match, type Declaration, type Seat, type Side } from '../rules'
import { seatName, sideName, type MatchPlayers } from './match-identity'
import { ClubMark } from './controls'
import { Flag } from './circuit/Identity'
import {StrikerIndicator,type StrikerAnchor} from './StrikerIndicator'
import './broadcast-score.css'

interface ScoreProps {
  sport: Sport
  match?: Match | null
  shots?: number
  pots?: number
  scope?: string
  declaration?: Declaration
  seat?: Seat | null
  players?: MatchPlayers
  activity?: string
  observer?: boolean
  placing?: boolean
  seriesTarget?: number
  broadcast?: BroadcastRecord
  indicator?: StrikerAnchor
}
const pad = (n: number) => String(n).padStart(2, '0')
const objectBalls = Array.from({ length: 15 }, (_, i) => i + 1)
const inks = ['#dcae27', '#427fc0', '#c55048', '#8969a7', '#dc8546', '#468574', '#a35a53', '#2c3036']
const colours = ['#cd534c', '#e3bd4d', '#51866a', '#9c7358', '#568bc4', '#d693ad', '#303338']
function ball(id: number, removed: number[]) {
  return (
    <i
      key={id}
      aria-hidden="true"
      className={'rack-marble' + (id > 8 ? ' stripe' : '') + (removed.includes(id) ? ' sunk' : '')}
      style={{ '--ball-ink': inks[(id - 1) % 8] } as CSSProperties}
    >
      <span>{id}</span>
    </i>
  )
}
function PoolInventory({ m }: { m: Match }) {
  const groups = m.groups.A && m.groups.B
  const tray = (ids: number[], label: string) => (
    <span
      className="ball-tray"
      aria-label={
        label + ' remaining: ' + (ids.filter((id) => !m.removed.includes(id)).join(', ') || 'none')
      }
    >
      {ids.map((id) => ball(id, m.removed))}
    </span>
  )
  return (
    <div className={'rack-inventory' + (groups ? ' assigned' : ' open')}>
      {groups
        ? (['A', 'B'] as const).map((s, i) => (
            <Fragment key={s}>
              {i === 1 && <span className="black-marble">{ball(8, m.removed)}</span>}
              {tray(
                objectBalls.filter((id) => groupOf(id) === m.groups[s]),
                m.groups[s]!,
              )}
            </Fragment>
          ))
        : tray(objectBalls, 'Object balls')}
    </div>
  )
}
export function Scoreboard({
  sport,
  match: m,
  shots = 0,
  pots = 0,
  scope = 'Practice',
  declaration,
  seat,
  players,
  broadcast,
  activity,
  observer,
  placing,
  seriesTarget,
  indicator,
}: ScoreProps) {
  const pool = sport === 'pool',
    discipline = pool ? '8-ball pool' : 'Snooker'
  if (!m)
    return (
      <section
        className="broadcast-hud hud-score practice-board compact-score"
        aria-label="Practice scoreboard"
      >
        <header className="scorebug compact-cap">
          <i aria-hidden="true" />
          <b>{discipline}</b>
          <span>{scope}</span>
        </header>
        <div className="scoreline compact-counts">
          <span>
            Shots <b className="shot-count">{pad(shots)}</b>
          </span>
          <span>
            Pots <b className="pot-count">{pad(pots)}</b>
          </span>
        </div>
      </section>
    )
  const noun = m.doubles ? 'Team' : 'Player',
    record = broadcastRecord(m, broadcast),
    wins = displayedWins(m, record),
    frame = frameInSeries(m, record)
  const named = (side: Side) => sideName(m, side, players)
  const striker = seatName(m, m.active, players)
  const turn = m.winner ? named(m.winner) + (named(m.winner)==='You'?' win':' wins')
    : m.pending.length ? striker + ' to decide' : striker + ' at the table'
  const on =
    m.ballOn === 'colour'
      ? declaration?.nomination
        ? colourName(declaration.nomination)
        : 'Colour'
      : m.ballOn === 'red'
        ? 'Red'
        : colourName(m.ballOn)
  const outlook = snookerOutlook(m)
  const freeMaximum = outlook && outlook.maximumWithCurrentFreeBall > outlook.ordinaryMaximumRemaining
    ? outlook.maximumWithCurrentFreeBall : null
  const penaltyNeeded = outlook?.penaltyPointsNeededToTie ?? 0
  const targets=pool?poolTargets(m,declaration?.temporaryClaim):[]
  const poolState=targets.length===1&&targets[0]===8?'On the 8':m.groups[m.side]==='solids'?'Solids'
    :m.groups[m.side]==='stripes'?'Stripes':'Open table'
  const strokeCall = declaration?.safety ? 'Safety'
    : declaration?.call ? 'Ball ' + declaration.call.ball + ' · ' + declaration.call.pocket.replace('-', ' ') : null
  const foulToShow = m.foul && !m.winner && (m.pending.length > 0 || pool && m.inHand === 'playing_surface')
  const action=scope.startsWith('Replay')?'On replay':activity?'At table':m.pending.length?'To decide'
    :placing?'Place white':m.isBreak?'To break':needsPoolCall(m,declaration)&&!declaration?.call&&!declaration?.safety
    ?poolState==='On the 8'?'Choose pocket':'Call shot':!pool&&m.ballOn==='colour'&&!declaration?.nomination
    ?'Nominate colour':'At table'
  const status = activity || (m.winner ? pool ? 'Rack won' : 'Frame won'
    : foulToShow ? (m.miss ? 'Foul and a miss' : 'Foul') + (pool ? '' : ' +' + m.penaltyPoints)
    : m.freeBall ? 'Free ball' : m.pending.length ? 'Decision'
    : m.isBreak ? pool ? 'Opening break' : 'Break-off'
    : m.inHand ? pool ? 'Ball in hand' : 'In the D' : null)
  return (
    <section
      className={
        'broadcast-hud hud-score match-board tv-board score-ribbon ' + (pool ? 'pool-board' : 'snooker-board')
      }
      data-observer={observer || undefined} data-replay={scope.startsWith('Replay') || undefined}
      data-decision={Boolean(placing||m.pending.length||m.freeBall||m.winner||foulToShow)||undefined}
      aria-label="Match scoreboard"
    >
      <header className="tv-strap scorebug">
        <span className="tv-discipline"><ClubMark />{discipline}</span>
        <span className="tv-edition">{pool ? 'Rack' : 'Frame'} {frame}{!pool && ' · Points'}</span>
        <span className="tv-scope">{scope}{seriesTarget && seriesTarget > 1 ? ' · First to ' + seriesTarget : ''}</span>
        {status && <b className={foulToShow && !activity ? 'referee-call' : ''}>{status}</b>}
      </header>
      <div className="tv-score">
        {(['A', 'B'] as const).map((side, i) => {
          const active = m.side === side && !m.winner,
            player = !m.doubles ? players?.[side === 'A' ? 'A1' : 'B1'] : undefined
          return (
            <Fragment key={side}>
              {i === 1 && (
                <div className="series-score" aria-label={pool ? 'Racks won' : 'Frames won'}>
                  <div className="match-tally" aria-label={pool ? 'Rack '+frame : wins ? 'Frames '+wins.A+' to '+wins.B : 'Frame '+frame}>
                    {!pool && wins && <b>{wins.A}</b>}
                    <em>{seriesTarget && seriesTarget>1 ? '('+(seriesTarget*2-1)+')' : (pool?'R':'F')+frame}</em>
                    {!pool && wins && <b>{wins.B}</b>}
                  </div>
                  <span>{pool ? 'Racks' : wins ? 'Frames' : 'Frame'}</span>
                  {!pool && wins && (
                    <b>
                      {wins.A}
                      <i>–</i>
                      {wins.B}
                    </b>
                  )}
                  {!pool && !wins && <b>{frame}</b>}
                </div>
              )}
              <div
                className={
                  'match-side hud-side side-' +
                  side +
                  (active ? ' active' : '') +
                  (m.winner === side ? ' winner' : '')
                }
                aria-current={active ? 'true' : undefined}
              >
                <i className="at-table" aria-hidden="true" />
                <strong className="board-player" title={named(side)}>
                  {player && player.country !== 'club' && <Flag code={player.country} />}
                  {seat?.startsWith(side) && <small>You</small>}
                  <span className="score-name"><span dir="auto">{named(side)}</span>
                    {active && <small className="turn-cue">{action}</small>}
                    {m.winner===side && <small className="turn-cue">Winner</small>}
                  </span>
                </strong>
                <b aria-label={noun + ' ' + side + ' score'}>
                  {pool ? (wins?.[side] ?? '–') : m.score[side]}
                </b>
              </div>
            </Fragment>
          )
        })}
      </div>
      {!m.winner&&<div className="compact-on" aria-label={'Legal target: '+(pool?poolState:on)}>
        <i aria-hidden="true" data-group={pool?m.groups[m.side]??'open':undefined}
          style={{'--on-colour':pool?(poolState==='On the 8'?'#29292a':'#d8b66a'):colours[['Red','Yellow','Green','Brown','Blue','Pink','Black'].indexOf(on)]??'#ece9dc'} as CSSProperties}/>
        <span>{pool?poolState:on}</span>
        {!pool&&m.breakPoints>0&&<b aria-label={'Break of '+m.breakPoints}>Break {m.breakPoints}</b>}
      </div>}
      {(foulToShow||m.freeBall||placing||observer||scope.startsWith('Replay'))&&
        <div className="compact-notice">{observer||scope.startsWith('Replay')?scope:placing?'Place white':m.freeBall?'Free ball':status}</div>}
      {!m.winner&&(pool ? (
        <div className="tv-foot pool-info">
          <span className="pool-target"><i data-group={poolState==='On the 8'?'eight':m.groups[m.side] ?? 'open'} />{poolState}</span>
          {strokeCall && <span className="declared-pocket">{strokeCall}</span>}
          <PoolInventory m={m} />
        </div>
      ) : (
        <div className="tv-foot hud-ball-on snooker-info">
          <span className="target-colour">
            <i
              style={{
                background:
                  colours[['Red', 'Yellow', 'Green', 'Brown', 'Blue', 'Pink', 'Black'].indexOf(on)] ??
                  '#baa886',
              }}
            />
            {on} on{m.freeBall && declaration?.freeBall && ' · Free ball ' + colourName(declaration.freeBall)}
          </span>
          <span className="visit-count">
            Break <b>{m.breakPoints}</b>
          </span>
          {record.visit?.some((n) => n > 0) && (
            <span className="visit-balls" aria-label="Balls in the break">
              {record.visit.map(
                (n, i) =>
                  n > 0 && (
                    <i
                      key={i}
                      aria-label={
                        ['Red', 'Yellow', 'Green', 'Brown', 'Blue', 'Pink', 'Black'][i] + ' ' + n
                      }
                      style={{ '--ball-ink': colours[i] } as CSSProperties}
                    >
                      {n}
                    </i>
                  ),
              )}
            </span>
          )}
          {m.reds > 0 && !m.winner && (
            <span className="red-stock">
              {m.reds} {m.reds === 1 ? 'red' : 'reds'}
            </span>
          )}
          {outlook && <span className="table-remaining" title="Maximum points from ordinary pots">
            <b>{outlook.ordinaryMaximumRemaining}</b> {freeMaximum ? 'on table' : 'remaining'}
          </span>}
        </div>
      ))}
      {m.doubles && !m.winner && (
        <div className="rotation-line">
          <span>{m.pending.length ? 'Decision' : 'Striker'} <strong dir="auto" title={striker}>{striker}</strong></span>
          {!m.pending.length && <span>{pool ? 'Next team stroke' : 'Next team visit'} <strong dir="auto" title={seatName(m,partner(m.active),players)}>{seatName(m,partner(m.active),players)}</strong></span>}
        </div>
      )}
      {(m.doubles || Object.values(players ?? {}).some(p=>p && p.name.length > 16)) && <div className="roster-detail">
        {(['A','B'] as const).map(side=><span key={side}>{m.doubles && <b>Team {side}</b>}
          {m.ring.filter(s=>s[0]===side).map(s=><bdi key={s}>{seatName(m,s,players)}</bdi>)}</span>)}
      </div>}
      {(freeMaximum || penaltyNeeded > 0) && (
        <div className="broadcast-note">
          {freeMaximum && <span><b>{freeMaximum}</b> maximum with free ball</span>}
          {penaltyNeeded > 0 && <span><bdi>{named(m.side)}</bdi> needs {penaltyNeeded} penalty {penaltyNeeded === 1 ? 'point' : 'points'} to tie</span>}
        </div>
      )}
      <div role="status" aria-atomic="true" className="match-heading turn-announcement">
        {turn}. {m.winner?status:activity || (pool ? poolState : on + ' on. Break ' + m.breakPoints)}.
      </div>
      {indicator&&!placing&&!m.winner&&!m.pending.length&&!m.freeBall&&!foulToShow&&
        <StrikerIndicator {...indicator} sport={sport} name={striker} on={pool?poolState:on+' on'}/>}
    </section>
  )
}
