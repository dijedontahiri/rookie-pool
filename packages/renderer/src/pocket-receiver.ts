import { TABLES, type Pocket, type Sport } from '../../domain'

export const pocketRailWidth=.144
export function receiverFor(p:Pocket,sport:Sport){
  const [ax,ay,bx,by]=p.drop,side=p.id.startsWith('side')
  const nx=Math.sign(p.x)*(side?1:Math.SQRT1_2),ny=Math.sign(p.y)*Math.SQRT1_2
  const outlet=side?pocketRailWidth+.035-.031:(pocketRailWidth-.024)*Math.SQRT2+.035
  const halfChord=.5*Math.hypot(bx-ax,by-ay)
  return {x:(ax+bx)/2,y:(ay+by)/2,nx,ny,outlet,bendSlope:side?1.02:1.32,enclosed:sport==='pool',
    halfChord,halfHeel:side?.047:halfChord}
}
type Receiver=ReturnType<typeof receiverFor>
const receivers={pool:TABLES.pool.pockets.map(p=>receiverFor(p,'pool')),snooker:TABLES.snooker.pockets.map(p=>receiverFor(p,'snooker'))}
function smoothStep(value:number){
  const t=Math.min(1,Math.max(0,value))
  return t*t*(3-2*t)
}

// Clearance for a sphere rolling around the slate arris into the lined return.
// Below the slate the elbow turns under the pocket iron and then meets the net or track.
function receiverDepth(r:number,z:number,guide:Receiver){
  if(z>=r)return 0
  if(z>=0)return Math.sqrt(r*r-z*z)
  const h=-z,bend=.015
  if(guide.enclosed){
    // The commercial gulley turns back inside the solid apron. Follow the slate
    // arris first, then bend inboard to the return track beneath the frame.
    const afterSlate=Math.max(0,h-.014),turn=.033
    const travel=2.25*(afterSlate-turn*(1-Math.exp(-afterSlate/turn)))
    const end=.116,round=.023,over=travel-(end-round)
    if(over<=0)return r-travel
    if(over>=2*round)return r-end
    return r-(end-round+over-over*over/(4*round))
  }
  const {outlet}=guide
  const depth=r+guide.bendSlope*(h-bend*(1-Math.exp(-h/bend)))
  const rounding=.020,over=depth-(outlet-rounding)
  if(over<=0)return depth
  if(over>=2*rounding)return outlet
  return outlet-rounding+over-over*over/(4*rounding)
}
function lateralFraction(r:number,z:number){
  const t=Math.min(1,Math.max(0,(r-z)/.112))
  return 1-t*t*(3-2*t)
}
export function receiverSection(r:number,z:number,guide:Receiver){
  if(guide.enclosed){
    // A tilted line gives an ellipse, but the turning boot is curved on the
    // scale of a ball. Use the swept sphere at this height rather than its tangent.
    const clear=r+.006
    let front=Infinity,back=-Infinity
    for(let i=0;i<=32;i++){
      const a=Math.PI*(i/32-.5),d=receiverDepth(r,z+clear*Math.sin(a),guide),radial=clear*Math.cos(a)
      front=Math.min(front,d-radial);back=Math.max(back,d+radial)
    }
    return {depth:(front+back)*.5,radial:(back-front)*.5+.0015,across:clear+.032*lateralFraction(r,z)}
  }
  const slope=(receiverDepth(r,z-.0005,guide)-receiverDepth(r,z+.0005,guide))/.001
  return {depth:receiverDepth(r,z,guide),radial:(r+.005)*Math.hypot(1,slope),
    across:r+.005+.030*lateralFraction(r,z)}
}

/** The core owns the complete bed path, capture and fall height. Its narrow-throat record
 * has no table cabinet. Supply lateral support from the same liner that is drawn below the slate. */
export function inReceiver(sport:Sport,x:number,y:number,z:number){
  const r=TABLES[sport].radius
  if(z>=r)return {x,y,z}
  let guide:Receiver|undefined,closest=.14**2
  for(const p of receivers[sport]){
    const distance=(p.x-x)**2+(p.y-y)**2
    if(distance<closest){guide=p;closest=distance}
  }
  if(!guide)return {x,y,z}
  const dx=x-guide.x,dy=y-guide.y
  const centre=receiverDepth(r,z,guide)
  const run=guide.enclosed?1-smoothStep((-z-.004)/.034):1
  const depth=centre+Math.max(0,dx*guide.nx+dy*guide.ny-centre)*run
  // A shallow entry can carry considerable speed across the chord. After capture
  // the heel folds down around the ball and guides it through the narrower elbow.
  const roll=Math.min(1,Math.max(0,depth/r))
  const limit=(guide.halfChord-r+.002)*(1-roll)+(guide.halfHeel-r-.009)*roll
  const rawAcross=-dx*guide.ny+dy*guide.nx
  const across=Math.max(-limit,Math.min(limit,rawAcross))*lateralFraction(r,z)
  return {x:guide.x+guide.nx*depth-guide.ny*across,y:guide.y+guide.ny*depth+guide.nx*across,z}
}
