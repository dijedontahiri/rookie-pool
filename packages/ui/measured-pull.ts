import { backswing, engageMs, pullPower, type MeasuredStroke } from '../practice/measured-stroke'
import type { TableView } from '../renderer/src'

/** Only an explicit release can deliver. Drawing changes the rendered cue and its instrument. */
export function startMeasuredPull(view:TableView,control:HTMLElement,preset:number,valid:()=>boolean) {
  const since=performance.now(),meter=control.closest('main')?.querySelector<HTMLElement>('.draw-meter')
  let last=-1,frame=0,done=false
  meter?.style.setProperty('--preset',preset+'%')
  const timer=setTimeout(()=>show(performance.now()),engageMs)
  function cancel(){
    if(done)return
    done=true;clearTimeout(timer);cancelAnimationFrame(frame)
    if(meter)meter.hidden=true
    if(last>=0)view.cueDraw(null,true)
  }
  function show(now:number){
    if(done||!valid()||document.hidden){cancel();return}
    const power=pullPower(now-since)
    if(last!==power){
      last=power;view.cueDraw(backswing(power))
      if(meter){
        meter.style.setProperty('--draw',power+'%')
        meter.setAttribute('aria-valuenow',String(power));meter.hidden=false
      }
    }
    if(power<100)frame=requestAnimationFrame(show)
  }
  return {cancel,finish():{stroke?:MeasuredStroke}|null{
    const accept=!done&&valid()&&!document.hidden,elapsed=performance.now()-since
    cancel()
    if(!accept)return null
    const power=pullPower(elapsed)
    return elapsed>=engageMs?{stroke:{power,gap:backswing(power)}}:{}
  }}
}
