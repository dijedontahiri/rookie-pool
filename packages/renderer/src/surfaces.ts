import { Texture } from '@babylonjs/core/Materials/Textures/texture'
import type { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial'
import type { Scene } from '@babylonjs/core/scene'

export function tiledMap(scene: Scene, url: string, linear = false) {
  const tex = new Texture(url, scene)
  tex.wrapU = tex.wrapV = Texture.WRAP_ADDRESSMODE
  tex.gammaSpace = !linear
  tex.anisotropicFilteringLevel = 8
  return tex
}

/** Linear ambient/roughness channels and tangent-space normals all share the measured surface UVs. */
export function surfaceResponse(
  scene: Scene,
  mat: PBRMaterial,
  orm: string,
  normal?: string,
  relief = 0.45,
) {
  const response = tiledMap(scene, orm, true)
  mat.metallicTexture = response
  mat.useAmbientOcclusionFromMetallicTextureRed = true
  mat.useRoughnessFromMetallicTextureGreen = true
  mat.useRoughnessFromMetallicTextureAlpha = false
  mat.useMetallnessFromMetallicTextureBlue = true
  if (normal) {
    mat.bumpTexture = tiledMap(scene, normal, true)
    mat.bumpTexture.level = relief
  }
  return response
}
