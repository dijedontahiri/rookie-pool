import { CreateRibbon } from '@babylonjs/core/Meshes/Builders/ribbonBuilder'
import { Mesh } from '@babylonjs/core/Meshes/mesh'
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer'
import { Color3 } from '@babylonjs/core/Maths/math.color'
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import type { Material } from '@babylonjs/core/Materials/material'
import type { Scene } from '@babylonjs/core/scene'
import { bands, box, circle, face, tube, world, roundedRect, rolledSection, type Point } from './geometry'
import { counterCase } from './club-counter'
import { finish, painted } from './materials'
import {tiledMap,surfaceResponse} from './surfaces'

/** Waiting players sit below the two display cases, outside the cue clearance. */
export function playersBench(scene:Scene,wall:number,station:number,floor:number,timber:Material,brass:Material){
  const seat=finish(scene,'saddle leather bench','#c39c81',.87)
  seat.albedoTexture=tiledMap(scene,new URL('../assets/brown-leather-color.webp',import.meta.url).href)
  surfaceResponse(scene,seat,new URL('../assets/brown-leather-orm.webp',import.meta.url).href,
    new URL('../assets/leather-normal.jpg',import.meta.url).href,.17)
  const x=wall+.30
  const shape=(halfW:number,halfL:number,r:number):Point[]=>roundedRect(halfW,halfL,r).map(([a,b])=>[a+x,b+station])
  const ledge=floor+.405
  const crown=shape(.192,.566,.047)
  rolledSection(scene,'stitched players bench cushion',seat,[
    {p:shape(.184,.555,.052),h:ledge-.038},{p:shape(.204,.576,.053),h:ledge-.020},
    {p:shape(.207,.58,.055),h:ledge+.021},{p:shape(.204,.578,.057),h:ledge+.039},
    {p:crown,h:ledge+.054}],false,true)
  face(scene,'bench seat',seat,crown,ledge+.054,[],([a,b])=>[a*1.8,b*1.8])
  const piping=shape(.207,.58,.055)
  tube(scene,'welted seat seam',seat,[...piping,piping[0]].map(([u,v])=>[u,v,ledge+.028]),.0022,8)
  box(scene,'bench walnut frame',timber,.365,1.09,.045,x,station,ledge-.057)
  for(const side of [-1,1]){
    const y=station+side*.445
    tube(scene,'bent brass bench standard',brass,[[x-.15,y,ledge-.061],[x-.15,y,floor+.032],
      [x-.135,y,floor+.018],[x+.135,y,floor+.018],[x+.15,y,floor+.032],[x+.15,y,ledge-.061]],.012,14)
  }
}

