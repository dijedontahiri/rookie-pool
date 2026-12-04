import {homeLeadIn,stageShot} from '../src/direction';
import {EngineStore} from '@babylonjs/core/Engines/engineStore';
import { Ray } from '@babylonjs/core/Culling/ray'
import type { Pocket } from '../../domain'
import {Vector3} from '@babylonjs/core/Maths/math.vector';
import {createTableView,type Backend,type CameraMode} from '../src';
import {denseBreak,shutterFrame} from './performance';
import {createLayout,guidedAim,TABLES,type Ball,type Sport} from '../../domain';
import {cueAppearance} from '../../club/appearance';
import {PBRMaterial} from '@babylonjs/core/Materials/PBR/pbrMaterial'
const params=new URLSearchParams(location.search);
const sport:Sport=params.get('sport')==='snooker'?'snooker':'pool';
const camera=(params.get('camera')??'broadcast') as CameraMode;
try{
  const guided=params.has('guided');
  const balls=createLayout(sport,guided?'guided':'rack');
  const aim={angle:guided?guidedAim(sport):0,side:0,top:0,power:.55,visible:true,guide:true,longGuide:guided};
  const view=await createTableView(document.querySelector('canvas')!,{
    sport,backend:(params.get('backend')??'auto') as Backend,initial:{balls,aim,camera}
  });
  const inspectCue=()=>{
    const scene=EngineStore.LastCreatedScene!;
    const node=scene.getTransformNodeByName('playing cue')!,matrix=node.computeWorldMatrix(true);
    const tip=Vector3.TransformCoordinates(Vector3.Zero(),matrix),axis=Vector3.TransformNormal(Vector3.Up(),matrix).normalize();
    const guide=scene.getMeshByName('practice alignment marks')!;
    const vertices=guide.getVerticesData('position')??[];let quads=0;
    if(guide.isEnabled())for(let i=0;i<vertices.length;i+=12)if(vertices[i]||vertices[i+1]||vertices[i+2])quads++;
    return {tip:[tip.x,-tip.z,tip.y],axis:[axis.x,-axis.z,axis.y],quads,sport:scene.getTransformNodeByName('snooker measured cue')!.isEnabled()?'snooker':'pool'};
  };
  function inspectRest(){
    const scene=EngineStore.LastCreatedScene!,root=scene.getTransformNodeByName('Cross rest')!;
    const anchors=Object.fromEntries(root.getChildTransformNodes(true,n=>n.getClassName()==='TransformNode').map(n=>{n.computeWorldMatrix(true);return [n.name,n.getAbsolutePosition().asArray()]}));
    const playing=scene.getTransformNodeByName(sport+' measured cue')!;
    return {deployed:root.isEnabled(),anchors,cueAnchors:Object.fromEntries(playing.getChildTransformNodes(true,n=>n.getClassName()==='TransformNode').map(n=>[n.name,n.position.y]))};
  }
  function homeExposure(progress:number){
    view.showStage('home',false)
    const camera=EngineStore.LastCreatedScene!.activeCamera as import('@babylonjs/core/Cameras/freeCamera').FreeCamera
    stageShot(camera,'home',balls,sport,aim.angle,view.diagnostics().venue)
    homeLeadIn(camera,progress);view.presentFrame()
  }
  function equipmentInsert(detail:'rest'|'pocket'|'jaw'){
    view.setCamera('cue')
    const scene=EngineStore.LastCreatedScene!,camera=scene.activeCamera as import('@babylonjs/core/Cameras/freeCamera').FreeCamera;
    const t=TABLES[sport];
    const anchor=scene.getTransformNodeByName('cue_support')!;
    anchor.computeWorldMatrix(true);
    const target=detail==='rest'?anchor.getAbsolutePosition().clone():new Vector3(t.width/2-.026,.011,-t.length/2+.038);
    const eye=detail==='rest'?new Vector3(.25,.123,.095):detail==='jaw'?new Vector3(-.23,.22,.29):new Vector3(.25,.178,-.26);
    camera.minZ=.001;camera.fov=detail==='rest'?.49:.65;camera.position.copyFrom(target.add(eye));camera.upVector.copyFrom(Vector3.Up());camera.setTarget(target);
    const aperture=camera._postProcesses.find(p=>p?.name==='circleOfConfusion') as import('@babylonjs/core/PostProcesses/circleOfConfusionPostProcess').CircleOfConfusionPostProcess|undefined;
    if(aperture)aperture.focusDistance=Vector3.Distance(camera.position,target)*1000;
    view.presentFrame();
  }
  // Orthographic inspection lens magnifies the shipping rotation sights for pixel conformance.
  const inspectBallRotation=(angle:number,frame?:Ball[])=>{
    const scene=EngineStore.LastCreatedScene!,camera=scene.activeCamera!;
    view.setCamera('overhead');view.setAim({...aim,visible:false});
    const r=scene.getEngine().getRenderWidth()/scene.getEngine().getRenderHeight();
    const sample:Ball[]=frame??[{id:0,x:0,y:0,pocketed:false,q:[0,0,Math.sin(angle/2),Math.cos(angle/2)]}];
    const cue=sample.find(b=>b.id===0)!;
    // The overhead projection maps canonical +y to screen-right and +x to screen-down.
    camera.orthoTop=.044-cue.x;camera.orthoBottom=-.044-cue.x;camera.orthoLeft=cue.y-r*.044;camera.orthoRight=cue.y+r*.044;
    view.setBalls(sample);
    view.presentFrame();
  };
  function netAttachmentHeight(){
    const nets=EngineStore.LastCreatedScene!.meshes.filter(m=>m.material?.name==='waxed linen pocket net')
    return nets.length?Math.max(...nets.map(m=>m.getBoundingInfo().boundingBox.maximumWorld.y)):null
  }
  function inspectPockets(pockets:Pocket[]){
    const scene=EngineStore.LastCreatedScene!
    const lining=new Set(['matte pocket well','oiled pocket leather','waxed pocket iron hide','moulded rubber pocket boot','upholstered cushion'])
    return pockets.map(p=>{
      let clothHits=0,wellHits=0
      const out=new Vector3(Math.sign(p.x),0,-Math.sign(p.y)).normalize(),across=Vector3.Cross(out,Vector3.Up())
      for(const depth of [-.005,.006,.017])for(const cross of [-.014,0,.014]){
        const at=new Vector3(p.x,.09,-p.y).addInPlace(out.scale(depth)).addInPlace(across.scale(cross))
        // A 1 mm clearance on a full-table triangle is inside Babylon's default barycentric slop.
        const ray=new Ray(at,Vector3.Down(),.32,1e-8)
        const hit=(name:string)=>scene.pickWithRay(ray,m=>m.material?.name===name)?.hit??false
        if(hit('playing cloth'))clothHits++
        if(hit('matte pocket well'))wellHits++
      }
      // At grazing angles a missing slate cheek lets the replay camera see the frame below the table.
      let enclosedRays=0
      const around=48,origin=new Vector3(p.x,-.0045,-p.y)
      for(let i=0;i<around;i++){
        const a=(i+.5)*Math.PI*2/around,ray=new Ray(origin,new Vector3(Math.cos(a),0,Math.sin(a)),.16)
        const hit=scene.pickWithRay(ray,m=>lining.has(m.material?.name??''))
        if(hit?.hit)enclosedRays++
      }
      const side=p.id.startsWith('side'),profile=TABLES[sport],seam=sport==='pool'?.015:.012
      const reach=.067,sx=Math.sign(p.x),sy=Math.sign(p.y)
      const cheekEnds=side?[[.060,-.047,reach,-.047-seam],[.060,.047,reach,.047+seam]]:
        [[.042,-.042,reach,-.042-seam],[-.042,.042,-.042-seam,reach]]
      let cheekRays=0,cheekHits=0
      for(const [ax,ay,bx,by] of cheekEnds)for(const u of [.18,.42,.72])for(const height of [-.045,-.018,.006,.026,.044]){
        const x=sx*(profile.width/2+ax+u*(bx-ax)),v=ay+u*(by-ay)
        const y=side?v:sy*(profile.length/2+v)
        const eye=new Vector3(p.x,height,-p.y),line=new Vector3(x,height,-y).subtract(eye)
        const ray=new Ray(eye,line.normalizeToNew(),line.length()+.009)
        const hit=scene.pickWithRay(ray,m=>lining.has(m.material?.name??''))
        cheekRays++;if(hit?.hit)cheekHits++
      }
      return {id:p.id,samples:9,clothHits,wellHits,horizontalRays:around,enclosedRays,cheekRays,cheekHits}
    })
  }
  function inspectFinish(id:string){
    cueAppearance.set(id)
    const scene=EngineStore.LastCreatedScene!
    const state=(name:string)=>{
      const m=scene.getMaterialByName(name)
      if(!(m instanceof PBRMaterial))throw Error('Missing cue material '+name)
      return {texture:m.albedoTexture?.name,tint:m.albedoColor.toHexString()}
    }
    return {shaft:state('cue '+(sport==='pool'?'maple':'ash')),forearm:state('cue walnut'),
      linen:state('pressed Irish linen grip'),inlay:state('boxwood splice veneer')}
  }
  function inspectBall(frame:Ball[],id:number){
    view.setBalls(frame);view.presentFrame()
    const ball=EngineStore.LastCreatedScene!.getMeshByName('ball '+id)!
    const material=ball.material as PBRMaterial
    return {visible:ball.isVisible,position:[ball.position.x,-ball.position.z,ball.position.y],
      roomLight:material.environmentIntensity,lantern:material.directIntensity}
  }
  async function inspectCameraTravel(to:CameraMode){
    const scene=EngineStore.LastCreatedScene!,profile=TABLES[sport]
    const points=[-.31,0,.31].flatMap(u=>[-.32,0,.32].map(v=>new Vector3(u*profile.width,.002,v*profile.length)))
    const blocked=new Set<string>()
    let frames=0
    const sample=scene.onBeforeRenderObservable.add(()=>{
      frames++
      const eye=scene.activeCamera!.position
      for(const point of points){
        const vector=point.subtract(eye),distance=vector.length()
        const hit=scene.pickWithRay(new Ray(eye,vector.scale(1/distance),distance-.002),
          m=>m.isEnabled()&&Boolean(m.metadata?.cutaway))
        if(hit?.pickedMesh)blocked.add(hit.pickedMesh.material?.name??hit.pickedMesh.name)
      }
    })
    try{
      view.setCamera(to)
      while(view.cameraMoving())await new Promise(requestAnimationFrame)
      view.presentFrame()
      return {to,frames,blocked:[...blocked]}
    }finally{scene.onBeforeRenderObservable.remove(sample)}
  }
  Object.assign(window,{rookieNetAttachment:netAttachmentHeight,rookieHomeExposure:homeExposure,rookiePrepareExposure:()=>shutterFrame(view,sport),rookieEquipmentInsert:equipmentInsert,rookieInspectRest:inspectRest,rookieInspectPockets:inspectPockets,rookieInspectBall:inspectBall,rookieInspectBallRotation:inspectBallRotation,rookieProbe:view,rookieInspectCue:inspectCue,rookieInspectFinish:inspectFinish,rookieInspectCameraTravel:inspectCameraTravel,rookieDenseBreak:()=>denseBreak(view,sport)});document.querySelector('output')!.textContent='';
}catch(e){document.querySelector('output')!.textContent=String(e);}
