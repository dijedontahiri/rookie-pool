import earcut from 'earcut';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Material } from '@babylonjs/core/Materials/material';
import type { Scene } from '@babylonjs/core/scene';

export type Point = [number, number];
export const world = (x: number, y: number, height: number) => new Vector3(x, height, -y);
export const circle = (x: number, y: number, radius: number, count = 48): Point[] =>
  Array.from({ length: count }, (_, i) => [x + radius * Math.cos(i * 2 * Math.PI / count), y + radius * Math.sin(i * 2 * Math.PI / count)]);

export function roundedRect(halfW: number, halfL: number, radius: number): Point[] {
  const result: Point[] = [];
  for (let corner = 0; corner < 4; corner++) {
    const angle = corner * Math.PI / 2;
    const cx = (corner === 0 || corner === 3 ? 1 : -1) * (halfW - radius);
    const cy = (corner < 2 ? 1 : -1) * (halfL - radius);
    for (let step = 0; step <= 10; step++) {
      const a = angle + step * Math.PI / 20;
      result.push([cx + radius * Math.cos(a), cy + radius * Math.sin(a)]);
    }
  }
  return result;
}

function mesh(scene: Scene, name: string, mat: Material, positions: number[], indices: number[], uvs: number[]) {
  const result = new Mesh(name, scene);
  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals, { useRightHandedSystem: true });
  const data = new VertexData();
  data.positions = positions; data.indices = indices; data.normals = normals; data.uvs = uvs;
  data.applyToMesh(result);
  result.material = mat;
  result.isPickable = false;
  return result;
}

/** Horizontal polygon in canonical metres, with optional cut-throughs and UV projection. */
export function face(scene: Scene, name: string, mat: Material, contour: Point[], z: number, holes: Point[][] = [], uv: (p: Point) => Point = ([x, y]) => [y, x]) {
  const rings = [contour, ...holes];
  const flat = rings.flat();
  let start = contour.length;
  const offsets = holes.map(h => { const n = start; start += h.length; return n; });
  const indices = earcut(flat.flat(), offsets, 2);
  return mesh(scene, name, mat, flat.flatMap(([x, y]) => [x, z, -y]), indices, flat.flatMap(uv));
}

/** Loft a shallow, continuously curved casting between its exact inner and outer join lines. */
export function crownedFace(scene:Scene,name:string,material:Material,inner:Point[],outer:Point[],height:number,crown:number,
  coordinates:(p:Point)=>Point=([x,y])=>[x*1.5,y*1.5],
  surface?:(along:number,across:number)=>{relief:number;shade:number}){
  const normalize=(path:Point[])=>{
    const spans=[0];
    for(let i=1;i<path.length;i++)spans.push(spans[i-1]+Math.hypot(path[i][0]-path[i-1][0],path[i][1]-path[i-1][1]));
    return spans.map(d=>d/spans.at(-1)!);
  };
  const alongInner=normalize(inner),alongOuter=normalize(outer);
  const knots=[...new Set([...alongInner,...alongOuter,...Array.from({length:41},(_,i)=>i/40)])].sort((a,b)=>a-b);
  const at=(path:Point[],spans:number[],t:number):Point=>{
    const i=Math.max(1,spans.findIndex(v=>v>=t));
    const w=(t-spans[i-1])/(spans[i]-spans[i-1]||1),a=path[i-1],b=path[i];
    return [a[0]+w*(b[0]-a[0]),a[1]+w*(b[1]-a[1])];
  };
  const positions:number[]=[],uv:number[]=[],indices:number[]=[];
  const colors:number[]=[];
  const steps=surface?16:8;
  for(const u of knots){
    const a=at(inner,alongInner,u),b=at(outer,alongOuter,u);
    for(let j=0;j<=steps;j++){
      const v=j/steps,x=a[0]+(b[0]-a[0])*v,y=a[1]+(b[1]-a[1])*v;
      const arch=Math.sin(Math.PI*v)*Math.sin(Math.PI*u);
      const sample=surface?.(u,v);
      positions.push(x,height+crown*arch+(sample?.relief??0),-y);uv.push(...coordinates([x,y]));
      if(sample)colors.push(sample.shade,sample.shade,sample.shade,1);
    }
  }
  for(let i=0;i<knots.length-1;i++)for(let j=0;j<steps;j++){
    const a=i*(steps+1)+j,b=a+steps+1,c=b+1,d=a+1;
    const dx=positions[b*3]-positions[a*3],dz=positions[b*3+2]-positions[a*3+2];
    if(dz*(positions[d*3]-positions[a*3])-dx*(positions[d*3+2]-positions[a*3+2])>0)indices.push(a,b,c,a,c,d);
    else indices.push(a,c,b,a,d,c);
  }
  const result=mesh(scene,name,material,positions,indices,uv);
  if(colors.length)result.setVerticesData('color',colors);
  return result;
}

