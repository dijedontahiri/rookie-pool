import type {AbstractMesh} from '@babylonjs/core/Meshes/abstractMesh'
import {ShadowGenerator} from '@babylonjs/core/Lights/Shadows/shadowGenerator'
import { PointLight } from '@babylonjs/core/Lights/pointLight'
import { SpotLight } from '@babylonjs/core/Lights/spotLight'
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial'
import { roomBounds, type VenueId } from '../../domain/club-room'
import { Color3 } from '@babylonjs/core/Maths/math.color'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import { TransformNode } from '@babylonjs/core/Meshes/transformNode'
import { RectAreaLight } from '@babylonjs/core/Lights/rectAreaLight'
import { Tools } from '@babylonjs/core/Misc/tools'
import type { Scene } from '@babylonjs/core/scene'

// Resolve Babylon's LTC table through the same fingerprinted offline pack as the venue.
const lookup = 'https://assets.babylonjs.com/core/areaLights/areaLightsLTC.bin'
const localLookup = new URL('../assets/areaLightsLTC.bin', import.meta.url).href
const resolve = Tools.PreprocessUrl
Tools.PreprocessUrl = (url) => resolve(url === lookup ? localLookup : url)

/** The emitting plane faces down (-Z before the rig's pitch), along the table axis. */
export function tableLamp(scene: Scene, name: string, x:number, z:number, tint:string, strength:number) {
  const rig = new TransformNode(name+' suspension', scene)
  rig.position.copyFromFloats(x,1.48,z)
  rig.rotation.x = -Math.PI/2
  const light = new RectAreaLight(name, Vector3.Zero(), .46, 1.16, scene)
  light.parent=rig
  light.diffuse=Color3.FromHexString(tint)
  light.specular=Color3.White().scale(.32)
  light.intensity=strength
  return light
}

