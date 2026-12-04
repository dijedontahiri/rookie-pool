import { TABLES, type ShotTrace } from '../../domain/index.ts'
import { trackPoint } from '../../physics/sample.ts'

export type LiveFraming = { x:number; y:number; push?:number }
const smooth=(x:number)=>{const t=Math.max(0,Math.min(1,x));return t*t*(3-2*t)}

/** A sideline operator pans slightly toward movement that has already happened. Fixed-time
 * sampling gives a reconnecting recipient exactly the same composition at the same offset. */
export function liveFraming(trace:ShotTrace) {
  const {width,length}=TABLES[trace.sport]
  const rate=12,points:LiveFraming[]=[{x:0,y:0}]
  const moving=trace.frames.filter(track=>track.data.length>9)
  const last=moving.map(track=>trackPoint(track,0))
  const contact=trace.events.find(e=>e.type==='ball'&&(e.ball===0||e.other===0))
  const receiver=contact && moving.find(track=>track.id===(contact.ball===0?contact.other:contact.ball))
  const gain=1-Math.exp(-1/(rate*.28))
  for(let n=1;n<=Math.ceil(trace.duration*rate);n++){
    const t=Math.min(trace.duration,n/rate)
    let x=0,y=0,weight=0,fastest=0
    for(const [i,track] of moving.entries()){
      const p=trackPoint(track,t),d=Math.min(.22,Math.hypot(p.x-last[i].x,p.y-last[i].y))
      // Pick up the object that receives the cue ball's impulse. The operator follows only
      // once it actually moves, and yields back to the whole table as the visit develops.
      const since=contact?t-contact.time:0
      const carry=track===receiver?1+.95*smooth(since/.23)*smooth((1.12-since)/.48):1
      const travel=d*carry
      x+=p.x*travel;y+=p.y*travel;weight+=travel;fastest=Math.max(fastest,travel);last[i]=p
    }
    const previous=points[n-1]
    const snooker=trace.sport==='snooker'
    // A single travelling ball can carry the broadcast lens. The pack opening keeps its wide shot.
    const isolation=weight>.001?smooth((fastest/weight-.55)/.43):0
    const reach=snooker?.18+.45*isolation:.13+.17*isolation
    // The pool lens keeps every jaw inside the live frame, including in a narrow viewport.
    const limit=snooker?.32:.045
    const tx=weight>.0005?Math.max(-width*limit,Math.min(width*limit,x/weight*reach)):previous.x
    const ty=weight>.0005?Math.max(-length*limit,Math.min(length*limit,y/weight*reach)):previous.y
    const push=snooker&&t>.50?.23*isolation:0
    points.push({x:previous.x+gain*(tx-previous.x),y:previous.y+gain*(ty-previous.y),push:(previous.push??0)+gain*(push-(previous.push??0))})
  }
  return (time:number):LiveFraming|null=>{
    const amount=smooth((time-.22)/.42)*smooth((trace.duration-time)/.46)
    if(!amount)return null
    // Interpolate *behind* the clock. The most recent endpoint never includes a later ball position.
    const pos=Math.max(0,Math.min(points.length-1,time*rate-1)),i=Math.floor(pos),f=pos-i
    const a=points[i],b=points[Math.min(points.length-1,i+1)]
    return {x:(a.x+(b.x-a.x)*f)*amount,y:(a.y+(b.y-a.y)*f)*amount,
      ...(trace.sport==='snooker'?{push:((a.push??0)+((b.push??0)-(a.push??0))*f)*amount}:{})}
  }
}