/** Triangulate a vertical or inclined closing face in its strongest projection. */
export function patch(scene:Scene,name:string,material:Material,path:[number,number,number][]){
  const weighted=[0,0,0];
  for(let i=0;i<path.length;i++){
    const p=path[i],q=path[(i+1)%path.length];
    for(let axis=0;axis<3;axis++)weighted[axis]+=(p[(axis+1)%3]-q[(axis+1)%3])*(p[(axis+2)%3]+q[(axis+2)%3]);
  }
  const axis=weighted.map(Math.abs).indexOf(Math.max(...weighted.map(Math.abs)));
  const uv=path.flatMap(p=>[p[(axis+1)%3],p[(axis+2)%3]]);
  return mesh(scene,name,material,path.flatMap(([x,y,h])=>[x,h,-y]),earcut(uv),uv);
}

/** Sweeps successive contours. Each band has its own vertex normals for controlled bevels. */
export function bands(scene: Scene, name: string, mat: Material, rings: {p: Point[]; h: number}[], close = true, uvProjection:(run:number,height:number)=>Point=(u,v)=>[u,v]) {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  const steps = rings[0].p.length;
  for (let j = 0; j < rings.length - 1; j++) {
    let run = 0;
    for (let i = 0; i < steps - (close ? 0 : 1); i++) {
      const next = (i + 1) % steps;
      const a = rings[j], b = rings[j + 1], p = a.p[i], q = a.p[next], r = b.p[next], s = b.p[i];
      const d = Math.hypot(q[0] - p[0], q[1] - p[1]), base = pos.length / 3;
      pos.push(p[0],a.h,-p[1], q[0],a.h,-q[1], r[0],b.h,-r[1], s[0],b.h,-s[1]);
      uv.push(...uvProjection(run,a.h),...uvProjection(run+d,a.h),...uvProjection(run+d,b.h),...uvProjection(run,b.h));
      idx.push(base,base+1,base+2,base,base+2,base+3);
      run += d;
    }
  }
  return mesh(scene,name,mat,pos,idx,uv);
}

/** A continuous rolled section. Mirrored fittings keep the same outward-facing normals. */
export function rolledSection(scene: Scene, name: string, material: Material,
  rows: {p: Point[]; h: number; heights?:number[]; light?: number}[], reverse: boolean, closed=false) {
  const positions: number[] = [], indices: number[] = [], uv: number[] = [], colors: number[] = [];
  const count = rows[0].p.length, width = count + (closed ? 1 : 0);
  let across = 0;
  for (let j=0; j<rows.length; j++) {
    const row=rows[j], previous=rows[Math.max(0,j-1)];
    across+=Math.hypot(row.p[0][0]-previous.p[0][0],row.p[0][1]-previous.p[0][1],row.h-previous.h);
    let along=0;
    for (let i=0; i<width; i++) {
      const [x,y]=row.p[i%count];
      if (i) along+=Math.hypot(x-row.p[(i-1)%count][0],y-row.p[(i-1)%count][1]);
      positions.push(x,row.heights?.[i%count]??row.h,-y); uv.push(along*4,across*4);
      const k=row.light??1; colors.push(k,k,k,1);
      if (i+1<width && j+1<rows.length) {
        const a=j*width+i, b=a+1, c=b+width, d=a+width;
        if(reverse) indices.push(a,c,b,a,d,c); else indices.push(a,b,c,a,c,d);
      }
    }
  }
  const result=mesh(scene,name,material,positions,indices,uv);
  if(rows.some(r=>r.light!==undefined)) result.setVerticesData('color',colors);
  return result;
}

