import type {TableDress} from '../../domain/table-finish'
import {seatedEye} from './spectator-seat';
import {fixedShotCamera,watchFixedShotCamera} from '../../domain/camera-director'
import instrumentSans from '@fontsource-variable/instrument-sans/files/instrument-sans-latin-standard-normal.woff2?url';
import { budgets, graphicsDevice, onPictureChange, pictureMode, pixelSize, resolveDetail } from './quality';
import { clubCounter, type ClubScore } from './club-counter';
import { roomBounds,savedVenue,type VenueId } from '../../domain/club-room';
import { cueAppearance } from '../../club/appearance';
import { Scene } from '@babylonjs/core/scene';
import { Engine } from '@babylonjs/core/Engines/engine';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { Camera } from '@babylonjs/core/Cameras/camera';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { Color3,Color4 } from '@babylonjs/core/Maths/math.color';
import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { createFurnishings } from './furnishings';
import { createShutter,type Exposure } from './shutter';
import { atAddress,planPlayerShot,type PlayerPose } from './player-camera';
import { broadcastFocus } from './focus';
import type { ReplayAngle } from './replay-director';
import { entranceWide,homeLeadIn,replayShot,stageShot,type ClubStage } from './direction';
import { placementGuide } from './placement';
import type { Region } from '../../rules/model';
import { createTargetSights, type TargetSight } from './target-sights';
import { createLens } from './lens';
import { galleryLights, movingBallShadows, tableLamp } from './lights';
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator';
import '@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent';
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder';
import '@babylonjs/core/Culling/ray';
import type { AbstractEngine } from '@babylonjs/core/Engines/abstractEngine';
import { TABLES, createLayout, guidedAim, type Ball, type Sport } from '../../domain';
import { color, finish, lightRig } from './materials';
import { buildVenue } from './table';
import { buildBalls, buildCue, buildGuide, type AimState, type Zone } from './pieces';
import { world } from './geometry';
import type { LiveFraming } from './live-framing';

import type {CameraMode} from '../../domain/camera-director'
export type {CameraMode} from '../../domain/camera-director'
export type Backend='auto'|'webgpu'|'webgl2';
type Options={sport:Sport;venue?:VenueId;backend?:Backend;matchDraw?:number;onProgress?:(step:number)=>void;initial?:{balls:Ball[];aim:AimState;camera?:CameraMode;zone?:Zone|null};onContext?:(state:'lost'|'restored')=>void};
export type TableView=Awaited<ReturnType<typeof createTableView>>;
export type {AimState,Zone};

async function limit<T>(job:Promise<T>,ms:number,label:string) {
  let timer:ReturnType<typeof setTimeout>|undefined;
  try{return await Promise.race([job,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error(label+' timed out')),ms);})]);}
  finally{clearTimeout(timer);}
}

export async function chooseEngine(canvas:HTMLCanvasElement,requested:Backend) {
  let diagnostic='';
  if(requested!=='webgl2' && 'gpu' in navigator) {
    try {
      const { TableWebGPUEngine: WebGPUEngine }=await import('./webgpu');
      if(!await limit(WebGPUEngine.IsSupportedAsync,2800,'WebGPU adapter'))throw new Error('WebGPU adapter unavailable');
      // Probe on a separate canvas. A browser cannot change the context type of a bound canvas.
      const probeCanvas=document.createElement('canvas');probeCanvas.width=probeCanvas.height=32;
      const probe=new WebGPUEngine(probeCanvas,{antialias:false,enableAllFeatures:false});
      try{
        await limit(probe.initAsync(),4500,'WebGPU device');
        const scene=new Scene(probe);scene.useRightHandedSystem=true;scene.clearColor=new Color4(0,0,0,1);
        const camera=new FreeCamera('validation camera',new Vector3(0,0,2),scene);camera.setTarget(Vector3.Zero());
        const ball=CreateSphere('validation ball',{segments:6},scene);ball.material=finish(scene,'validation PBR','#b7b9aa',.2);
        new HemisphericLight('probe key',Vector3.Up(),scene);
        await limit(ball.material.forceCompilationAsync(ball),5500,'WebGPU material');
        await limit(scene.whenReadyAsync(),5500,'WebGPU validation frame');
        probe.beginFrame();scene.render();probe.endFrame();
        const pixels=await limit(probe.readPixels(16,16,1,1),2500,'WebGPU validation readback');
        if(!pixels || pixels.byteLength < 4 || !new Uint8Array(pixels.buffer,pixels.byteOffset,3).some(v=>v>12))throw new Error('WebGPU produced no validation pixels');
        scene.dispose();
      } finally{probe.dispose();}
      const engine=new WebGPUEngine(canvas,{antialias:true,enableAllFeatures:false,powerPreference:'high-performance'});
      try{await limit(engine.initAsync(),5000,'WebGPU venue');}
      catch(error){engine.dispose();throw error;}
      return {engine:engine as AbstractEngine,backend:'WebGPU',renderer:engine.getInfo().renderer,diagnostic,retireBindings:engine.retireBindings.bind(engine)};
    }catch(error){diagnostic=String(error);}
  }
  let engine:Engine;
  try{engine=new Engine(canvas,true,{stencil:true,alpha:false,disableWebGL2Support:false,powerPreference:'high-performance',preserveDrawingBuffer:false},false);}
  catch{throw new Error('The table needs WebGL 2 or WebGPU. Enable hardware acceleration in this browser, then reload.');}
  if(engine.webGLVersion<2){engine.dispose();throw new Error('This browser provided WebGL 1. Enable hardware acceleration or use a browser with WebGL 2 or WebGPU.');}
  return {engine:engine as AbstractEngine,backend:'WebGL 2',renderer:engine.getGlInfo().renderer,diagnostic,retireBindings:undefined};
}

