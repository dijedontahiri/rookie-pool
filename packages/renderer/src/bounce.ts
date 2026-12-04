import type { VenueId } from '../../domain/club-room'
import { Texture } from '@babylonjs/core/Materials/Textures/texture'
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer'
import type { Mesh } from '@babylonjs/core/Meshes/mesh'
import type { Scene } from '@babylonjs/core/scene'
import type { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial'

const baked = {
  club: {
    pool: {
      floor: new URL('../assets/venue-pool-floor-ambient.png', import.meta.url).href,
      cloth: new URL('../assets/venue-pool-cloth-ambient.png', import.meta.url).href,
    },
    snooker: {
      floor: new URL('../assets/venue-snooker-floor-ambient.png', import.meta.url).href,
      cloth: new URL('../assets/venue-snooker-cloth-ambient.png', import.meta.url).href,
    },
  },
  foundry: {
    pool: {
      floor: new URL('../assets/foundry-venue-pool-floor-ambient.png', import.meta.url).href,
      cloth: new URL('../assets/foundry-venue-pool-cloth-ambient.png', import.meta.url).href,
    },
    snooker: {
      floor: new URL('../assets/foundry-venue-snooker-floor-ambient.png', import.meta.url).href,
      cloth: new URL('../assets/foundry-venue-snooker-cloth-ambient.png', import.meta.url).href,
    },
  },
  arena: {
    pool: {
      floor: new URL('../assets/arena-venue-pool-floor-ambient.png', import.meta.url).href,
      cloth: new URL('../assets/arena-venue-pool-cloth-ambient.png', import.meta.url).href,
    },
    snooker: {
      floor: new URL('../assets/arena-venue-snooker-floor-ambient.png', import.meta.url).href,
      cloth: new URL('../assets/arena-venue-snooker-cloth-ambient.png', import.meta.url).href,
    },
  },
}
export function ambientBounce(
  scene: Scene,
  snooker: boolean,
  surface: 'cloth' | 'floor',
  venue: VenueId = 'club',
) {
  const texture = new Texture(baked[venue][snooker ? 'snooker' : 'pool'][surface], scene)
  texture.gammaSpace = false
  texture.wrapU = texture.wrapV = Texture.CLAMP_ADDRESSMODE
  texture.coordinatesIndex = surface === 'floor' ? 1 : 0
  texture.anisotropicFilteringLevel = 4
  return texture
}
export function receiveBounce(mat: PBRMaterial, texture: Texture) {
  mat.ambientTexture = texture
  mat.ambientTextureStrength = 1
  mat.ambientTextureImpactOnAnalyticalLights = .42
}
/** Keep floor scans tiled while reading the Cycles bake in room-wide physical coordinates. */
export function floorUV(mesh: Mesh, width: number, length: number) {
  const vertices = mesh.getVerticesData(VertexBuffer.PositionKind)!
  const uv = new Float32Array((vertices.length * 2) / 3)
  for (let i = 0, j = 0; i < vertices.length; i += 3, j += 2) {
    uv[j] = 0.5 - vertices[i + 2] / length
    uv[j + 1] = 0.5 + vertices[i] / width
  }
  mesh.setVerticesData(VertexBuffer.UV2Kind, uv)
}
