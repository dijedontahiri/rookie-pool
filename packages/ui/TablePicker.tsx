import { useLayoutEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, CornerDownLeft, X } from 'lucide-react'
import { TABLES, type Ball, type PocketId, type Sport } from '../domain'
import { colourName } from '../rules'
import type { TableView } from '../renderer/src'
import type { TargetSight } from '../renderer/src/target-sights'
import './table-picker.css'

export type TableTarget = {
  key: string; name: string; x: number; y: number; height: number; radius: number; sight: TargetSight
}

export function ballTargets(sport: Sport, balls: readonly Ball[]): TableTarget[] {
  const radius = TABLES[sport].radius
  return balls.filter(b => !b.pocketed).map(b => ({
    key: 'ball-' + b.id, x: b.x, y: b.y, height: radius, radius,
    name: !b.id ? 'Cue ball' : sport === 'pool' ? 'Ball ' + b.id : b.id <= 15 ? 'Red ' + b.id : colourName(b.id),
    sight: { ball: b.id },
  }))
}
export const pocketName = (id: PocketId) => id[0].toUpperCase() + id.slice(1).replace('-', ' ')
const pocketTargets: TableTarget[] = TABLES.pool.pockets.map(p => ({
  key: p.id, name: pocketName(p.id), x: p.x, y: p.y, height: .044, radius: .052, sight: { pocket: p.id },
}))
export { pocketTargets }

type PickerProps = {
  view: TableView; title: string; targets: TableTarget[]; heldBall?: number; initial?: string; spatial?:boolean;
  onPick: (target: TableTarget) => void; onClose: () => void
}

/** A modal input surface over the same live Babylon scene. No extra render loop or image of the table. */
export function TablePicker({ view, title, targets, heldBall, initial, spatial, onPick, onClose }: PickerProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const markers = useRef(new Map<string, HTMLButtonElement>())
  const [highlight, setHighlight] = useState(initial ?? '')
  const current = targets.find(t => t.key === highlight) ?? targets.find(t => t.key === initial) ?? targets[0]
  function step(delta: number) {
    if (current) setHighlight(targets[(targets.indexOf(current) + delta + targets.length) % targets.length].key)
  }
  function arrow(key:string){
    const forward=key==='ArrowRight'||key==='ArrowDown'?1:-1
    if(!spatial||!current){step(forward);return}
    const horizontal=key==='ArrowRight'||key==='ArrowLeft'
    const landscape=window.innerWidth>window.innerHeight*.95
    const axis=(t:TableTarget)=>landscape?{x:t.y,y:t.x}:{x:t.x,y:-t.y}
    const origin=axis(current)
    const options=targets.filter(t=>t.key!==current.key).map(t=>{
      const p=axis(t),u=p.x-origin.x,v=p.y-origin.y
      return {key:t.key,along:(horizontal?u:v)*forward,cross:Math.abs(horizontal?v:u)}
    })
    const ahead=options.filter(p=>p.along>.001)
    if(!ahead.length)return
    const cost=(p:typeof ahead[number])=>Math.hypot(p.along,p.cross)+2*p.cross+1.8*p.cross*p.cross/p.along
    setHighlight(ahead.reduce((a,b)=>cost(a)<cost(b)?a:b).key)
  }
  useLayoutEffect(() => {
    const element = dialog.current!
    element.showModal()
    element.querySelector<HTMLButtonElement>('.target-confirm')?.focus({preventScroll:true})
    view.setTargeting(true)
    return () => { element.close(); view.setTargeting(false); view.focusTable() }
  }, [view])
  useLayoutEffect(() => {
    view.setSight({ ...(heldBall === undefined ? {} : { ball: heldBall }), ...current?.sight }, true)
  }, [view, current?.key, heldBall])
  useLayoutEffect(() => view.onProjection(() => {
    const positions = targets.map(t => view.project(t.x, t.y, t.height))
    for (let i = 0; i < targets.length; i++) {
      const t = targets[i], point = positions[i], element = markers.current.get(t.key)
      if (!element) continue
      const rim = view.project(t.x + t.radius, t.y, t.height)
      const size = Math.hypot(rim.x - point.x, rim.y - point.y) * 2
      let nearest = Infinity
      for (let j = 0; j < positions.length; j++) {
        if (i !== j) nearest = Math.min(nearest, Math.hypot(point.x - positions[j].x, point.y - positions[j].y))
      }
      // Neighbouring rack balls must each own their centre. The 44px controller below also reaches every one.
      element.style.setProperty('--hit', Math.max(7, Math.min(Math.max(50, size + 10), nearest - .5)) + 'px')
      element.style.setProperty('--diameter', Math.max(8, size + 5) + 'px')
      element.style.left = point.x + 'px'
      element.style.top = point.y + 'px'
    }
  }), [view, targets])
  return (
    <dialog ref={dialog} className="table-picker" data-purpose={spatial?'aim':'rule'} aria-label={title}
      onCancel={e => { e.preventDefault(); onClose() }}
      onKeyUp={e=>{
        // Fullscreen WebKit consumes Escape on key-down and delivers its release to the modal.
        if(e.key==='Escape'){e.preventDefault();e.stopPropagation();onClose()}
      }}
      onKeyDown={e => {
        if(e.key==='Escape'){
          e.preventDefault();e.stopPropagation();onClose();return
        }
        if (['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'].includes(e.key)) {
          e.preventDefault(); e.stopPropagation()
          arrow(e.key)
          dialog.current?.querySelector<HTMLButtonElement>('.target-confirm')?.focus({ preventScroll: true })
        }
      }}>
      <div className="target-heading"><span>{title}</span>
        <button type="button" data-cue-command="cancel" data-cue-label="Cancel" aria-label="Cancel selection" onClick={onClose}><X /></button>
      </div>
      {targets.map(t => (
        <button type="button" key={t.key} ref={el => { if (el) markers.current.set(t.key,el); else markers.current.delete(t.key) }}
          className={'table-target' + (t.sight.pocket ? ' mouth-target' : '')} aria-label={t.name} data-target={t.key}
          data-lit={t.key === current?.key} onFocus={() => setHighlight(t.key)}
          onPointerMove={e => { if (e.pointerType === 'mouse') setHighlight(t.key) }}
          onClick={() => onPick(t)}><i aria-hidden="true" /></button>
      ))}
      {current && <div className="target-controller">
        <button type="button" data-cue-command="previous" data-cue-label="Previous" aria-label="Previous target" onClick={() => step(-1)}><ChevronLeft /></button>
        <button type="button" data-cue-command="confirm" data-cue-label={current.name} className="target-confirm" autoFocus onClick={() => onPick(current)}>
          <span aria-live="polite">{current.name}</span><CornerDownLeft aria-hidden="true" />
        </button>
        <button type="button" data-cue-command="next" data-cue-label="Next" aria-label="Next target" onClick={() => step(1)}><ChevronRight /></button>
      </div>}
    </dialog>
  )
}
