import { EngineStore } from '@babylonjs/core/Engines/engineStore'
import { Ray } from '@babylonjs/core/Culling/ray'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import type { Ball, Pocket, Sport, ShotTrace } from '../../domain'
import { TABLES } from '../../domain'
import {sampleShot} from '../../physics/sample'
import type { TableView } from '../src'

type Frame = { label:string; time:number; balls:Ball[] }
type Lens = 'low'|'seated'|'overhead'

export async function inspectSeek(view:TableView,trace:ShotTrace){
  view.setReplayAngle(null);view.setCamera('overhead')
  const scene=EngineStore.LastCreatedScene!,engine=scene.getEngine(),canvas=engine.getRenderingCanvas()!
  const p=trace.events.find(e=>e.type==='pocket'&&e.ball===1)!,mid=p.time+.060
  const crop=document.createElement('canvas');crop.width=crop.height=66
  const ctx=crop.getContext('2d',{willReadFrequently:true})!
  const expose=async(time:number)=>{
    view.setBalls(sampleShot(trace,time));view.presentFrame()
    const b=scene.getMeshByName('ball 1')!,screen=view.project(b.position.x,-b.position.z,b.position.y)
    ctx.drawImage(canvas,Math.round(screen.x-33),Math.round(screen.y-33),66,66,0,0,66,66)
    const bytes=ctx.getImageData(0,0,66,66).data
    return {q:b.rotationQuaternion!.asArray(),eye:b.position.asArray(),
      pixels:Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new Uint8Array(bytes)))).map(v=>v.toString(16).padStart(2,'0')).join('')}
  }
  const fromEntry=await expose(mid)
  await expose(trace.duration);await expose(p.time+.10);await expose(p.time-.025)
  return {fromEntry,fromLater:await expose(mid)}
}

export async function inspectFlight(view:TableView,sport:Sport,path:Ball[],contacts:{ball:Ball;segment:number}[]){
  const scene=EngineStore.LastCreatedScene!,t=TABLES[sport],r=t.radius
  const liner=new Set(['playing cloth','upholstered cushion','matte pocket well','waxed pocket iron hide',
    'moulded rubber pocket boot','oiled pocket leather','brushed nickel rail casting'])
  let supported=0,bedPoses=0,falls=0,closest=Infinity,deepest=0,part=''
  const corrections:number[]=[]
  const directions=Array.from({length:48},(_,i)=>{
    const h=1-2*(i+.5)/48,a=i*Math.PI*(3-Math.sqrt(5)),rad=Math.sqrt(1-h*h)
    return new Vector3(rad*Math.cos(a),h,rad*Math.sin(a))
  })
  for(const b of path){
    if(b.pocketed)continue
    const z=b.z??r
    if(z>=r-1e-9){
      bedPoses++
      if(scene.pickWithRay(new Ray(new Vector3(b.x,.004,-b.y),Vector3.Down(),.009,1e-8),m=>m.material?.name==='playing cloth')?.hit)supported++
      continue
    }
    view.setBalls([b])
    const centre=scene.getMeshByName('ball 1')!.position
    falls++
    for(const direction of directions){
      const hit=scene.pickWithRay(new Ray(centre,direction,r+.006,1e-8),m=>liner.has(m.material?.name??''))
      if(hit?.hit&&hit.distance<closest){closest=hit.distance;deepest=z;part=hit.pickedMesh!.material!.name}
    }
  }
  for(const {ball:b,segment} of contacts){
    const {ax,ay,bx,by}=t.cushions[segment],dx=bx-ax,dy=by-ay
    const f=Math.max(0,Math.min(1,((b.x-ax)*dx+(b.y-ay)*dy)/(dx*dx+dy*dy)))
    const normal=new Vector3(ax+f*dx-b.x,0,-(ay+f*dy-b.y)).normalize()
    // A real rubber nose strikes above the equator. The sphere-to-face distance is
    // shortest on the sloping section and at its rolled nose, not on a horizontal ray.
    let nearest=Infinity
    for(let degrees=-8;degrees<=28;degrees++){
      const angle=degrees*Math.PI/180,direction=new Vector3(normal.x*Math.cos(angle),Math.sin(angle),normal.z*Math.cos(angle))
      const ray=new Ray(new Vector3(b.x,r,-b.y),direction,r+.012,1e-8)
      const hit=scene.pickWithRay(ray,m=>m.material?.name==='upholstered cushion')
      if(hit?.hit)nearest=Math.min(nearest,hit.distance)
    }
    if(!Number.isFinite(nearest))throw Error('Missing rendered cushion at a recorded jaw contact '+segment)
    corrections.push(nearest-r)
  }
  return {supported,bedPoses,falls,minFallClearance:Number.isFinite(closest)?closest-r:null,deepest,part,jawDelta:corrections}
}

