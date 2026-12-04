import type {Scene} from '@babylonjs/core/scene'
import type {AssetContainer,InstantiatedEntries} from '@babylonjs/core/assetContainer'
import type {AbstractMesh} from '@babylonjs/core/Meshes/abstractMesh'
import {TransformNode} from '@babylonjs/core/Meshes/transformNode'
import {Texture} from '@babylonjs/core/Materials/Textures/texture'
import {StandardMaterial} from '@babylonjs/core/Materials/standardMaterial'
import {Color3} from '@babylonjs/core/Maths/math.color'
import type {ShadowGenerator} from '@babylonjs/core/Lights/Shadows/shadowGenerator'
import {LoadAssetContainerAsync} from '@babylonjs/core/Loading/sceneLoader'
import '@babylonjs/loaders/glTF/2.0/glTFLoader'
import {face} from './geometry'
import {roomBounds} from '../../domain/club-room'

const pieces=[
  {kind:'settee',model:new URL('../assets/club-settee.glb',import.meta.url).href,shadow:new URL('../assets/club-settee-floor-ao.png',import.meta.url).href,width:2.527167,depth:1.537751},
  {kind:'lounge-chair',model:new URL('../assets/club-lounge-chair.glb',import.meta.url).href,shadow:new URL('../assets/club-lounge-chair-floor-ao.png',import.meta.url).href,width:1.728811,depth:1.910352},
] as const

/** Two self-contained scanned assets, one shared chair geometry and three offline-baked floor footprints. */
export function createFurnishings(scene:Scene,shadowMap:ShadowGenerator){
  const mounts=['settee','lounge-chair','reading-chair'].map(name=>{
    const root=new TransformNode('club '+name+' placement',scene)
    root.metadata={category:'room',venueProp:true};return root
  })
  let closed=false
  const containers:AssetContainer[]=[],instances:InstantiatedEntries[]=[],casters:AbstractMesh[]=[]
  const materials:StandardMaterial[]=[]
  const setCasters=()=>{
    const map=shadowMap.getShadowMap();if(!map)return
    map.renderList??=[]
    for(const mesh of casters)if(!map.renderList.includes(mesh))map.renderList.push(mesh)
    map.resetRefreshCounter()
  }
  function fit(widthHalf:number,lengthHalf:number){
    if(closed)return
    const {width,length,floor}=roomBounds(widthHalf,lengthHalf)
    // Split the seating between the quiet ends. The main bay and its approach stay open.
    const poses=[
      [width-.56,floor,-length+1.30,-Math.PI/2],
      [-.77,floor,length-.64,Math.PI*.91],
      [width-.76,floor,length-1.04,-Math.PI*.76],
    ]
    for(const [i,root] of mounts.entries()){
      const [x,y,z,heading]=poses[i];root.position.set(x,y,z);root.rotation.y=heading;root.computeWorldMatrix(true)
    }
    setCasters()
  }
  const ready=Promise.all(pieces.map(async(def,index)=>{
    const asset=await LoadAssetContainerAsync(def.model,scene,{pluginExtension:'.glb'})
    if(closed){asset.dispose();return}
    containers.push(asset)
    for(const mesh of asset.meshes){mesh.isPickable=false;mesh.receiveShadows=true}
    const shade=new StandardMaterial(def.kind+' floor bounce',scene)
    const texture=new Texture(def.shadow,scene);texture.hasAlpha=true;texture.wrapU=texture.wrapV=Texture.CLAMP_ADDRESSMODE
    shade.diffuseTexture=texture;shade.useAlphaFromDiffuseTexture=true;shade.emissiveColor=Color3.White()
    // The room-wide Cycles bake carries broad occlusion; this small residual sharpens the contact edge at the feet.
    shade.alpha=.57;shade.disableLighting=true;shade.backFaceCulling=false;shade.disableDepthWrite=true;materials.push(shade)
    for(const seatIndex of index===0?[0]:[1,2]){
      const root=mounts[seatIndex]
      const instance=asset.instantiateModelsToScene(n=>root.name+' / '+n,false,{doNotInstantiate:false})
      instances.push(instance)
      for(const obj of instance.rootNodes){
        obj.parent=root;obj.metadata={...obj.metadata,venueProp:true,category:'room'}
        for(const mesh of obj.getChildMeshes()){
          mesh.isPickable=false;mesh.metadata={...mesh.metadata,venueProp:true,category:'room'}
          if(mesh.getTotalVertices()>0)casters.push(mesh)
        }
      }
      const w=def.width/2,d=def.depth/2
      const floor=face(scene,root.name+' floor occlusion',shade,[[-w,-d],[w,-d],[w,d],[-w,d]],.010,[],([x,y])=>[.5+x/def.width,.5+y/def.depth])
      floor.parent=root;floor.metadata={category:'room',venueProp:true}
    }
    setCasters()
  })).then(()=>{})
  function dispose(){
    if(closed)return;closed=true
    const map=shadowMap.getShadowMap()
    if(map?.renderList)map.renderList=map.renderList.filter(m=>!casters.includes(m))
    for(const entry of instances)entry.dispose()
    for(const root of mounts)root.dispose()
    for(const m of materials)m.dispose(false,true)
    for(const asset of containers)asset.dispose()
  }
  return {ready,fit,dispose}
}
