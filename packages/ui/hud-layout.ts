import {useSyncExternalStore} from 'react'

export const hudLayouts = { broadcast:'Score and indicator', score:'Score only', instruments:'Striker indicator' } as const
export type HudLayout = keyof typeof hudLayouts
const key='rookie-hud-layout'
let layout:HudLayout='score'
function read(){
  try {
    const saved=localStorage.getItem(key)
    layout=saved&&Object.hasOwn(hudLayouts,saved)?saved as HudLayout:'score'
  } catch {}
  document.documentElement.dataset.hudLayout=layout
}
read()
function subscribe(notify:()=>void){
  const fromStorage=(event:StorageEvent)=>{if(event.key===key||event.key===null){read();notify()}}
  window.addEventListener(key,notify);window.addEventListener('storage',fromStorage)
  return ()=>{window.removeEventListener(key,notify);window.removeEventListener('storage',fromStorage)}
}
export function useHudLayout(){
  return [useSyncExternalStore(subscribe,()=>layout), (next:HudLayout)=>{
    if(next===layout)return
    layout=next
    try{localStorage.setItem(key,next)}catch{}
    document.documentElement.dataset.hudLayout=next
    window.dispatchEvent(new Event(key))
  }] as const
}
