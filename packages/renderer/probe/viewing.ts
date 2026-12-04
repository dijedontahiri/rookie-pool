import { EngineStore } from '@babylonjs/core/Engines/engineStore'
import { Ray } from '@babylonjs/core/Culling/ray'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import { TABLES, type ShotTrace } from '../../domain'
import {sampleShot} from '../../physics/sample'
import {liveFraming} from '../src/live-framing'
import type {TableView} from '../src'

const tick=()=>new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()))
const round=(n:number)=>Number(n.toFixed(3))
const luminance=(a:Uint8ClampedArray,i:number)=>(.2126*a[i]+.7152*a[i+1]+.0722*a[i+2])

/** Shipping camera, normal draw and a second exposure holding out only the object ball. */
export async function viewRail(view:TableView,raw:ShotTrace,lens:'seated'|'cue'|'broadcast',times:number[],measure:boolean){
  const trace={...raw,frames:raw.frames.map(track=>({...track,data:new Float64Array(track.data)}))}
  const table=TABLES[trace.sport],r=table.radius,id=trace.sport==='snooker'?21:8
  const scene=EngineStore.LastCreatedScene!,cam=scene.activeCamera!,canvas=scene.getEngine().getRenderingCanvas()!
  const copy=document.createElement('canvas'),ctx=copy.getContext('2d',{willReadFrequently:true})!
  const framing=liveFraming(trace)
  const sx=canvas.width/canvas.clientWidth,sy=canvas.height/canvas.clientHeight
  view.setReplayAngle(null);view.followPlay(null)
  view.setBalls(trace.initial)
  view.setAim({angle:trace.shot.aimRadians,side:0,top:0,power:.32,guide:false,visible:true})
  view.setCamera(lens)
  await view.whenPresented()
  while(view.cameraMoving())await tick()
  view.presentFrame()
  const project=(p:Vector3)=>{
    const q=view.project(p.x,-p.z,p.y)
    return {x:q.x*sx,y:q.y*sy}
  }
  const corners=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([x,z])=>project(new Vector3(x*table.width/2,0,z*table.length/2)))
  const clothArea=Math.abs(corners.reduce((sum,a,i)=>{const b=corners[(i+1)%4];return sum+a.x*b.y-a.y*b.x},0))/2/(canvas.width*canvas.height)
  let roomOcclusions=0,targets=0
  if(lens==='seated'){
    for(let col=0;col<9;col++)for(let row=0;row<13;row++){
      const x=(col/8-.5)*table.width,z=(row/12-.5)*table.length
      const to=new Vector3(x,r,z).subtract(cam.position),length=to.length()
      const hit=scene.pickWithRay(new Ray(cam.position,to.scale(1/length),length-.001,1e-8),
        m=>m.isEnabled()&&m.isVisible&&m.metadata?.cutaway==='x'&&Boolean(m.material&&m.material.alpha>.95))
      targets++
      if(hit?.hit)roomOcclusions++
    }
  }
  const object=scene.getMeshByName('ball '+id)!
  const ballRows=[]
  let full='',detail=''
  for(const seconds of times){
    view.setBalls(sampleShot(trace,seconds),{trace,seconds,rate:1,live:true})
    if(lens==='broadcast')view.followPlay(framing(seconds))
    // At address the ball lies on the intended line. On the delivery frame the cue is withdrawn.
    if(seconds>0)view.setAim({angle:trace.shot.aimRadians,side:0,top:0,power:.32,guide:false,visible:false})
    view.presentFrame()
    const eye=cam.position,world=object.position,at=project(world)
    const right=cam.getDirection(Vector3.Right()),p=project(world.add(right.scale(r)))
    const radius=Math.hypot(p.x-at.x,p.y-at.y),pad=Math.ceil(radius)+3
    const x=Math.round(at.x)-pad,y=Math.round(at.y)-pad,side=2*pad+1
    copy.width=copy.height=side
    const pixels=()=>{ctx.drawImage(canvas,x,y,side,side,0,0,side,side);return ctx.getImageData(0,0,side,side).data}
    const surface=pixels()
    if(seconds===times[1]){
      full=canvas.toDataURL('image/jpeg',.86)
      const detailImage=document.createElement('canvas'),size=Math.max(56,2*pad+14)
      detailImage.width=detailImage.height=160
      detailImage.getContext('2d')!.drawImage(canvas,at.x-size/2,at.y-size/2,size,size,0,0,160,160)
      detail=detailImage.toDataURL('image/png')
    }
    object.isVisible=false;view.presentFrame()
    const blank=pixels()
    object.isVisible=true
    let changed=0,chromaSum=0,luminanceSum=0,bgSum=0
    const shades=[]
    for(let j=0;j<surface.length;j+=4){
      const dx=x+(j/4)%side+.5-at.x,dy=y+Math.floor(j/4/side)+.5-at.y
      if(dx*dx+dy*dy>radius*radius)continue
      const contrast=Math.max(Math.abs(surface[j]-blank[j]),Math.abs(surface[j+1]-blank[j+1]),Math.abs(surface[j+2]-blank[j+2]))
      if(contrast<9)continue
      changed++;chromaSum+=contrast
      const y1=luminance(surface,j),y2=luminance(blank,j)
      luminanceSum+=y1;bgSum+=y2;shades.push(y1)
    }
    shades.sort((a,b)=>a-b)
    const unit=world.subtract(eye),distance=unit.length()
    const ray=new Ray(eye,unit.scale(1/distance),distance-r*.96,1e-8)
    const hit=scene.pickWithRay(ray,m=>m.isEnabled()&&m.isVisible&&m.visibility>.98&&m!==object&&Boolean(m.material&&m.material.alpha>.98))
    const diag=view.diagnostics()
    ballRows.push({time:seconds,x:round(at.x),y:round(at.y),radius:round(radius),coverage:round(changed/(Math.PI*radius*radius)),
      ballPx:changed,luma:changed?round(luminanceSum/changed):null,background:changed?round(bgSum/changed):null,
      contrast:changed?round(chromaSum/changed):null,shade10:shades.length?round(shades[Math.floor(.1*shades.length)]):null,
      shade90:shades.length?round(shades[Math.floor(.9*shades.length)]):null,occluder:hit?.pickedMesh?.material?.name??null,
      eye:diag.camera.eye.map(round),draws:diag.draws,triangles:diag.triangles})
  }
  view.presentFrame()
  // Warm the same live path first, then time requests at the display cadence without
  // canvas readback or a hold-out draw. This measures this browser and machine only.
  const cpu:number[]=[],interval:number[]=[]
  if(measure){
    let last=await new Promise<number>(requestAnimationFrame)
    for(let i=0;i<80;i++){
      const now=await new Promise<number>(requestAnimationFrame)
      const seconds=times[1]+(i%30)/75
      view.setBalls(sampleShot(trace,seconds),{trace,seconds,rate:1,live:true})
      view.presentFrame()
      if(i>=20){interval.push(now-last);cpu.push(view.diagnostics().mainRenderMs)}
      last=now
    }
  }
  const percentiles=(list:number[])=>{
    if(!list.length)return null
    list.sort((a,b)=>a-b)
    return {frames:list.length,p50:round(list[Math.floor(list.length*.5)]),p95:round(list[Math.floor(list.length*.95)]),max:round(list.at(-1)!)}
  }
  const rendered=view.diagnostics().frames
  await new Promise(r=>setTimeout(r,300))
  const {backend,width,height,quality,renderer}=view.diagnostics()
  return {backend,width,height,quality,renderer,seatedClothArea:lens==='seated'?round(clothArea):null,sightlines:{targets,roomOcclusions},
    cpu:percentiles(cpu),interval:percentiles(interval),rows:ballRows,full,detail,idle:view.diagnostics().frames-rendered}
}
