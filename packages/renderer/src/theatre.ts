import type {Material} from '@babylonjs/core/Materials/material'
import type {Scene} from '@babylonjs/core/scene'
import {CreatePlane} from '@babylonjs/core/Meshes/Builders/planeBuilder'
import {Mesh} from '@babylonjs/core/Meshes/mesh'
import {VertexData} from '@babylonjs/core/Meshes/mesh.vertexData'
import {Color3} from '@babylonjs/core/Maths/math.color'
import {drawWorldMark} from './world-mark'
import {decal,finish,painted} from './materials'
import {patch,tube,type Point} from './geometry'

type Beam=(name:string,m:Material,u:number,d:number,h:number,w:number,depth:number,height:number)=>unknown

/** Curved lines are original venue artwork on the emissive LED modules. */
export function diffuserGlare(scene:Scene){
  const tex=painted(scene,'opal diffusion falloff',128,128,c=>{
    const glow=c.createRadialGradient(64,64,0,64,64,63)
    for(const [stop,col] of [[0,'rgba(240,247,255,.76)'],[.16,'rgba(225,237,255,.60)'],[.32,'rgba(175,200,238,.28)'],[.66,'rgba(131,157,228,.066)'],[1,'rgba(122,163,235,0)']] as const)glow.addColorStop(stop,col)
    c.fillStyle=glow;c.fillRect(0,0,128,128)
  })
  const material=decal(scene,'studio diffuser glare',tex)
  material.disableDepthWrite=true;material.backFaceCulling=true;return material
}

export function stageDisplay(scene:Scene) {
  const graphic=painted(scene,'Meridian tournament ribbon artwork',1024,256,c=>{
    const base=c.createLinearGradient(0,0,1024,230)
    base.addColorStop(0,'#102326');base.addColorStop(.55,'#183c42');base.addColorStop(1,'#15212a')
    c.fillStyle=base;c.fillRect(0,0,1024,256)
    // Engraved-style arcs follow the cut of a ball. A brass tangent picks up the aisle lights.
    c.save();c.translate(845,68);c.rotate(-.29)
    for(let n=0;n<16;n++){
      c.strokeStyle=n===6?'#beb986':n%3===0?'#538887':'#315c64';c.lineWidth=n===6?3:1.6
      c.beginPath();c.ellipse(0,0,85+n*10,63+n*10,0,0,2*Math.PI);c.stroke()
    }
    c.restore()
    drawWorldMark(c,298,86,292,'#e0e6dd','#cfdf92')
    c.fillStyle='#e9ece3';c.font='600 61px "Barlow Condensed", sans-serif'
    c.fillText('MERIDIAN ARENA',150,188)
  })
  const panel=finish(scene,'Meridian LED video modules','#b4bdd8',.56,.04)
  panel.albedoTexture=graphic;panel.emissiveTexture=graphic;panel.emissiveColor=new Color3(.49,.54,.65)
  panel.metallicF0Factor=.12
  return panel
}

