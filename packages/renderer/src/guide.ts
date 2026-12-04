import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Matrix,Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Viewport } from '@babylonjs/core/Maths/math.viewport';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { CreateLines, CreateLineSystem } from '@babylonjs/core/Meshes/Builders/linesBuilder';
import type { Scene } from '@babylonjs/core/scene';
import { TABLES,type Ball,type Sport,type PracticeZone } from '../../domain';
import type { AimState } from './pieces';
import { contactFor } from './sightline';
import { world } from './geometry';
import { color } from './materials';
import { ribbons,type XYZ } from './ribbons';

export type Zone=PracticeZone;
export function buildGuide(scene:Scene,requestFrame:()=>void){
  const ink=new StandardMaterial('practice sight strokes',scene);
  ink.disableLighting=true;ink.emissiveColor=Color3.White();ink.diffuseColor=Color3.White();ink.backFaceCulling=false;
  ink.transparencyMode=StandardMaterial.MATERIAL_ALPHABLEND;ink.disableDepthWrite=true;
  const marks=ribbons(scene,'practice alignment marks',ink,150);
  const warm=[.97,.91,.76] as const,neutral=[.94,.94,.84] as const;
  const z=.00115;
  let target:ReturnType<typeof CreateLines>|null=null;
  let pocketTip:ReturnType<typeof CreateLineSystem>|null=null;
  let previousLine:PracticeZone['previousLine'];
  let lastInput:{sport:Sport;balls:readonly Ball[];aim:AimState}|null=null;
  let viewFlag=-1,projectionFlag=-1,lastCameraRefresh=-Infinity;
  let refreshTimer:ReturnType<typeof setTimeout>|undefined;
  const viewProjection=Matrix.Identity();
  let screen:Viewport|null=null,pixelRatio=1;
  function setZone(zone:Zone|null){
    previousLine=zone?.previousLine;
    pocketTip?.setEnabled(false);
    if(!zone){target?.setEnabled(false);return;}
    if(!target){
      const points=Array.from({length:65},(_,i)=>world(Math.cos(i*Math.PI/32),Math.sin(i*Math.PI/32),0));
      target=CreateLines('training destination',{points},scene);
      target.position.y=z;target.color=color('#e4ca85');target.alpha=.83;target.isPickable=false;
    }
    target.position.copyFromFloats(zone.x,zone.pocket ? .063 : z,-zone.y);
    target.scaling.copyFromFloats(zone.radius,1,zone.radius);
    if(zone.pocket){
      if(!pocketTip){
        const lines=[[world(-.037,0,.15),world(0,0,.108),world(.037,0,.15)],
          [world(0,-.037,.15),world(0,0,.108),world(0,.037,.15)]];
        pocketTip=CreateLineSystem('called training pocket',{lines},scene);
        pocketTip.color=color('#d5ff73');pocketTip.isPickable=false;
      }
      pocketTip.position.copyFromFloats(zone.x,0,-zone.y);pocketTip.setEnabled(true);
    }
    target.setEnabled(true);
  }
  function segment(a:XYZ,b:XYZ,width:number,c:readonly[number,number,number],alpha:number,endAlpha=alpha){
    const dx=b[0]-a[0],dy=b[1]-a[1],length=Math.hypot(dx,dy)||1;
    const nx=dy/length,ny=-dx/length;
    // These are ground-plane marks. Compensate their apparent width in steep and oblique views.
    if(screen){
      const p=Vector3.Project(world(a[0],a[1],a[2]),Matrix.IdentityReadOnly,viewProjection,screen);
      const q=Vector3.Project(world(a[0]+nx*.025,a[1]+ny*.025,a[2]),Matrix.IdentityReadOnly,viewProjection,screen);
      const screenSpan=Math.hypot(p.x-q.x,p.y-q.y);
      if(screenSpan>.03)width=Math.min(.0065,Math.max(.0010,.025*(width/.002)*.98*pixelRatio/screenSpan));
    }
    const n:XYZ=[nx*width,ny*width,0];
    marks.strip(a,b,n,n,c,alpha,endAlpha);
  }
  function update(sport:Sport,balls:readonly Ball[],a:AimState){
    lastInput={sport,balls,aim:a};marks.begin();
    clearTimeout(refreshTimer);refreshTimer=undefined;
    const cue=balls.find(b=>b.id===0&&!b.pocketed);
    if(!a.visible||a.guide===false||!cue){marks.finish();return;}
    const camera=scene.activeCamera;
    if(camera){
      // Scene.getTransformMatrix() can still describe the preceding pass at this point.
      const view=camera.getViewMatrix(),projection=camera.getProjectionMatrix();
      view.multiplyToRef(projection,viewProjection);
      viewFlag=view.updateFlag;projectionFlag=projection.updateFlag;lastCameraRefresh=performance.now();
      const engine=scene.getEngine(),rw=engine.getRenderWidth();
      screen=camera.viewport.toGlobal(rw,engine.getRenderHeight());
      pixelRatio=rw/(engine.getRenderingCanvas()?.clientWidth||rw);
    }
    const r=TABLES[sport].radius,dx=-Math.sin(a.angle),dy=Math.cos(a.angle),hit=contactFor(sport,balls,cue,dx,dy);
    if(previousLine){
      const {x,y,dx,dy}=previousLine,length=Math.hypot(dx,dy);
      const at=(d:number):XYZ=>[x+dx*d/length,y+dy*d/length,z+.0004];
      for(let d=r*1.4;d<length;d+=.051)
        segment(at(d),at(Math.min(d+.026,length)),.0022,[.59,.83,.94],.79);
    }
    const limit=a.longGuide?Math.hypot(TABLES[sport].length,TABLES[sport].width):r*11;
    const hasContact=hit.length<=limit;
    const from=r*1.36,until=Math.min(limit,hit.length-(hasContact?r*.93:0));
    const at=(d:number):XYZ=>[cue.x+dx*d,cue.y+dy*d,z];
    if(until>from){
      const length=until-from;
      // A continuous tapered sight stays quiet on the cloth and terminates before the contact mark.
      const stops=[0,.08,.30,.72,1],opacity=[.12,.72,.63,.52,.25];
      for(let i=1;i<stops.length;i++)
        segment(at(from+length*stops[i-1]),at(from+length*stops[i]),.00152,neutral,opacity[i-1],opacity[i]);
    }
    if(hasContact&&hit.kind!=='pocket'){
      const cx=cue.x+dx*hit.length,cy=cue.y+dy*hit.length,axis=Math.atan2(hit.ny,hit.nx);
      // Two open, incomplete arcs identify the ghost-ball station. Opponents never receive a private guide.
      if(hit.length>r*.35)for(const sign of [-1,1]){
        for(let i=0;i<10;i++){
          const aa=axis+sign*(.72+1.29*i/10),bb=axis+sign*(.72+1.29*(i+1)/10);
          const alpha=.39+.35*Math.sin(Math.PI*(i+.5)/10);
          segment([cx+Math.cos(aa)*r,cy+Math.sin(aa)*r,z],[cx+Math.cos(bb)*r,cy+Math.sin(bb)*r,z],.0015,warm,alpha);
        }
      }
      if(hit.ball){
        // Place the tiny contact pip on the approached hemisphere of the real object ball.
        const b=hit.ball,spot:XYZ=[b.x-hit.nx*(r+.00055),b.y-hit.ny*(r+.00055),b.z??r];
        const lateral:XYZ=[-hit.ny*.0025,hit.nx*.0025,0];
        marks.strip([spot[0],spot[1],spot[2]-.0018],[spot[0],spot[1],spot[2]+.0018],lateral,lateral,warm,.93);
        {
          // An equal-mass object ball initially leaves along the common normal.
          // End the prediction at its next occupied ball, actual jaw, or drop.
          const remaining=balls.filter(ball=>ball.id!==cue.id);
          const obstacle=contactFor(sport,remaining,b,hit.nx,hit.ny);
          const end=Math.min(a.longGuide?(sport==='pool'?.59:.66):r*3.25,obstacle.length);
          const start=r*1.10;
          if(end>start+.004){
            const along=(d:number):XYZ=>[b.x+hit.nx*d,b.y+hit.ny*d,z+.00025];
            const middle=start+(end-start)*.71;
            const exitColor=[1,.74,.32] as const;
            segment(along(start),along(middle),.0027,exitColor,.94,.76);
            segment(along(middle),along(end),.0023,exitColor,.76,.08);
          }
        }
      }
    }
    marks.finish();
  }
  const cameraChanged=scene.onBeforeRenderObservable.add(()=>{
    const camera=scene.activeCamera;
    if(!lastInput?.aim.visible||lastInput.aim.guide===false||!camera)return;
    if(camera.getViewMatrix().updateFlag!==viewFlag||camera.getProjectionMatrix().updateFlag!==projectionFlag){
      const wait=1000/24-(performance.now()-lastCameraRefresh);
      if(wait<=0)update(lastInput.sport,lastInput.balls,lastInput.aim);
      else if(refreshTimer===undefined)refreshTimer=setTimeout(()=>{refreshTimer=undefined;requestFrame()},Math.ceil(wait));
    }
  });
  return {update,setZone,dispose(){clearTimeout(refreshTimer);scene.onBeforeRenderObservable.remove(cameraChanged);marks.dispose();ink.dispose();target?.dispose();pocketTip?.dispose();}};
}
