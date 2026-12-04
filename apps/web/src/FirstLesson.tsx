import { Camera, ChevronRight, X } from 'lucide-react'
import { keyLabel, type Bindings } from '../../../packages/ui/cue-keys'
import type { Draft } from '../../../packages/practice/session'

export type LessonStep = 'stroke' | 'spin'
type Input = 'keyboard' | 'pointer' | 'phone'

function instruction(step: LessonStep, input: Input, keys: Bindings) {
  if (step === 'stroke') {
    if (input === 'keyboard') return `${keyLabel(keys.left)} ${keyLabel(keys.right)} aim. ${keyLabel(keys.stronger)} ${keyLabel(keys.softer)} set power. Press ${keyLabel(keys.shoot)} to shoot.`
    if (input === 'phone') return 'Aim from your phone. Set power, then take the shot with your controller.'
    return 'Drag the cloth to aim. Set the power slider, then shoot with the cue button.'
  }
  if (input === 'keyboard') return `Use ${[keys.follow,keys.leftSpin,keys.draw,keys.rightSpin].map(keyLabel).join(', ')} to move the tip. Try ${keyLabel(keys.camera)} for another view, then shoot.`
  if (input === 'phone') return 'Move the tip off-centre on your phone. Switch camera, then play the shot.'
  return 'Touch the white above centre for topspin or below for backspin. Try another camera, then shoot.'
}

export function FirstLesson({step,input,keys,shot,camera,fromSetup,changeView,advance,repeat,skip}:{
  step:LessonStep;input:Input;keys:Bindings;shot:Draft|null;camera:string;fromSetup:boolean
  changeView:()=>void;advance:()=>void;repeat:()=>void;skip:()=>void
}) {
  const spin=step==='spin'
  let title=spin?'Spin and sightline':'Your first pool stroke'
  let hint=instruction(step,input,keys)
  if(shot&&spin){
    const applied=Math.hypot(shot.side,shot.top)>.01
    title=applied?'Spin applied':'Centre-ball contact'
    hint=applied?'Your tip struck off-centre. Play that shot again or return to match setup.'
      :'You struck the centre of the white. Try again for spin, or return to match setup.'
  }else if(shot){
    title='Stroke complete'
    hint=`You played at ${shot.power}% power. Try spin on the next shot.`
  }
  return <aside className="first-lesson" aria-label="Playable introduction">
    <div><strong>{title}</strong><p>{hint}</p>
      {spin&&!shot&&<button className="lesson-tool" data-cue-command="lesson-camera" onClick={changeView} aria-label={'Change lesson camera, '+camera}><Camera aria-hidden="true"/>Camera · {camera}</button>}
      {shot&&<div className="lesson-actions">
        <button className="lesson-next" data-cue-command="lesson-next" onClick={advance}>{spin?'Match setup':'Try spin'} <ChevronRight/></button>
        {spin&&<button className="lesson-tool" data-cue-command="lesson-repeat" onClick={repeat}>Try again</button>}
      </div>}
    </div>
    <button className="lesson-close" data-cue-command="lesson-skip" aria-label={fromSetup?'Skip lesson and return to match setup':'Finish introduction'} onClick={skip}><X/></button>
  </aside>
}
