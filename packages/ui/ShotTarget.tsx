import {useEffect,useMemo,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {Crosshair} from 'lucide-react'
import type {Ball,Sport} from '../domain'
import {poolTargets,snookerTargets,type Declaration,type Match} from '../rules'
import type {TableView} from '../renderer/src'
import {ballTargets,TablePicker} from './TablePicker'

/** Choosing a sight line sets the bearing only. The real tip and the referee still
 * consume the player's subsequent fine aim, spin, declaration and power. */
export function ShotTarget({view,sport,balls,angle,match,declaration,shortcut,onAim}:{
  view:TableView;sport:Sport;balls:readonly Ball[];angle:number;match?:Match|null;
  declaration?:Declaration;shortcut:string;onAim:(angle:number)=>void
}){
  const [open,setOpen]=useState(false)
  const trigger=useRef<HTMLButtonElement>(null)
  const [selected,setSelected]=useState<number|null>(null)
  useEffect(()=>()=>view.setAimTarget(null),[view])
  const targets=useMemo(()=>{
    const active=balls.filter(b=>b.id>0&&!b.pocketed)
    let legal:number[]|null=null
    if(match){
      const d=declaration??{}
      legal=match.sport==='pool'?poolTargets(match,d.temporaryClaim):
        match.ballOn==='colour'&&!d.nomination?active.filter(b=>b.id>=16).map(b=>b.id):snookerTargets(match,d)
      if(match.freeBall&&d.freeBall)legal=[...legal,d.freeBall]
    }
    return ballTargets(sport,active.filter(b=>!legal||legal.includes(b.id)))
  },[balls,sport,match,declaration?.temporaryClaim,declaration?.nomination,declaration?.freeBall])
  const white=balls.find(b=>b.id===0&&!b.pocketed)
  if(!white||!targets.length)return null
  const bearing=(t:{x:number;y:number})=>Math.atan2(white.x-t.x,t.y-white.y)
  const rank=(t:{x:number;y:number})=>Math.abs(Math.atan2(Math.sin(bearing(t)-angle),Math.cos(bearing(t)-angle)))+
    .004*Math.hypot(t.x-white.x,t.y-white.y)
  const first=targets.find(t=>t.sight.ball===selected)??targets.reduce((a,b)=>rank(a)<=rank(b)?a:b)
  return <>
    <button ref={trigger} type="button" className="choose-line" data-cue-command="target" data-cue-label="Select target" aria-label="Select target ball"
      title={'Select target ball ('+shortcut+')'} aria-keyshortcuts={shortcut} onClick={()=>setOpen(true)}>
      <Crosshair aria-hidden="true"/><span>Target</span><kbd>{shortcut}</kbd>
    </button>
    {open&&createPortal(<TablePicker view={view} title="Select target ball" spatial initial={first.key} targets={targets}
      onClose={()=>setOpen(false)} onPick={target=>{
        const id=target.sight.ball!
        setSelected(id);view.setAimTarget(id);onAim(bearing(target));setOpen(false)
      }}/>,trigger.current?.closest('main.game')??document.body)}
  </>
}
