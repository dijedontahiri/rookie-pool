import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  ArrowRight,
  Check,
  ChevronRight,
  CircleDot,
  GripHorizontal,
  Layers3,
  RotateCcw,
  Wrench,
} from 'lucide-react'
import { finishes, findFinish } from '../../club/catalog'
import {
  cueMeasurements,
  cueViews,
  restIds,
  restTypes,
  type RestId,
  type Inspection,
} from '../../club/tools'
import type { Career } from '../../club/career'
import type { Sport } from '../../domain'
import { graphicsDevice, pictureMode, resolveDetail } from '../../renderer/src/quality'
import type { Product, equipmentStudio } from '../../renderer/src/equipment-studio'
import './showroom.css'

type Gallery = 'all' | 'locker' | 'tools'
type Bench = NonNullable<Awaited<ReturnType<typeof equipmentStudio>>>
const galleries = [
  { id: 'all', name: 'All cues', icon: Layers3 },
  { id: 'locker', name: 'My locker', icon: CircleDot },
  { id: 'tools', name: 'Rest heads', icon: Wrench },
] as const

function BenchView({ product, photo }: { product: Product; photo: string }) {
  const canvas = useRef<HTMLCanvasElement>(null),
    view = useRef<Bench | undefined>(undefined),
    selection = useRef(product)
  const renderer = useSyncExternalStore(graphicsDevice.subscribe, graphicsDevice.get)
  const [manual, setManual] = useState(false)
  const requested =
    manual || (renderer !== null && resolveDetail(pictureMode(), renderer) !== 'performance')
  const [state, setState] = useState<'still' | 'loading' | 'ready' | 'photo'>(
      requested ? 'loading' : 'still',
    ),
    [attempt, setAttempt] = useState(0)
  const reload = useRef(false)
  selection.current = product
  const still =
    product.kind === 'cue'
      ? '/circuit/bench-' +
        product.sport +
        '-' +
        product.finish +
        '-' +
        product.view.toLowerCase().replace(' ', '-') +
        '.webp'
      : photo
  const key =
    product.kind === 'cue' ? [product.finish, product.sport, product.view].join('/') : product.id
  useEffect(() => {
    if (!requested) return
    const cancel = new AbortController()
    setState('loading')
    reload.current = false
    async function open() {
      let studio: typeof import('../../renderer/src/equipment-studio')
      try {
        studio = await import('../../renderer/src/equipment-studio')
      } catch {
        reload.current = true
        throw Error('The inspection studio could not load')
      }
      if (cancel.signal.aborted) return
      const failed = () => {
        if (!cancel.signal.aborted) {
          view.current = undefined
          setState('photo')
        }
      }
      const active = await studio.equipmentStudio(
        canvas.current!,
        selection.current,
        cancel.signal,
        failed,
      )
      if (active && !cancel.signal.aborted) {
        view.current = active
        active.select(selection.current)
        setState('ready')
      }
    }
    void open().catch(() => {
      if (!cancel.signal.aborted) setState('photo')
    })
    return () => {
      cancel.abort()
      view.current = undefined
    }
  }, [attempt, requested])
  useEffect(() => {
    view.current?.select(selection.current)
  }, [key])
  function retry() {
    if (reload.current) {
      history.replaceState(history.state, '', location.pathname + location.search + '#equipment')
      location.reload()
    } else if (requested) setAttempt((n) => n + 1)
    else setManual(true)
  }
  const showingStill = state === 'photo' || state === 'still'
  return (
    <>
      <div
        className="bench-photo"
        role={showingStill ? 'img' : undefined}
        aria-label={showingStill ? 'Equipment photograph' : undefined}
        style={{ backgroundImage: 'url("' + (showingStill ? still : photo) + '")' }}
      />
      <canvas
        key={attempt}
        className="equipment-canvas"
        data-ready={state}
        ref={canvas}
        tabIndex={state === 'ready' ? 0 : -1}
        aria-label="Equipment inspection. Drag or use the arrow keys to rotate. Scroll to zoom. Home resets the view."
      />
      <div className="bench-gesture">
        {state === 'ready' ? (
          <>
            <GripHorizontal size={15} /> Drag to rotate
          </>
        ) : showingStill ? (
          <button data-cue-command="bench-open" onClick={retry}>
            <RotateCcw size={13} /> {state === 'still' ? 'Inspect in 3D' : 'Retry 3D'}
          </button>
        ) : (
          'Opening case…'
        )}
      </div>
    </>
  )
}