let lettering:Promise<void>|undefined;
function venueLettering(){
  return lettering??=(async()=>{
    if(!Array.from(document.fonts).some(face=>face.family.replace(/['"]/g,'')==='Instrument Sans')){
      document.fonts.add(new FontFace('Instrument Sans','url("'+instrumentSans+'")',{weight:'400 700'}));
    }
    await limit(document.fonts.load('600 16px "Instrument Sans"'),1100,'Venue lettering');
  })().catch(()=>{ /* Painted lettering can use the installed sans face when custom fonts are unavailable. */ });
}
export async function createTableView(canvas:HTMLCanvasElement,options:Options) {
  const [selection]=await Promise.all([chooseEngine(canvas,options.backend??'auto'),venueLettering()]);
  const engine=selection.engine;
  const rendererName=selection.renderer;graphicsDevice.report(rendererName);
  let detail=resolveDetail(pictureMode(),rendererName);
  canvas.dataset.quality=detail;
  options.onProgress?.(1);
  // Venue assembly merges thousands of temporary geometries into a small live set.
  // Babylon 9.37.1 retains an undefined numeric index for every disposed geometry
  // in its optional ID lookup. This scene can search its live geometry directly.
  const scene=new Scene(engine,{useGeometryUniqueIdsMap:false});scene.useRightHandedSystem=true;
  scene.clearColor=new Color4(.084,.095,.09,1);
  scene.skipPointerMovePicking=true;scene.skipPointerDownPicking=true;scene.skipPointerUpPicking=true;
  scene.imageProcessingConfiguration.toneMappingEnabled=true;
  scene.imageProcessingConfiguration.toneMappingType=1;
  scene.imageProcessingConfiguration.exposure=1.06;scene.imageProcessingConfiguration.contrast=1.12;
  let sport=options.sport,room=options.venue??savedVenue(),mode:CameraMode=options.initial?.camera??'broadcast';
  canvas.dataset.venue=room;canvas.dataset.graphics=selection.backend;canvas.dataset.stage='table';
  let inspectingRail=false;
  let stage:ClubStage|null=null,replayAngle:ReplayAngle|null=null;
  let following:LiveFraming|null=null;
  let balls=options.initial?.balls??createLayout(sport,'guided'),zone:Zone|null=options.initial?.zone??null;
  let aim:AimState=options.initial?.aim??{angle:guidedAim(sport),side:0,top:0,power:.5,visible:true,guide:true};
  const cam=new FreeCamera('broadcast lens',new Vector3(3,4,0),scene);scene.activeCamera=cam;
  cam.minZ=.035;cam.maxZ=32;cam.inputs.clear();
  let focus:ReturnType<typeof broadcastFocus>|undefined;
  const shutter=createShutter(scene,cam);
  const motionPreference=matchMedia('(prefers-reduced-motion: reduce)');
  let fixedShots=fixedShotCamera();
  const releaseFixedCamera=watchFixedShotCamera(()=>{fixedShots=fixedShotCamera();setupCamera();invalidate()});
  let exposure:Exposure|null=null;
  let playerTarget:number|null=null;
  let precision=false;
  let shotPlan:{trace:Exposure['trace'];at:ReturnType<typeof planPlayerShot>['at'];launch?:PlayerPose}|null=null;
  let liveTime:number|null=null;
  let returnPending=false;
  function cameraMark(phase:string,subject?:number){
    if(canvas.dataset.camera!==phase)canvas.dataset.camera=phase;
    if(phase==='stance'&&precision)canvas.dataset.sight='fine';else if(canvas.hasAttribute('data-sight'))delete canvas.dataset.sight;
    const id=subject===undefined?'':String(subject);
    if(canvas.dataset.subject!==id)canvas.dataset.subject=id;
  }
  function focusAt(distance:number|null){
    focus?.set(detail==='performance'?null:distance);
  }
  const ambient=new HemisphericLight('overhead diffusion',new Vector3(.15,1,.1),scene);
  ambient.intensity=.22;ambient.diffuse=color('#e2ecee');ambient.groundColor=color('#595b55');
  const direct=new DirectionalLight('high left studio key',new Vector3(.78,-.90,.26),scene);
  direct.position=new Vector3(-4.29,4.95,-1.43);direct.shadowMinZ=.1;direct.shadowMaxZ=11;direct.shadowFrustumSize=8.4;
  direct.intensity=.84;direct.diffuse=color('#fff1dd');
  const headLamp=tableLamp(scene,'head diffuser',-.13,.70,'#fff4d9',5.5);
  const footLamp=tableLamp(scene,'foot diffuser',.10,-.72,'#e6f0ef',4.9);
  let gallery=lightRig(scene,sport,room);
  const staticShadows=new ShadowGenerator(budgets[detail].staticShadow,direct);staticShadows.usePercentageCloserFiltering=true;
  staticShadows.filteringQuality=ShadowGenerator.QUALITY_MEDIUM;staticShadows.bias=.00024;staticShadows.normalBias=.001;staticShadows.setDarkness(.34);
  function lightRoom(){
    const arena=room==='arena',factory=room==='foundry';
    ambient.intensity=arena?.20:factory?.31:.18;
    ambient.specular=Color3.Black();direct.specular=Color3.Black();
    ambient.diffuse=color(arena?'#dce4e6':factory?'#d9e8ee':'#e2ecee');
    scene.imageProcessingConfiguration.exposure=arena?1.08:factory?1.09:1.12;
    direct.diffuse=color(arena?'#f1e7d8':factory?'#ffe4bc':'#fff1dd');
    direct.intensity=arena?.49:factory?.64:.28;
    headLamp.diffuse=color(arena?'#e9f4ff':factory?'#ffefd9':'#fff4d9');headLamp.intensity=arena?7.5:7.9;
    footLamp.diffuse=color(arena?'#e8f2ff':factory?'#e2f3ff':'#e6f0ef');footLamp.intensity=arena?7.4:7.1;
    const table=TABLES[sport];
    for(const [i,lamp] of [headLamp,footLamp].entries()){
      const sign=i?1:-1,mount=lamp.parent as TransformNode;
      if(room==='club'){
        mount.position.set(0,1.316,sign*table.length*.19);
        lamp.width=.35;lamp.height=table.length*.39;
        lamp.diffuse=color(i?'#e1eff1':'#fff1dd');lamp.intensity=i?10.3:12.0;
      }else if(arena&&sport==='snooker'){
        mount.position.set(sign*table.width*.30,1.67,0)
        lamp.width=.19;lamp.height=table.length*.90;lamp.intensity=i?13.5:17.5;
        lamp.diffuse=color(i?'#f0f2ee':'#fff6e8')
      }else{
        mount.position.set(i?.10:-.13,1.48,i?-.72:.70);lamp.width=.46;lamp.height=1.16;
      }
    }
  }
  lightRoom();
  let venue=buildVenue(scene,sport,staticShadows,room),pieces=buildBalls(scene,sport,room);
  const counterWall=()=>-roomBounds(TABLES[sport].width/2,TABLES[sport].length/2,room).width+(room==='arena'?.389:room==='foundry'?.18:0);
  let counter=clubCounter(scene,counterWall(),room,sport),score:ClubScore|null=null;
  const fitGalleryLights=galleryLights(scene),ballShadows=movingBallShadows(scene);
  let furnishings=room==='club'?createFurnishings(scene,staticShadows):null;
  const fitFurnishings=()=>furnishings?.fit(TABLES[sport].width/2,TABLES[sport].length/2);
  fitFurnishings();
  const cue=buildCue(scene),guide=buildGuide(scene,invalidate),sights=createTargetSights(scene);
  let placement:ReturnType<typeof placementGuide>|undefined;
  let drawGap:number|null=null,returnFrame=0;
  let targeting=false,addressing=false,hoverSight:TargetSight|null=null,declaredSight:TargetSight|null=null;
  const projectionListeners=new Set<() => void>();
  const motionListeners=new Set<(balls:Ball[])=>void>();
  function refreshSights(){
    sights.update(sport,balls,stage||replayAngle?null:targeting?hoverSight:aim.visible&&!aim.anchor&&aim.pullback===undefined?declaredSight:null);
  }
  let mainRenderMs=0,draws=0,frame=0,frames=0,disposed=false,lost=false,waiting=false;
  let displayWidth=0,displayHeight=0,presentation=0,introFrame=0;
  let holding=true,pending:Promise<void>=Promise.resolve();
  // One frame only. Resource compilation can request a final redraw when it completes.
  const render=()=>{
    frame=0;if(disposed||holding||lost||document.hidden)return;
    const rolling=counter.advance(performance.now());
    venue.updateCameraPosition(cam.position);
    const started=performance.now(),startDraws=engine._drawCalls.current;
    shutter.update(balls,TABLES[sport].radius,exposure,detail!=='performance'&&!motionPreference.matches);
    engine.beginFrame();scene.render();engine.endFrame();mainRenderMs=performance.now()-started;draws=engine._drawCalls.current-startDraws;frames++;
    if(rolling)invalidate();
    for(const notify of projectionListeners)notify();
    if(!waiting&&!scene.isReady()){
      waiting=true;scene.executeWhenReady(()=>{waiting=false;invalidate();});
    }
  };
  function invalidate(){if(!frame&&!disposed&&!holding&&!lost&&!document.hidden)frame=requestAnimationFrame(render);}
  function presentFrame(){cancelAnimationFrame(frame);render();}
  const lens=createLens(canvas,cam,setupCamera,presentFrame,cancelIntro);
  function setupCamera(){
    const profile=TABLES[sport], aspect=Math.max(.12,canvas.clientWidth/Math.max(1,canvas.clientHeight));
    const landscape=aspect>.95;
    const tracking=mode==='player'&&shotPlan!==null&&liveTime!==null&&!stage&&!replayAngle&&!targeting;
    const fixed=fixedShots||motionPreference.matches;
    const activeMode=targeting?'overhead':tracking?(fixed?'broadcast':'player'):addressing?'cue':mode;
    let phase:string=activeMode,subject:number|undefined;
    let focalPlane:number|null=null;
    venue.showCamera(activeMode==='player'||activeMode==='seated'?'cue':activeMode,landscape);
    cam.upVector.copyFromFloats(0,1,0);cam.mode=Camera.PERSPECTIVE_CAMERA;
    if(activeMode==='overhead'){
      const extentX=(landscape?profile.length:profile.width)/2+.18,extentY=(landscape?profile.width:profile.length)/2+.18;
      const half=Math.max(extentY,extentX/aspect)*(targeting?1.21:1.065);
      cam.mode=Camera.ORTHOGRAPHIC_CAMERA;
      cam.orthoLeft=-half*aspect;cam.orthoRight=half*aspect;cam.orthoTop=half;cam.orthoBottom=-half;
      cam.position.copyFromFloats(0,5,.00001);cam.upVector.copyFromFloats(landscape?-1:0,0,landscape?0:-1);
      cam.setTarget(Vector3.Zero());
    }else if(activeMode==='player'||activeMode==='cue'){
      let pose:PlayerPose;
      if(activeMode==='player'&&tracking&&shotPlan&&liveTime!==null){
        const take=shotPlan.at(liveTime,aspect,shotPlan.launch);
        pose=take.pose;phase=take.phase;subject=take.subject;
      }else{
        const white=aim.anchor??balls.find(b=>b.id===0&&!b.pocketed)??{x:0,y:-profile.length/4};
        const target=playerTarget===null?undefined:balls.find(b=>b.id===playerTarget&&!b.pocketed);
        pose=atAddress(sport,white,aim.angle,aspect,target,precision,aim.elevation,cue.slope(),activeMode==='cue',score?.mode==='match'?options.matchDraw:undefined);
        phase=activeMode==='cue'?'cue':'stance';
      }
      cam.position.copyFrom(world(pose.eye.x,pose.eye.y,pose.eye.h));
      cam.setTarget(world(pose.look.x,pose.look.y,pose.look.h));
      cam.fov=pose.fov;focalPlane=tracking?pose.focus:null;
    }else if(activeMode==='seated'){
      cam.position.copyFrom(seatedEye(profile.width/2,profile.length/2,room))
      const target=new Vector3(0,.05,0)
      cam.setTarget(target)
      // Fit the entire rail to the real seated eye without moving outside the room in portrait.
      const forward=target.subtract(cam.position).normalize()
      const right=Vector3.Cross(forward,Vector3.Up()).normalize(),up=Vector3.Cross(right,forward)
      let slope=.28
      for(const sx of [-1,1])for(const sz of [-1,1]){
        const corner=new Vector3(sx*(profile.width/2+.15),0,sz*(profile.length/2+.15)).subtract(cam.position)
        const depth=Math.max(.1,Vector3.Dot(corner,forward))
        slope=Math.max(slope,Math.abs(Vector3.Dot(corner,right))/(aspect*depth*.92),Math.abs(Vector3.Dot(corner,up))/(depth*.82))
      }
      cam.fov=2*Math.atan(slope)
    }else{
      const elevation=Math.max(34,Math.min(46,55-9.2*aspect))*Math.PI/180;
      const endOn=sport==='snooker'&&landscape;
      const forward=endOn
        ?new Vector3(0,.674,.739).normalize()
        :landscape?new Vector3(Math.cos(elevation)*.987,Math.sin(elevation),Math.cos(elevation)*.161):new Vector3(.05,.92,.39).normalize();
      const target=new Vector3(0,.018,0);
      const right=Vector3.Cross(Vector3.Up(),forward).normalize(),up=Vector3.Cross(forward,right);
      cam.fov=endOn?.465:.52;
      const tan=Math.tan(cam.fov/2),w=profile.width/2+.147,l=profile.length/2+.147;
      let distance=0, upper=-Infinity,lower=-Infinity;
      for(const x of [-w,w])for(const y of [-l,l])for(const h of [-.17,.056]){
        const v=world(x,y,h).subtract(target),along=Vector3.Dot(v,forward);
        const rise=Vector3.Dot(v,up)/(tan*.865);
        distance=Math.max(distance,along+Math.abs(Vector3.Dot(v,right))/(tan*aspect*.955));
        upper=Math.max(upper,along+rise);lower=Math.max(lower,along-rise);
      }
      if(endOn){
        // Centre the projected rails, accounting for foreshortening at the near end.
        target.addInPlace(up.scale((upper-lower)*tan*.865/2));
        distance=Math.max(distance,(upper+lower)/2);
      }else distance=Math.max(distance,upper,lower);
      cam.position.copyFrom(target.add(forward.scale(distance)));
      if(following&&!fixed&&!stage&&!replayAngle){
        target.x+=following.x;target.z-=following.y;
        // A small dolly widens just enough to preserve the far corner on the opposite side of the pan.
        const extra=Math.abs(Vector3.Dot(target,right))/(tan*aspect)+Math.abs(following.x)*.36;
        if(sport==='snooker'){
          cam.position.addInPlace(new Vector3(following.x*.76,0,-following.y*.76))
          cam.fov*=1-(following.push??0)
        }else cam.position.addInPlace(forward.scale(extra*.75));
      }
      cam.setTarget(target);
    }
    if(stage){venue.showCamera('cue',landscape);stageShot(cam,stage,balls,sport,aim.angle,room,inspectingRail);}
    else if(replayAngle){venue.showCamera('cue',landscape);replayShot(cam,sport,replayAngle);}
    else if(!targeting&&!tracking)lens.apply(landscape);
    cam.getViewMatrix(true);cam.getProjectionMatrix(true);
    if(stage)focalPlane=(stage==='setup'||stage==='result'||stage==='venue'&&!inspectingRail)?null:Vector3.Distance(cam.position,cam.getTarget());
    if(replayAngle)focalPlane=Vector3.Distance(cam.position,cam.getTarget());
    focusAt(focalPlane);
    cameraMark(stage??(replayAngle?'replay-'+replayAngle.kind:targeting?'selection':phase),subject);
  }
  const resize=()=>{
    if(disposed)return;
    const w=canvas.clientWidth,h=canvas.clientHeight;if(w<2||h<2)return;
    const [width,height]=pixelSize(w,h,detail);
    if(width!==displayWidth||height!==displayHeight){displayWidth=width;displayHeight=height;engine.setSize(width,height);setupCamera();invalidate();}
  };
  const visibility=()=>{if(document.hidden){cancelAnimationFrame(frame);frame=0;}else{resize();invalidate();}};
  const resizeObserver=new ResizeObserver(resize);resizeObserver.observe(canvas);
  document.addEventListener('visibilitychange',visibility);
  const lostWatch=engine.onContextLostObservable.add(()=>{lost=true;cancelAnimationFrame(frame);frame=0;options.onContext?.('lost');});
  const restoreWatch=engine.onContextRestoredObservable.add(()=>{lost=false;staticShadows.getShadowMap()?.resetRefreshCounter();options.onContext?.('restored');invalidate();});
  let guideTimer:ReturnType<typeof setTimeout>|undefined,lastGuide=-Infinity;
  function refreshGuide(){
    guideTimer=undefined;if(disposed)return;
    guide.update(sport,balls,stage||targeting?{...aim,visible:false}:aim);lastGuide=performance.now();invalidate();
  }
  function placeCue(){
    const ball=balls.find(b=>b.id===0),hadRest=cue.restVisible();
    cue.place(aim.anchor&&ball?{...ball,...aim.anchor,pocketed:false}:ball,TABLES[sport].radius,
      targeting||stage==='home'||stage==='setup'||stage==='venue'?{...aim,visible:false}:drawGap!==null&&aim.pullback===undefined&&!aim.anchor?{...aim,pullback:drawGap}:aim,sport,balls);
    if(hadRest||cue.restVisible())ballShadows.moved();
  }
  function syncAim(){
    placeCue();
    refreshSights();
    const wait=1000/24-(performance.now()-lastGuide);
    if(!aim.visible||!aim.guide||wait<=0){
      clearTimeout(guideTimer);refreshGuide();
    }else if(guideTimer===undefined)guideTimer=setTimeout(refreshGuide,wait);
  }
  function cueDraw(gap:number|null, immediate=false){
    if(disposed)return;
    cancelAnimationFrame(returnFrame);returnFrame=0;
    if(gap!==null||immediate||drawGap===null||document.hidden||matchMedia('(prefers-reduced-motion: reduce)').matches){
      drawGap=gap;placeCue();invalidate();return;
    }
    const from=drawGap,start=performance.now();
    function settle(now:number){
      const t=Math.min(1,Math.max(0,(now-start)/145));
      drawGap= t===1||document.hidden?null:.025+(from!-.025)*(1-t)**3;
      placeCue();invalidate();returnFrame=drawGap===null?0:requestAnimationFrame(settle);
    }
    returnFrame=requestAnimationFrame(settle);
  }
  function projectWorld(p:Vector3){
    const rect=canvas.getBoundingClientRect();
    const screen=Vector3.Project(p,Matrix.IdentityReadOnly,scene.getTransformMatrix(),cam.viewport.toGlobal(rect.width,rect.height));
    return {x:rect.left+screen.x,y:rect.top+screen.y,depth:screen.z};
  }
  function rebuildTable(nextSport:Sport,nextRoom:VenueId){
    const changedSport=nextSport!==sport,changedRoom=nextRoom!==room;
    cancelIntro();exposure=null;shotPlan=null;liveTime=null;playerTarget=null;focusAt(null);holding=true;
    sport=nextSport;room=nextRoom;canvas.dataset.venue=room;replayAngle=null;
    if(changedSport)balls=[];
    venue.dispose();counter.dispose();pieces.dispose();
    if(changedRoom){furnishings?.dispose();furnishings=null;}
    selection.retireBindings?.('venue');
    const previousGallery=gallery;gallery=lightRig(scene,sport,room);previousGallery.dispose();lightRoom();
    venue=buildVenue(scene,sport,staticShadows,room);counter=clubCounter(scene,counterWall(),room,sport);counter.set(score,false);
    if(room==='club'&&!furnishings)furnishings=createFurnishings(scene,staticShadows);
    fitFurnishings();pieces=buildBalls(scene,sport,room);pieces.apply(balls);ballShadows.fit([...pieces.casters(),...cue.restCasters]);
    guide.setZone(stage?null:zone);setupCamera();syncAim();void loadPresentation();
  }
  function loadPresentation(){
    const ticket=++presentation;holding=true;
    pending=Promise.resolve().then(async()=>{
      if(disposed||ticket!==presentation)return;
      try{
        await limit(furnishings?.ready??Promise.resolve(),14000,'Venue furnishings');
        if(disposed||ticket!==presentation)return;
        options.onProgress?.(2);
        fitGalleryLights(TABLES[sport].width/2,TABLES[sport].length/2,room);
        // Importers may replace a temporary texture without firing its load observable.
        // Re-read the live set until every texture in the presented scene is ready.
        const deadline=performance.now()+16000;
        for(;;){
          if(disposed||ticket!==presentation)return;
          const loading=scene.textures.filter(texture=>!texture.isReady());
          if(!loading.length)break;
          if(performance.now()>deadline)throw new Error('Venue texture timed out: '+loading.map(t=>t.name.split('/').pop()).join(', '));
          await new Promise<void>(done=>setTimeout(done,32));
        }
        if(disposed||ticket!==presentation)return;
        options.onProgress?.(3);
        await limit(scene.whenReadyAsync(true),18000,'Venue and ball materials');
        if(!disposed&&ticket===presentation&&detail!=='performance'){
          focus??=broadcastFocus(scene,cam);focus.fit();await focus.ready;setupCamera();
        }
        if(disposed||ticket!==presentation)return;
        holding=false;cancelAnimationFrame(frame);render();
        if(!document.hidden)await new Promise<void>(done=>requestAnimationFrame(()=>done()));
      }catch(e){
        if(disposed||ticket!==presentation)return;
        holding=false;throw e;
      }
    });
    // New layouts can arrive through the synchronous input API; callers may separately await readiness.
    pending.catch(e=>{if(!disposed&&ticket===presentation)console.error('Table presentation failed',e);});
    return pending;
  }
  function cancelIntro(){
    if(!introFrame)return;cancelAnimationFrame(introFrame);introFrame=0;focusAt(null);setupCamera();syncAim();invalidate();
  }
  function introduce(duration=1300){
    cancelIntro();
    lens.stop();stage=null;canvas.dataset.stage='table';
    if((mode!=='broadcast'&&mode!=='player')||disposed||document.hidden||duration<=0||matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    setupCamera();
    const end=cam.position.clone(),target=cam.getTarget().clone(),endFov=cam.fov,endFocus=focus?.distance??null;
    const ball=balls.find(b=>b.id===0&&!b.pocketed);
    if(!ball)return;
    const dir=new Vector3(-Math.sin(aim.angle),0,-Math.cos(aim.angle));
    const right=Vector3.Cross(dir,Vector3.Up()).normalize();
    const spot=world(ball.x,ball.y,TABLES[sport].radius);
    const object=balls.find(b=>!b.pocketed&&b.id===(sport==='snooker'?20:8))??balls.find(b=>b.id>0&&!b.pocketed);
    const subject=room==='arena'&&object?world(object.x,object.y,TABLES[sport].radius):spot;
    const detail=room==='arena'?subject.add(world(.21,-.30,.115)):
      room==='foundry'?spot.add(dir.scale(-.32)).add(right.scale(-.17)).add(world(0,0,.061)):
      spot.add(dir.scale(-.25)).add(right.scale(.19)).add(world(0,0,.068));
    const detailTarget=room==='arena'?subject:spot.add(dir.scale(.035));
    const wide=end.add(new Vector3(.075,-.095,.10));
    const began=performance.now();
    venue.showCamera('cue',canvas.clientWidth>canvas.clientHeight);
    guide.update(sport,balls,{...aim,visible:false});
    function step(time:number){
      if(disposed||document.hidden){cancelIntro();return;}
      const t=Math.min(1,Math.max(0,(time-began)/duration));
      if(t<.32){
        entranceWide(cam,room,sport,t/.32);focusAt(null);
      }else if(t<.70){
        const p=(t-.32)/.38;
        const truck=p*p*(3-2*p),rack=room==='arena'&&object;
        cam.fov=rack?.54:.61;cam.position.copyFrom(detail).addInPlace(right.scale(-.094*truck));
        cam.setTarget(detailTarget);
        // Pull from the near edge of the red pack to the nominated foreground subject.
        // The focal plane stops before the cut to the fixed match lens.
        const focusPull=rack?.072*(1-Math.min(1,p/.72))**2:0;
        focusAt(Vector3.Distance(cam.position,subject)+focusPull);
      }else{
        const p=1-(1-(t-.70)/.30)**3;
        focusAt(endFocus);venue.showCamera(mode==='player'?'cue':'broadcast',canvas.clientWidth>canvas.clientHeight);
        cam.fov=endFov;Vector3.LerpToRef(wide,end,p,cam.position);cam.setTarget(target);
      }
      presentFrame();
      if(t<1)introFrame=requestAnimationFrame(step);
      else{introFrame=0;setupCamera();syncAim();invalidate();}
    }
    step(began);
  }
  function applyFinish(id:string){cue.setFinish(id);canvas.dataset.cueFinish=id;invalidate()}
  applyFinish(cueAppearance.get());
  const releaseFinish=cueAppearance.subscribe(applyFinish);
  function applyBudget(){
    detail=resolveDetail(pictureMode(),rendererName);canvas.dataset.quality=detail;
    const budget=budgets[detail];
    if(staticShadows.mapSize!==budget.staticShadow)staticShadows.mapSize=budget.staticShadow;
    const map=staticShadows.getShadowMap();if(map){map.refreshRate=0;map.resetRefreshCounter();}
    ballShadows.setQuality(budget.movingShadow);resize();if(displayWidth)setupCamera();invalidate();
    if(detail!=='performance'&&!focus&&!holding)void loadPresentation();
  }
  const releaseBudget=onPictureChange(applyBudget);
  applyBudget();
  function destroy(){
    if(disposed)return;disposed=true;releaseFinish();releaseBudget();releaseFixedCamera();shutter.dispose();focus?.dispose();cancelAnimationFrame(returnFrame);lens.dispose();cancelAnimationFrame(introFrame);clearTimeout(guideTimer);cancelAnimationFrame(frame);resizeObserver.disconnect();document.removeEventListener('visibilitychange',visibility);
    engine.onContextLostObservable.remove(lostWatch);engine.onContextRestoredObservable.remove(restoreWatch);
    projectionListeners.clear();placement?.dispose();sights.dispose();guide.dispose();cue.dispose();pieces.dispose();furnishings?.dispose();counter.dispose();venue.dispose();scene.dispose();engine.dispose();
  }
  pieces.apply(balls);ballShadows.fit([...pieces.casters(),...cue.restCasters]);guide.setZone(zone);syncAim();resize();setupCamera();
  try{await loadPresentation();}catch(error){destroy();throw error;}
  return {
    introduce,cancelIntro,presentFrame,isDisposed:()=>disposed,cameraMoving:()=>lens.moving,whenPresented:()=>pending,retryPresentation:()=>loadPresentation(),
    followPlay(next:LiveFraming|null){
      if(!following&&!next)return;
      following=next;
      if(mode==='broadcast'&&!targeting&&!addressing&&!stage&&!replayAngle&&!lens.moving){setupCamera();invalidate();}
    },
    setReplayAngle(next:ReplayAngle|null){
      if(!next&&!replayAngle)return;
      const changed=replayAngle?.kind!==next?.kind||replayAngle?.pocket!==next?.pocket;
      const previousPocket=replayAngle?.pocket;
      if(next&&(!replayAngle||changed&&performance.getEntriesByName('rookie:replay-angle').length>=64)){
        performance.clearMarks('rookie:replay-angle');performance.clearMarks('rookie:replay-pocket');
      }
      replayAngle=next;
      if(changed){
        lens.stop();
        if(previousPocket||next?.pocket)performance.mark('rookie:replay-pocket',{detail:{pocket:next?.pocket??null}});
        performance.mark('rookie:replay-angle',{detail:{kind:next?.kind??null,ball:next?.ball??null}});
        setupCamera();refreshSights();
      }else if(next){
        replayShot(cam,sport,next);
        // Babylon refreshes the target from its view matrix. A backward seek needs this frame's focal plane.
        cam.getViewMatrix(true);
      }
      if(next)focusAt(Vector3.Distance(cam.position,cam.getTarget()));invalidate();
    },
    showStage(next:ClubStage|null,animateHome=true){
      if(next===stage)return;
      cancelIntro();canvas.dataset.stage=next??'table';
      const arrange=()=>{stage=next;inspectingRail=false;delete canvas.dataset.railInspection;guide.setZone(stage||targeting?null:zone);placeCue();refreshGuide();refreshSights()};
      if(next==='setup'||stage==='result'&&next===null){
        // Fit the setup aperture immediately. On leaving a result, give the first live or replay frame its own lens.
        lens.stop();arrange();setupCamera();invalidate();
      }else if(next==='home'){
        // A rematch can reuse the room while retiring the last score and table
        // overlays. Release their old bind groups before composing the lobby.
        selection.retireBindings?.('match');
        lens.stop();arrange();setupCamera();
        if(!animateHome||motionPreference.matches){invalidate();return}
        homeLeadIn(cam,0);
        lens.frameStage(()=>{},1400);
      }else lens.frameStage(arrange);
    },
    inspectRail(on:boolean){
      if(stage!=='venue'||on===inspectingRail)return;
      lens.frameStage(()=>{inspectingRail=on;canvas.dataset.railInspection=String(on)},320);
    },
    cueDraw,focusTable:()=>canvas.focus({preventScroll:true}),aimCamera:()=>addressing?'cue' as const:mode,
    address(next:boolean){
      if(disposed||addressing===next)return;
      if(mode==='player'&&liveTime!==null){addressing=next;return}
      cancelIntro();lens.frameStage(()=>{addressing=next;});
    },
    gripAt(clientX:number,clientY:number){
      if(!aim.visible||targeting||stage||aim.anchor||lens.moving||aim.pullback!==undefined)return null;
      const stations=[.055,.16,.28,.42,.58,.79,1.02,1.26,1.43];
      let previous:{x:number;y:number;depth:number}|null=null,bestDistance=11,axis=null;
      for(let i=0;i<stations.length;i++){
        const point=cue.shaftPoint(stations[i]);if(!point)return null;
        const next=projectWorld(point);
        if(previous&&next.depth>0&&next.depth<1&&previous.depth>0&&previous.depth<1){
          const dx=next.x-previous.x,dy=next.y-previous.y,pixels=Math.hypot(dx,dy);
          if(pixels>2){
            const u=Math.max(0,Math.min(1,((clientX-previous.x)*dx+(clientY-previous.y)*dy)/(pixels*pixels)));
            const distance=Math.hypot(clientX-previous.x-u*dx,clientY-previous.y-u*dy);
            if(distance<bestDistance){bestDistance=distance;axis={x:dx/pixels,y:dy/pixels,pixelsPerMetre:pixels/(stations[i]-stations[i-1])};}
          }
        }
        previous=next;
      }
      return axis;
    },
    setAimTarget(id:number|null){playerTarget=id;if(mode==='player'&&!targeting&&!lens.moving){setupCamera();invalidate()}},
    setTargeting(next:boolean){
      if(disposed||next===targeting)return;
      cancelIntro();
      lens.frameStage(()=>{targeting=next;hoverSight=null;guide.setZone(stage||targeting?null:zone);syncAim()},next?445:520);
    },
    setPlacement(region:Region|null){
      if(disposed)return;
      if(region&&!placement)placement=placementGuide(scene);
      placement?.region(sport,region);invalidate();
    },
    previewPlacement(at:{x:number;y:number}|null,valid=false){
      if(disposed||!placement)return;
      placement.preview(at,valid);invalidate();
    },
    setSight(next:TargetSight|null,preview=false){
      if(disposed)return;
      if(preview)hoverSight=next;else declaredSight=next;
      refreshSights();invalidate();
    },
    onProjection(fn:()=>void){projectionListeners.add(fn);fn();return ()=>{projectionListeners.delete(fn)};},
    onTableMotion(fn:(balls:Ball[])=>void){motionListeners.add(fn);return ()=>{motionListeners.delete(fn)};},
    project(x:number,y:number,height:number){
      return projectWorld(world(x,y,height));
    },
    setSport(next:Sport,nextRoom=room){if(next!==sport||nextRoom!==room)rebuildTable(next,nextRoom);},
    dressTable(d:TableDress){venue.dress(d);canvas.dataset.tableTimber=d.timber;canvas.dataset.tableCloth=d.cloth;invalidate()},
    setVenue(next:VenueId){if(next!==room)rebuildTable(sport,next);return pending;},
    clearExposure(){if(exposure){exposure=null;invalidate();}},
    setBalls(next:Ball[],sample?:Exposure){
      const returning=liveTime!==null&&!sample?.live;
      exposure=sample??null;
      if(sample?.live&&mode==='player'){
        returnPending=false;
        if(shotPlan?.trace!==sample.trace){
          const eye=cam.position,look=cam.getTarget();
          const launch=sample.seconds<.065&&cam.mode===Camera.PERSPECTIVE_CAMERA&&!lens.moving
            ?{eye:{x:eye.x,y:-eye.z,h:eye.y},look:{x:look.x,y:-look.z,h:look.y},
              fov:cam.fov,focus:focus?.distance??Vector3.Distance(eye,look)}:undefined;
          shotPlan={trace:sample.trace,at:planPlayerShot(sample.trace).at,launch};
          lens.stop();
        }
        liveTime=sample.seconds;
      }else{liveTime=null;if(!sample?.live)shotPlan=null;}
      balls=next;
      if(sample)for(const receive of motionListeners)receive(next);
      const added=pieces.apply(balls);
      if(added)ballShadows.fit([...pieces.casters(),...cue.restCasters]);else ballShadows.moved();
      if(aim.visible)syncAim();
      if(returning&&mode==='player'&&!stage&&!replayAngle){
        // The rules/controller supplies the next striker's bearing in the same turn.
        // Take the destination after that update, while the last filmed frame is still on screen.
        returnPending=true;
        queueMicrotask(()=>{
          if(!returnPending||disposed)return;
          returnPending=false;
          if(mode==='player'&&!stage&&!replayAngle&&!targeting&&!lens.moving)lens.frameStage(()=>{},475);
        });
      }
      else if(!lens.moving&&(liveTime!==null||aim.visible&&(mode==='cue'||mode==='player'||addressing)))setupCamera();
      if(added)void loadPresentation();else invalidate();
    },
    setAim(next:AimState){
      if(!next.visible||next.pullback!==undefined||next.anchor){cancelAnimationFrame(returnFrame);returnFrame=0;drawGap=null;}
      const changingSight=next.precision!==undefined&&precision!==next.precision||!!aim.elevation!==!!next.elevation;
      if(next.precision!==undefined)precision=next.precision;
      aim=next;syncAim();
      if(changingSight&&mode==='player'&&liveTime===null&&aim.visible&&!stage&&!targeting&&!returnPending&&!aim.anchor){
        lens.frameStage(()=>{},240);invalidate();return;
      }
      if((mode==='cue'||mode==='player'||addressing)&&aim.visible&&liveTime===null&&!returnPending&&!lens.moving)setupCamera();
      invalidate();
    },
    setCamera(next:CameraMode){if(next===mode)return;cancelIntro();lens.change(()=>{mode=next;});},
    sightMagnification(){return lens.magnification},
    setZone(next:Zone|null){zone=next;guide.setZone(stage?null:zone);invalidate();},
    pick(clientX:number,clientY:number){
      const rect=canvas.getBoundingClientRect();
      // Babylon picking coordinates are CSS pixels divided by the engine hardware scaling level.
      const scale=engine.getHardwareScalingLevel();
      const x=(clientX-rect.left)*engine.getRenderWidth()/rect.width*scale,y=(clientY-rect.top)*engine.getRenderHeight()/rect.height*scale;
      const ray=scene.createPickingRay(x,y,null,cam);
      const t=(TABLES[sport].radius-ray.origin.y)/ray.direction.y;
      if(!Number.isFinite(t)||t<=0)return null;
      return {x:ray.origin.x+t*ray.direction.x,y:-(ray.origin.z+t*ray.direction.z)};
    },
    setClubScore(next:ClubScore|null,animate=true){
      score=next;if(counter.set(score,animate&&!document.hidden&&!matchMedia('(prefers-reduced-motion: reduce)').matches))invalidate();
    },
    microphone(x:number,y:number){
      const t=TABLES[sport],bounds=roomBounds(t.width/2,t.length/2,room);
      // A virtual broadcast lens can sit beyond a removed wall. The microphone stays inside the room.
      const limit=(n:number,half:number)=>Math.max(.28-half,Math.min(half-.28,n));
      const view=cam.getViewMatrix().m,screen=projectWorld(world(x,y,t.radius)),rect=canvas.getBoundingClientRect();
      return {venue:room,x:limit(cam.position.x,bounds.width),y:limit(-cam.position.z,bounds.length),
        height:Math.min(bounds.ceiling-.24,Math.max(.16,cam.position.y)),rightX:view[0],rightY:-view[8],
        screenPan:2*(screen.x-rect.left)/Math.max(1,rect.width)-1};
    },
    diagnostics(){return {venue:room,backend:selection.backend,backendFallbackReason:selection.diagnostic,frames,width:displayWidth,height:displayHeight,
      focusMetres:focus?.distance??null,camera:{phase:canvas.dataset.camera,subject:canvas.dataset.subject,eye:cam.position.asArray(),look:cam.getTarget().asArray(),fov:cam.fov},shutter:shutter.read(),quality:detail,staticShadow:staticShadows.mapSize,mainRenderMs,triangles:Math.round(scene.getActiveIndices()/3),draws,renderer:rendererName};},
    dispose:destroy
  };
}