/** The warm fittings illuminate the room independently of the match lighting on the cloth. */
export function galleryLights(scene:Scene){
  const lamps=[-2.65,2.65].map((z,i)=>{
    const lamp=new PointLight('gallery sconce '+(i+1),new Vector3(0,.82,z),scene)
    lamp.diffuse=Color3.FromHexString('#ffe0ae');lamp.intensity=1.1;lamp.range=2.2;lamp.radius=.084
    lamp.specular=Color3.FromHexString('#554638');lamp.renderPriority=1;return lamp
  })
  const carpetLights=[-1,1].map(side=>{
    const position=new Vector3(side*3.05,2.72,-side*.80)
    const aim=new Vector3(side*1.26,-.788,side*.31).subtract(position).normalize()
    const fixture=new SpotLight('broadcast aisle wash',position,aim,1.69,1.35,scene)
    fixture.diffuse=Color3.FromHexString('#f4eeff');fixture.specular=Color3.Black()
    fixture.intensity=41;fixture.range=8.5;fixture.renderPriority=4
    return fixture
  })
  const seatingFill=new PointLight('light spill from match grid',new Vector3(0,2.64,0),scene)
  seatingFill.diffuse=Color3.FromHexString('#dfebfa');seatingFill.specular=Color3.FromHexString('#b1bbca')
  seatingFill.intensity=13;seatingFill.radius=.81;seatingFill.range=10;seatingFill.renderPriority=4
  const bayMount=new TransformNode('bay aperture',scene)
  bayMount.rotation.y=-Math.PI/2
  const sky=new RectAreaLight('sky from the bay',Vector3.Zero(),2.28,1.62,scene)
  sky.parent=bayMount;sky.diffuse=Color3.FromHexString('#d5e7ef');sky.intensity=5.2
  const reading=new PointLight('reading lamp',new Vector3(0,.055,0),scene)
  reading.diffuse=Color3.FromHexString('#ffce8e');reading.intensity=3.1;reading.range=1.55;reading.radius=.145
  reading.specular=Color3.FromHexString('#6f5c42');reading.renderPriority=2
  // A finite beam enters from the terrace. The jambs, glazing bars and ironwork make its shadows.
  const direction=new Vector3(.90,-.50,-.24).normalize()
  const daylight=new SpotLight('daylight through the gallery bay',Vector3.Zero(),direction,.83,2,scene)
  daylight.diffuse=Color3.FromHexString('#fff2dd')
  daylight.intensity=135;daylight.range=13;daylight.radius=.58;daylight.renderPriority=3
  const windowShadows=new ShadowGenerator(1024,daylight)
  windowShadows.useContactHardeningShadow=true;windowShadows.contactHardeningLightSizeUVRatio=.054
  windowShadows.filteringQuality=ShadowGenerator.QUALITY_MEDIUM
  daylight.shadowMinZ=1.5;daylight.shadowMaxZ=13;windowShadows.bias=.00032;windowShadows.normalBias=.002
  windowShadows.setDarkness(.40)
  const windowMap=windowShadows.getShadowMap()!;windowMap.refreshRate=0
  return (halfWidth:number,halfLength:number,venue:VenueId='club')=>{
    const {width,length}=roomBounds(halfWidth,halfLength,venue)
    const architecture=scene.meshes.filter(m=>(m.metadata?.room||m.metadata?.venueProp)&&m.getTotalVertices()>0)
    const arena=venue==='arena',foundry=venue==='foundry'
    seatingFill.setEnabled(arena)
    seatingFill.includedOnlyMeshes=architecture.filter(m=>m.name.startsWith('grandstand '))
    for(const light of carpetLights){
      light.setEnabled(arena)
      light.includedOnlyMeshes=architecture.filter(m=>m.material?.name.endsWith('arena carpet'))
    }
    bayMount.position.set(-width-.10,.72,0);sky.setEnabled(venue==='club')
    sky.intensity=1.13;sky.diffuse=Color3.FromHexString('#a1c6e2')
    sky.includedOnlyMeshes=scene.meshes.filter(m=>!m.metadata?.room&&!m.metadata?.venueProp&&m.getTotalVertices()>0 && m.material instanceof PBRMaterial)
    for(const mesh of sky.includedOnlyMeshes)if(mesh.material instanceof PBRMaterial)mesh.material.maxSimultaneousLights=Math.max(mesh.material.maxSimultaneousLights,6)
    for(const [i,lamp] of lamps.entries()){
      if(arena)lamp.position.set((i?1:-1)*width*.36,2.1,(i?1:-1)*(length-2.0))
      else lamp.position.set(-width+.22,foundry?1.14:.82,(i?1:-1)*2.65)
      lamp.diffuse=Color3.FromHexString(arena?(i?'#e6e9f8':'#ffe0b1'):foundry?'#ffc98f':'#ffe0ae')
      lamp.intensity=arena?16:foundry?6.9:9.4;lamp.range=arena?6.9:foundry?4.1:3.4
      lamp.includedOnlyMeshes=architecture
    }
    reading.position.set(width-.64,.055,.84)
    reading.setEnabled(venue==='club');daylight.setEnabled(!arena)
    daylight.diffuse=Color3.FromHexString(foundry?'#ffdfb8':'#9cbfe4');daylight.intensity=foundry?139:28;daylight.specular=Color3.Black()
    reading.includedOnlyMeshes=architecture.filter(m=>m.material?.name!=='pleated amber linen')
    daylight.position.copyFromFloats(-width-.40,foundry?1.30:.46,.30).subtractInPlace(direction.scale(4.3))
    daylight.includedOnlyMeshes=architecture.filter(m=>m.material instanceof PBRMaterial && !m.material.needAlphaBlending())
    for(const mesh of daylight.includedOnlyMeshes)if(mesh.material instanceof PBRMaterial)mesh.material.maxSimultaneousLights=Math.max(mesh.material.maxSimultaneousLights,6)
    windowMap.renderList=scene.meshes.filter(m=>m.getTotalVertices()>0 && !m.metadata?.cutaway
      && m.material instanceof PBRMaterial && !m.material.needAlphaBlending() && !m.name.startsWith('ball ') && !m.parent?.name.includes('measured cue'))
    windowMap.resetRefreshCounter()
    for(const mesh of architecture){
      const material=mesh.material
      if(material instanceof PBRMaterial)material.maxSimultaneousLights=7
    }
  }
}

/** Balls and the deployed rest share the table downlight. Architecture has a separate static pass. */
export function movingBallShadows(scene:Scene){
  const lamp=new SpotLight('downlight over baize',new Vector3(-.40,1.90,.54),new Vector3(.40,-1.90,-.54).normalize(),2.13,1,scene)
  lamp.diffuse=Color3.FromHexString('#fff1d6');lamp.specular=Color3.Black()
  lamp.intensity=2.9;lamp.range=5.2;lamp.radius=.13;lamp.shadowMinZ=.18;lamp.shadowMaxZ=4.65
  const shadows=new ShadowGenerator(1024,lamp)
  shadows.useContactHardeningShadow=true;shadows.contactHardeningLightSizeUVRatio=.029
  shadows.filteringQuality=ShadowGenerator.QUALITY_LOW;shadows.bias=.00011;shadows.normalBias=.00012
  const map=shadows.getShadowMap()!
  map.refreshRate=0
  function fit(balls:AbstractMesh[]){
    const surfaces=new Set(['playing cloth','upholstered cushion','oiled walnut','brushed nickel rail casting'])
    lamp.includedOnlyMeshes=scene.meshes.filter(m=>m.material&&surfaces.has(m.material.name))
    for(const mesh of lamp.includedOnlyMeshes)if(mesh.material instanceof PBRMaterial)mesh.material.maxSimultaneousLights=Math.max(mesh.material.maxSimultaneousLights,5)
    map.renderList=balls;map.resetRefreshCounter()
  }
  return {fit,moved:()=>map.resetRefreshCounter(),setQuality(enabled:boolean){lamp.shadowEnabled=enabled;if(enabled)map.resetRefreshCounter()}}
}
