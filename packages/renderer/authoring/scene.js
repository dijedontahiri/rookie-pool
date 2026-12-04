import {Vector3,Matrix} from '@babylonjs/core/Maths/math.vector'
import {CubeTexture} from '@babylonjs/core/Materials/Textures/cubeTexture'
import {FreeCamera} from '@babylonjs/core/Cameras/freeCamera'
import {EngineStore} from '@babylonjs/core/Engines/engineStore'
import {TransformNode} from '@babylonjs/core/Meshes/transformNode'
import {GLTF2Export} from '@babylonjs/serializers/glTF/2.0/index.js'
import {TABLES,createLayout} from '../../domain/index.ts'
import {GEOMETRY_HASHES,PROFILE_HASHES} from '../../physics/pins.ts'
import {createTableView} from '../src/index.ts'

const params=new URL(location.href).searchParams, sport=params.get('sport'), venue=params.get('venue')??'club'
if(!['club','foundry','arena'].includes(venue))throw Error('Unknown venue')
if(!['snooker','pool'].includes(sport))throw Error('Unknown sport')
const profile=TABLES[sport],rack=createLayout(sport,'rack')
const view=await createTableView(document.querySelector('canvas'),{sport,venue,backend:'webgl2',initial:{balls:rack,camera:'broadcast',aim:{angle:0,top:0,side:0,power:.42,visible:true,guide:false}}})
view.setClubScore({mode:'practice',left:0,right:0},false)
const scene=EngineStore.LastCreatedScene,active=scene.activeCamera
const manifest={sport,venue,profileId:profile.id,geometrySha256:GEOMETRY_HASHES[sport],profileSha256:PROFILE_HASHES[sport],widthM:profile.width,lengthM:profile.length,radiusM:profile.radius,coordinates:'glTF +X across, -Z toward foot, +Y above cloth; Blender +X across, +Y toward foot, +Z above cloth',rack,cameras:[],references:[]}
const group=(name,category)=>{const node=new TransformNode(name,scene);node.metadata={category,profileId:profile.id};return node}
const table=group('TableVisual','table'),room=group('RoomStatic','room'),balls=group('BallVisuals','balls'),cue=group('CueVisual','cue'),references=group('TableCollisionDebug','references')
for(const m of scene.meshes){
  if(m.isVisible===false||m.name.includes('prototype')||m.getClassName().includes('Lines'))continue
  const prop=m.name.includes('club-settee')||m.name.includes('club-lounge-chair')
  const category=m.metadata?.artistRoom||m.metadata?.venueProp||prop?'room':/^ball (?:\d+|contact shadows)$/.test(m.name)?'balls':(m.parent?.name.endsWith('measured cue')||m.parent?.name==='playing cue'||m.parent?.name==='maple playing cue'||m.name.includes('cue shadow'))?'cue':'table'
  const original=m.name
  m.metadata={...(m.metadata||{}),artistRoom:undefined,category,sourcePart:original,profileId:profile.id}
  if(!m.parent)m.parent={table,room,balls,cue}[category]
  else if(category==='cue'&&m.parent.name==='maple playing cue')m.parent.parent=cue
}
for(const t of scene.transformNodes){
  if(t.metadata?.venueProp&&!t.parent)t.parent=room
  if(t.name==='playing cue'&&!t.parent){t.parent=cue;t.metadata={category:'cue',profileId:profile.id}}
}
function reference(name,u,v,h,kind){
  const n=new TransformNode(name,scene);n.parent=references;n.position.set(u,h,-v);n.metadata={category:'references',kind,canonical:[u,v,h],profileId:profile.id}
  manifest.references.push({name,kind,canonical:[u,v,h]})
}
for(const [index,seg] of profile.cushions.entries())for(const [side,x,y] of [['a',seg.ax,seg.ay],['b',seg.bx,seg.by]]){
  reference('nose.'+seg.kind+'.'+index+'.'+side,x,y,profile.radius*1.30,'cushion-'+seg.kind)
}
for(const pocket of profile.pockets){
  reference('pocket.'+pocket.id,pocket.x,pocket.y,0,'pocket-center')
  reference('drop.'+pocket.id+'.a',pocket.drop[0],pocket.drop[1],0,'drop-line');reference('drop.'+pocket.id+'.b',pocket.drop[2],pocket.drop[3],0,'drop-line')
}
reference('spot.center',0,0,0,'spot');reference('spot.head',0,-profile.length/4,0,'spot');reference('spot.foot',0,profile.length/4,0,'spot')
if(sport==='snooker')for(const b of rack.filter(x=>x.id>=16))reference('spot.'+['yellow','green','brown','blue','pink','black'][b.id-16],b.x,b.y,0,'spot')
for(const n of scene.meshes.filter(m=>m.metadata?.cutaway&&(m.name.endsWith('gallery')||m.name==='wall substrate'||m.name==='opal diffuser'))){
  n.computeWorldMatrix(true);const p=n.getBoundingInfo().boundingBox.centerWorld;reference('obstruction.'+n.name+'.'+n.metadata.cutaway+'.'+manifest.references.length,p.x,-p.z,p.y,'camera-cutaway')
}
function camera(mode){
  view.setCamera(mode);view.presentFrame()
  if(manifest.cameras.some(c=>c.name===mode))return
  const snapshot={name:mode,worldMatrix:active.getViewMatrix(true).clone().invert().asArray(),position:active.position.asArray(),target:active.getTarget().asArray(),up:active.upVector.asArray(),hiddenCutaways:[...new Set(scene.meshes.filter(m=>m.metadata?.cutaway&&!m.isEnabled()).map(m=>m.metadata.cutaway))],fovY:active.fov,orthographic:active.mode===1,orthoWidth:active.orthoRight-active.orthoLeft,orthoHeight:active.orthoTop-active.orthoBottom,minZ:active.minZ,maxZ:active.maxZ}
  manifest.cameras.push(snapshot)
  const clone=new FreeCamera('QA.'+mode,active.position.clone(),scene);clone.mode=active.mode;clone.upVector.copyFrom(active.upVector);clone.setTarget(active.getTarget());clone.fov=active.fov;clone.orthoLeft=active.orthoLeft;clone.orthoRight=active.orthoRight;clone.orthoTop=active.orthoTop;clone.orthoBottom=active.orthoBottom;clone.metadata={category:'cameras',cameraPreset:mode}
}
async function exportGLB(){
  for(const mode of ['broadcast','overhead','cue'])camera(mode)
  // The authoring file includes every wall, even those a single broadcast view cuts away.
  for(const mesh of scene.meshes)if(mesh.metadata?.cutaway)mesh.setEnabled(true)
  const result=await GLTF2Export.GLBAsync(scene,sport,{exportUnusedUVs:true,removeNoopRootNodes:false,metadataSelector:m=>m,
    shouldExportNode:n=>n!==active&&n.isEnabled()&&n.isVisible!==false&&!n.name.includes('prototype')&&!n.getClassName().includes('Lines')&&n.getClassName()!=='HemisphericLight'})
  const blob=result.files?.[sport+'.glb']??result.glTFFiles?.[sport+'.glb']
  if(!(blob instanceof Blob))throw Error('Missing GLB from serializer')
  const data=await new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(String(r.result).split(',')[1]);r.onerror=no;r.readAsDataURL(blob)})
  return {manifest,data}
}
manifest.areaLights=scene.lights.filter(l=>l.getClassName()==='RectAreaLight'&&l.isEnabled()).map(l=>{
  const pos=l.parent?l.parent.getAbsolutePosition().add(l.position):l.position
  const rig=l.parent?.computeWorldMatrix(true)??Matrix.Identity()
  const axes=[Vector3.Right(),Vector3.Up(),new Vector3(0,0,1)].map(axis=>Vector3.TransformNormal(axis,rig).normalize().asArray())
  return {name:l.name,position:pos.asArray(),axes,width:l.width,height:l.height,intensity:l.intensity,color:l.diffuse.asArray()}
})
async function compareBounce({room,balls}){
  const load=url=>new Promise((ok,no)=>{
    const texture=CubeTexture.CreateFromPrefilteredData(url,scene)
    texture.rotationY=0
    if(texture.isReady()){ok(texture);return}
    const timer=setTimeout(()=>no(Error('Baked cube did not load')),10000)
    texture.onLoadObservable.addOnce(()=>{clearTimeout(timer);ok(texture)})
  })
  const [roomProbe,ballProbe]=await Promise.all([load(room),load(balls)])
  scene.environmentTexture=roomProbe
  for(const material of scene.materials)if(material.name.startsWith('phenolic '))material.reflectionTexture=ballProbe
  await scene.whenReadyAsync(true);view.presentFrame()
}
window.artist={camera,exportGLB,compareBounce}
