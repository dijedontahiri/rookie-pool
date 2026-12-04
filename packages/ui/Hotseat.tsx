import { useEffect, useRef, useSyncExternalStore } from 'react'
import { CircleDot } from 'lucide-react'
import type { PracticeSession } from '../practice/session'
import {localScorePlayers} from '../club/career'
import { club } from '../club/store'
import { displayedWins } from '../domain/match-broadcast'
import { FrameResult, RulingPanel } from './MatchInterval'
import { canClaimFrame } from '../rules/snooker-frame'
import { ShotCalls } from './ShotCalls'
import './hotseat.css'
import { Scoreboard } from './TableHUD'
import {seatName} from './match-identity'
import {WatchAngle} from './WatchAngle'

export function Hotseat({session,exit,next,setup,series}:{session:PracticeSession;exit:()=>void;next?:()=>void;setup?:()=>void;series?:number}) {
  const s = useSyncExternalStore(session.subscribe, session.get),
    m = s.match,
    d = session.declaration
  const {player}=useSyncExternalStore(club.subscribe,club.get)
  const incoming=useRef<HTMLButtonElement>(null)
  useEffect(()=>{
    if(s.handover&&!s.paused&&s.phase==='ready')incoming.current?.focus({preventScroll:true})
  },[s.handover,s.paused,s.phase,m?.active])
  if (!m) return null
  const disabled = s.phase !== 'ready' || s.paused
  const players = localScorePlayers(player,s.computer)
  const white=!disabled&&session.balls.find(b=>b.id===0&&!b.pocketed)
  const wins=displayedWins(m,s.broadcast)
  const seriesOver=!!(series&&m.winner&&wins&&wins[m.winner]>=series)
  const pool = m.sport === 'pool'
  const pos =
    m.inHand === 'D'
      ? 'Inside the D'
      : m.inHand === 'kitchen'
        ? 'Behind the head string'
        : 'Anywhere clear'
  return (
    <>
      {session.computerTurn&&!s.paused&&s.phase!=='replay'&&<WatchAngle seated={s.camera==='seated'} change={()=>session.camera(s.camera==='seated'?'broadcast':'seated')}/>}
      <section className="hotseat" aria-label="Local match score and declarations">
      <Scoreboard
        sport={m.sport}
        match={m} broadcast={s.broadcast} seriesTarget={series}
        declaration={d}
        placing={s.placing!==null}
        players={players}
        indicator={white&&session.view?{view:session.view,white}:undefined}
        activity={s.phase==='playing'?'Shot in play':s.handover?'Hand over the controls':s.computerStage==='assessing'?'Reading the table':s.computerStage==='addressing'?'Preparing the stroke':undefined}
        scope={s.computer?'vs Computer':m.doubles ? 'Doubles' : 'Singles'}
      />
      {m.winner && s.phase === 'ready' ? <FrameResult match={m} players={players} broadcast={s.broadcast}
        next={next??(()=>session.rematch())} nextLabel={seriesOver?'Rematch':undefined} setup={setup} exitLabel={setup?'Lobby':undefined} seriesOver={seriesOver} disabled={disabled} replay={s.replay ? ()=>session.replay() : undefined} exit={exit}/>
        : s.handover ? <div className="match-options referee-decision">
          <section className="referee-card handover-card" aria-label="Player handover">
            <div className="decision-owner" role="status">{seatName(m,m.active,players)} to play</div>
            <div className="ruling-actions"><button ref={incoming} data-cue-command="take-turn" disabled={disabled} onClick={()=>{session.acceptHandover();session.view?.focusTable()}}>Take the table</button></div>
          </section>
        </div> : m.pending.length > 0 && s.phase === 'ready' ? <div className="match-options referee-decision">
          <RulingPanel match={m} players={players} disabled={disabled} choose={session.computerTurn ? undefined : c=>session.decide(c)}/>
        </div> : !session.computerTurn && <div className={'match-options'+(session.shotIssue==='EIGHT_POCKET_REQUIRED'||canClaimFrame(m)?' referee-decision':'')}>
            {!disabled && canClaimFrame(m) && <button data-cue-command="claim-frame" onClick={()=>session.claimFrame()}>Claim frame</button>}
            {m.inHand && s.placing === null && (
              <button data-cue-command="place" aria-label="Place white" title={pos} disabled={disabled} onClick={() => session.place(0)}>
                <CircleDot size={15}/><span>Place white</span><small>{pos}</small>
              </button>
            )}
            {!disabled && s.placing === null && session.view && <ShotCalls key={m.frame + '/' + m.revision}
              match={m} declaration={d} balls={session.balls} view={session.view} onDeclare={v => session.declare(v)} />}
        <span className="match-policy">
          {pool ? 'Grounded club 8-ball' : 'Objective fouls · no automatic miss calls'}
        </span>
      </div>}
    </section></>
  )
}
export default Hotseat
