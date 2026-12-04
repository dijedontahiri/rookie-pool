import { useEffect, useRef, useState } from 'react'
import type { Cup } from '../../club/catalog'
export function TrophyView({ cup }: { cup: Cup }) {
  const ref = useRef<HTMLCanvasElement>(null),
    [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  useEffect(() => {
    const canvas = ref.current!,
      controller = new AbortController()
    setState('loading')
    void import('../../renderer/src/trophy-studio')
      .then((m) =>
        controller.signal.aborted ? undefined : m.trophyStudio(canvas, cup.id, controller.signal),
      )
      .then((dispose) => {
        if (!controller.signal.aborted && dispose) setState('ready')
      })
      .catch(() => {
        if (!controller.signal.aborted) setState('failed')
      })
    return () => controller.abort()
  }, [cup.id])
  return (
    <div className="trophy-view" style={{ backgroundImage: `url("/circuit/${cup.id}.webp")` }}>
      <canvas
        ref={ref}
        tabIndex={0}
        aria-label={'Rotate the ' + cup.name + ' trophy'}
        data-ready={state}
      />
      <span className="trophy-instruction">
        {state === 'ready'
          ? 'Drag to rotate · ← →'
          : state === 'failed'
            ? 'Studio photograph'
            : 'Opening trophy case…'}
      </span>
    </div>
  )
}
