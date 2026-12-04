import { Color3 } from '@babylonjs/core/Maths/math.color'
import type { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial'
import { findFinish } from '../../club/catalog'

type CueParts = Record<'maple'|'ash'|'walnut'|'splice'|'ebony'|'brass'|'wrap'|'veneer',PBRMaterial>

// Match the catalogue stain to the photographed stock, retaining its variation along the shaft.
function stain(target: string, stockMean: Color3) {
  const dye = Color3.FromHexString(target).toLinearSpace()
  return new Color3(Math.min(1,dye.r/stockMean.r),Math.min(1,dye.g/stockMean.g),Math.min(1,dye.b/stockMean.b))
}

export function cueWardrobe(parts: CueParts) {
  const original = Object.values(parts).map(material => ({
    material, texture:material.albedoTexture, tint:material.albedoColor.clone(),
  }))
  const maple = parts.maple.albedoTexture, ash = parts.ash.albedoTexture
  const mean = {
    maple:Color3.FromInts(227,212,184).toLinearSpace(),
    ash:Color3.FromInts(172,149,125).toLinearSpace(),
    walnut:Color3.FromInts(138,106,80).toLinearSpace(),
  }
  function reset() {
    for(const {material,texture,tint} of original) {
      material.albedoTexture=texture
      material.albedoColor.copyFrom(tint)
    }
  }
  let selected='house'
  return {
    apply(id:string) {
      const finish=findFinish(id)
      if(finish.id===selected)return
      reset()
      selected=finish.id
      if(selected==='house')return
      const ashShaft=finish.timber==='ash'
      parts.maple.albedoTexture=ashShaft?ash:maple
      parts.maple.albedoColor=stain(finish.shaft,ashShaft?mean.ash:mean.maple)
      parts.ash.albedoColor=stain(finish.shaft,mean.ash)
      parts.walnut.albedoColor=stain(finish.body,mean.walnut)
      parts.splice.albedoColor=stain(finish.body,mean.walnut)
      parts.veneer.albedoColor=Color3.FromHexString(finish.inlay).toLinearSpace()
      parts.wrap.albedoColor=Color3.FromHexString(finish.grip).toLinearSpace()
      parts.ebony.albedoColor.copyFrom(parts.wrap.albedoColor)
      parts.brass.albedoColor=Color3.FromHexString(finish.metal).toLinearSpace()
    },
    dispose:reset,
  }
}
