import {tableDress,saveDress,tableFinishes,clothFinishes,type TableDress} from '../domain/table-finish'
import { useEffect, useRef, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, LoaderCircle, ScanLine, X } from 'lucide-react'
import { venues, venueIds, type VenueId } from '../domain/club-room'
import type { TableView } from '../renderer/src'
import './venue-tour.css'

export function VenueTour({
  view,
  current,
  choose,
  close,
}: {
  view: TableView
  current: VenueId
  choose: (id: VenueId) => void
  close: () => void
}) {
  const [original]=useState(tableDress),[dress,setDress]=useState(original)
  const currentDress=useRef(dress);currentDress.current=dress
  const [detail,setDetail]=useState(false)
  const inspect=(on:boolean)=>{setDetail(on);view.inspectRail(on)}
  const finish=(d:TableDress)=>{setDress(d);view.dressTable(d);inspect(true)}
  const dialog = useRef<HTMLDialogElement>(null)
  const [selected, select] = useState(current),
    [presented, present] = useState<VenueId | null>(null),
    [error, setError] = useState('')
  useEffect(() => {
    const d = dialog.current!
    d.showModal()
    return () => d.close()
  }, [])
  useEffect(() => {
    let valid = true
    setError('')
    present(null)
    view
      .setVenue(selected)
      .then(() => {
        if (valid) {view.dressTable(currentDress.current);present(selected)}
      })
      .catch(() => {
        if (valid) setError('The room could not open. Choose another venue or return to the table.')
      })
    return () => {
      valid = false
    }
  }, [view, selected])
  const step = (n: number) =>
    select(venueIds[(venueIds.indexOf(selected) + n + venueIds.length) % venueIds.length])
  const cancel = () => {
    void view.setVenue(current).then(()=>view.dressTable(original)).catch(() => {})
    close()
  }
  return (
    <dialog
      className="venue-tour"
      aria-busy={presented !== selected && !error}
      data-presented={presented === selected}
      aria-label="Venues"
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault()
        cancel()
      }}
      onKeyDown={(e) => {
        if ((e.target as HTMLElement).closest('.table-finishes'))return
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault()
          step(e.key === 'ArrowRight' ? 1 : -1)
        }
      }}
    >
      <header>
        <span>Venues</span>
        <button aria-label="Close venues" onClick={cancel}>
          <X />
        </button>
      </header>
      <div className="venue-selector">
        <div className="venue-caption" aria-live="polite">
          <p>{venues[selected].setting}</p>
          <h2>{venues[selected].name}</h2>
          <span>{venues[selected].detail}</span>
        </div>
        <div className="table-finishes">
          <button className="finish-lens" aria-label={detail?'View whole table':'Inspect rail'} aria-pressed={detail} onClick={()=>inspect(!detail)}><ScanLine size={16}/>{detail?'Whole table':'Inspect rail'}</button>
          <fieldset><legend>Rail finish</legend>{(Object.keys(tableFinishes) as (keyof typeof tableFinishes)[]).map(k=><button key={k} data-swatch={k} aria-pressed={dress.timber===k} onClick={()=>finish({...dress,timber:k})}><i/>{tableFinishes[k]}</button>)}</fieldset>
          <fieldset><legend>Cloth</legend>{(Object.keys(clothFinishes) as (keyof typeof clothFinishes)[]).map(k=><button key={k} data-swatch={k} aria-pressed={dress.cloth===k} onClick={()=>finish({...dress,cloth:k})}><i/>{clothFinishes[k]}</button>)}</fieldset>
        </div>
        <div className="venue-navigation">
          <button aria-label="Previous venue" onClick={() => step(-1)}>
            <ChevronLeft />
          </button>
          <div className="venue-index">
            {venueIds.map((id) => (
              <button
                key={id}
                aria-label={'Preview ' + venues[id].name}
                aria-pressed={selected === id}
                onClick={() => select(id)}
              >
                <i />
              </button>
            ))}
          </div>
          <button aria-label="Next venue" onClick={() => step(1)}>
            <ChevronRight />
          </button>
          <button
            className="pick-venue"
            disabled={presented !== selected || !!error}
            onClick={() => {saveDress(dress);view.dressTable(dress);choose(selected)}}
          >
            {presented === selected ? <Check size={16} /> : <LoaderCircle className="room-loading" size={16} />}
            {error ? 'Unavailable' : presented === selected ? 'Use venue' : 'Opening room'}
          </button>
        </div>
        {error && <p role="alert">{error}</p>}
      </div>
    </dialog>
  )
}
