// Complete the editable interchange geometry. The runtime computes tangent frames from UV derivatives.
export function completeGeometry(document,binary){
  const slices=[binary],views=document.bufferViews,accessors=document.accessors,cache=new Map()
  let byteLength=binary.length,missingNormals=0,tangentSets=0
  function accessor(index){
    const a=accessors[index],v=views[a.bufferView],components={SCALAR:1,VEC2:2,VEC3:3,VEC4:4}[a.type]
    const size={5121:1,5123:2,5125:4,5126:4}[a.componentType],stride=v.byteStride??components*size
    const base=(a.byteOffset??0)+(v.byteOffset??0)
    return {count:a.count,read(i,k){const off=base+i*stride+k*size;return a.componentType===5126?binary.readFloatLE(off):binary.readUIntLE(off,size)},
      write(i,k,x){binary.writeFloatLE(x,base+i*stride+k*size)}}
  }
  const read=(a,i)=>[a.read(i,0),a.read(i,1),a.read(i,2)]
  const sub=(a,b)=>a.map((x,k)=>x-b[k])
  const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
  const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]
  const unit=v=>{const n=Math.hypot(...v);return n>1e-9?v.map(x=>x/n):null}
  for(const mesh of document.meshes)for(const prim of mesh.primitives){
    const at=prim.attributes
    if((prim.mode??4)!==4||prim.indices===undefined||at.NORMAL===undefined)continue
    for(const id of Object.values(at))views[accessors[id].bufferView].target=34962
    views[accessors[prim.indices].bufferView].target=34963
    const pos=accessor(at.POSITION),norm=accessor(at.NORMAL),index=accessor(prim.indices)
    // Earcut may omit collinear vertices. Assign these the adjacent authored normal so
    // even vertices unused by a rendered triangle meet glTF's vector requirements.
    let fallback=[0,1,0]
    for(let i=0;i<norm.count;i++){const n=unit(read(norm,i));if(n){fallback=n;break}}
    for(let i=0;i<norm.count;i++){
      const n=read(norm,i),length=Math.hypot(...n)
      if(length<1e-6){for(let k=0;k<3;k++)norm.write(i,k,fallback[k]);missingNormals++}
      else if(Math.abs(length-1)>1e-5)for(let k=0;k<3;k++)norm.write(i,k,n[k]/length)
      else fallback=n
    }
    const mat=document.materials?.[prim.material]
    const map=mat?.normalTexture??mat?.extensions?.KHR_materials_clearcoat?.clearcoatNormalTexture
    if(!map||at.TANGENT!==undefined)continue
    const uvId=at['TEXCOORD_'+(map.extensions?.KHR_texture_transform?.texCoord??map.texCoord??0)]
    if(uvId===undefined)continue
    const key=[at.POSITION,at.NORMAL,uvId,prim.indices].join('/')
    if(cache.has(key)){at.TANGENT=cache.get(key);continue}
    const uv=accessor(uvId),sums=new Float64Array(pos.count*6)
    for(let i=0;i<index.count;i+=3){
      const a=index.read(i,0),b=index.read(i+1,0),c=index.read(i+2,0)
      const ba=sub(read(pos,b),read(pos,a)),ca=sub(read(pos,c),read(pos,a))
      const u1=uv.read(b,0)-uv.read(a,0),v1=uv.read(b,1)-uv.read(a,1)
      const u2=uv.read(c,0)-uv.read(a,0),v2=uv.read(c,1)-uv.read(a,1)
      const det=u1*v2-u2*v1
      if(Math.abs(det)<1e-10)continue
      const weight=Math.hypot(...cross(ba,ca))/det
      for(const v of [a,b,c])for(let k=0;k<3;k++){
        sums[6*v+k]+=(ba[k]*v2-ca[k]*v1)*weight
        sums[6*v+3+k]+=(ca[k]*u1-ba[k]*u2)*weight
      }
    }
    const tangent=Buffer.alloc(pos.count*16)
    for(let i=0;i<pos.count;i++){
      const n=read(norm,i),s=Array.from(sums.subarray(i*6,i*6+3)),b=Array.from(sums.subarray(i*6+3,i*6+6))
      const projected=dot(n,s)
      const t=unit(s.map((x,k)=>x-n[k]*projected))??unit(cross(n,Math.abs(n[0])<.8?[1,0,0]:[0,1,0]))
      const sign=dot(cross(n,t),b)<0?-1:1
      for(let k=0;k<3;k++)tangent.writeFloatLE(t[k],i*16+k*4)
      tangent.writeFloatLE(sign,i*16+12)
    }
    const view=views.push({buffer:0,byteOffset:byteLength,byteLength:tangent.length,target:34962})-1
    const id=accessors.push({bufferView:view,componentType:5126,count:pos.count,type:'VEC4'})-1
    at.TANGENT=id;cache.set(key,id);slices.push(tangent);byteLength+=tangent.length;tangentSets++
  }
  document.buffers[0].byteLength=byteLength
  return {binary:Buffer.concat(slices),missingNormals,tangentSets}
}