/** Smooth the transverse curve of an upholstered cushion, preserving sharp physical jaw turns. */
export function clothProfile(scene:Scene,name:string,material:Material,rings:{p:Point[];h:number}[]){
  const positions:number[]=[],indices:number[]=[],uv:number[]=[];
  let previousEnd:number[]=[];
  let run=0;
  // Measure the textile down the crown and around the rubber nose. Equal-height
  // points either side of the crown are different points on the cut of cloth.
  function foldedLength(index:number){
    let distance=0;
    return rings.map((row,j)=>{
      if(j){const prev=rings[j-1],a=prev.p[index],b=row.p[index];
        distance+=Math.hypot(a[0]-b[0],a[1]-b[1],row.h-prev.h);}
      return distance;
    });
  }
  let leftFold=foldedLength(0);
  for(let i=0;i<rings[0].p.length-1;i++){
    // At a pocket heel the rear seam is almost a point. Meter the cut along the
    // longest folded section so the nap also has a physical texel size on the jaw.
    const d=Math.max(...rings.map(({p})=>Math.hypot(p[i][0]-p[i+1][0],p[i][1]-p[i+1][1])));
    const leftSide:number[]=[],rightSide:number[]=[],rightFold=foldedLength(i+1);
    for(let j=0;j<rings.length;j++){
      const {p,h}=rings[j],left=p[i],right=p[i+1];
      // The cloth crown carries continuously around a jaw. Only the rubber's striking faces have a crease.
      if(i>0&&j<5)leftSide.push(previousEnd[j]);
      else{
        leftSide.push(positions.length/3);positions.push(left[0],h,-left[1]);
        uv.push(run*4,leftFold[j]*4);
      }
      rightSide.push(positions.length/3);positions.push(right[0],h,-right[1]);
      uv.push((run+d)*4,rightFold[j]*4);
    }
    for(let j=1;j<rings.length;j++)
      indices.push(leftSide[j-1],rightSide[j-1],rightSide[j],leftSide[j-1],rightSide[j],leftSide[j]);
    previousEnd=rightSide;leftFold=rightFold;
    run+=d;
  }
  return mesh(scene,name,material,positions,indices,uv);
}

/** A round rod or cord sweeping a polyline in canonical table coordinates. */
export function tube(scene:Scene,name:string,material:Material,path:[number,number,number][],radius:number,sides=8){
  const curve=path.map(([x,y,h])=>world(x,y,h));
  const positions:number[]=[],indices:number[]=[],uv:number[]=[];
  for(let k=0;k<curve.length;k++){
    const dir=curve[Math.min(curve.length-1,k+1)].subtract(curve[Math.max(0,k-1)]).normalize();
    const axis=Math.abs(dir.y)>.94?Vector3.Right():Vector3.Up();
    const radial=Vector3.Cross(dir,axis).normalize(),tangent=Vector3.Cross(dir,radial).normalize();
    for(let i=0;i<sides;i++){
      const angle=2*Math.PI*i/sides,p=curve[k].add(radial.scale(radius*Math.cos(angle))).add(tangent.scale(radius*Math.sin(angle)));
      positions.push(p.x,p.y,p.z);uv.push(k/(curve.length-1),i/sides);
      if(k+1<curve.length){const a=k*sides+i,b=k*sides+(i+1)%sides;indices.push(a,b,b+sides,a,b+sides,a+sides);}
    }
  }
  return mesh(scene,name,material,positions,indices,uv);
}

export function box(scene: Scene, name: string, mat: Material, w: number, l: number, h: number, x: number, y: number, z: number) {
  const result = CreateBox(name,{width:w, depth:l, height:h},scene);
  result.position.copyFromFloats(x,z,-y); result.material=mat; result.isPickable=false;
  return result;
}

export function mergeStatic(scene: Scene, startIndex: number) {
  const groups = new Map<string, Mesh[]>();
  const merged: Mesh[] = [];
  for (const item of scene.meshes.slice(startIndex)) {
    if (!(item instanceof Mesh) || !item.material) continue;
    if(item.hasThinInstances){item.freezeWorldMatrix();merged.push(item);continue;}
    const key=item.material.uniqueId+"/"+(item.metadata?.cutaway??"fixed")+"/"+item.isVerticesDataPresent("color");
    const group=groups.get(key)??[];group.push(item);groups.set(key,group);
  }
  for (const group of groups.values()) {
    const material=group[0].material!,metadata=group[0].metadata;
    const result = group.length === 1 ? group[0] : Mesh.MergeMeshes(group,true,true);
    if (!result) continue;
    result.metadata=metadata;result.name = material.name; result.isPickable=false; result.freezeWorldMatrix(); merged.push(result);
  }
  return merged;
}
