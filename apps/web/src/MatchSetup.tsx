import {useEffect,useRef,useState} from 'react'
import {ArrowLeft,ArrowRight,ChevronDown,MapPin} from 'lucide-react'
import {createLayout,type Ball,type Sport} from '../../../packages/domain'
import {lengthTitle,rulesTitle,tableTitle,type MatchSetup as Setup} from '../../../packages/domain/match-setup'
import {venues,venueIds,type VenueId} from '../../../packages/domain/club-room'
import {clothFinishes,tableDress,tableFinishes} from '../../../packages/domain/table-finish'
import {cueAppearance} from '../../../packages/club/appearance'
import {finishes} from '../../../packages/club/catalog'
import {menuArrows} from '../../../packages/ui/menu-keys'
import type {TableView} from '../../../packages/renderer/src'

function Options<T extends string|number>({name,value,choices,change,id}:{name:string;value:T;choices:readonly (readonly [T,string])[];change:(v:T)=>void;id:string}){
  return <fieldset className="setup-options"><legend>{name}</legend><div>{choices.map(([v,label])=>
    <button type="button" key={v} aria-pressed={v===value} data-cue-command={id+'-'+v} data-cue-label={label}
      onClick={()=>change(v)}>{label}</button>)}</div></fieldset>
}
export function MatchSetup({value,view,original,close,play,online,lesson}:{value:Setup;view:TableView;original:{sport:Sport;venue:VenueId;balls:Ball[]};close:()=>void;play:(setup:Setup)=>void;online:(settings:Setup)=>void;lesson?:(selection:Setup)=>void}){
  const [s,set]=useState(value),[presented,setPresented]=useState(''),[problem,setProblem]=useState(false),[attempt,retry]=useState(0)
  const [details,setDetails]=useState(false)
  const modal=useRef<HTMLDialogElement>(null),submitted=useRef(false),failedScene=useRef('')
  const baseline=useRef({...original,dress:tableDress(),cue:cueAppearance.currentOverride()})
  const update=(patch:Partial<Setup>)=>set(prev=>({...prev,...patch}))
  const sceneKey=s.sport+'/'+s.venue
  useEffect(()=>{
    const dialog=modal.current!;dialog.showModal()
    return ()=>{
      dialog.close()
      if(!submitted.current&&!view.isDisposed()){
        const saved=baseline.current
        view.setSport(saved.sport,saved.venue);view.setBalls(saved.balls);view.dressTable(saved.dress)
        cueAppearance.override(saved.cue)
      }
    }
  },[view])
  useEffect(()=>{
    let current=true
    setPresented('');setProblem(false)
    view.setSport(s.sport,s.venue);view.setBalls(createLayout(s.sport,'rack'));view.showStage('setup',false)
    const again=failedScene.current===sceneKey
    failedScene.current=''
    const ready=again?view.retryPresentation():view.whenPresented()
    void ready.then(()=>{if(current)setPresented(sceneKey)}).catch(()=>{if(current)setProblem(true)})
    return ()=>{current=false}
  },[view,sceneKey,attempt])
  useEffect(()=>{view.dressTable(s.dress);cueAppearance.override(s.cue)},[view,sceneKey,s.dress,s.cue,presented])
  const ready=presented===sceneKey&&!problem
  return <dialog ref={modal} className="match-setup27" aria-label="Match setup" data-phone-menu onKeyDown={e=>menuArrows(e.nativeEvent,e.currentTarget)} onCancel={e=>{e.preventDefault();close()}}>
    <div className="setup-pane" data-match-tiles>
      <header><button type="button" className="round-back" aria-label="Back to lobby" data-cue-command="back-to-lobby" onClick={close}><ArrowLeft/></button><h1>Match setup</h1></header>
      <div className="setup-scroll">
        <Options name="Discipline" id="sport" value={s.sport} choices={ [['pool','8-ball'],['snooker','Snooker']] } change={sport=>update({sport})}/>
        <Options name="Opponent" id="opponent" value={s.opponent} choices={ [['computer','Computer'],['local','Local 1v1'],['doubles','Local 2v2']] } change={opponent=>update({opponent})}/>
        {s.opponent==='computer'&&<Options name="Difficulty" id="level" value={s.difficulty} choices={ [['club','Club'],['league','League'],['expert','Expert']] } change={difficulty=>update({difficulty})}/>}
        <Options name="Match length" id="length" value={s.targetWins} choices={ [[1,lengthTitle(s.sport,1)],[2,'First to 2'],[3,'First to 3']] } change={targetWins=>update({targetWins})}/>
        <Options name="Venue" id="venue" value={s.venue} choices={venueIds.map(id=>[id,venues[id].name] as const)} change={venue=>update({venue})}/>
        {lesson&&<button className="setup-lesson" type="button" data-cue-command="setup-lesson" onClick={()=>{
          if(submitted.current)return
          submitted.current=true
          lesson(s)
        }}>First time? Learn the controls <ArrowRight/></button>}
        <button type="button" aria-expanded={details} className="setup-more" data-cue-command="setup-options" onClick={()=>setDetails(!details)}>Rules &amp; equipment <ChevronDown/></button>
        {details&&<div className="setup-detail">
          {s.sport==='pool'?<Options name="Rules" id="rules" value={s.rules} choices={ [['club','Call the eight'],['tournament','Tournament calls']] } change={rules=>update({rules})}/>:<p>Fifteen reds. Objective fouls with manual nomination and free-ball decisions.</p>}
          <Options name="Aim guide" id="guide" value={s.guide?'on':'off'} choices={ [['on','On'],['off','Off']] } change={v=>update({guide:v==='on'})}/>
          <Options name="Cloth" id="cloth" value={s.dress.cloth} choices={Object.entries(clothFinishes) as [keyof typeof clothFinishes,string][]} change={cloth=>update({dress:{...s.dress,cloth}})}/>
          <Options name="Rail finish" id="wood" value={s.dress.timber} choices={Object.entries(tableFinishes) as [keyof typeof tableFinishes,string][]} change={timber=>update({dress:{...s.dress,timber}})}/>
          <Options name="Cue" id="cue" value={s.cue} choices={finishes.map(f=>[f.id,f.name] as const)} change={cue=>update({cue})}/>
        </div>}
      </div>
      <footer><button className="start-match" data-cue-command="start-match" disabled={!ready} onClick={()=>{if(submitted.current||!ready)return;submitted.current=true;play(s)}}>Start match <ArrowRight/></button>
      {import.meta.env.MODE !== 'demo' && <button className="setup-online" data-cue-command="online-setup" onClick={()=>online(s)}>Play online</button>}</footer>
    </div>
    <div className="setup-venue"><span><MapPin/>{venues[s.venue].name}</span><h2>{tableTitle(s.sport)}</h2>
      <p>{rulesTitle(s)} <i>·</i> {lengthTitle(s.sport,s.targetWins)}</p>
      {!ready&&<p role="status">{problem?'The preview could not open.':'Preparing table…'} {problem&&<button onClick={()=>{failedScene.current=sceneKey;retry(n=>n+1)}}>Retry</button>}</p>}
    </div>
  </dialog>
}
