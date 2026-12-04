import type { Scene } from '@babylonjs/core/scene'
import { Mesh } from '@babylonjs/core/Meshes/mesh'
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial'
import { Texture } from '@babylonjs/core/Materials/Textures/texture'
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'

/** Sample precomputed contact and sky visibility in the actual wall's elevation, across mouldings and joins. */
export function wallIllumination(scene: Scene, first: number, snooker: boolean,
  width: number, length: number, floor: number, ceiling: number) {
  const urls = [new URL('../assets/club-pool-wall-visibility.png',import.meta.url),
    new URL('../assets/club-snooker-wall-visibility.png',import.meta.url)]
  const map = new Texture(urls[snooker ? 1 : 0].href, scene)
  map.gammaSpace = false
  map.coordinatesIndex = 1
  map.wrapU = map.wrapV = Texture.CLAMP_ADDRESSMODE
  for (const mesh of scene.meshes.slice(first)) {
    if (!(mesh instanceof Mesh) || !(mesh.material instanceof PBRMaterial) ||
      mesh.material.needAlphaBlending() || mesh.material.ambientTexture) continue
    const matrix=mesh.computeWorldMatrix(true), center=mesh.getBoundingInfo().boundingBox.centerWorld
    const depths=[width+center.x,width-center.x,length-center.z,length+center.z]
    const near=Math.min(...depths), wall=depths.indexOf(near), long=wall<2
    const vertices=mesh.getVerticesData(VertexBuffer.PositionKind)
    if (!vertices) continue
    const uv=new Float32Array(vertices.length*2/3), p=new Vector3()
    for(let i=0,j=0; i<vertices.length; i+=3) {
      if(near>.55 || center.y>ceiling-.08) {uv[j++]=.5;uv[j++]=.5;continue}
      Vector3.TransformCoordinatesFromFloatsToRef(vertices[i],vertices[i+1],vertices[i+2],matrix,p)
      const u=Math.max(0,Math.min(1,.5+(long?-p.z:p.x)/(2*(long?length:width))))
      const v=Math.max(0,Math.min(1,(p.y-floor)/(ceiling-floor)))
      uv[j++]=((wall%2)*246+3+240*u)/492
      uv[j++]=(Math.floor(wall/2)*126+3+120*v)/252
    }
    if (!mesh.isVerticesDataPresent(VertexBuffer.UVKind)) mesh.setVerticesData(VertexBuffer.UVKind,uv)
    mesh.setVerticesData(VertexBuffer.UV2Kind,uv)
    mesh.material.lightmapTexture=map
    mesh.material.useLightmapAsShadowmap=true
  }
}