/** Compare the composed frame with the same exposure holding out only the object ball. */
export async function inspectPassage(view:TableView, sport:Sport, lens:Lens, pocket:Pocket, aim:number, frames:Frame[]) {
  const scene=EngineStore.LastCreatedScene!, canvas=scene.getEngine().getRenderingCanvas()!
  const r=TABLES[sport].radius
  view.setReplayAngle(null)
  view.setAim({angle:aim,side:0,top:0,power:.15,guide:false,visible:false})
  view.setBalls(frames[0].balls)
  view.setCamera(lens==='low'?'cue':lens)
  if(lens==='low'){
    const impact={x:(pocket.drop[0]+pocket.drop[2])/2,y:(pocket.drop[1]+pocket.drop[3])/2}
    view.setReplayAngle({kind:'pocket',ball:1,pocket:pocket.id,impact,subject:impact,approach:{x:-Math.sin(aim),y:Math.cos(aim)}})
  }
  await view.whenPresented()
  while(view.cameraMoving())await new Promise(requestAnimationFrame)
  view.presentFrame()
  const copy=document.createElement('canvas'), sheet=document.createElement('canvas')
  const crop=lens==='low'?360:112,tile=lens==='low'?190:112,count=frames.length,cols=Math.min(count,6)
  copy.width=copy.height=crop
  const ctx=copy.getContext('2d',{willReadFrequently:true})!
  sheet.width=cols*tile;sheet.height=Math.ceil(count/cols)*(tile+25)
  const strips=sheet.getContext('2d')!
  strips.fillStyle='#121714';strips.fillRect(0,0,sheet.width,sheet.height)
  const scaleX=canvas.width/canvas.clientWidth,scaleY=canvas.height/canvas.clientHeight
  const rect=canvas.getBoundingClientRect(),focus=view.project(pocket.x,pocket.y,.030)
  const originX=Math.max(0,Math.min(canvas.width-crop,Math.round((focus.x-rect.left)*scaleX-crop/2)))
  const originY=Math.max(0,Math.min(canvas.height-crop,Math.round((focus.y-rect.top)*scaleY-crop/2)))
  const object=scene.getMeshByName('ball 1')!
  const sampled=[]
  let overview='',lastAtMouth={x:0,y:0,z:r}
  for(const [i,frame] of frames.entries()){
    const b=frame.balls.find(b=>b.id===1)!,z=b.z??r
    view.setBalls(frame.balls);view.presentFrame()
    if(i===0)overview=canvas.toDataURL('image/jpeg',.79)
    const sx=(i%cols)*tile,sy=Math.floor(i/cols)*(tile+25)
    strips.drawImage(canvas,originX,originY,crop,crop,sx,sy,tile,tile)
    strips.fillStyle='#f2f2e6';strips.font='12px sans-serif'
    strips.fillText(frame.label+' '+frame.time.toFixed(3),sx+3,sy+tile+16)
    const proj=(x:number,y:number,h:number)=>{
      const p=view.project(x,y,h);return {x:(p.x-rect.left)*scaleX,y:(p.y-rect.top)*scaleY}
    }
    if(!b.pocketed)lastAtMouth={x:object.position.x,y:-object.position.z,z:object.position.y}
    const m=lastAtMouth,centre=proj(m.x,m.y,m.z)
    const extremes=[proj(m.x-r,m.y,m.z),proj(m.x+r,m.y,m.z),proj(m.x,m.y-r,m.z),proj(m.x,m.y+r,m.z),
      proj(m.x,m.y,m.z+r),proj(m.x,m.y,m.z-r)]
    const rad=Math.ceil(Math.max(...extremes.map(p=>Math.hypot(p.x-centre.x,p.y-centre.y))))+2
    const left=Math.max(0,Math.floor(centre.x-rad)),top=Math.max(0,Math.floor(centre.y-rad))
    const side=Math.max(1,Math.min(2*rad+1,canvas.width-left,canvas.height-top,crop))
    const grab=()=>{
      ctx.drawImage(canvas,left,top,side,side,0,0,side,side)
      return ctx.getImageData(0,0,side,side).data
    }
    const played=grab(),wasVisible=object.isVisible
    object.isVisible=false;view.presentFrame()
    const plate=grab()
    object.isVisible=wasVisible
    let ballPixels=0
    for(let j=0;j<plate.length;j+=4)
      if(Math.max(Math.abs(played[j]-plate[j]),Math.abs(played[j+1]-plate[j+1]),Math.abs(played[j+2]-plate[j+2]))>=9)ballPixels++
    const cloth=scene.pickWithRay(new Ray(new Vector3(b.x,.004,-b.y),Vector3.Down(),.02,1e-8),m=>m.material?.name==='playing cloth')
    sampled.push({label:frame.label,time:frame.time,ballPixels,cloth:!!cloth?.hit,
      x:b.x,y:b.y,z,removed:b.pocketed,meshVisible:wasVisible,mesh:[object.position.x,-object.position.z,object.position.y]})
  }
  view.presentFrame()
  return {frames:sampled,overview,strip:sheet.toDataURL('image/jpeg',.9),graphics:view.diagnostics().backend}
}
