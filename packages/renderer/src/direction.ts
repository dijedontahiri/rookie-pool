import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import { Camera } from '@babylonjs/core/Cameras/camera'
import type { FreeCamera } from '@babylonjs/core/Cameras/freeCamera'
import { TABLES,type Ball,type Sport } from '../../domain'
import type {VenueId} from '../../domain/club-room'
import { world } from './geometry'
import type { ReplayAngle } from './replay-director'

export type ClubStage='home'|'setup'|'venue'|'club'|'practice'|'match'|'replay'|'result'
/** Opening camera positions in the built room, in metres from the centre of the slate. */
export function entranceWide(cam:FreeCamera,venue:VenueId,sport:Sport,progress:number) {
  const {width,length}=TABLES[sport],w=width/2,l=length/2
  const p=progress*progress*(3-2*progress)
  cam.mode=Camera.PERSPECTIVE_CAMERA;cam.upVector.copyFromFloats(0,1,0)
  if(venue==='arena'){
    cam.fov=.90;cam.position.copyFrom(world(w+1.84-.81*p,-l-1.91+.31*p,1.50-.32*p))
    cam.setTarget(world(-.34,.30,.16-.10*p))
  }else if(venue==='foundry'){
    // Look across the grain of the factory floor to the tall glazing; track past the side pocket.
    cam.fov=.85;cam.position.copyFrom(world(w+1.48,.12-.76*p,.58-.09*p))
    cam.setTarget(world(-.36,.42-.19*p,.13))
  }else{
    // Approach from the head rail with the gallery bay and its practicals behind the table.
    cam.fov=.82;cam.position.copyFrom(world(w+.75-.53*p,-l-1.31+.23*p,.55+.12*p))
    cam.setTarget(world(-.36,.27,.14))
  }
}
/** A short lateral slider move across the object ball, measured in metres. */
export function homeLeadIn(camera:FreeCamera,progress:number){
  const t=Math.min(1,Math.max(0,progress)),remaining=1-t*t*(3-2*t)
  const target=camera.getTarget().clone()
  camera.position.addInPlaceFromFloats(.115*remaining,.032*remaining,-.078*remaining)
  camera.setTarget(target);camera.fov*=1+.045*remaining
}
/** Menus frame the interrupted game and its actual balls. Returning restores the playing lens. */
export function stageShot(cam:FreeCamera,stage:ClubStage,balls:readonly Ball[],sport:Sport,angle:number,venue:VenueId='club',inspectRail=false){
  const profile=TABLES[sport],r=profile.radius
  if(stage==='result'){
    const aspect = cam.getEngine().getAspectRatio(cam), portrait = aspect < .9
    cam.mode = Camera.PERSPECTIVE_CAMERA
    cam.upVector.copyFrom(Vector3.Up())
    const side = profile.width / 2 + (venue === 'arena' ? 1.65 : 1.34)
    const end = profile.length / 2 + (venue === 'foundry' ? .84 : 1.25)
    cam.position.copyFrom(world(side,-end,venue === 'arena' ? 1.20 : 1.00))
    const subject = world(0,0,-.075), axis = subject.subtract(cam.position), distance = axis.length()
    const right = Vector3.Cross(axis,Vector3.Up()).normalize(), up = Vector3.Cross(right,axis).normalize()
    const arenaWide = venue === 'arena' && !portrait
    const height = Math.tan((arenaWide ? .98 : .86) / 2) * Math.max(1,.94 / aspect)
    cam.fov = 2 * Math.atan(height)
    // Leave the lower portrait area or the left side of a TV free for the result card.
    const offset = portrait ? 0 : Math.min(.34,aspect*.18) * distance * height
    const target = subject.subtract(right.scale(offset))
    if (portrait) target.subtractInPlace(up.scale(.45 * distance * height))
    else if (arenaWide) target.addInPlace(up.scale(.12 * distance * height))
    cam.setTarget(target)
    return
  }
  if(stage==='home'){
    const portrait=cam.getEngine().getAspectRatio(cam)<1
    cam.mode=Camera.PERSPECTIVE_CAMERA;cam.upVector.copyFrom(Vector3.Up())
    const hero=balls.find(b=>b.id===(sport==='snooker'?21:8)&&!b.pocketed)??balls.find(b=>!b.pocketed)
    const x=hero?.x??0,y=hero?.y??profile.length*.25
    const subject=world(x,y,r)
    cam.position.copyFrom(world(x+(portrait?.19:.27),y+(portrait?.61:.43),portrait?.145:.125))
    const axis=subject.subtract(cam.position).normalize()
    const right=Vector3.Cross(axis,Vector3.Up()).normalize()
    cam.fov=portrait?.83:.56
    const target=subject.subtract(right.scale(portrait?.043:.117))
    target.y+=portrait?.014:.013
    cam.setTarget(target);return
  }
  if(stage==='setup'){
    // Fit the manufactured table inside the visible preview, including its legs.
    // The UI gives this same canvas the actual dimensions of the uncovered viewport.
    const aspect=cam.getEngine().getAspectRatio(cam),target=world(0,0,-.13)
    const back=world(.90,-.56,.63).normalize()
    const right=Vector3.Cross(Vector3.Up(),back).normalize(),up=Vector3.Cross(back,right).normalize()
    const tanY=Math.tan(.77/2),tanX=aspect*tanY
    let distance=0
    for(const x of [-1,1])for(const y of [-1,1])for(const height of [-.70,.08]){
      const offset=world(x*(profile.width/2+.14),y*(profile.length/2+.14),height).subtract(target)
      const depth=Vector3.Dot(offset,back)
      distance=Math.max(distance,depth+Math.abs(Vector3.Dot(offset,right))*1.17/tanX,
        depth+Math.abs(Vector3.Dot(offset,up))*1.17/tanY)
    }
    cam.mode=Camera.PERSPECTIVE_CAMERA;cam.upVector.copyFrom(Vector3.Up());cam.fov=.77
    cam.position.copyFrom(target).addInPlace(back.scale(distance));cam.setTarget(target);return
  }
  if(stage==='venue'){
    const arena=venue==='arena',portrait=cam.getEngine().getAspectRatio(cam)<.9
    cam.mode=Camera.PERSPECTIVE_CAMERA;cam.fov=portrait?1.15:arena?.89:.82
    cam.upVector.copyFrom(Vector3.Up())
    if(inspectRail){
      const nose=profile.width/2
      cam.fov=portrait?.91:.67
      cam.position.copyFrom(world(nose+.278,-.58,portrait?.315:.251))
      cam.setTarget(world(nose-.075,.061,.012));return
    }
    cam.position.copyFrom(world(profile.width/2+(arena?1.67:1.48),-profile.length/2-(arena?1.22:1.09),arena?1.04:.90))
    cam.setTarget(world(-profile.width*(arena?.57:.23),arena?.06:.23,arena?.18:.11));return
  }
  const cue=balls.find(b=>b.id===0&&!b.pocketed)
  const object=balls.find(b=>b.id===(sport==='pool'?8:21)&&!b.pocketed)??balls.find(b=>b.id>0&&!b.pocketed)
  const b=(stage==='club'?cue:object)??cue??object??{x:0,y:profile.length*.22}
  const spot=world(b.x,b.y,r),line=new Vector3(-Math.sin(angle),0,-Math.cos(angle))
  const across=Vector3.Cross(line,Vector3.Up()).normalize()
  const shots={
    club:{back:.82,side:.41,height:.19,fov:.65},
    practice:{back:.65,side:-.38,height:.29,fov:.66},
    match:{back:.88,side:.60,height:.20,fov:.63},
    replay:{back:.47,side:-.32,height:.12,fov:.68},
  }
  const lens=shots[stage]
  cam.mode=Camera.PERSPECTIVE_CAMERA;cam.fov=lens.fov;cam.upVector.copyFrom(Vector3.Up())
  cam.position.copyFrom(spot).subtractInPlace(line.scale(lens.back)).addInPlace(across.scale(lens.side));cam.position.y+=lens.height
  const view=spot.subtract(cam.position).normalize(),right=Vector3.Cross(view,Vector3.Up()).normalize()
  const offset=cam.position.subtract(spot).length()*.23
  cam.setTarget(spot.subtract(right.scale(offset)))
}

