export const defaultMix = {table:1,ui:.8,room:.65,lobby:true,subtitles:false}
export type Mix = typeof defaultMix
export type MixBus = 'table'|'ui'|'room'
const key='rookie-room-mix-v1'
let mix={...defaultMix}
function load(){
  try {
    const v=JSON.parse(localStorage.getItem(key)??'{}') as Partial<Mix>
    const get=(bus:MixBus)=>typeof v[bus]==='number'&&Number.isFinite(v[bus])?Math.min(1,Math.max(0,v[bus]!)):defaultMix[bus]
    mix={table:get('table'),ui:get('ui'),room:get('room'),lobby:v.lobby!==false,subtitles:v.subtitles===true}
  }catch{}
}
load()
const watchers=new Set<()=>void>()
export const readMix=()=>mix
export function subscribeMix(fn:()=>void){watchers.add(fn);return ()=>{watchers.delete(fn)}}
export function changeMix(value:Partial<Mix>){
  mix={...mix,...value}
  try{localStorage.setItem(key,JSON.stringify(mix))}catch{}
  for(const fn of watchers)fn()
}

let caption='',nextCaption=0
const readers=new Set<()=>void>()
export const readCaption=()=>caption
export function subscribeCaption(fn:()=>void){readers.add(fn);return ()=>{readers.delete(fn)}}
function publish(text:string){caption=text;for(const fn of readers)fn()}
export function cueCaption(text:string,delay:number,duration:number){
  if(!mix.subtitles)return ()=>{}
  const ticket=++nextCaption
  const shown=setTimeout(()=>{if(ticket===nextCaption&&mix.subtitles)publish(text)},delay)
  const end=setTimeout(()=>{if(ticket===nextCaption)publish('')},delay+duration)
  return ()=>{
    clearTimeout(shown);clearTimeout(end)
    if(ticket===nextCaption){nextCaption++;publish('')}
  }
}
subscribeMix(()=>{if(!mix.subtitles&&caption){nextCaption++;publish('')}})
