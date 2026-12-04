import { CreateRibbon } from '@babylonjs/core/Meshes/Builders/ribbonBuilder'
import { Mesh } from '@babylonjs/core/Meshes/mesh'
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import { Texture } from '@babylonjs/core/Materials/Textures/texture'
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder'
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial'
import { Color3 } from '@babylonjs/core/Maths/math.color'
import type { Scene } from '@babylonjs/core/scene'
import type { Material } from '@babylonjs/core/Materials/material'
import {terracePlanting} from './terrace'
import { finish } from './materials'
import { world, box, tube, face, bands, type Point } from './geometry'

/** One finite exterior, shared by all sight lines. The sash, reveals and terrace are in front of it. */
export function courtyard(scene:Scene){
  const sky=new StandardMaterial('blue hour in the quadrangle',scene)
  sky.disableLighting=true
  sky.emissiveColor=Color3.FromHexString('#a9c0cf').toLinearSpace()
  const panorama=new Texture(new URL('../assets/club-courtyard.webp',import.meta.url).href,scene)
  panorama.vScale=-1;panorama.vOffset=1
  sky.diffuseTexture=panorama
  const horizon=CreateSphere('quadrangle beyond the terrace',{diameter:33,segments:40,sideOrientation:Mesh.BACKSIDE},scene)
  horizon.rotation.y=1.40
  // The terrace is one storey above the wet quadrangle. Its distant horizon sits below the table.
  horizon.position.y=-3.65
  horizon.material=sky
  horizon.isPickable=false

  const glazing=finish(scene,'clear drawn window glass','#c4d7d5',.12,.23)
  glazing.transparencyMode=PBRMaterial.PBRMATERIAL_ALPHABLEND
  glazing.alpha=.055
  glazing.disableDepthWrite=true
  glazing.useSpecularOverAlpha=false
  glazing.useRadianceOverAlpha=false
  return glazing
}

