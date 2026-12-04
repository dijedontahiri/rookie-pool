import { useEffect, useState } from 'react'
import { Crosshair, Shield, ChevronRight } from 'lucide-react'
import type { Ball } from '../domain'
import { colourName, poolTargets, snookerTargets, type Declaration, type Match } from '../rules'
import type { TableView } from '../renderer/src'
import { needsPoolCall } from '../rules/club'
import { TablePicker, ballTargets, pocketName, pocketTargets, type TableTarget } from './TablePicker'

type Picking = { kind: 'ball' | 'colour' | 'free' } | { kind: 'pocket'; ball: number }
export function ShotCalls({ match: m, declaration: d, balls, view, onDeclare }: {
  match: Match; declaration: Declaration; balls: readonly Ball[]; view: TableView; onDeclare: (d: Declaration) => void
}) {
  const [picking, setPicking] = useState<Picking | null>(null)
  const pool = m.sport === 'pool'
  const requiredColour = !pool && m.ballOn === 'colour'
  const selectedBall = d.call?.ball ?? d.freeBall ?? d.nomination
  useEffect(() => {
    view.setSight(selectedBall !== undefined ? { ball: selectedBall, pocket: d.call?.pocket } : null)
    return () => view.setSight(null)
  }, [view, selectedBall, d.call?.pocket])
  const active = balls.filter(b => b.id > 0 && !b.pocketed)
  const allowed = pool ? poolTargets(m,d.temporaryClaim) : snookerTargets(m,d)
  const requiresCall = needsPoolCall(m,d)
  const onEight = pool && allowed.length === 1 && allowed[0] === 8
  const named = (id: number) => id < 16 && !pool ? 'Red ' + id : colourName(id)
  function choose(t: TableTarget) {
    if (!picking) return
    const id = t.sight.ball
    if (picking.kind === 'ball' && id !== undefined) { setPicking({kind:'pocket',ball:id}); return }
    if (picking.kind === 'pocket' && t.sight.pocket) {
      onDeclare({temporaryClaim:d.temporaryClaim, call:{ball:picking.ball,pocket:t.sight.pocket}})
    } else if (picking.kind === 'colour' && id !== undefined) {
      if(id!==d.nomination)onDeclare({nomination:id})
    }
    else if (picking.kind === 'free' && id !== undefined) onDeclare({...d,freeBall:id})
    setPicking(null)
  }
  let targets: TableTarget[] = []
  if (picking) targets = picking.kind === 'pocket' ? pocketTargets : ballTargets(m.sport,active.filter(b =>
    picking.kind === 'ball' ? allowed.includes(b.id) : picking.kind === 'colour' ? b.id >= 16 : !allowed.includes(b.id)))
  return <>
    {pool && !m.isBreak && <>
      {!m.groups[m.side] && (['solids','stripes'] as const).filter(g =>
        m.removed.filter(id => g === 'solids' ? id >= 1 && id <= 7 : id >= 9 && id <= 15).length === 7
      ).map(g => <button type="button" data-cue-command={'claim-'+g} key={g} aria-pressed={d.temporaryClaim === g}
        onClick={() => onDeclare(d.temporaryClaim === g ? {} : {temporaryClaim:g})}>Claim cleared {g}</button>)}
      {requiresCall && <button type="button" data-cue-command="call" title={onEight?'Choose a pocket for the eight':'Call a ball and pocket'} aria-label={onEight?'Choose a pocket for the eight':'Call shot'} className="call-action" onClick={() => setPicking(onEight?{kind:'pocket',ball:8}:{kind:'ball'})}>
        <Crosshair /><span>{d.call ? 'Ball ' + d.call.ball + ' · ' + pocketName(d.call.pocket) : onEight?'Pocket for the eight':'Call shot'}</span><ChevronRight />
      </button>}
      {m.poolCalls!=='black'&&<button type="button" className="safety-action" data-cue-command="safety" title="Declare safety" aria-label="Safety" aria-pressed={!!d.safety}
        onClick={() => onDeclare({temporaryClaim:d.temporaryClaim,safety:!d.safety})}><Shield /><span>Safety</span></button>}
    </>}
    {requiredColour && <button type="button" data-cue-command="colour" title="Nominate colour" aria-label="Nominate colour" className="call-action" onClick={() => setPicking({kind:'colour'})}>
      <Crosshair /><span>{d.nomination ? colourName(d.nomination) : 'Nominate colour'}</span><ChevronRight />
    </button>}
    {!pool && m.freeBall && (!requiredColour || d.nomination) && <>
      <button type="button" data-cue-command="free" title="Nominate free ball" aria-label="Nominate free ball" className="call-action" onClick={() => setPicking({kind:'free'})}>
        <Crosshair /><span>{d.freeBall ? 'Free ball · ' + named(d.freeBall) : 'Nominate free ball'}</span><ChevronRight />
      </button>
      {d.freeBall !== undefined && <button type="button" data-cue-command="ball-on" onClick={() => onDeclare(d.nomination===undefined?{}:{nomination:d.nomination})}>Play ball on</button>}
    </>}
    {picking && <TablePicker view={view} targets={targets} onPick={choose} onClose={() => setPicking(null)}
      heldBall={picking.kind === 'pocket' ? picking.ball : undefined}
      initial={picking.kind === 'pocket' ? d.call?.pocket : selectedBall !== undefined ? 'ball-' + selectedBall : undefined}
      title={{ball:'Call a ball',pocket:'Call a pocket',colour:'Nominate a colour',free:'Nominate a free ball'}[picking.kind]} />}
  </>
}