export function CueShowroom({
  profile,
  busy,
  error,
  buy,
  sound,
}: {
  profile: Career
  busy: boolean
  error: string
  buy: (id: string) => void
  sound: () => void
}) {
  const [gallery, setGallery] = useState<Gallery>('all'),
    [selected, setId] = useState<string | null>(null)
  const [sport, setSport] = useState<Sport>('snooker'),
    [view, setView] = useState<Inspection>('Splice'),
    [tool, setTool] = useState<RestId>('cross')
  const id = selected ?? profile.equipped
  const f = findFinish(id),
    isTool = gallery === 'tools',
    owned = profile.owned.includes(id),
    equipped = profile.equipped === id
  const list =
    gallery === 'locker' ? finishes.filter((item) => profile.owned.includes(item.id)) : finishes
  const product: Product = isTool ? { kind: 'rest', id: tool } : { kind: 'cue', sport, finish: id, view }
  const photo = isTool ? '/circuit/rest-' + tool + '.webp' : '/circuit/cue-' + id + '.webp'
  function category(dest: Gallery) {
    if (dest === 'locker' && !owned) setId(profile.equipped)
    setGallery(dest)
    sound()
  }
  function select(target: string) {
    if (isTool) setTool(target as RestId)
    else setId(target)
    sound()
  }
  const tools = restTypes[tool]
  return (
    <main className="equipment-gallery">
      <aside className="equipment-index" aria-label="Equipment collections">
        <h1>Equipment</h1>
        <div className="case-categories">
          {galleries.map(({ id: tab, name, icon: Icon }) => (
            <button
              key={tab}
              aria-pressed={tab === gallery}
              data-cue-command={'collection-' + tab}
              data-cue-label={name}
              onClick={() => category(tab)}
            >
              <Icon size={18} />
              <span>{name}</span>
              <i>
                {tab === 'locker'
                  ? profile.owned.length
                  : tab === 'tools'
                    ? restIds.length
                    : finishes.length}
              </i>
            </button>
          ))}
        </div>
      </aside>
      <section className="equipment-display" aria-label="Equipment showcase">
        <div className="workbench">
          <BenchView product={product} photo={photo} />
          {!isTool && (
            <div className="bench-family" aria-label="Cue family">
              {(['snooker', 'pool'] as const).map((s) => (
                <button
                  key={s}
                  data-cue-command={'bench-' + s}
                  aria-pressed={sport === s}
                  onClick={() => {
                    setSport(s)
                    sound()
                  }}
                >
                  {s === 'pool' ? 'Pool' : 'Snooker'}
                </button>
              ))}
            </div>
          )}
          {!isTool && (
            <div className="bench-views" aria-label="Inspection angle">
              {cueViews.map((v) => (
                <button
                  key={v}
                  data-cue-command={'inspect-' + v.toLowerCase().replace(' ', '-')}
                  onClick={() => {
                    setView(v)
                    sound()
                  }}
                  aria-pressed={v === view}
                >
                  {v}
                </button>
              ))}
            </div>
          )}
        </div>
        <div
          className="equipment-strip cue-strip"
          aria-label={isTool ? 'Rest head collection' : 'Cue collection'}
          onKeyDown={(e) => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
            const items = [...e.currentTarget.querySelectorAll('button')],
              at = items.indexOf(document.activeElement as HTMLButtonElement)
            if (at < 0) return
            e.preventDefault()
            const i =
              e.key === 'Home'
                ? 0
                : e.key === 'End'
                  ? items.length - 1
                  : (at + (e.key === 'ArrowLeft' ? -1 : 1) + items.length) % items.length
            items[i].focus()
            items[i].click()
          }}
        >
          {(isTool
            ? restIds.map((id) => ({
                id,
                name: restTypes[id].name,
                photo: '/circuit/rest-' + id + '.webp',
                state: 'Club kit',
              }))
            : list.map((a) => ({
                id: a.id,
                name: a.name,
                photo: '/circuit/cue-' + a.id + '.webp',
                state:
                  a.id === profile.equipped
                    ? 'Equipped'
                    : profile.owned.includes(a.id)
                      ? 'Owned'
                      : a.price + ' CR',
              }))
          ).map((a) => (
            <button
              key={a.id}
              aria-pressed={a.id === (isTool ? tool : id)}
              data-cue-command={'shelf-' + a.id}
              data-cue-label={a.name}
              onClick={() => select(a.id)}
            >
              <span className="case-sample" style={{ backgroundImage: 'url("' + a.photo + '")' }} />
              <strong>{a.name}</strong>
              <small>
                {a.state === 'Equipped' && <Check size={11} />} {a.state}
              </small>
            </button>
          ))}
        </div>
      </section>
      <article className="equipment-label" aria-live="polite">
        <div className="maker">Velvet Cue Works</div>
        <h2>{isTool ? tools.name : f.name}</h2>
        <p className="finish-description">
          {isTool ? tools.description : f.detail.replace(' · ', ' and ')}
        </p>
        <dl>
          {(isTool
            ? [
                ['Head', 'Burnished brass'],
                ['Span', tools.span + ' mm'],
                ['Support height', Math.round(tools.support * 1000) + ' mm'],
              ]
            : [
                [
                  'Stock',
                  id === 'house'
                    ? sport === 'snooker'
                      ? 'Ash and ebony'
                      : 'Maple and walnut'
                    : f.wood + ' finish',
                ],
                ['Joint', sport === 'snooker' ? 'Three-quarter' : 'Centre'],
                ['Length', (cueMeasurements[sport].length * 1000).toLocaleString('en-GB') + ' mm'],
                ['Tip', (cueMeasurements[sport].tip * 1000).toFixed(1) + ' mm'],
              ]
          ).map(([term, value]) => (
            <div key={term}>
              <dt>{term}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        {isTool ? (
          <div className="included-kit">
            <Check size={15} />
            {tool === 'cross' ? 'Available on long snooker shots' : 'Workshop collection'}
          </div>
        ) : (
          <>
            <button
              className="case-equip"
              data-cue-command="equip-finish"
              data-cue-label={
                owned ? 'Equip ' + f.name : 'Buy and equip ' + f.name + ' for ' + f.price + ' CR'
              }
              disabled={busy || equipped || (!owned && profile.credits < f.price)}
              onClick={() => buy(id)}
            >
              {equipped ? (
                <>
                  <Check size={17} /> Equipped
                </>
              ) : owned ? (
                <>
                  Equip cue <ArrowRight size={17} />
                </>
              ) : (
                <>
                  Buy &amp; equip · {f.price} CR <ChevronRight size={16} />
                </>
              )}
            </button>
            <small className="equipment-terms">
              {!owned && profile.credits < f.price
                ? 'Earn ' + (f.price - profile.credits) + ' more CR in the Cup Tour.'
                : 'Cosmetic finish for both cues.'}
            </small>
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </article>
    </main>
  )
}
