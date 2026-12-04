import {TABLES,type Ball,type ShotTrace,type Sport} from '../../domain/index.ts'
import {trackPosition} from '../../physics/sample.ts'

type Point={x:number;y:number}
export type LensPoint=Point&{h:number}
export type PlayerPose={eye:LensPoint;look:LensPoint;fov:number;focus:number}
type FilmSample=Point&{id:number;spread:number;pocket:number;near:number}
const clamp=(n:number,a:number,b:number)=>Math.max(a,Math.min(b,n))
const ease=(n:number)=>{const t=clamp(n,0,1);return t*t*t*(10+t*(-15+6*t))}
const mix=(a:number,b:number,t:number)=>a+(b-a)*t
const point=(a:LensPoint,b:LensPoint,t:number)=>({x:mix(a.x,b.x,t),y:mix(a.y,b.y,t),h:mix(a.h,b.h,t)})
const metre=(a:LensPoint,b:LensPoint)=>Math.hypot(a.x-b.x,a.y-b.y,a.h-b.h)
export function blendPlayerPose(a:PlayerPose,b:PlayerPose,t:number):PlayerPose{
  return {eye:point(a.eye,b.eye,t),look:point(a.look,b.look,t),fov:mix(a.fov,b.fov,t),focus:mix(a.focus,b.focus,t)}
}

/** Sight along the shot centreline, keeping the eye above the actual bridged shaft. */
export function atAddress(sport:Sport,white:Point,angle:number,aspect:number,target?:Point,precision=false,elevation=0,cueSlope=0,downCue=false,matchDraw?:number):PlayerPose{
  const {radius,width,length}=TABLES[sport],dx=-Math.sin(angle),dy=Math.cos(angle)
  const portrait=clamp((1.15-aspect)/.65,0,1)
  if(elevation){
    // Sight from the open side of the elevated stick to see both the blocker and the contact point.
    const side=white.x*dy-white.y*dx>0?-1:1
    const shoulder=(.54+.15*portrait)*side,behind=.79+.25*portrait
    const eye={x:white.x-dx*behind+dy*shoulder,y:white.y-dy*behind-dx*shoulder,h:.47+.24*Math.sin(elevation)}
    const look={x:white.x+dx*.24,y:white.y+dy*.24,h:.060}
    return {eye,look,fov:.77+.2*portrait,focus:metre(eye,look)}
  }
  const reach=(v:number,delta:number,half:number)=>Math.abs(delta)<1e-6?Infinity:((delta<0?-half:half)-v)/delta
  const clothAhead=Math.max(0,Math.min(reach(white.x,dx,width/2),reach(white.y,dy,length/2)))
  const shortRail=Math.exp(-clothAhead/.36),snooker=sport==='snooker'
  const standing=clamp((cueSlope-.18)/1.25,0,1)
  const behind=((downCue?.46:precision?.54:snooker?.635:.695)+.23*portrait)*(1-.28*standing)
  const usualRise=(downCue?.126:precision?.122:snooker?.200:.255)+.072*shortRail+.092*portrait
  // Near a nose or a blocking ball the butt rises toward the dominant eye. Its
  // fitted slope includes the leather tip, cushion top, shaft radius and other balls.
  const rise=Math.max(usualRise,radius+(behind-radius)*cueSlope+(downCue?.072:precision?.088:.108))
  const sight=.39+(snooker?.68:.54)*(1-Math.exp(-clothAhead/.72))
  const eye={x:white.x-dx*behind,y:white.y-dy*behind,h:rise}
  const baseFov=(downCue?.60:precision?.49:snooker?.63:.675)+.22*portrait
  const whiteY=(downCue?.766:precision?.715:snooker?.761:.746)-.045*portrait
  const pitchToWhite=Math.atan2(rise-radius,behind)
  const pitchToRail=Math.atan2(rise-radius,behind+clothAhead)
  // Solve tan(A+B) to fit the far cushion above the white and the fully drawn tip.
  const railFit=(pitch:number,lower:number)=>{
    const spread=Math.tan(pitch-pitchToRail),upper=.68,sum=lower+upper
    return 2*spread/(sum+Math.sqrt(sum*sum+4*spread*spread*lower*upper))
  }
  const whiteLimit=2*whiteY-1
  let half=Math.max(Math.tan(baseFov/2),railFit(pitchToWhite,whiteLimit))
  let down=pitchToWhite-Math.atan(whiteLimit*half)
  if(matchDraw!==undefined){
    const depth=behind-matchDraw,height=rise-radius-matchDraw*cueSlope
    // Every legal spin contact lies on this ball-sized envelope, translated back along the shaft.
    const tipPitch=Math.atan2(height,depth)+Math.asin(radius/Math.hypot(depth,height))
    // The lower fifteen percent can carry the compact or enlarged broadcast score.
    const tipLimit=2*.85-1
    half=Math.max(half,railFit(tipPitch,tipLimit))
    down=Math.max(pitchToWhite-Math.atan(whiteLimit*half),tipPitch-Math.atan(tipLimit*half))
  }
  const fov=2*Math.atan(half)
  const look={x:white.x+dx*sight,y:white.y+dy*sight,h:rise-(behind+sight)*Math.tan(down)}
  const focus=metre(eye,{...white,h:radius})+(target?clamp((target.x-white.x)*dx+(target.y-white.y)*dy,0,1.60)*.29:.24)
  const range=target?metre(eye,{...target,h:radius}):focus+.30
  return {eye,look,fov,focus:precision?range:focus}
}

