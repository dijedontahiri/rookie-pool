import { useEffect, useRef, useSyncExternalStore } from 'react'
import {
  assignKey,
  bindable,
  cueActions,
  defaultKeys,
  isMotion,
  keyDelta,
  keyName,
  moveDraft,
  readKeymap,
  type Bindings,
  type CueAction,
  type ShotDraft,
} from './cue-keys'
import type { TableView } from '../renderer/src'
import type { MeasuredStroke } from '../practice/measured-stroke'
import { startMeasuredPull } from './measured-pull'

const storageKey = 'rookie-shot-keys-v1'
let bindings = readKeymap(
  (() => {
    try {
      return localStorage.getItem(storageKey)
    } catch {
      return null
    }
  })(),
)
const changes = new Set<() => void>()
function changed(next: Bindings) {
  bindings = next
  for (const cb of changes) cb()
}
function save(next: Bindings) {
  changed(next)
  try {
    localStorage.setItem(storageKey, JSON.stringify(next))
  } catch {}
}
export const remap = (action: CueAction, key: string) => {
  if (bindable(key)) save(assignKey(bindings, action, key))
}
export const resetBindings = () => save({ ...defaultKeys })
if (typeof window !== 'undefined')
  window.addEventListener('storage', (e) => {
    if (e.key === storageKey || e.key === null) changed(readKeymap(e.newValue))
  })
export const useBindings = () =>
  useSyncExternalStore(
    (cb) => {
      changes.add(cb)
      return () => {
        changes.delete(cb)
      }
    },
    () => bindings,
  )
