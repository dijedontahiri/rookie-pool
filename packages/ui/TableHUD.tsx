import {useMinimalTable} from './use-table-input'
import {useBindings} from './use-cue-keyboard'
import {keyLabel} from './cue-keys'
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { ChevronRight, PanelsTopLeft, RotateCcw, SlidersHorizontal } from 'lucide-react'
import {useInterfacePreference} from './interface-preferences'
import {useHudLayout} from './hud-layout'
import { Spin } from './controls'
import type { Draft } from '../practice/session'
import type { TableView } from '../renderer/src'
import type { MeasuredStroke } from '../practice/measured-stroke'
import { startMeasuredPull } from './measured-pull'
import './table-hud.css'

export { Scoreboard } from './BroadcastScore'

export function TableDetails({visible,onToggle,shortcut}: {visible:boolean;onToggle:()=>void;shortcut:string}){
  return <button type="button" className="pause-icon details-toggle" aria-label="Score and table controls"
    aria-pressed={visible} title={'Score and table controls ('+shortcut+')'} onClick={onToggle}><PanelsTopLeft/></button>
}

const toPoint = (angle: number, r = 41) => ({
  x: 50 + r * Math.sin((angle * Math.PI) / 180),
  y: 50 - r * Math.cos((angle * Math.PI) / 180),
})
const point = (angle: number, r = 41) => {
  const p = toPoint(angle, r)
  return p.x + ',' + p.y
}
const arc = 'M ' + point(-135) + ' A 41,41 0 1 1 ' + point(135)
const spinLabel = (d: Draft) =>
  Math.hypot(d.side, d.top) < 0.09
    ? 'Centre ball'
    : [
        Math.abs(d.top) >= 0.09 ? (d.top > 0 ? 'Top' : 'Draw') : '',
        Math.abs(d.side) >= 0.09 ? (d.side > 0 ? 'right' : 'left') : '',
      ]
        .filter(Boolean)
        .join(' ')
