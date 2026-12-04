import { TABLES, type ShotTrace, type Sport } from '../domain/index.ts'
import { roomBounds, type VenueId } from '../domain/club-room.ts'
import type { SoundEvent } from './index.ts'

export interface Microphone {venue?:VenueId;x:number;y:number;height:number;rightX:number;rightY:number;screenPan:number}
export type ListenFrom = (x:number,y:number)=>Microphone
interface Source {x:number;y:number}

export function tableSounds(trace:ShotTrace):SoundEvent[] {
  const table=TABLES[trace.sport]
  const sounds:SoundEvent[]=[]
  for(let id=0;id<trace.events.length;id++){
    const e=trace.events[id]
    if(e.type==='settled')continue
    if(e.type==='ball'&&trace.sport==='pool'&&e.speed>.6){
      // A compressed rack releases several adjacent contacts at the same instant.
      // Render that impact once and keep later, individually audible collisions.
      let end=id+1,energy=e.speed*e.speed
      while(end<trace.events.length){
        const next=trace.events[end]
        if(next.type!=='ball'||next.time-e.time>.006||Math.hypot(next.x-e.x,next.y-e.y)>.34)break
        energy+=next.speed*next.speed;end++
      }
      if(end-id>=4){
        sounds.push({id,kind:'rack',x:e.x,y:e.y,sport:trace.sport,timeMs:e.time*1000,strength:Math.min(1,Math.sqrt(energy)/5)})
        id=end-1;continue
      }
    }
    const jaw=e.type==='cushion' && e.other!==undefined && table.cushions[e.other]?.kind==='jaw'
    sounds.push({id,kind:jaw?'jaw':e.type,timeMs:e.time*1000,strength:Math.min(1,Math.max(.012,e.speed/3)),
      x:e.x,y:e.y,sport:trace.sport,...(e.type==='cue'?{tipOffset:Math.hypot(trace.shot.tipSide,trace.shot.tipTop)}:{})})
  }
  return sounds
}

/** First-order image sources in the four vertical walls. Keep the strongest arrival in each stereo half. */
export function roomPath(sport:Sport,source:Source,mic:Microphone) {
  const t=TABLES[sport],room=roomBounds(t.width/2,t.length/2,mic.venue)
  const dx=source.x-mic.x,dy=source.y-mic.y,dz=t.radius-mic.height
  const direct=Math.hypot(dx,dy,dz)
  const walls=[
    {x:-2*room.width-source.x,y:source.y,returnGain:.19},
    {x:2*room.width-source.x,y:source.y,returnGain:.15},
    {x:source.x,y:-2*room.length-source.y,returnGain:.17},
    {x:source.x,y:2*room.length-source.y,returnGain:.17},
  ]
  type Arrival={delay:number;gain:number;pan:number}
  const ears:[Arrival|null,Arrival|null]=[null,null]
  for(const wall of walls){
    const x=wall.x-mic.x,y=wall.y-mic.y,distance=Math.hypot(x,y,dz)
    const pan=Math.max(-1,Math.min(1,(x*mic.rightX+y*mic.rightY)/distance))
    const ear=pan<0?0:1,gain=wall.returnGain*(mic.venue==='arena'?.61:mic.venue==='foundry'?1.28:1)*Math.max(.55,direct)/distance
    if(!ears[ear]||gain>ears[ear]!.gain)ears[ear]={pan,delay:Math.max(0,(distance-direct)/343),gain}
  }
  // Upholstered banks absorb the top of a click; exposed brick returns a brighter reflection.
  const bandwidth=mic.venue==='arena'?2300:mic.venue==='foundry'?5600:3300
  return {bandwidth,pan:Math.max(-1,Math.min(1,mic.screenPan)),level:1/(1+.063*Math.max(0,direct-.60)),
    reflections:ears.filter((ear):ear is Arrival=>ear!==null)}
}

type Reflection=ReturnType<typeof roomPath>['reflections'][number]
/** All reflections share the original source. Disconnect the finite delay lines after their tails. */
export function wetVoice(ctx:AudioContext,source:GainNode,returnBus:AudioNode,reflections:Reflection[]) {
  const taps=reflections.map(({delay,gain,pan})=>{
    const delayLine=ctx.createDelay(.12),attenuation=ctx.createGain(),stereo=ctx.createStereoPanner()
    delayLine.delayTime.value=delay;attenuation.gain.value=gain;stereo.pan.value=pan*.76
    source.connect(delayLine);delayLine.connect(attenuation);attenuation.connect(stereo);stereo.connect(returnBus)
    return {delayLine,attenuation,stereo}
  })
  return {tailMs:Math.ceil(1000*Math.max(0,...reflections.map(r=>r.delay)))+8,
    disconnect(){for(const {delayLine,attenuation,stereo} of taps){delayLine.disconnect();attenuation.disconnect();stereo.disconnect()}}}
}
