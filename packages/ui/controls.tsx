import { useLayoutEffect, useRef, type ReactNode } from 'react'
import {menuArrows} from './menu-keys'
import { X } from 'lucide-react'
import type { Draft } from '../practice/session'

export function ClubMark(){return <span className="clubmark" aria-hidden="true"/>}
export function Wordmark(){return <img className="rookie-wordmark" src="/rookie27.svg" alt="ROOKIE27" draggable={false}/>}
export function Key({children}:{children:ReactNode}){return <kbd>{children}</kbd>}
export function Dialog({name,onClose,children,wide=false,phoneMenu=false}:{name:string;onClose:()=>void;children:ReactNode;wide?:boolean;phoneMenu?:boolean}){
  const ref=useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  useLayoutEffect(() => {
    // Switching panels can remove the focused menu row while the same native dialog stays open.
    const dialog = ref.current!
    if (!dialog.contains(document.activeElement))
      dialog.querySelector<HTMLElement>('button:enabled, input:enabled, select:enabled, a[href]')?.focus()
  }, [name])
  return <dialog ref={ref} aria-label={name} data-phone-menu={phoneMenu?'true':undefined} onKeyDown={e=>menuArrows(e.nativeEvent,ref.current)} className={'dialog'+(wide?' dialog-wide':'')} onCancel={e=>{e.preventDefault();onClose()}} onClick={e=>{if(e.target===ref.current)onClose()}}>
    <div className="dialog-inner"><header><div><h2>{name}</h2></div><button className="iconbtn" aria-label="Close dialog" onClick={onClose}><X/></button></header>{children}</div>
  </dialog>
}
export function Spin({draft,onChange,disabled}:{draft:Draft;onChange:(x:number,y:number)=>void;disabled:boolean}){
  const ref=useRef<HTMLButtonElement>(null)
  const set=(x:number,y:number)=>{const r=ref.current!.getBoundingClientRect();onChange((x-r.left-r.width/2)/(r.width*.43),(r.top+r.height/2-y)/(r.height*.43))}
  return <button ref={ref} className="spinball" aria-description={'Tip offset, horizontal '+Math.round(draft.side*100)+' percent, vertical '+Math.round(draft.top*100)+' percent.'} aria-label="Cue ball spin. Use arrow keys to adjust contact or double-click to center." disabled={disabled}
    onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);set(e.clientX,e.clientY)}}
    onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))set(e.clientX,e.clientY)}} onDoubleClick={()=>onChange(0,0)}
    onKeyDown={e=>{const d:Record<string,[number,number]>={ArrowLeft:[-.08,0],ArrowRight:[.08,0],ArrowUp:[0,.08],ArrowDown:[0,-.08]};if(d[e.key]){e.preventDefault();e.stopPropagation();onChange(draft.side+d[e.key][0],draft.top+d[e.key][1])}if(e.key==='Home')onChange(0,0)}}>
    <span className="spin-cross"/><span className="spindot" style={{left:(50+43*draft.side)+'%',top:(50-43*draft.top)+'%'}}/>
  </button>
}
export function MiniTable({variant=0}:{variant?:number}){
  return <div aria-hidden="true" className={'mini-table m'+variant}><i/><i/><i/><i/><i/><i/><span className="mini-aim"/><b className="mini-white"/><b className="mini-object"/>{variant>1&&<b className="mini-extra"/>}</div>
}
