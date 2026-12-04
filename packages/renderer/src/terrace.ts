import { Mesh } from '@babylonjs/core/Meshes/mesh'
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData'
import type { Scene } from '@babylonjs/core/scene'
import type { Material } from '@babylonjs/core/Materials/material'
import { bands, box, circle, face, tube } from './geometry'
import { finish } from './materials'

/** Bay laurels on the landing, in front of the distant court. Each folded leaf shares a
 * mesh with its neighbours and has a different orientation on its growing shoot. */
export function terracePlanting(scene:Scene,wall:number,stone:Material,iron:Material){
  const soil=finish(scene,'compost beneath clipped bay','#40382e',.98)
  const bark=finish(scene,'bay stems','#685f40',.88)
  const leaves=finish(scene,'bay leaf cuticle','#637b4d',.50)
  leaves.metallicF0Factor=.52;leaves.environmentIntensity=.76
  let seed=735
  const random=()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296)
  for(const side of [-1,1]){
    const x=wall-1.20,y=side*1.37,bottom=-1.015,top=bottom+.57
    const rings=[[-.01,.19],[.025,.19],[.043,.17],[.46,.253],[.49,.246],[.52,.267],[.55,.266],[.57,.245]]
      .map(([z,r])=>({p:circle(x,y,r,32),h:bottom+z}))
    bands(scene,'cast limestone garden planter',stone,rings)
    face(scene,'planter soil',soil,circle(x,y,.24,32),top-.018)
    tube(scene,'twisted standard trunk',bark,[[x,y,top],[x+.015,y-.014,top+.20],[x-.030,y+.009,top+.44],[x,y,top+.70]],.019,9)
    const positions:number[]=[],indices:number[]=[],colors:number[]=[]
    for(let branch=0;branch<52;branch++){
      const a=branch*2.39996,cv=random()*1.7-.84,sv=Math.sqrt(1-cv*cv),r=.23+.075*random()
      const tx=x+r*sv*Math.cos(a),ty=y+r*sv*Math.sin(a),tz=top+.67+.37*cv
      const start:[number,number,number]=[x,y,top+.59+cv*.11]
      tube(scene,'bay twig',bark,[start,[(start[0]+tx)*.5,(start[1]+ty)*.5,(start[2]+tz)*.5+.018],[tx,ty,tz]],.003,5)
      for(let j=0;j<14;j++){
        const u=.52+.48*random(),px=x+(tx-x)*u,py=y+(ty-y)*u,pz=start[2]+(tz-start[2])*u
        const angle=a+(random()-.5)*2.7,dx=Math.cos(angle),dy=Math.sin(angle)
        const len=.041+.028*random(),width=len*.22,dz=(random()-.44)*.055,mid=positions.length/3
        const pts=[[px,py,pz],[px+.47*len*dx+width*dy,py+.47*len*dy-width*dx,pz+dz*.48],
          [px+.54*len*dx,py+.54*len*dy,pz+dz*.56+.005],[px+len*dx,py+len*dy,pz+dz],
          [px+.47*len*dx-width*dy,py+.47*len*dy+width*dx,pz+dz*.48]]
        const shade=.58+.40*u
        for(const [xx,yy,zz] of pts){positions.push(xx,zz,-yy);colors.push(shade,shade,.9*shade,1)}
        indices.push(mid,mid+1,mid+2,mid+1,mid+3,mid+2,mid+2,mid+3,mid+4,mid,mid+2,mid+4)
      }
    }
    const normals:number[]=[];VertexData.ComputeNormals(positions,indices,normals)
    const data=new VertexData();Object.assign(data,{positions,indices,normals,colors})
    const crown=new Mesh('clipped bay laurel',scene);data.applyToMesh(crown);crown.material=leaves;crown.isPickable=false
  }
  box(scene,'terrace drain channel',iron,.029,6.30,.012,wall-1.64,0,-1.017)
}

/** A neighbouring steel service gantry is several metres beyond the works glazing.
 * The beams and their shadowed undersides move separately from the distant skyline. */
export function yardGantry(scene:Scene,wall:number,length:number,steel:Material,trim:Material){
  const x=wall-3.40,floor=-1.42,walk=.18
  for(const y of [-length+.7,0,length-.7]){
    for(const side of [-1,1]){
      const u=x+side*.37
      box(scene,'yard column web',steel,.052,.068,2.25,u,y,floor+1.125)
      for(const d of [-1,1])box(scene,'rolled column flange',steel,.112,.013,2.25,u,y+d*.042,floor+1.125)
    }
  }
  box(scene,'yard gangway',steel,.85,2*length,.112,x,0,walk)
  for(const side of [-1,1]){
    const u=x+side*.40
    for(let i=-4;i<=4;i++)box(scene,'walkway stanchion',trim,.023,.023,.91,u,i*length/4,walk+.50)
    for(const z of [.50,.94])tube(scene,'yard guard rail',steel,[[u,-length,walk+z],[u,length,walk+z]],.019,8)
  }
}
