import { Camera } from '@babylonjs/core/Cameras/camera'
import type { FreeCamera } from '@babylonjs/core/Cameras/freeCamera'
import { Quaternion,Vector3 } from '@babylonjs/core/Maths/math.vector'

type Point = {x:number;y:number}
type Pose = {eye:Vector3;target:Vector3;up:Vector3;fov:number}
const clamp=(value:number,min:number,max:number)=>Math.max(min,Math.min(max,value))

/** Each framing gesture has its own finite lifetime. Looking around never changes the shot. */
export function createLens(canvas:HTMLCanvasElement,cam:FreeCamera,setup:()=>void,draw:()=>void,cancelIntro:()=>void){
  let zoom=1,yaw=0,pitch=0,frame=0,transition=0,drag:Point|null=null
  let pair:{distance:number;zoom:number;centre:Point;yaw:number;pitch:number}|null=null
  let ignoreCancel=false,suppressTouch=false
  const touches=new Map<number,Point>()
  const reduced=()=>matchMedia('(prefers-reduced-motion: reduce)').matches
  function mark(moving:boolean){
    if(moving)canvas.dataset.travelling='true';else delete canvas.dataset.travelling
  }
  function stop(){cancelAnimationFrame(transition);transition=0;cancelAnimationFrame(frame);frame=0;mark(false)}
  function request(){if(!frame)frame=requestAnimationFrame(()=>{frame=0;setup();draw()})}
  function sample():Pose{
    const eye=cam.position.clone(),target=cam.getTarget().clone()
    const fov=cam.mode===Camera.ORTHOGRAPHIC_CAMERA
      ?2*Math.atan((cam.orthoTop??1)/Math.max(.1,Vector3.Distance(eye,target))):cam.fov
    return {eye,target,up:cam.upVector.clone(),fov}
  }
  function travel(start:Pose,duration:number){
    stop()
    setup()
    if(reduced()||document.hidden){draw();return}
    const end=sample(),t0=performance.now()
    const from=start.eye.subtract(start.target),to=end.eye.subtract(end.target)
    const firstRange=Math.max(.001,from.length()),lastRange=Math.max(.001,to.length())
    from.scaleInPlace(1/firstRange);to.scaleInPlace(1/lastRange)
    const arc=Math.acos(clamp(Vector3.Dot(from,to),-1,1))
    const axis=Vector3.Cross(from,to)
    if(axis.lengthSquared()<1e-10)axis.copyFrom(Vector3.Cross(from,Math.abs(from.y)<.9?Vector3.Up():Vector3.Right()))
    axis.normalize()
    const tangentUp=(up:Vector3,back:Vector3)=>up.subtract(back.scale(Vector3.Dot(up,back))).normalize()
    const firstUp=tangentUp(start.up,from),lastUp=tangentUp(end.up,to)
    const carried=firstUp.applyRotationQuaternion(Quaternion.RotationAxis(axis,arc))
    const roll=Math.atan2(Vector3.Dot(to,Vector3.Cross(carried,lastUp)),Vector3.Dot(carried,lastUp))
    const orbit=Quaternion.Identity(),twist=Quaternion.Identity(),back=new Vector3(),up=new Vector3(),pivot=new Vector3()
    const logRange=Math.log(lastRange/firstRange),logFocal=Math.log(Math.tan(end.fov/2)/Math.tan(start.fov/2))
    mark(true)
    function step(now:number){
      if(now-t0>=duration||document.hidden){transition=0;mark(false);setup();draw();return}
      const u=clamp((now-t0)/duration,0,1),t=u*u*u*(10+u*(-15+6*u))
      // Travel around the table and transport the horizon with the lens. A linear
      // blend of up vectors can roll through the shot line on the way to an overhead.
      Quaternion.RotationAxisToRef(axis,arc*t,orbit)
      from.applyRotationQuaternionToRef(orbit,back)
      firstUp.applyRotationQuaternionToRef(orbit,up)
      Quaternion.RotationAxisToRef(back,roll*t,twist)
      up.applyRotationQuaternionToRef(twist,cam.upVector)
      Vector3.LerpToRef(start.target,end.target,t,pivot)
      cam.mode=Camera.PERSPECTIVE_CAMERA
      cam.position.copyFrom(back).scaleInPlace(firstRange*Math.exp(logRange*t)).addInPlace(pivot)
      cam.fov=2*Math.atan(Math.tan(start.fov/2)*Math.exp(logFocal*t))
      cam.setTarget(pivot);draw()
      transition=requestAnimationFrame(step)
    }
    step(t0)
  }
  function finish(){
    const start=sample()
    drag=null;yaw=pitch=0
    if(!document.hidden)travel(start,180)
  }
  function wheel(e:WheelEvent){
    e.preventDefault();cancelIntro();stop()
    const units=e.deltaMode===1?16:e.deltaMode===2?canvas.clientHeight:1
    zoom=clamp(zoom*Math.exp(clamp(e.deltaY*units,-120,120)*-.00125),.76,1.28);request()
  }
  function down(e:PointerEvent){
    if(e.pointerType==='touch'){
      touches.set(e.pointerId,{x:e.clientX,y:e.clientY})
      if(touches.size===2){
        e.stopPropagation();e.preventDefault();cancelIntro();stop()
        const [[id,a],[,b]]=[...touches]
        ignoreCancel=true
        canvas.dispatchEvent(new PointerEvent('pointercancel',{bubbles:true,pointerId:id,pointerType:'touch'}))
        ignoreCancel=false
        pair={distance:Math.hypot(a.x-b.x,a.y-b.y),zoom,centre:{x:(a.x+b.x)/2,y:(a.y+b.y)/2},yaw,pitch}
        suppressTouch=true
      }
      if(suppressTouch){e.stopPropagation();canvas.setPointerCapture(e.pointerId)}
    }else if(e.button===2){
      cancelIntro();stop();e.preventDefault();e.stopPropagation()
      canvas.setPointerCapture(e.pointerId);drag={x:e.clientX,y:e.clientY}
    }
  }
  function move(e:PointerEvent){
    if(e.pointerType==='touch'&&suppressTouch){
      e.stopPropagation();e.preventDefault();touches.set(e.pointerId,{x:e.clientX,y:e.clientY})
      const [a,b]=touches.values()
      if(pair&&a&&b){
        zoom=clamp(pair.zoom*Math.hypot(a.x-b.x,a.y-b.y)/Math.max(pair.distance,1),.76,1.28)
        yaw=clamp(pair.yaw+((a.x+b.x)/2-pair.centre.x)*.004,-.84,.84)
        pitch=clamp(pair.pitch+((a.y+b.y)/2-pair.centre.y)*.0027,-.38,.50);request()
      }
    }else if(drag){
      e.stopPropagation()
      yaw=clamp(yaw+(e.clientX-drag.x)*.004,-.84,.84)
      pitch=clamp(pitch+(e.clientY-drag.y)*.0027,-.38,.50)
      drag={x:e.clientX,y:e.clientY};request()
    }else if(e.pointerType==='touch'&&touches.has(e.pointerId))touches.set(e.pointerId,{x:e.clientX,y:e.clientY})
  }
  function up(e:PointerEvent){
    if(ignoreCancel)return
    if(e.pointerType==='touch'){
      touches.delete(e.pointerId)
      if(suppressTouch){e.stopPropagation();if(!touches.size){pair=null;suppressTouch=false;finish()}}
    }else if(drag){e.stopPropagation();finish()}
  }
  function hidden(){if(document.hidden){stop();drag=null;pair=null;suppressTouch=false;touches.clear();yaw=pitch=0;setup()}}
  const context=(e:Event)=>e.preventDefault()
  canvas.addEventListener('contextmenu',context)
  canvas.addEventListener('pointerdown',down,true);canvas.addEventListener('pointermove',move,true)
  canvas.addEventListener('pointerup',up,true);canvas.addEventListener('pointercancel',up,true)
  canvas.addEventListener('lostpointercapture',up,true);canvas.addEventListener('wheel',wheel,{passive:false})
  document.addEventListener('visibilitychange',hidden)
  return {
    get magnification(){return zoom},
    get moving(){return !!transition},
    stop,
    frameStage(update:()=>void,duration=270){const start=sample();stop();update();travel(start,duration)},
    change(update:()=>void){const start=sample();stop();yaw=pitch=0;zoom=1;update();travel(start,255)},
    apply(landscape:boolean){
      if(cam.mode===Camera.ORTHOGRAPHIC_CAMERA){
        cam.orthoTop=cam.orthoTop!/zoom;cam.orthoBottom=cam.orthoBottom!/zoom
        cam.orthoLeft=cam.orthoLeft!/zoom;cam.orthoRight=cam.orthoRight!/zoom
      }else cam.fov=2*Math.atan(Math.tan(cam.fov/2)/zoom)
      if(!yaw&&!pitch)return
      const target=cam.getTarget().clone(),v=cam.position.subtract(target),dist=v.length()
      let angle=Math.atan2(v.x,v.z),elevation=Math.asin(clamp(v.y/dist,-1,1))
      if(cam.mode===Camera.ORTHOGRAPHIC_CAMERA){
        cam.fov=2*Math.atan(cam.orthoTop!/dist);cam.mode=Camera.PERSPECTIVE_CAMERA
        angle=landscape?Math.PI/2:0;elevation=Math.PI/2-.045
      }
      angle+=yaw;elevation=clamp(elevation+pitch,.12,Math.PI*.493)
      cam.position.copyFromFloats(target.x+dist*Math.cos(elevation)*Math.sin(angle),target.y+dist*Math.sin(elevation),target.z+dist*Math.cos(elevation)*Math.cos(angle))
      cam.upVector.copyFromFloats(0,1,0);cam.setTarget(target)
    },
    dispose(){
      stop();canvas.removeEventListener('contextmenu',context)
      canvas.removeEventListener('pointerdown',down,true);canvas.removeEventListener('pointermove',move,true)
      canvas.removeEventListener('pointerup',up,true);canvas.removeEventListener('pointercancel',up,true)
      canvas.removeEventListener('lostpointercapture',up,true);canvas.removeEventListener('wheel',wheel)
      document.removeEventListener('visibilitychange',hidden)
    }
  }
}
