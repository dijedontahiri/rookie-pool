import { useEffect, useRef } from 'react'
import type { TableView } from '../renderer/src'
import { TABLES, type Ball, type Sport } from '../domain'
import type { Region } from '../rules/model'

type Point={x:number;y:number}
export function usePlacement(view:TableView|null,sport:Sport,region:Region|null,ball:Ball|undefined,
  valid:(x:number,y:number)=>boolean,commit:(x:number,y:number)=>void) {
  const point=useRef<Point|null>(null)
  const prompt=useRef<HTMLDivElement|null>(null)
  const actions=useRef({valid,commit});actions.current={valid,commit}
  const start=useRef(ball);start.current=ball
  function startingPoint(){
    const t=TABLES[sport],cue=start.current
    if(cue&&!cue.pocketed&&actions.current.valid(cue.x,cue.y))return {x:cue.x,y:cue.y}
    return {x:0,y:region==='D'?-t.length/2+.59:region==='kitchen'?-t.length*.34:0}
  }
  useEffect(()=>{
    if(!view||!region)return
    view.setTargeting(true);view.setPlacement(region);view.focusTable()
    preview(startingPoint())
    return ()=>{point.current=null;view.setPlacement(null);view.setTargeting(false)}
  },[view,sport,region,ball?.id])
  function preview(p:Point|null){
    if(!view||!region)return
    point.current=p
    const clear=!!p&&actions.current.valid(p.x,p.y)
    const fit=!p?'off':clear?'clear':'blocked'
    if(prompt.current&&prompt.current.dataset.fit!==fit)prompt.current.dataset.fit=fit
    view.previewPlacement(p,clear)
  }
  function move(key:string,step:number,repeat=false){
    if(!view||!region||view.cameraMoving())return
    const shown=point.current
    if(key==='Enter'){
      if(!repeat&&shown&&actions.current.valid(shown.x,shown.y))actions.current.commit(shown.x,shown.y)
      return
    }
    const t=TABLES[sport],p=shown??startingPoint()
    // Unproject a small screen displacement so left stays screen-left in portrait and landscape.
    const here=view.project(p.x,p.y,t.radius)
    const next=view.pick(here.x+(key==='ArrowLeft'?-step:key==='ArrowRight'?step:0),here.y+(key==='ArrowUp'?-step:key==='ArrowDown'?step:0))
    if(next)preview({x:Math.max(-t.width/2,Math.min(t.width/2,next.x)),y:Math.max(-t.length/2,Math.min(t.length/2,next.y))})
  }
  return {
    prompt,
    phoneChoices:()=>region ? [
      ...(['Left','Up','Down','Right'] as const).map(direction=>({id:'place-'+direction.toLowerCase(),label:direction,run:()=>move('Arrow'+direction,20)})),
      ...(prompt.current?.dataset.fit==='clear'?[{id:'place-confirm',label:'Place here',run:()=>move('Enter',0)}]:[]),
    ] : [],
    hover(x:number,y:number){
      if(!view||!region||view.cameraMoving())return
      const p=view.pick(x,y)
      const t=TABLES[sport]
      preview(p&&Math.abs(p.x)<=t.width/2+.04&&Math.abs(p.y)<=t.length/2+.04?p:null)
    },
    leave(){if(region)preview(null)},
    key(e:KeyboardEvent){
      if(!view||!region||view.cameraMoving()||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Enter'].includes(e.key))return false
      e.preventDefault()
      move(e.key,e.shiftKey?1:6,e.repeat)
      return true
    },
  }
}