/** Fit the physical rail envelope against the four sides of the actual view frustum. */
function packPose(sport:Sport,angle:number,side:number,aspect:number):PlayerPose{
  const {width,length,radius}=TABLES[sport]
  const dx=-Math.sin(angle),dy=Math.cos(angle)
  const bx=-dx*.88+dy*side*.53,by=-dy*.88-dx*side*.53,bh=.90
  const norm=Math.hypot(bx,by,bh),flat=Math.hypot(bx,by)
  const back={x:bx/norm,y:by/norm,h:bh/norm},right={x:-by/flat,y:bx/flat}
  const up={x:-back.h*right.y,y:back.h*right.x,h:flat/norm}
  const fov=.69+.20*clamp((1.12-aspect)/.68,0,1)
  const tan=Math.tan(fov/2),look={x:0,y:0,h:radius}
  let range=0
  for(const x of [-width/2-.13,width/2+.13])for(const y of [-length/2-.13,length/2+.13])for(const h of [-.13,.065]){
    const z=h-look.h,along=x*back.x+y*back.y+z*back.h
    range=Math.max(range,along+Math.abs(x*right.x+y*right.y)/(tan*aspect*.93),
      along+Math.abs(x*up.x+y*up.y+z*up.h)/(tan*.85))
  }
  return {eye:{x:range*back.x,y:range*back.y,h:range*back.h+look.h},look,fov,focus:range}
}

/** Causal camera blocking. The head follows the white, hands over on impact, and
 * cranes back on an actual cluster. Sampling this rail on a fixed clock also permits
 * seeking and reconnecting at an arbitrary instant without a previous render frame. */