/** A real rail-side lens. The subject travels in table space and the camera trucks only part of that distance. */
export function replayShot(cam:FreeCamera,sport:Sport,angle:ReplayAngle){
  const {impact,subject,approach,kind}=angle
  const r=TABLES[sport].radius, contact=world(impact.x,impact.y,r)
  const motion=world(subject.x-impact.x,subject.y-impact.y,0)
  const direction=world(approach.x,approach.y,0)
  const cross=Vector3.Cross(Vector3.Up(),direction)
  cam.mode=Camera.PERSPECTIVE_CAMERA;cam.upVector.copyFrom(Vector3.Up())
  if(kind==='pocket'){
    const p=TABLES[sport].pockets.find(p=>p.id===angle.pocket)!
    const out=world(Math.sign(p.x),Math.sign(p.y),0).normalize()
    const along=Vector3.Cross(Vector3.Up(),out)
    // Keep the incoming line visible beside the physical jaw in both left and right corners.
    const side=Vector3.Dot(along,direction)>0?-1:1
    cam.position.copyFrom(contact).addInPlace(out.scale(.45)).addInPlace(along.scale(.27*side)).addInPlace(motion.scale(.44))
    cam.position.y=.34;cam.fov=.70
    cam.setTarget(contact.add(motion).subtract(out.scale(.10)))
  }else{
    const pack=kind==='pack'
    // A bank is viewed from its cushion side. A break keeps the head ball and the pack together.
    if(kind==='bank'&&Vector3.Dot(cross,contact)<0)cross.scaleInPlace(-1)
    cam.position.copyFrom(contact).addInPlace(cross.scale(pack ? .94 : .65)).subtractInPlace(direction.scale(pack ? .50 : .28)).addInPlace(motion.scale(.34))
    cam.position.y=pack ? .64 : .36;cam.fov=pack ? .80 : .73
    cam.setTarget(contact.add(motion).addInPlace(direction.scale(pack ? .09 : .025)))
  }
}
