import { useEffect, useRef, useState } from 'react'
import type { PracticeSession, Replay } from '../../practice/session'
import { club } from '../../club/store'
import { cupById, type Cup, type CupId } from '../../club/catalog'
import { record, ticketFor, turn, type Run, type Ticket } from '../../club/career'

export type ClubPage = 'tour' | 'player' | 'shop' | 'cabinet'
export function useTour(
  session: PracticeSession,
  takeTable: (event: Cup, station: string, entrance: boolean) => void,
) {
  const [page, setPage] = useState<ClubPage | null>(null),
    [cup, setCup] = useState<CupId>('vardar')
  const [active, setActive] = useState<Run | null>(null),
    [result, setResult] = useState<Run | null>(null),
    [problem, setProblem] = useState('')
  const ticket = useRef<Ticket | null>(null),
    retry = useRef<(() => void) | null>(null),
    alive = useRef(true)
  function open(next: ClubPage) {
    session.uiSound()
    session.pause('circuit', true)
    setPage(next)
  }
  function close() {
    session.pause('circuit', false)
    if(location.hash==='#equipment')history.replaceState(history.state,'',location.pathname+location.search)
    setPage(null)
  }
  useEffect(()=>{
    const follow=()=>{if(location.hash==='#equipment'){session.pause('circuit',true);setPage('shop')}}
    follow();window.addEventListener('hashchange',follow)
    return ()=>window.removeEventListener('hashchange',follow)
  },[session])
  function play(run: Run) {
    const shot = turn(run)
    ticket.current = ticketFor(run)
    setActive(run)
    setCup(run.cup)
    setResult(null)
    setProblem('')
    retry.current = null
    close()
    session.pause('cup-result', false)
    takeTable(
      cupById(run.cup),
      shot.station,
      run.strokes === 0 || (run.format === 'knockout' && run.turns.length === 0),
    )
  }
  function leave(next: ClubPage = 'tour') {
    ticket.current = null
    setActive(null)
    setResult(null)
    setProblem('')
    retry.current = null
    open(next)
    session.pause('cup-result', false)
  }
  useEffect(() => {
    alive.current = true
    session.onPracticeSettlement = (shot: Replay, outcome) => {
      const expected = ticket.current
      if (!expected || shot.before.match) return
      session.pause('cup-result', true)
      let writing = false
      const save = async () => {
        if (writing) return
        writing = true
        try {
          const profile = await club.update((career) =>
            record(
              career,
              expected,
              {
                id: shot.id,
                station: shot.before.layout,
                hit: outcome.complete,
                note: outcome.text.replace(/^Drill complete\. /, ''),
              },
              shot.createdAt,
            ),
          )
          if (!alive.current || ticket.current !== expected) return
          setResult(profile.runs[expected.slot]!)
          setProblem('')
          retry.current = null
          session.uiSound()
        } catch (error) {
          if (alive.current && ticket.current === expected)
            setProblem(error instanceof Error ? error.message : 'Could not save the cup result.')
        } finally {
          writing = false
        }
      }
      retry.current = () => void save()
      void save()
    }
    return () => {
      alive.current = false
      session.onPracticeSettlement = undefined
    }
  }, [session])
  return {
    page,
    cup,
    setCup,
    active,
    result,
    problem,
    retry: () => retry.current?.(),
    open,
    close,
    play,
    leave,
  }
}
