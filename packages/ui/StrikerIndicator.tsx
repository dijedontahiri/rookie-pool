import {useLayoutEffect,useRef} from 'react'
import {createPortal} from 'react-dom'
import {TABLES,type Ball,type Sport} from '../domain'
import type {TableView} from '../renderer/src'
import {useHudLayout} from './hud-layout'
import {useMinimalTable} from './use-table-input'

export type StrikerAnchor={view:TableView;white:Pick<Ball,'x'|'y'>}
export function StrikerIndicator({view,white,sport,name,on}:{sport:Sport;name:string;on:string}&StrikerAnchor){
  const [layout]=useHudLayout(),[compact]=useMinimalTable()
  const ref=useRef<HTMLDivElement>(null)
  const show=layout!=='score'&&compact
  useLayoutEffect(()=>{
    const el=ref.current
    if(!show||!el)return
    const r=TABLES[sport].radius
    let half=el.offsetWidth*.5+5
    const resize=new ResizeObserver(()=>{if(!el.hidden)half=el.offsetWidth*.5+5})
    resize.observe(el)
    const unsubscribe=view.onProjection(()=>{
      const p=view.project(white.x,white.y,r)
      const across=view.project(white.x+r,white.y,r),along=view.project(white.x,white.y+r,r)
      const radius=Math.max(Math.hypot(across.x-p.x,across.y-p.y),Math.hypot(along.x-p.x,along.y-p.y))
      const top=p.y-radius-10
      el.hidden=p.depth<=0||p.depth>=1||top<35||top>innerHeight||p.x<0||p.x>innerWidth
      if(el.hidden)return
      el.style.left=Math.min(innerWidth-half,Math.max(half,p.x))+'px'
      el.style.top=top+'px'
    })
    return ()=>{unsubscribe();resize.disconnect()}
  },[view,white.x,white.y,sport,show,layout,name,on])
  const host=show?document.querySelector('main.game'):null
  return host?createPortal(<div ref={ref} className="striker-marker" data-pointer-only={layout==='broadcast'||undefined} aria-hidden="true">
    {layout==='instruments'&&<>{name!=='You'&&<b dir="auto">{name}</b>}<span>{on}</span></>}
  </div>,host):null
}