/** Recessed display bays on the long gallery wall. All shelves, frames and contents are in metres. */
export function displayGallery(scene: Scene, wallX: number, halfLength: number, floor: number, ceiling: number,
  plaster: Material, timber: Material, trim: Material, brass: Material, bay: { half:number; sill:number; head:number }) {
  const centres = [-1.88, 1.88], half = .48, sill = .228, spring = .97
  const backing = finish(scene,'velvet in the cue cases','#35554b',.91)
  const maple = finish(scene,'ash display shafts','#d2ae77',.38)
  const lamp = new StandardMaterial('case picture light',scene)
  lamp.disableLighting = true; lamp.emissiveColor = Color3.FromHexString('#ffdc96')
  const behind = wallX - .32
  const end = halfLength + .066
  // Sample one continuous plaster field across the separate piers, head and curved spandrels.
  function mapPlaster(part: Mesh) {
    const xyz = part.getVerticesData(VertexBuffer.PositionKind)!, uv = []
    for(let i=0;i<xyz.length;i+=3)
      uv.push(.5-(xyz[i+2]+part.position.z)/(end*2), (xyz[i+1]+part.position.y-floor)/(ceiling-floor))
    part.setVerticesData(VertexBuffer.UVKind,uv)
  }
  const solid = (a: number, b: number, bottom: number, top: number) =>
    mapPlaster(box(scene,'gallery pier',plaster,.15,b-a,top-bottom,wallX-.077,(a+b)/2,(top+bottom)/2))
  let edge = -end
  for (const u of centres) {
    if(edge<0 && u-half>0){
      solid(edge,-bay.half,floor,ceiling)
      solid(bay.half,u-half,floor,ceiling)
      solid(-bay.half,bay.half,floor,bay.sill)
      solid(-bay.half,bay.half,bay.head,ceiling)
    }else solid(edge,u-half,floor,ceiling)
    solid(u-half,u+half,floor,sill)
    solid(u-half,u+half,spring+half,ceiling)
    edge = u+half
    // A closed semicircular lintel, including its curved underside and the full depth of the reveal.
    const arch: [number,number,number][] = []
    for (let k=0;k<=36;k++) {
      const a=Math.PI - Math.PI*k/36
      arch.push([wallX+.012,u+half*Math.cos(a),spring+half*Math.sin(a)])
    }
    const front = [sill,spring].map(h => [wallX+.012,u-half,h] as [number,number,number])
    front.push(...arch.slice(1),[wallX+.012,u+half,sill])
    tube(scene,'architrave',timber,front,.031,12)
    tube(scene,'brass inner edge',brass,front.map(([x,y,z])=>[x+.008,u+(y-u)*.96,sill+(z-sill)*.978]),.006,8)
    const lip = arch.map(([,y,z])=>world(wallX-.002,y,z))
    const upper = arch.map(([,y])=>world(wallX-.002,y,spring+half))
    const deep = arch.map(([,y,z])=>world(behind,y,z))
    for (const [name,m,second] of [['plaster spandrel',plaster,upper], ['arched reveal lining',timber,deep]] as const) {
      const band=CreateRibbon(name,{pathArray:[lip,second],sideOrientation:m===plaster?Mesh.FRONTSIDE:Mesh.DOUBLESIDE},scene)
      band.material=m;band.isPickable=false
      if(m===plaster){
        mapPlaster(band)
        const normals=Array.from({length:band.getTotalVertices()*3},(_,i)=>i%3===0?1:0)
        band.setVerticesData(VertexBuffer.NormalKind,normals)
      }
    }
    box(scene,'case lining',backing,.024,2*half,spring+half-sill,behind,u,(spring+half+sill)/2)
    for(const sign of [-1,1])box(scene,'case jamb',timber,.34,.030,spring-sill,(wallX+behind)/2,u+sign*half,(spring+sill)/2)
    box(scene,'polished sill',timber,.412,1.038,.036,wallX-.13,u,sill)
    tube(scene,'picture light',brass,[[wallX+.05,u-.19,spring+.17],[wallX+.05,u+.19,spring+.17]],.014,10)
    box(scene,'case diffuser',lamp,.021,.32,.006,wallX+.055,u,spring+.154)
    if(u<0) {
      for(let i=0;i<7;i++) {
        const y=u-.294+i*.097
        const tilting=.024*(i-3)
        tube(scene,'archived cue butt',trim,[[wallX-.20,y,sill+.024],[wallX-.21,y+tilting*.29,sill+.278]],.012,10)
        const shaft = [[sill+.278,.010],[sill+.627,.0065],[spring+.21-.015*Math.abs(i-3),.0043]].map(([h,r])=>
          ({p:circle(wallX-.21,y+tilting*(h-sill),r,10),h}))
        bands(scene,'ash cue section',maple,shaft)
      }
      box(scene,'brass keeper',brass,.009,.79,.019,wallX-.13,u,sill+.228)
    } else {
      counterCase(scene,wallX,timber,brass)
    }
  }
  solid(edge,end,floor,ceiling)
}

/** Pleated table lamp with a turned trunk and three-point foot, beside the scorekeeper's settee. */
export function readingLamp(scene: Scene, x: number, y: number, floor: number, timber: Material, brass: Material) {
  const tableTop=floor+.50, base=tableTop+.025
  const turned=(name:string,mat:Material,levels:number[][]) =>
    bands(scene,name,mat,levels.map(([h,r])=>({p:circle(x,y,r,48),h})))
  turned('reading table',timber,[[floor+.035,.19],[floor+.055,.18],[floor+.091,.070],[floor+.23,.034],[floor+.392,.043],[tableTop-.043,.18],[tableTop-.022,.246],[tableTop,.254]])
  face(scene,'reading table top',timber,circle(x,y,.254),tableTop+.0005)
  turned('lamp standard',brass,[[base-.024,.092],[base-.017,.094],[base,.072],[base+.021,.027],[base+.061,.019],[base+.29,.011],[base+.31,.032]])
  const silk=new StandardMaterial('pleated amber linen',scene)
  silk.disableLighting=true; silk.backFaceCulling=false; silk.emissiveColor=Color3.White()
  silk.diffuseTexture=painted(scene,'transmitted light through silk pleats',384,128,ctx=>{
    const im=ctx.createImageData(384,128)
    for(let row=0,i=0;row<128;row++)for(let col=0;col<384;col++,i+=4){
      const h=row/127,pleat=.5+.5*Math.cos(col*Math.PI/6)
      const glow=.73+.24*Math.sin(Math.PI*h)**.5-.13*pleat+.016*Math.cos(row*2.92)
      im.data[i]=255*glow; im.data[i+1]=(184+23*h)*glow; im.data[i+2]=(94+28*h)*glow; im.data[i+3]=255
    }ctx.putImageData(im,0,0)
  })
  const profile=(r:number):Point[] => Array.from({length:64},(_,i)=>{const a=2*Math.PI*i/64,rr=r+(i%2?.0035:-.0035);return [x+rr*Math.cos(a),y+rr*Math.sin(a)]})
  const low=base+.24,high=base+.476
  bands(scene,'silk lampshade',silk,[{p:profile(.165),h:low},{p:profile(.103),h:high}])
  for(const [h,r] of [[low,.165],[high,.103]])turned('rolled shade piping',brass,[[h-.0025,r],[h+.0025,r]])
  turned('brass finial',brass,[[high-.010,.005],[high+.012,.010],[high+.019,.002]])
}
