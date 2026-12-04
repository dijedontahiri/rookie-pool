import type {CircleOfConfusionPostProcess} from '@babylonjs/core/PostProcesses/circleOfConfusionPostProcess'
import { EngineStore } from '@babylonjs/core/Engines/engineStore'
import { Camera } from '@babylonjs/core/Cameras/camera'
import type { FreeCamera } from '@babylonjs/core/Cameras/freeCamera'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import { TABLES, type Sport } from '../../domain'
import { roomBounds, type VenueId } from '../../domain/club-room'
import type { TableView } from '../src'
import {seatedEye,worksStand} from '../src/spectator-seat'

type XYZ = [number,number,number]
type Shot = [eye:XYZ, target:XYZ, fov:number]

// Fixed physical cameras for comparing the same room, without a debug mesh or second scene.
export async function venueFrame(view:TableView,sport:Sport,venue:VenueId,part:string){
  const t=TABLES[sport],w=t.width/2,l=t.length/2,{width:rw,length:rl,floor}=roomBounds(w,l,venue)
  const corner:XYZ=[w+.048,.030,-l-.044],side:XYZ=[w+.074,.020,0]
  const seated=seatedEye(w,l,venue).asArray() as XYZ
  const shots:Record<string,Shot>={
    head:[[0,1.05,0],[0,.78,rl],.91],
    foot:[[0,1.05,0],[0,.78,-rl],.91],
    address:[[0,.23,l+.41],[0,.085,-l*.42],.65],
    corner:[[w-.30,.239,-l+.31],corner,.57],
    middle:[[w-.15,.186,.32],side,.64],
    rail:[[w+.50,.204,.35],[w+.100,-.035,0],.65],
    middleReceiver:[[w+.49,.005,.24],[w+.125,-.097,0],.65],
    cornerReceiver:[[w+.43,.083,-l-.43],[w+.106,-.072,-l-.106],.66],
    base:[[w+1.36,-.195,-l-.67],[0,-.43,-l*.61],.70],
    stand:[[rw-3.15,floor+1.58,1.12],[rw-1.05,floor+.91,-.13],.91],
    seats:venue==='arena'?[[-rw+2.98,floor+1.00,1.95],[-rw+1.85,floor+.68,.93],.72]:
      venue==='foundry'?[[rw-2.34,floor+worksStand.deckHeight+1.27,-1.89],[rw-worksStand.wallInset,floor+worksStand.deckHeight+.57,-.82],.73]:
      [[rw-1.50,floor+1.38,-rl+2.61],[rw-.56,floor+.57,-rl+1.30],.72],
    seated:[seated,[0,.08,0],.84],
    architecture:[[w+.45,.85,l+.57],[-rw+1.25,1.01,-rl+.78],.87],
    cue:[[.114,.081,l*.47],[0,.028,l*.54],.64],
  }
  const spec=shots[part]
  if(!spec)throw Error('Unknown venue view '+part)
  view.setCamera('cue')
  await view.setVenue(venue)
  while(view.cameraMoving())await new Promise(requestAnimationFrame)
  const scene=EngineStore.LastCreatedScene!
  await scene.whenReadyAsync()
  const camera=scene.activeCamera as FreeCamera
  camera.mode=Camera.PERSPECTIVE_CAMERA
  camera.minZ=.003;camera.fov=spec[2]
  camera.position.copyFrom(Vector3.FromArray(spec[0]));camera.upVector.copyFrom(Vector3.Up())
  camera.setTarget(Vector3.FromArray(spec[1]))
  const aperture=camera._postProcesses.find(p=>p?.name==='circleOfConfusion') as CircleOfConfusionPostProcess|undefined
  if(aperture)aperture.focusDistance=Vector3.Distance(camera.position,Vector3.FromArray(spec[1]))*1000
  view.presentFrame()
  const signs:number[][]=[]
  if(part==='foot'||part==='head'){
    const engine=scene.getEngine(),width=engine.getRenderWidth(),height=engine.getRenderHeight()
    for(const bank of [[.06,.14],[.86,.94]]){
      const horizontal=bank.map(x=>{
        const ray=scene.createPickingRay(width*x,height*.43,null,camera)
        return scene.pickWithRay(ray,m=>m.isEnabled()&&m.material?.name==='Meridian LED video modules')?.getTextureCoordinates()?.x
      })
      if(horizontal[0]===undefined||horizontal[1]===undefined||horizontal[0]>=horizontal[1])throw Error('Mirrored or missing '+part+' arena signage: '+JSON.stringify(horizontal))
      signs.push([horizontal[0],horizontal[1]])
    }
  }
  return {eye:spec[0],target:spec[1],signs,diagnostics:view.diagnostics()}
}
