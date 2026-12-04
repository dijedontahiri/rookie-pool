import {roomBounds,venues,type VenueId} from '../../domain/club-room'
import {TABLES,type Sport} from '../../domain'
import {arenaScore} from './arena-score'
import { Mesh } from '@babylonjs/core/Meshes/mesh'
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData'
import type { Scene } from '@babylonjs/core/scene'
import type { Material } from '@babylonjs/core/Materials/material'
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture'
import { box } from './geometry'
import { finish,painted } from './materials'

export type ClubScore={mode:'practice'|'match';left:number;right:number;unit?:'frames';labels?:readonly [string,string]}
const clubCentre=1.88,axle=.331,step=Math.PI/5,radius=.103
const drumColumns=(centre:number)=>[centre-.194,centre+.194]
const wheelWidth=.058
const places=[100,10,1]

/** Case carpentry batches with the wall. Only the six separate number reels can turn. */
export function counterCase(scene:Scene,wall:number,timber:Material,brass:Material,centre=clubCentre){
  const columns=drumColumns(centre)
  const metal=finish(scene,'black enamel counter case','#293330',.46,.20)
  const face=wall-.044,base=axle-.081,top=axle+.188
  box(scene,'scorekeeper cabinet back',timber,.17,.855,top-base,face-.12,centre,(top+base)/2)
  for(const y of [centre-.421,centre+.421])
    box(scene,'counter case edge',timber,.194,.026,top-base+.034,face-.088,y,(top+base)/2)
  for(const h of [base,top])
    box(scene,'mitred counter lip',brass,.034,.86,.008,face-.008,centre,h)
  // Two apertures, cut all the way through the faceplate to the curved reels.
  const aperture=.032
  box(scene,'counter plate head',metal,.020,.824,top-axle-aperture,face,centre,(top+axle+aperture)/2)
  box(scene,'counter plate skirt',metal,.020,.824,axle-base-aperture,face,centre,(base+axle-aperture)/2)
  const span=wheelWidth*3/2+.004
  let left=centre-.412
  for(const right of [...columns,centre+.412+span]){
    const end=right-span
    box(scene,'counter aperture divider',metal,.020,end-left,2*aperture,face,(end+left)/2,axle)
    left=right+span
  }
}
function roller(scene:Scene,material:Material){
  const wheel=new Mesh('number reel',scene)
  const data=new VertexData(),positions:number[]=[],normals:number[]=[],uv:number[]=[],indices:number[]=[]
  for(let i=0;i<=80;i++){
    const t=i/80,a=(t-.05)*Math.PI*2,c=Math.cos(a),s=Math.sin(a)
    for(const edge of [0,1]){
      positions.push(radius*c,-radius*s,(.5-edge)*(wheelWidth-.0018))
      normals.push(c,-s,0);uv.push(edge,1-t)
    }
    if(i<80){const k=i*2;indices.push(k,k+1,k+2,k+1,k+3,k+2)}
  }
  data.positions=positions;data.normals=normals;data.uvs=uv;data.indices=indices;data.applyToMesh(wheel)
  wheel.material=material;wheel.isPickable=false
  return wheel
}

export function clubCounter(scene:Scene,wall:number,venue:VenueId,sport:Sport){
  if(venue==='arena')return arenaScore(scene,wall,sport)
  const table=TABLES[sport],centre=venue==='foundry'?roomBounds(table.width/2,table.length/2,venue).length/4:clubCentre
  const columns=drumColumns(centre)
  const ink=finish(scene,'screen printed number drums','#ffffff',.62)
  ink.albedoTexture=painted(scene,'ten numeral bands',128,1024,ctx=>{
    ctx.fillStyle='#242d29';ctx.fillRect(0,0,128,1024)
    ctx.fillStyle='#f1e8cf';ctx.textAlign='center';ctx.textBaseline='middle';ctx.font='600 83px "Instrument Sans", Arial'
    for(let n=0;n<10;n++)ctx.fillText(String(n),64,(n+.5)*102.4)
  })
  const label=finish(scene,'enamel score legends','#ffffff',.48)
  const print=new DynamicTexture('club scoring legends',{width:1024,height:192},scene,true)
  label.albedoTexture=print
  const nameplate=new Mesh('engraved counter face',scene),plate=new VertexData()
  const front=wall-.033,width=.79,low=axle+.038,high=axle+.183
  plate.positions=[front,low,-centre+width/2,front,low,-centre-width/2,front,high,-centre-width/2,front,high,-centre+width/2]
  plate.normals=[1,0,0,1,0,0,1,0,0,1,0,0];plate.uvs=[0,0,1,0,1,1,0,1];plate.indices=[0,1,2,0,2,3];plate.applyToMesh(nameplate)
  nameplate.material=label;nameplate.isPickable=false
  const wheels=columns.flatMap(y=>places.map((_,i)=>{
    const w=roller(scene,ink);w.position.set(wall-.050-radius,axle,-(y+(i-1)*wheelWidth));return w
  }))
  for(const m of [nameplate,...wheels]){m.metadata={room:true,artistRoom:true};m.receiveShadows=true}
  let score:ClubScore|null=null,start=-1
  let from=wheels.map(()=>0),to=[...from]
  function legends(mode?:ClubScore['mode']){
    const c=print.getContext() as CanvasRenderingContext2D
    c.fillStyle='#293330';c.fillRect(0,0,1024,192)
    c.textAlign='center';c.textBaseline='middle';c.fillStyle='#d2bc8a'
    c.font='41px Georgia';c.fillText(venues[venue].name.toUpperCase().split('').join(' '),512,53)
    c.fillRect(116,91,792,2)
    c.fillStyle='#ebe4d5';c.font='600 39px "Instrument Sans", Arial'
    const titles=mode==='match'?['SIDE A','SIDE B']:mode==='practice'?['SHOTS','POTS']:['','']
    titles.forEach((name,i)=>c.fillText(name,i?764:260,144))
    print.update()
  }
  function advance(now:number){
    if(start<0)return false
    const t=Math.min(1,Math.max(0,(now-start)/320)),ease=1-(1-t)**3
    wheels.forEach((w,i)=>{w.rotation.z=from[i]+(to[i]-from[i])*ease})
    if(t===1)start=-1
    return start>=0
  }
  function set(next:ClubScore|null,animate:boolean){
    if(next?.mode===score?.mode&&next?.left===score?.left&&next?.right===score?.right)return false
    const now=performance.now();advance(now)
    const previous=score
    if(previous?.mode!==next?.mode)legends(next?.mode)
    score=next
    from=wheels.map(w=>w.rotation.z)
    to=wheels.map((w,i)=>{
      const side=i<3?'left':'right',n=next?.[side]??0,p=places[i%3]
      w.isVisible=!!next&&Number.isSafeInteger(n)&&n>=0&&n<1000
      const digit=Math.floor(n/p)%10*step
      return from[i]+Math.atan2(Math.sin(digit-from[i]),Math.cos(digit-from[i]))
    })
    start=now-(animate&&previous?.mode===next?.mode?0:320)
    advance(now)
    return true
  }
  legends()
  for(const w of wheels)w.isVisible=false
  return {set,advance,dispose(){
    for(const m of [nameplate,...wheels])m.dispose()
    ink.dispose(false,true);label.dispose(false,true)
  }}
}