type Court = {
  active: boolean
  canAim: boolean
  turn: string
  sightContext: string
  fine: boolean
  view: TableView | null
  draft: () => ShotDraft
  update: (draft: ShotDraft) => void
  command: (action: CueAction, stroke?: MeasuredStroke) => void
  blocked?: () => boolean
  onKeyboard?: () => void
}
function nativeControl(target: EventTarget | null) {
  return (
    target instanceof Element &&
    !!target.closest(
      'input,select,textarea,[contenteditable]:not([contenteditable=false]),[role=slider],dialog[open]',
    )
  )
}
export function activateCueChoice(canvas: HTMLCanvasElement | null, ids: string[]) {
  const root = canvas?.closest('main')
  for (const id of ids) {
    const button = root?.querySelector<HTMLButtonElement>(
      'button[data-cue-command="' + id + '"]:enabled',
    )
    if (button && button.getClientRects().length) {
      button.click()
      return true
    }
  }
  return false
}
/** Native arrows/Enter operate the referee choices in the same order as the rules engine. */
export function refereeKeys(e: KeyboardEvent, canvas: HTMLCanvasElement | null) {
  const buttons = Array.from(
    canvas
      ?.closest('main')
      ?.querySelectorAll<HTMLButtonElement>('button[data-cue-command^="rule-"]:enabled') ?? [],
  ).filter((b) => b.getClientRects().length)
  if (!buttons.length || e.ctrlKey || e.metaKey || e.altKey || nativeControl(e.target)) return false
  const index = buttons.findIndex((b) => b === document.activeElement)
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
    e.preventDefault()
    if (!e.repeat)
      buttons[
        index < 0
          ? 0
          : (index + (['ArrowLeft', 'ArrowUp'].includes(e.key) ? -1 : 1) + buttons.length) %
            buttons.length
      ].focus()
    return true
  }
  if (e.key === 'Enter' && index < 0 && !(e.target instanceof HTMLButtonElement)) {
    e.preventDefault()
    if (!e.repeat) buttons[0].focus()
    return true
  }
  return false
}
export function useCueKeyboard(court: Court) {
  const live = useRef(court)
  live.current = court
  const cancel = useRef<() => void>(() => {})
  const turnChanged = useRef<() => void>(() => {})
  useEffect(() => {
    cancel.current()
  }, [court.active, court.sightContext, court.view])
  useEffect(() => {
    turnChanged.current()
  }, [court.canAim, court.turn])
  useEffect(() => {
    const held = new Map<string, { action: CueAction; since: number; last: number }>()
    const pressed = new Set<string>()
    let pull: { id:string; canvas:HTMLCanvasElement; delivery:ReturnType<typeof startMeasuredPull> } | null=null
    let sight:{id:string;view:TableView}|null=null
    let frame = 0,
      shift = false,
      remainder = 0,
      showingPullback = false,
      activeTurn = ''
    const releaseCue = (immediate = false) => {
      if (showingPullback) live.current.view?.cueDraw(null, immediate)
      showingPullback = false
    }
    function cancelPull() {
      pull?.delivery.cancel()
      pull=null
    }
    function releaseSight() {
      sight?.view.address(false)
      sight=null
    }
    function stopInput() {
      cancelAnimationFrame(frame)
      frame = 0
      held.clear()
      pressed.clear()
      remainder = 0
      shift = false
      releaseCue(true)
      cancelPull()
    }
    const stop = () => {
      stopInput()
      releaseSight()
    }
    cancel.current = stop
    // Preserve the player's view through delivery and follow-through. A seat change,
    // replay, modal, blur, or the sight key's release restores the selected camera.
    turnChanged.current = stopInput
    const allowed = () =>
      live.current.active &&
      !live.current.blocked?.() &&
      !document.hidden &&
      !document.querySelector('dialog[open]')
    function apply(delta: ShotDraft) {
      if (!delta.angle && !delta.side && !delta.top && !delta.power) return
      const c = live.current,
        current = c.draft()
      // Match commands, the dial and the phone all consume integer power percentages.
      remainder += delta.power
      delta.power = Math.trunc(remainder)
      remainder -= delta.power
      const next = moveDraft(current, delta)
      if (
        current.power === next.power &&
        current.angle === next.angle &&
        current.side === next.side &&
        current.top === next.top
      )
        return
      c.update(next)
      if (delta.power && c.view) {
        showingPullback = true
        c.view.cueDraw(0.012 + (0.16 * next.power) / 100)
      }
    }
    function advance(now: number) {
      if (!allowed() || !live.current.canAim || activeTurn !== live.current.turn) {
        stop()
        return
      }
      const total = { angle: 0, power: 0, side: 0, top: 0 }
      for (const key of held.values()) {
        const until = Math.max(now, key.last)
        const d = keyDelta(
          key.action,
          live.current.fine || shift,
          (key.last - key.since) / 1000,
          (until - key.since) / 1000,
        )
        total.angle += d.angle
        total.power += d.power
        total.top += d.top
        total.side += d.side
        key.last = until
      }
      apply(total)
    }
    function tick(now: number) {
      frame = 0
      advance(now)
      if (held.size) frame = requestAnimationFrame(tick)
    }
    function keyDown(e: KeyboardEvent) {
      if (e.key === 'Shift') {
        if (held.size) advance(performance.now())
        shift = true
        return
      }
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        !allowed() ||
        nativeControl(e.target)
      )
        return
      const key = keyName(e.key),
        id = e.code || key
      if (
        (key === 'Space' || key === 'Enter') &&
        e.target instanceof Element &&
        e.target.closest('button,a')
      )
        return
      const action = cueActions.find((a) => bindings[a] === key)
      if (!action || (action === 'shoot' && !(e.target instanceof HTMLCanvasElement))) return
      e.preventDefault()
      if (e.repeat || pressed.has(id)) return
      const c = live.current
      pressed.add(id)
      c.onKeyboard?.()
      if(action==='sight'){
        if(c.canAim&&c.view){sight={id,view:c.view};c.view.address(true)}
        return
      }
      if(pull)return
      if (!isMotion(action)) {
        if (action === 'shoot' && held.size) {
          advance(performance.now())
          held.clear()
          cancelAnimationFrame(frame)
          frame = 0
          releaseCue(true)
        }
        if(action==='shoot'&&c.canAim&&c.view&&e.target instanceof HTMLCanvasElement){
          const canvas=e.target,turn=c.turn,view=c.view
          pull={id,canvas,delivery:startMeasuredPull(view,canvas,c.draft().power,()=>allowed()&&
            live.current.canAim&&live.current.view===view&&live.current.turn===turn&&document.activeElement===canvas)}
          return
        }
        c.command(action)
        return
      }
      if (!c.canAim) return
      if (e.target instanceof Element && e.target.closest('button')) c.view?.focusTable()
      const now = performance.now()
      activeTurn = c.turn
      shift = e.shiftKey
      held.set(id, { action, since: now, last: now })
      apply(keyDelta(action, c.fine || shift, 0, 0, true))
      if (!frame) frame = requestAnimationFrame(tick)
    }
    function keyUp(e: KeyboardEvent) {
      const id = e.code || keyName(e.key)
      if (e.key === 'Shift') {
        if (held.size) advance(performance.now())
        shift = false
        return
      }
      pressed.delete(id)
      if(sight?.id===id){releaseSight();return}
      if(pull?.id===id){
        const delivery=pull.delivery.finish()
        pull=null
        if(delivery)live.current.command('shoot',delivery.stroke)
        return
      }
      if (!held.has(id)) return
      advance(performance.now())
      held.delete(id)
      if (![...held.values()].some((k) => k.action === 'stronger' || k.action === 'softer')) {
        remainder = 0
        releaseCue()
      }
      if (!held.size) {
        cancelAnimationFrame(frame)
        frame = 0
      }
    }
    function focus(e: FocusEvent) {
      if (nativeControl(e.target)||pull&&e.target!==pull.canvas) stop()
    }
    const hidden = () => {
      if (document.hidden) stop()
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Tab') stop()
      if (e.key === 'Escape' && e.repeat) e.preventDefault()
    }
    window.addEventListener('keydown', keyDown)
    window.addEventListener('keyup', keyUp)
    window.addEventListener('keydown', escape, true)
    window.addEventListener('blur', stop)
    document.addEventListener('focusin', focus)
    document.addEventListener('visibilitychange', hidden)
    return () => {
      stop()
      window.removeEventListener('keydown', keyDown)
      window.removeEventListener('keyup', keyUp)
      window.removeEventListener('keydown', escape, true)
      window.removeEventListener('blur', stop)
      document.removeEventListener('focusin', focus)
      document.removeEventListener('visibilitychange', hidden)
    }
  }, [])
}