function Dial({
  draft,
  disabled,
  onPower,
  onSpin,
  id,
}: {
  draft: Draft
  disabled: boolean
  onPower: (n: number) => void
  onSpin: (s: number, t: number) => void
  id: string
}) {
  const ref = useRef<HTMLDivElement>(null),
    range = useRef<HTMLInputElement>(null)
  const dragging = useRef<number | null>(null),
    value = draft.power
  function adjust(e: PointerEvent<HTMLDivElement>) {
    const r = ref.current!.getBoundingClientRect(),
      x = e.clientX - r.left - r.width / 2,
      y = e.clientY - r.top - r.height / 2
    const degrees = (Math.atan2(x, -y) * 180) / Math.PI
    onPower(
      Math.max(
        1,
        Math.min(100, Math.round(((Math.max(-135, Math.min(135, degrees)) + 135) / 270) * 99 + 1)),
      ),
    )
  }
  const marker = toPoint(-135 + ((value - 1) * 270) / 99)
  return (
    <div className="stroke-dial" ref={ref}>
      <div
        className="stroke-ring"
        title="Drag around the ring to set power"
        aria-hidden="true"
        onPointerDown={(e) => {
          if (disabled || e.button !== 0) return
          e.preventDefault()
          dragging.current = e.pointerId
          e.currentTarget.setPointerCapture(e.pointerId)
          range.current?.focus({ preventScroll: true })
          adjust(e)
        }}
        onPointerMove={(e) => {
          if (!disabled && dragging.current === e.pointerId) adjust(e)
        }}
        onPointerUp={() => (dragging.current = null)}
        onPointerCancel={() => (dragging.current = null)}
        onLostPointerCapture={() => (dragging.current = null)}
      >
        <svg viewBox="0 0 100 100" aria-hidden="true">
          <path className="dial-rail" d={arc} />
          <path className="dial-fill" d={arc} pathLength="100" strokeDasharray={value + ' 100'} />
          {Array.from({ length: 25 }, (_, i) => (
            <line
              key={i}
              x1={toPoint(-135 + i * 11.25, i % 4 === 0 ? 47 : 48).x}
              y1={toPoint(-135 + i * 11.25, i % 4 === 0 ? 47 : 48).y}
              x2={toPoint(-135 + i * 11.25, 49.5).x}
              y2={toPoint(-135 + i * 11.25, 49.5).y}
              className={i % 4 === 0 ? 'dial-major' : 'dial-minor'}
            />
          ))}
          <circle cx={marker.x} cy={marker.y} r="2.9" className="dial-pin" />
        </svg>
      </div>
      <input
        ref={range}
        id={id}
        aria-label={id === 'network-power' ? 'Online shot power' : 'Shot power'}
        title="Power. Use arrow keys for one percent increments."
        className="dial-range"
        type="range"
        min="1"
        max="100"
        step="1"
        disabled={disabled}
        value={value}
        onChange={(e) => onPower(+e.target.value)}
      />
      <Spin draft={draft} onChange={onSpin} disabled={disabled} />
      <button
        className="reset-spin"
        title="Reset spin to centre"
        aria-label="Reset spin"
        disabled={disabled}
        onClick={() => onSpin(0, 0)}
      >
        <span>{spinLabel(draft)}</span><RotateCcw className="reset-mark" aria-hidden="true"/>
      </button>
    </div>
  )
}
export function StrokeConsole({
  draft,
  onPower,
  onSpin,
  disabled,
  issue,
  preparing,
  onShoot,
  view,
  onElevation,
  online = false,
  coaching = false,
}: {
  draft: Draft
  onPower: (v: number) => void
  onSpin: (s: number, t: number) => void
  disabled: boolean
  issue?: string | null
  preparing?: boolean
  onShoot: (stroke?:MeasuredStroke) => void
  onElevation?: (angle?:number)=>void
  view: TableView|null
  online?: boolean
  coaching?: boolean
}) {
  const keys=useBindings()
  const [compact]=useMinimalTable()
  const [layout]=useHudLayout()
  const [powerMeter]=useInterfacePreference('powerMeter')
  const [showTools,setShowTools]=useState(false)
  const collapsible=compact&&layout==='score'&&!coaching
  const folded=collapsible&&!showTools
  const id = online ? 'network-power' : 'power'
  const pull=useRef<{id:number;delivery:ReturnType<typeof startMeasuredPull>}|null>(null)
  const consumedClick=useRef(false)
  function cancel(){
    if(pull.current){consumedClick.current=true;pull.current.delivery.cancel();pull.current=null}
  }
  useEffect(()=>{
    cancel()
    const hide=()=>{if(document.hidden)cancel()}
    const key=(e:KeyboardEvent)=>{if(e.key==='Escape'||e.key==='Tab')cancel()}
    window.addEventListener('blur',cancel);window.addEventListener('keydown',key,true)
    document.addEventListener('visibilitychange',hide)
    return ()=>{cancel();window.removeEventListener('blur',cancel);window.removeEventListener('keydown',key,true);document.removeEventListener('visibilitychange',hide)}
  },[disabled,issue,view])
  return (
    <section
      className={'shot-instrument hud-instrument'+(compact?' playing-stroke':'')}
      aria-label={online ? 'Online shot controls' : 'Shot controls'}
    >
      {collapsible&&<button type="button" className="reveal-instruments" aria-label="Power and spin" aria-expanded={showTools}
        onClick={()=>setShowTools(!showTools)} style={{'--stroke-level':draft.power+'%'} as CSSProperties}>
        <SlidersHorizontal aria-hidden="true"/><span>Power <b>{draft.power}%</b></span><i aria-hidden="true"/>
      </button>}
      {compact?<div className="stroke-settings" hidden={folded&&!powerMeter}>
        {!folded&&<Spin draft={draft} onChange={onSpin} disabled={disabled||!!draft.elevation}/>}
        <label className="stroke-fader" style={{'--stroke-level':draft.power+'%'} as CSSProperties}>
          <span className="power-scale" aria-hidden="true"><i/><b/></span>
          <output htmlFor={id}>{draft.power}<small>%</small></output>
          <input id={id} type="range" min="1" max="100" step="1" value={draft.power}
            aria-label={online?'Online shot power':'Shot power'} disabled={disabled}
            onChange={e=>onPower(+e.target.value)}/>
        </label>
      </div>:<Dial draft={draft} disabled={disabled} onPower={onPower} onSpin={onSpin} id={id} />}
      {onElevation&&!folded&&<div className="stroke-elevation">
        <button type="button" disabled={disabled} aria-pressed={!!draft.elevation} data-cue-command="jump-mode" data-cue-label={draft.elevation?'Level cue':'Elevate cue'} onClick={()=>onElevation(draft.elevation?undefined:Math.PI/4)}>{draft.elevation?'Level cue':'Elevate cue'}</button>
        {!!draft.elevation&&<label>Elevation <b>{Math.round(draft.elevation*180/Math.PI)}°</b><input aria-label="Jump angle" type="range" min="30" max="60" step="1" disabled={disabled} value={Math.round(draft.elevation*180/Math.PI)} onChange={e=>onElevation(Number(e.target.value)*Math.PI/180)}/></label>}
      </div>}
      <div className="stroke-readout">
        <label htmlFor={id}>
          <span>Power</span>
          <strong>
            {draft.power}
            <small>%</small>
          </strong>
        </label>
        <button
          className="strike"
          disabled={disabled || !!issue}
          title={issue || 'Shoot ('+keyLabel(keys.shoot)+')'} aria-keyshortcuts={keys.shoot}
          aria-label={online ? 'Shoot online' : 'Shoot'}
          onPointerDown={e=>{
            if(e.button===0&&!pull.current)consumedClick.current=false
            if(!view||e.button!==0||!e.isPrimary||pull.current)return
            // WebKit's default mouse press can clear button focus after pointerdown.
            // The captured pointer owns this delivery until release or cancellation.
            e.preventDefault()
            const button=e.currentTarget
            button.focus({preventScroll:true});button.setPointerCapture(e.pointerId)
            pull.current={id:e.pointerId,delivery:startMeasuredPull(view,button,draft.power,()=>
              button.isConnected&&!button.disabled&&!document.querySelector('dialog[open]'))}
          }}
          onPointerUp={e=>{
            if(pull.current?.id!==e.pointerId)return
            const el=e.currentTarget.getBoundingClientRect()
            if(e.clientX<el.left||e.clientX>el.right||e.clientY<el.top||e.clientY>el.bottom){cancel();return}
            const result=pull.current.delivery.finish();pull.current=null
            if(!result){consumedClick.current=true;return}
            // WebKit can suppress the compatibility click after a captured touch.
            if(result.stroke||e.pointerType==='touch'||e.pointerType==='pen'){
              consumedClick.current=true;onShoot(result.stroke)
            }
          }}
          onPointerCancel={cancel} onLostPointerCapture={cancel}
          onBlur={e=>{if(e.relatedTarget&&e.relatedTarget!==document.body)cancel()}}
          onClick={e=>{
            const pointerClick=e.detail>0||('pointerType' in e.nativeEvent&&Boolean(e.nativeEvent.pointerType))
            if(!pointerClick||!consumedClick.current)onShoot()
            consumedClick.current=false
          }}
        >
          <b>{preparing ? 'Set' : 'Shoot'}</b>
          <kbd aria-hidden="true" className="stroke-key">{keyLabel(keys.shoot)}</kbd>
          <svg className="keyed-arrow" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M3 20 13.5 9.5m-8 11 9.5-9.5M11.5 6.5l-3-3M19 13l2.5 2.5" /><circle cx="17" cy="7" r="3.2"/>
          </svg>
        </button>
      </div>
    </section>
  )
}
export function ContinueShot({
  label,
  disabled,
  onClick,
}: {
  label: string
  disabled: boolean
  onClick: () => void
}) {
  return (
    <section className="shot-instrument continuation-instrument" aria-label="Continue practice">
      <button aria-label={label} title={label} data-cue-command="continue" className="strike continuation-button" onClick={onClick} disabled={disabled}>
        <span>{label}</span>
        <ChevronRight aria-hidden="true" />
      </button>
    </section>
  )
}
