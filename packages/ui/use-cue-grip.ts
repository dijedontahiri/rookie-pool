import { useEffect, useRef, type PointerEvent } from 'react'
import type { TableView } from '../renderer/src'

type Gesture = {
  id: number; startX: number; startY: number; startPower: number; power: number
  axis: { x: number; y: number; pixelsPerMetre: number }
}

/** An intentional drag on the rendered shaft sets power. Only the explicit shot command can submit it. */
export function useCueGrip(view: TableView | null, enabled: boolean, power: number, setPower: (power: number) => void) {
  const active = useRef<Gesture | null>(null)
  const readout = useRef<HTMLElement | null>(null)
  const change = useRef(setPower)
  change.current = setPower
  function finish(cancel: boolean) {
    const gesture = active.current
    if (!gesture) return false
    active.current = null
    resetReadout()
    if (!cancel && gesture.power !== gesture.startPower) change.current(gesture.power)
    view?.cueDraw(null,cancel)
    return true
  }
  useEffect(() => {
    const stop = () => { if (active.current) finish(true) }
    if (!enabled) stop()
    const visibility = () => { if (document.hidden) stop() }
    window.addEventListener('blur',stop)
    document.addEventListener('visibilitychange',visibility)
    return () => { stop(); window.removeEventListener('blur',stop); document.removeEventListener('visibilitychange',visibility) }
  }, [view,enabled])
  function resetReadout() {
    readout.current?.removeAttribute('data-grip-power')
    readout.current=null
  }
  // While dragging, write only the display. A cancelled gesture leaves the shot draft intact.
  return {
    down(e: PointerEvent<HTMLCanvasElement>) {
      if (!enabled || !view || e.button!==0 || active.current) return false
      const axis = view.gripAt(e.clientX,e.clientY)
      if (!axis) return false
      e.currentTarget.setPointerCapture(e.pointerId)
      e.currentTarget.focus({preventScroll:true})
      active.current={id:e.pointerId,startX:e.clientX,startY:e.clientY,startPower:power,power,axis}
      const table = e.currentTarget.closest('main')
      readout.current = table?.querySelector('.stroke-settings:not([hidden]) .stroke-fader output')
        ?? table?.querySelector('.reveal-instruments b, .stroke-readout strong') ?? null
      return true
    },
    move(e: PointerEvent<HTMLCanvasElement>) {
      const g=active.current
      if (!g||g.id!==e.pointerId||!view) return false
      const along=(e.clientX-g.startX)*g.axis.x+(e.clientY-g.startY)*g.axis.y
      const displacement=along/g.axis.pixelsPerMetre
      g.power=Math.max(1,Math.min(100,Math.round(g.startPower+displacement*330)))
      readout.current?.setAttribute('data-grip-power',g.power+'%')
      view.cueDraw(Math.max(.006,Math.min(.22,.025+displacement)))
      return true
    },
    up(e: PointerEvent<HTMLCanvasElement>) {
      if (active.current?.id!==e.pointerId) return false
      const r=e.currentTarget.getBoundingClientRect()
      const outside=e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom
      return finish(outside)
    },
    cancel() { return finish(true) },
    get active() { return !!active.current },
  }
}
