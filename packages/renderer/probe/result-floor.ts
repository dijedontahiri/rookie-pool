import { EngineStore } from '@babylonjs/core/Engines/engineStore'
import { createLayout, TABLES } from '../../domain'
import { roomBounds, type VenueId } from '../../domain/club-room'
import type { TableView } from '../src'

export async function resultFloor(view:TableView,venue:VenueId) {
  await view.setVenue(venue)
  view.setBalls(createLayout('pool','rack'))
  view.setAim({angle:0,power:.42,side:0,top:0,guide:false,visible:false})
  view.showStage('result',false)
  await view.whenPresented()
  while(view.cameraMoving())await new Promise(requestAnimationFrame)
  const scene=EngineStore.LastCreatedScene!,canvas=scene.getEngine().getRenderingCanvas()!
  const copy=document.createElement('canvas')
  copy.width=canvas.width;copy.height=canvas.height
  const ctx=copy.getContext('2d',{willReadFrequently:true})!
  const pixels=()=>{view.presentFrame();ctx.drawImage(canvas,0,0);return ctx.getImageData(0,0,copy.width,copy.height).data}
  const normal=pixels(),photo=copy.toDataURL('image/jpeg',.9)
  function holdout(name:string){
    const meshes=scene.meshes.filter(m=>m.material?.name===name && m.isEnabled())
    meshes.forEach(m=>m.setEnabled(false));const raw=pixels();meshes.forEach(m=>m.setEnabled(true))
    return raw
  }
  const bare=holdout('contact beneath table feet')
  const w=TABLES.pool.width/2,l=TABLES.pool.length/2,height=roomBounds(w,l,venue).floor+(venue==='club'?.005:0)
  const shoes=[-1,1].flatMap(sx=>[-1,1].map(sy=>({x:sx*(w-.129),y:sy*(l*.66+.027)})))
  const near=shoes.sort((a,b)=>view.project(b.x,b.y,height).y-view.project(a.x,a.y,height).y)[0]
  const luma=(a:Uint8ClampedArray,i:number)=>.2126*a[i]+.7152*a[i+1]+.0722*a[i+2]
  const shade:number[]=[]
  for(let i=0;i<90;i++)for(const r of [.083,.091,.099]){
    const p=view.project(near.x+r*Math.cos(i*Math.PI/45),near.y+r*Math.sin(i*Math.PI/45),height)
    const index=4*(Math.round(p.y*canvas.height/canvas.clientHeight)*canvas.width+Math.round(p.x*canvas.width/canvas.clientWidth))
    if(index>=0&&index<normal.length && luma(bare,index)-luma(normal,index)>1)
      shade.push((luma(bare,index)-luma(normal,index))/luma(bare,index))
  }
  const seating:number[]=[]
  if(venue==='arena'){
    const without=holdout('upholstered arena seating')
    for(let i=0;i<canvas.width*canvas.height*.47*4;i+=4)
      if(Math.max(...[0,1,2].map(j=>Math.abs(normal[i+j]-without[i+j])))>=12)seating.push(luma(normal,i))
  }
  const q=(v:number[],t:number)=>Number(v.sort((a,b)=>a-b)[Math.floor(t*v.length)]?.toFixed(3)??0)
  const heights:number[]=[]
  for(const mesh of scene.meshes){
    if(mesh.parent||!['brushed nickel rail casting','matte pocket well'].includes(mesh.material?.name??''))continue
    const a=mesh.getVerticesData('position');if(!a)continue
    for(let i=0;i<a.length;i+=3)if(a[i+1]<-.735 && Math.hypot(a[i]-near.x,-a[i+2]-near.y)<.087)heights.push(a[i+1])
  }
  view.presentFrame()
  return { photo,venue,baseGapMm:Number((1000*(Math.min(...heights)-height)).toFixed(2)),
    shoeShadow:{samples:shade.length,medianFraction:q(shade,.5)},seating:{pixels:seating.length,medianLuma:q(seating,.5),p90Luma:q(seating,.9)},
    camera:view.diagnostics().camera,draws:view.diagnostics().draws,triangles:view.diagnostics().triangles }
}
