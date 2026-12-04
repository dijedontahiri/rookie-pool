import {useEffect,useRef,useState} from 'react'
import {ArrowLeft,Play,Radio,SkipForward} from 'lucide-react'
import {Wordmark} from './controls'
import {TVEntry} from './PhoneCue'
import './broadcast-playback.css'

const clock=(seconds:number)=>{
  const t=Math.max(0,Math.floor(seconds))
  return Math.floor(t/60)+':'+String(t%60).padStart(2,'0')
}

export function BroadcastOpening({opensAt,now,delay,connected,error,leave}:{
  opensAt?:number|null;now:()=>number;delay?:number;connected:boolean;error:string;leave:()=>void
}){
  const heading=useRef<HTMLHeadingElement>(null)
  const remaining=()=>Math.max(0,Math.ceil(((opensAt??0)-now())/1000))
  const [seconds,setSeconds]=useState(remaining)
  useEffect(()=>{heading.current?.focus({preventScroll:true})},[])
  useEffect(()=>{
    let timer:ReturnType<typeof setTimeout>
    const tick=()=>{
      clearTimeout(timer)
      const left=remaining()
      setSeconds(left)
      if(left&&!document.hidden)timer=setTimeout(tick,Math.max(50,((opensAt??0)-now())%1000+15))
    }
    tick();document.addEventListener('visibilitychange',tick)
    return ()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',tick)}
  },[opensAt,now])
  return <main className="private-scene broadcast-opening">
    <section className="private-panel" aria-label="Spectator entrance">
      <div className="private-kicker"><Wordmark/><span>Match broadcast</span></div>
      <h1 ref={heading} tabIndex={-1}>{connected&&delay?'On air shortly':'Joining the broadcast'}</h1>
      {error?<p role="alert">{error}</p>:<div className="broadcast-cue">
        <Radio size={18} aria-hidden="true"/>
        <span role="status">{connected&&delay?'Broadcast delay · '+delay+' seconds':connected?'Opening the table':'Connecting to the table'}</span>
        {!!opensAt&&<time role="timer" aria-label="Time until broadcast" aria-live="off">{clock(seconds)}</time>}
      </div>}
      <div className="broadcast-opening-actions"><TVEntry/><button className="room-back" onClick={leave}><ArrowLeft/>Back to clubhouse</button></div>
    </section>
  </main>
}

export function BroadcastTimeline({from,at,edge,seek,follow,play,loading}:{from:number;at:number;edge:number;seek:(at:number)=>void;follow:()=>void;play?:()=>void;loading:boolean}){
  const [position,setPosition]=useState(at)
  const timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined)
  const draft=useRef<number|null>(null)
  useEffect(()=>{if(draft.current===null)setPosition(at)},[at])
  useEffect(()=>()=>clearTimeout(timer.current),[])
  const commit=()=>{
    clearTimeout(timer.current)
    const target=draft.current
    if(target!==null){draft.current=null;seek(target)}
  }
  return <div className="replay-bar broadcast-timeline" role="group" aria-label="Paused broadcast">
    <span>Paused</span>
    {loading&&<small role="status">Loading replay…</small>}
    <time aria-hidden="true">{clock((position-from)/1000)}</time>
    <input type="range" aria-label="Broadcast timeline" min={0} max={Math.max(.1,(edge-from)/1000)}
      step={.1} value={Math.max(0,(position-from)/1000)} aria-valuetext={clock((position-from)/1000)+' from start'}
      onChange={e=>{
        const target=from+Math.round(Number(e.currentTarget.value)*1000)
        setPosition(target);draft.current=target
        clearTimeout(timer.current);timer.current=setTimeout(commit,320)
      }} onPointerUp={commit} onKeyUp={commit} onBlur={commit}/>
    {play&&<button onClick={play} aria-label="Play from here" title="Play from here"><Play aria-hidden="true"/></button>}
    <button onClick={follow}><SkipForward aria-hidden="true"/>Return to broadcast</button>
  </div>
}