/** Canted three-light bay with deep masonry reveals, double-hung sashes and a separate terrace. */
export function courtyardBay(scene:Scene,wallX:number,half:number,sill:number,head:number,
  timber:Material,trim:Material,brass:Material,glass:Material){
  const stone=finish(scene,'honed limestone sill','#847e70',.74)
  const iron=finish(scene,'oiled black terrace iron','#394844',.43,.5)
  const joinery=finish(scene,'painted timber sash','#8b9086',.54)
  const outer=wallX-.61,inner=wallX-.014
  const stops:Point[]=[[inner,-half],[outer,-half+.43],[outer,half-.43],[inner,half]]
  const height=head-sill
  for(let i=0;i<3;i++){
    const [a,b]=[stops[i],stops[i+1]],dx=b[0]-a[0],dy=b[1]-a[1]
    const width=Math.hypot(dx,dy),theta=Math.atan2(dy,dx)
    const part=(name:string,mat:Material,u:number,h:number,w:number,depth:number,hh:number,inset=0)=>{
      const x=a[0]+dx*u+dy/width*inset,y=a[1]+dy*u-dx/width*inset
      const rail=box(scene,name,mat,w,depth,hh,x,y,h)
      rail.rotation.y=theta
      return rail
    }
    part('bay apron',timber,.5,sill-.35,width+.025,.12,.68)
    part('sash head',timber,.5,head+.024,width+.065,.17,.082)
    part('bay soffit',trim,.5,head+.11,width+.12,.38,.11)
    const sections=i===1?3:1
    for(let k=0;k<=sections;k++){
      const u=k/sections
      part('sash stile',timber,u,(head+sill)/2,.042,.105,height)
      part('painted inside stop',joinery,u,(head+sill)/2,.021,.026,height,.058)
    }
    // Solid meeting rails and projecting glazing beads give different silhouettes from each angle.
    const transom=sill+height*.60
    part('meeting rail',joinery,.5,transom,width,.064,.034,.014)
    part('sash lower rail',joinery,.5,sill+.026,width,.077,.050,.015)
    part('upper glazing bead',joinery,.5,head-.018,width,.055,.029,.012)
    for(let k=0;k<sections;k++){
      const u=(k+.5)/sections
      part('divided upper light',joinery,u,(transom+head)/2,.011,.023,head-transom,.012)
      part('brass sash lift',brass,u,sill+.053,.061,.018,.009,.052)
    }
    part('clear sash glazing',glass,.5,(head+sill)/2,width-.029,.0029,height-.052,-.016)
  }
  // Close the recessed bay in section, including the entire solid top behind the room-side apron.
  const seat:Point[]=[[wallX+.094,-half-.035],[inner,-half-.035],[outer-.06,-half+.40],
    [outer-.06,half-.40],[inner,half+.035],[wallX+.094,half+.035]]
  const bevel=seat.map(([x,y]):Point=>[x>.5*(outer+wallX)?x-.0025:x+.0025,y*.998])
  face(scene,'bay window seat',stone,bevel,sill+.016)
  bands(scene,'window stool edge',stone,[{p:bevel,h:sill-.026},{p:seat,h:sill-.022},
    {p:seat,h:sill+.012},{p:bevel,h:sill+.016}])
  face(scene,'bay ceiling',trim,seat,head+.065)
  box(scene,'window seat front',timber,.073,2*half+.04,.45,wallX+.025,0,sill-.245)
  for(let i=-2;i<=2;i++){
    const y=i*(half*2/5)
    box(scene,'recessed seat panel',trim,.018,.452,.273,wallX+.069,y,sill-.232)
    box(scene,'raised seat panel',timber,.022,.425,.242,wallX+.078,y,sill-.232)
  }
  box(scene,'seat kick rail',trim,.091,2*half+.07,.053,wallX+.037,0,-.751)
  // A paved landing and railing outside the windows move in parallax with the more distant court.
  const railX=outer-.94,bottom=-1.02,top=.035,span=3.55
  terracePlanting(scene,wallX,stone,iron)
  box(scene,'limestone terrace',stone,1.72,span*2,.13,wallX-.84,0,bottom-.067)
  for(const d of [0,.115])tube(scene,'terrace top rails',iron,[[railX,-span,top-d],[railX,span,top-d]],d?.009:.017,12)
  tube(scene,'terrace bottom bar',iron,[[railX,-span,bottom+.085],[railX,span,bottom+.085]],.011,10)
  for(let i=-24;i<=24;i++){
    const y=i*span/24,post=i%6===0
    box(scene,post?'terrace newel':'square iron baluster',iron,post?.034:.011,post?.034:.011,top-bottom,railX,y,(top+bottom)/2)
    if(post)box(scene,'newel cap',iron,.052,.052,.024,railX,y,top+.022)
  }
}

/** A hemmed panel gathers toward its tie and relaxes as it falls to the sill. */
export function curtain(scene:Scene,material:Material,at:(u:number,depth:number)=>Point,u:number,zc:number,ww:number,hh:number,side:number){
  const rows=[]
  for(let h=0;h<=22;h++){
    const v=h/22,tie=Math.exp(-((v-.62)**2)/.018),width=.29-.15*tie+.038*v
    const row=[]
    for(let k=0;k<=80;k++){
      const t=k/80,a=2*Math.PI*(t*5.25+.1*v+.09*Math.sin(v*5+t*2))
      const x=u+side*(ww/2+.127-width*t+.035*tie)
      const depth=.176+(.032+.022*(1-tie))*Math.sin(a)+.018*v*v
      const [px,py]=at(x,depth)
      row.push(world(px,py,zc+hh*.5+.13-v*(hh+.36)-.012*v**10*Math.cos(a)))
    }
    rows.push(row)
  }
  const m=CreateRibbon('gathered wool curtain',{pathArray:rows,sideOrientation:Mesh.DOUBLESIDE},scene)
  m.material=material;m.isPickable=false
}