export function planPlayerShot(trace:ShotTrace){
  const tracks=new Map(trace.frames.map(t=>[t.id,t]))
  const cue=tracks.get(0)!
  const white=trace.initial.find(b=>!b.id) as Ball
  const angle=trace.shot.aimRadians,dx=-Math.sin(angle),dy=Math.cos(angle)
  const {radius,width,length,pockets}=TABLES[trace.sport]
  const rate=60,dt=1/rate,gain=1-Math.exp(-dt/.092),spreadGain=1-Math.exp(-dt/.24)
  const events=trace.events.filter(e=>e.type==='ball'&&e.other!=null)
  const drops=new Map(trace.events.filter(e=>e.type==='pocket').map(e=>[e.ball,e.time]))
  const samples:FilmSample[]=[{x:white.x,y:white.y,id:0,spread:0,pocket:-1,near:0}]
  // Keep the track camera on one side of the shot line through banks and rebounds.
  const railSide=(white.x*dy-white.y*dx)>0?-1:1
  let cursor=0,id=0,lastTransfer=-1,clusterHead=0,spread=0
  let handoff:{from:number;to:number;time:number}|null=null
  for(let i=1;i<=Math.ceil(trace.duration*rate);i++){
    const t=Math.min(trace.duration,i*dt)
    while(cursor<events.length&&events[cursor].time<=t){
      const e=events[cursor++]
      while(e.time-events[clusterHead].time>.16)clusterHead++
      if(cursor-clusterHead>=4)spread=1
      const next=e.ball===id?e.other:e.other===id?e.ball:undefined
      if(next===undefined||!tracks.has(next)||e.time-lastTransfer<.105)continue
      if(id===0){id=next;lastTransfer=e.time;handoff=null}
      else handoff??={from:id,to:next,time:e.time}
    }
    if(handoff&&t>=handoff.time+.032){
      const {from,to,time}=handoff,travel=(n:number)=>{
        const track=tracks.get(n)!,a=trackPosition(track,time),b=trackPosition(track,t)
        return Math.hypot(b.x-a.x,b.y-a.y)
      }
      if(id===from&&travel(to)>1.25*travel(from)){id=to;lastTransfer=time}
      handoff=null
    }
    const drop=drops.get(id)
    if(drop!==undefined&&t>=drop+.25){
      let fastest=.0014,next=id
      for(const track of tracks.values()){
        if((drops.get(track.id)??Infinity)<=t)continue
        const a=trackPosition(track,Math.max(0,t-.06)),b=trackPosition(track,t)
        const travel=Math.hypot(b.x-a.x,b.y-a.y)
        if(travel>fastest){fastest=travel;next=track.id}
      }
      if(next!==id){id=next;lastTransfer=t;handoff=null}
    }
    const track=tracks.get(id)??cue
    const now=trackPosition(track,t),prior=trackPosition(track,Math.max(0,t-.055))
    const previous=samples[i-1],motion=Math.hypot(now.x-prior.x,now.y-prior.y)
    const lead=Math.min(.105,1.05*motion)/Math.max(motion,.00001)
    // A pocket lens can only be motivated by the current path. A ball rebounding
    // off a jaw naturally takes the lens away from this line, even on a missed pot.
    let pocket=previous.pocket,proximity=0
    if(id>0&&!spread&&motion>.001){
      const vx=(now.x-prior.x)/motion,vy=(now.y-prior.y)/motion
      for(let k=0;k<pockets.length;k++){
        const u=pockets[k].x-now.x,v=pockets[k].y-now.y,forward=u*vx+v*vy
        if(forward<=0||forward>Math.min(.92,motion*19+.09)||Math.abs(u*vy-v*vx)>radius*1.8)continue
        if(k===pocket||previous.near<.02){pocket=k;proximity=1-ease((forward-.11)/.79)}
      }
    }
    if(id===previous.id&&drop!==undefined&&drop<=t&&t<drop+.25&&pocket>=0)proximity=1
    const near=mix(previous.near,proximity,1-Math.exp(-dt/(proximity>previous.near?.15:.23)))
    samples.push({id,x:mix(previous.x,now.x+(now.x-prior.x)*lead,gain),
      y:mix(previous.y,now.y+(now.y-prior.y)*lead,gain),spread:mix(previous.spread,spread,spreadGain),pocket,near})
  }
  let wideAspect=0,wide:PlayerPose
  function at(seconds:number,aspect:number,launch?:PlayerPose){
    const time=clamp(seconds,0,trace.duration),f=time*rate
    const i=Math.min(samples.length-1,Math.floor(f)),a=samples[i],b=samples[Math.min(i+1,samples.length-1)]
    const x=mix(a.x,b.x,f-i),y=mix(a.y,b.y,f-i),open=mix(a.spread,b.spread,f-i)
    const start=launch??atAddress(trace.sport,white,angle,aspect,undefined,false,trace.shot.elevationRadians)
    const portrait=clamp((1.12-aspect)/.68,0,1)
    const loss=1+.37*portrait
    const eye={x:x+(-dx*.69+dy*.61*railSide)*loss,y:y+(-dy*.69-dx*.61*railSide)*loss,h:.408+.20*portrait}
    const look={x:x+.048*dx,y:y+.048*dy,h:radius*.9}
    let tracking:PlayerPose={eye,look,fov:.57+.17*portrait,focus:metre(eye,{x,y,h:radius})}
    const near=mix(a.near,b.near,f-i),mouth=pockets[a.pocket]
    if(near>.0001&&mouth){
      // Stand inside the line of the cushion, looking diagonally into the leather lip.
      const n=Math.hypot(mouth.x,mouth.y),ux=-mouth.x/n,uy=-mouth.y/n
      const shoulder=(ux*(eye.y-y)-uy*(eye.x-x))<0?-1:1
      const depth=.43+.21*portrait,offset=shoulder*(.20+.06*portrait)
      const closeEye={x:clamp(x+depth*ux-offset*uy,-width/2+.07,width/2-.07),
        y:clamp(y+depth*uy+offset*ux,-length/2+.07,length/2-.07),h:.17+.11*portrait}
      const closeLook={x:mix(x,mouth.x,.13),y:mix(y,mouth.y,.13),h:radius*.86}
      tracking=blendPlayerPose(tracking,{eye:closeEye,look:closeLook,fov:.535+.18*portrait,focus:metre(closeEye,closeLook)},near)
    }
    if(aspect!==wideAspect){wide=packPose(trace.sport,angle,railSide,aspect);wideAspect=aspect}
    return {pose:blendPlayerPose(start,blendPlayerPose(tracking,wide,open),ease((time-.13)/.56)),
      subject:a.id,phase:time<.13?'impact':open>.54?'pack':near>.52?'pocket':'follow'}
  }
  return {at}
}