/** Recessed walk-on tunnel, two angled touring LED wings, and overhead studio fixtures. */
export function tournamentEnd(scene:Scene,at:(u:number,d:number)=>Point,beam:Beam,extent:number,floor:number,
  dark:Material,metal:Material,panel:Material,lamp:Material,glare:Material,oak:Material,doorGlass:Material,practical:Material){
  const v=(u:number,d:number,h:number):[number,number,number]=>[...at(u,d),h]
  const doorBase=floor+.86,lintel=doorBase+2.10
  beam('black crossover backing',dark,0,-1.49,doorBase+1.02,1.9,.14,2.21)
  beam('rubber entrance deck',dark,0,-.62,doorBase-.03,1.94,1.62,.06)
  beam('tunnel roof',dark,0,-.62,lintel,1.97,1.73,.09)
  // Glazed doors and lit reveals give the entrance visible depth along the opening shot line.
  beam('recessed crossover header light',practical,0,-1.22,lintel-.095,1.50,.060,.018)
  const gantry=1.97,span=extent-.72
  for(const height of [gantry,gantry+.19]){
    for(const depth of [.15,.38])tube(scene,'studio lighting bridge chord',metal,[v(-span,depth,height),v(span,depth,height)],.021,7)
  }
  const panels=Math.ceil(span*2/.50)
  for(let i=0;i<panels;i++){
    const a=-span+2*span*i/panels,b=-span+2*span*(i+1)/panels
    for(const d of [.15,.38])tube(scene,'lighting bridge diagonal',metal,[v(a,d,gantry+(i%2)*.19),v(b,d,gantry+((i+1)%2)*.19)],.012,6)
  }
  for(const side of [-1,1]){
    const leaf=side*.42,window=side*.30
    beam('crossover oak door leaf',oak,leaf,-1.373,doorBase+1.01,.829,.055,2.02)
    beam('backstage vision panel bevel',metal,window,-1.336,doorBase+1.48,.17,.022,.65)
    beam('narrow backstage vision light',doorGlass,window,-1.319,doorBase+1.48,.129,.014,.60)
    for(const dh of [-.15,0,.15])beam('vision panel safety bar',metal,window,-1.303,doorBase+1.48+dh,.132,.016,.009)
    beam('crossover push rail',metal,leaf,-1.298,doorBase+.95,.59,.055,.034)
    beam('entrance kick plate',metal,leaf,-1.341,doorBase+.132,.783,.015,.205)
    beam('absorptive tunnel lining',dark,side*.96,-.61,doorBase+1.04,.11,1.70,2.13)
    for(const depth of [-1.18,-.68,-.19]){
      beam('raised tunnel door casing',metal,side*.89,depth,doorBase+1.02,.035,.045,2.04)
      beam('crossover aisle marker',lamp,side*.87,depth,doorBase+.19,.016,.087,.034)
    }
    const start=1.73,end=extent-.59,top=1.68,bottom=.61
    const depth=(f:number)=>.385+.17*Math.sin(f*Math.PI)-.19*f
    const pos:number[]=[],uv:number[]=[],idx:number[]=[]
    const n=8,readerRight=at(0,1)[1]-at(0,0)[1]
    for(let j=0;j<=n;j++){
      const f=j/n,u=side*(start+(end-start)*f)
      for(const h of [bottom,top]){
        const [x,y]=at(u,depth(f));pos.push(x,h,-y);uv.push(side*readerRight<0?f:1-f,h===top?1:0)
      }
      if(j<n){const k=2*j;idx.push(k,k+1,k+2,k+1,k+3,k+2)}
      const p0=v(u,depth(f)+.005,bottom),p1=v(u,depth(f)+.005,top)
      tube(scene,'gasket between touring LED cabinets',dark,[p0,p1],.0028,5)
    }
    const normals:number[]=[];VertexData.ComputeNormals(pos,idx,normals)
    const inside=at(0,1),wall=at(0,0)
    if(normals[0]*(inside[0]-wall[0])-normals[2]*(inside[1]-wall[1])<0){
      for(let i=0;i<idx.length;i+=3)[idx[i+1],idx[i+2]]=[idx[i+2],idx[i+1]]
      VertexData.ComputeNormals(pos,idx,normals)
    }
    const geo=new VertexData();Object.assign(geo,{positions:pos,indices:idx,normals,uvs:uv})
    const face=new Mesh('curved tournament media wall',scene);geo.applyToMesh(face);face.material=panel;face.isPickable=false
    for(const h of [bottom-.024,top+.025]){
      const path=Array.from({length:n+1},(_,i)=>v(side*(start+(end-start)*i/n),depth(i/n),h))
      tube(scene,'rigid LED wall extrusion',dark,path,.029,8)
    }
    beam('portal reveal',metal,side*.941,.26,doorBase+1.07,.044,.22,2.14)
    for(const [station,z,width,height] of [[1.67,1.72,.32,.16],[start+(end-start)*.72,1.82,.26,.123]]){
      const u=side*station
      beam('ellipsoidal studio light casing',dark,u,.25,z,width+.050,.35,height+.041)
      beam('softbox silver bezel',metal,u,.435,z-.005,width+.022,.043,height+.020)
      beam('opal source inside black flags',lamp,u,.460,z-.010,width,.009,height)
      // Fabric eggcrates cut spill towards the player's eyes; each blade projects beyond the diffuser.
      for(let i=1;i<7;i++)beam('softbox vertical louvre',dark,u-width/2+i*width/7,.479,z-.010,.006,.035,height)
      for(let i=1;i<4;i++)beam('softbox horizontal louvre',dark,u,.486,z-height/2+i*height/4,width,.051,.006)
      const [x,y]=at(u,.606)
      const diffusion=CreatePlane('diffusion in front of the opal lens',{width:2.8*width,height:3.4*height},scene)
      diffusion.position.set(x,z-.01,-y);diffusion.rotation.y=at(0,1)[1]<at(0,0)[1]?Math.PI:0
      diffusion.material=glare;diffusion.isPickable=false
      for(const k of [-1,1]){
        patch(scene,'studio barn door',dark,[v(u+k*width*.52,.454,z-height*.58),v(u+k*width*.76,.59,z-height*.71),
          v(u+k*width*.76,.59,z+height*.65),v(u+k*width*.52,.454,z+height*.56)])
      }
      const arm=width*.5+.042,bar=z+height*.5+.075
      tube(scene,'softbox yoke',metal,[v(u-arm,.21,z),v(u-arm,.21,bar),v(u+arm,.21,bar),v(u+arm,.21,z)],.013,8)
      beam('truss drop arm and rigging clamp',metal,u,.21,(bar+gantry)/2,.036,.041,gantry-bar+.028)
    }
  }
  for(const d of [-1.13,-.53,.16])beam('recessed tunnel header',metal,0,d,lintel-.04,1.83,.050,.057)
}
