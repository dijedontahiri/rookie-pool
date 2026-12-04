import {replayDirector} from '../../../packages/renderer/src/replay-director'
import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Camera } from 'lucide-react'
import { readSharedReplay } from './room'
import { TableAudio } from '../../../packages/audio'
import { createTableView, type TableView, type CameraMode } from '../../../packages/renderer/src'
import { sampleShot } from '../../../packages/physics/sample'
import { playSchedule } from '../../../packages/practice/play-schedule'

const modes: CameraMode[] = ['broadcast', 'overhead', 'cue']
export function SharedReplay({ onBack }: { onBack: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null),
    scene = useRef<TableView | null>(null),
    audio = useRef<TableAudio | null>(null),
    slider = useRef<HTMLInputElement>(null),
    time = useRef(0)
  const [bundle, setBundle] = useState<Awaited<ReturnType<typeof readSharedReplay>> | null>(null),
    [error, setError] = useState(''),
    [ready, setReady] = useState(false),
    [retry, setRetry] = useState(0)
  const trace=bundle?.trace
  const direct=useRef<ReturnType<typeof replayDirector>|null>(null)
  const [rate, setRate] = useState<1 | 0.5>(1)
  const [camera, setCamera] = useState<CameraMode>('broadcast'),
    [player, setPlayer] = useState({ paused: true, offset: 0 })
  useEffect(() => {
    const abort = new AbortController()
    setError('')
    void readSharedReplay(location.href, AbortSignal.any([abort.signal, AbortSignal.timeout(12000)]))
      .then((s) => {
        if (!abort.signal.aborted) setBundle(s)
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(e.message)
      })
    return () => abort.abort()
  }, [retry])
  useEffect(() => {
    const el = canvas.current
    if (!el || !trace) return
    let closed = false
    let built: TableView | undefined
    const system = new TableAudio()
    audio.current = system
    setReady(false)
    void createTableView(el, {
      sport: trace.sport,
      venue:bundle?.presentation?.venue,
      backend: retry ? 'webgl2' : 'auto',
      initial: {
        balls: trace.initial,
        aim: { angle: trace.shot.aimRadians, side: 0, top: 0, power: 0, visible: false },
      },
      onContext: (s) => {
        if (!closed && s === 'lost') {
          system.stop()
          setPlayer({ paused: true, offset: time.current })
          setError('Graphics interrupted. Reopen the replay to continue.')
        }
      },
    })
      .then((v) => {
        built = v
        if (closed) {
          v.dispose()
          return
        }
        if(bundle?.presentation)v.dressTable(bundle.presentation)
        direct.current=replayDirector(trace,v)
        scene.current = v
        setReady(true)
      })
      .catch((e) => {
        if (!closed) setError(e.message)
      })
    return () => {
      closed = true
      built?.dispose()
      direct.current=null
      scene.current = null
      system.dispose()
      audio.current = null
    }
  }, [bundle, retry])
  useEffect(() => {
    scene.current?.setCamera(camera)
  }, [camera, ready])
  useEffect(() => {
    const v = scene.current,
      system = audio.current
    if (!ready || !v || !trace || !system) return
    const tick = (t: number) => {
      direct.current?.(t)
      time.current = t
      if (slider.current) slider.current.value = String(t)
    }
    if (player.paused) {
      v.setBalls(sampleShot(trace, player.offset))
      tick(player.offset)
      v.presentFrame()
      return
    }
    const begin = performance.now() - player.offset * 1000 / rate
    const hidden = () => {
      if (document.hidden) setPlayer({ paused: true, offset: time.current })
    }
    document.addEventListener('visibilitychange', hidden)
    const stop = playSchedule(
      v,
      system,
      trace,
      begin,
      () => performance.now(),
      (t) => {
        tick(t)
        if (t >= trace.duration) setPlayer({ paused: true, offset: trace.duration })
      },
      rate,
    )
    return () => {
      stop()
      document.removeEventListener('visibilitychange', hidden)
    }
  }, [ready, player, trace, rate])
  return (
    <main className="game">
      <section className="world">
        <canvas ref={canvas} key={retry} aria-label="Read-only shot replay" />
        <div className="film-grade" />
      </section>
      {ready && trace && (
        <>
          <div className="broadcast-hud">
            <div className="scorebug">
              <b>{trace.sport === 'pool' ? '8-ball' : 'Snooker'}</b>
              <span className="bug-mode">Replay</span>
            </div>
          </div>
          <div className="replay-bar">
            <button
              onClick={async () => {
                await audio.current?.unlock()
                setPlayer({
                  paused: !player.paused,
                  offset: time.current >= trace.duration ? 0 : time.current,
                })
              }}
            >
              {player.paused ? 'Play replay' : 'Pause replay'}
            </button>
            <input
              ref={slider}
              aria-label="Shared replay timeline"
              type="range"
              min="0"
              max={trace.duration}
              step=".001"
              defaultValue="0"
              onChange={(e) => setPlayer({ paused: true, offset: +e.target.value })}
            />
            <button aria-label="Replay speed" onClick={()=>{
              setPlayer({...player,offset:time.current})
              setRate(rate === 1 ? 0.5 : 1)
            }}>{rate}×</button>
            <button
              aria-label={'Replay camera: ' + camera}
              onClick={() => {direct.current?.(null);direct.current=null;setCamera(modes[(modes.indexOf(camera) + 1) % modes.length])}}
            >
              <Camera />
              {camera}
            </button>
          </div>
        </>
      )}
      <div className="venue-bug">
        <button className="pause-icon" onClick={onBack} aria-label="Leave replay">
          <ArrowLeft />
        </button>
      </div>
      {(!ready || error) && (
        <div className="recovery">
          <h2>{error ? 'Replay unavailable' : 'Opening replay'}</h2>
          {error && (
            <>
              <p>{error}</p>
              <button className="primary" onClick={() => setRetry((v) => v + 1)}>
                Try again
              </button>
              <button onClick={onBack}>Clubhouse</button>
            </>
          )}
        </div>
      )}
    </main>
  )
}
