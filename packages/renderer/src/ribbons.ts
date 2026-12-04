import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import type { Material } from '@babylonjs/core/Materials/material';
import type { Scene } from '@babylonjs/core/scene';

export type XYZ=[number,number,number];
type RGB=readonly [number,number,number];

/** A bounded, reusable batch of transparent quads in canonical table coordinates. */
export function ribbons(scene:Scene,name:string,material:Material,capacity:number){
  const mesh=new Mesh(name,scene);
  const data=new VertexData(),pos=new Float32Array(capacity*12),colors=new Float32Array(capacity*16);
  const uv=new Float32Array(capacity*8),indices:number[]=[];
  for(let i=0;i<capacity;i++){
    const q=i*4;indices.push(q,q+1,q+2,q,q+2,q+3);
    uv.set([0,0,1,0,1,1,0,1],i*8);
  }
  data.positions=pos;data.colors=colors;data.uvs=uv;data.indices=indices;data.applyToMesh(mesh,true);
  mesh.material=material;mesh.useVertexColors=true;mesh.hasVertexAlpha=true;mesh.isPickable=false;
  mesh.alwaysSelectAsActiveMesh=true;
  let quads=0,last=0;
  return {
    begin(){quads=0;},
    strip(a:XYZ,b:XYZ,va:XYZ,vb:XYZ,color:RGB,alphaA:number,alphaB=alphaA){
      if(quads===capacity)return;
      const out=quads*12;
      for(let n=0;n<4;n++){
        const base=n<2?a:b,offset=n<2?va:vb,sign=n===0||n===3?-1:1;
        pos[out+n*3]=base[0]+sign*offset[0];pos[out+n*3+1]=base[2]+sign*offset[2];pos[out+n*3+2]=-(base[1]+sign*offset[1]);
        const c=quads*16+n*4;
        colors[c]=color[0];colors[c+1]=color[1];colors[c+2]=color[2];colors[c+3]=n<2?alphaA:alphaB;
      }
      quads++;
    },
    finish(){
      mesh.setEnabled(quads>0);
      if(!quads)return;
      if(quads<last)pos.fill(0,quads*12,last*12);
      mesh.updateVerticesData(VertexBuffer.PositionKind,pos);mesh.updateVerticesData(VertexBuffer.ColorKind,colors);
      last=quads;
    },
    dispose(){mesh.dispose();}
  };
}
