let equipped='house',override:string|null=null
const listeners=new Set<(id:string)=>void>()
const current=()=>override??equipped
function change(update:()=>void){
  const before=current();update()
  if(current()!==before)for(const notify of listeners)notify(current())
}
export const cueAppearance={
  get:current,
  set(id:string){change(()=>{equipped=id})},
  override(id:string|null){change(()=>{override=id})},
  currentOverride:()=>override,
  subscribe(notify:(id:string)=>void){listeners.add(notify);return ()=>{listeners.delete(notify)}},
}
