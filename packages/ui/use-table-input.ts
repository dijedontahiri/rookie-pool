import {useEffect,useState,useSyncExternalStore,type SetStateAction} from 'react'

/** Keyboard aiming hides secondary menu tools. The first pointer movement restores them. */
export function useTableInput() {
  const [keyboard,setKeyboard]=useState(()=>matchMedia('(pointer:fine)').matches)
  useEffect(()=>{
    if(!keyboard){
      const navigate=(e:KeyboardEvent)=>{
        if(!e.isComposing&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&['Tab','Enter','Escape','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key))setKeyboard(true)
      }
      window.addEventListener('keydown',navigate,true)
      return ()=>window.removeEventListener('keydown',navigate,true)
    }
    const pointer=()=>setKeyboard(false)
    window.addEventListener('pointermove',pointer,{capture:true,passive:true})
    window.addEventListener('pointerdown',pointer,{capture:true,passive:true})
    return ()=>{
      window.removeEventListener('pointermove',pointer,true)
      window.removeEventListener('pointerdown',pointer,true)
    }
  },[keyboard])
  return [keyboard,setKeyboard] as const
}

const detailsKey='rookie-table-details'
let memoryMinimal=true
let canPersist=true
function readMinimal() {
  if(!canPersist)return memoryMinimal
  try { return localStorage.getItem(detailsKey)!=='shown' }
  catch { return memoryMinimal }
}
function setMinimal(action:SetStateAction<boolean>) {
  const current=readMinimal()
  const next=typeof action==='function'?action(current):action
  if(next===current)return
  memoryMinimal=next
  try { localStorage.setItem(detailsKey,next?'hidden':'shown') } catch { canPersist=false }
  window.dispatchEvent(new Event(detailsKey))
}
function subscribeDetails(notify:()=>void) {
  const storage=(event:StorageEvent)=>{if(event.key===detailsKey||event.key===null)notify()}
  window.addEventListener(detailsKey,notify)
  window.addEventListener('storage',storage)
  return ()=>{
    window.removeEventListener(detailsKey,notify)
    window.removeEventListener('storage',storage)
  }
}
export function useMinimalTable() {
  return [useSyncExternalStore(subscribeDetails,readMinimal),setMinimal] as const
}
