import './entry.css'
import {enterAudio} from '../../../packages/audio/entry'

const arrival=document.querySelector<HTMLElement>('#arrival')!
const game=document.querySelector<HTMLElement>('#root')!
const enter=document.querySelector<HTMLButtonElement>('#enter-rookie')!
const skip=document.querySelector<HTMLButtonElement>('#skip-rookie')!
const retry=document.querySelector<HTMLButtonElement>('#retry-rookie')!
const status=document.querySelector<HTMLElement>('#arrival-status')!
const loading=document.querySelector<HTMLElement>('.arrival-load')!
let started=false,committed=false,revealing=false
let timer=0,stopAudio=()=>{}
const destination=location.hash==='#equipment'?'Opening the cue shop…'
  :/^#(?:room|quick|table|friends|replay)=/.test(location.hash)?'Opening your table…':null
function finish(){
  if(revealing||!committed)return
  stopAudio();arrival.remove();game.inert=false;window.dispatchEvent(new Event('rookie27:front-ready'))
  const focus=game.querySelector<HTMLElement>('.title-actions button, .private-panel button')
  focus?.focus({preventScroll:true})
  try{localStorage.setItem('rookie27-introduced','yes')}catch{}
  performance.mark('rookie27:front-ready')
}
function stopReveal(){
  clearTimeout(timer);revealing=false;stopAudio()
  skip.hidden=true;arrival.dataset.state='loading';loading.hidden=false
  status.textContent=destination??'Opening the clubhouse…'
  finish()
}
async function begin(userGesture:boolean){
  if(started)return
  started=true;enter.hidden=true;performance.mark('rookie27:enter')
  loading.hidden=false;status.textContent=destination??'Opening the clubhouse…'
  let repeat=false
  try{repeat=localStorage.getItem('rookie27-introduced')==='yes'}catch{}
  revealing=userGesture&&!repeat&&!matchMedia('(prefers-reduced-motion: reduce)').matches
  if(userGesture){
    stopAudio=enterAudio(revealing)
    if(!window.__ROOKIE_NATIVE_OFFLINE__&&document.fullscreenEnabled&&!document.fullscreenElement&&navigator.userActivation?.isActive){
      void document.documentElement.requestFullscreen().catch(()=>{})
    }
  }
  if(revealing){
    arrival.dataset.state='reveal';skip.hidden=false;skip.focus();timer=window.setTimeout(stopReveal,2200)
  }else stopReveal()
  try{
    const {mountGame}=await import('./main')
    mountGame(()=>{committed=true;finish()})
  }catch{
    clearTimeout(timer);stopAudio();revealing=false;skip.hidden=true
    arrival.dataset.state='error';loading.hidden=false;status.textContent='The game files could not load.'
    retry.hidden=false;retry.focus()
  }
}
skip.addEventListener('click',stopReveal)
window.addEventListener('keydown',e=>{
  if(revealing&&(e.key==='Escape'||e.key==='Enter'||e.code==='Space')){
    e.preventDefault();e.stopImmediatePropagation();stopReveal()
  }else if(!started&&e.target===document.body&&(e.key==='Enter'||e.code==='Space')){
    e.preventDefault();void begin(true)
  }
},true)
enter.addEventListener('click',()=>void begin(true));retry.addEventListener('click',()=>location.reload())
document.addEventListener('visibilitychange',()=>{if(document.hidden&&revealing)stopReveal()})
window.addEventListener('pagehide',()=>{clearTimeout(timer);stopAudio()},{once:true})
enter.disabled=false
if(destination)void begin(false)
else enter.focus({preventScroll:true})
