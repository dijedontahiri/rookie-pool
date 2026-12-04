import type {VenueId} from '../../domain/club-room';
import { TABLES, type Ball, type Sport } from '../../domain';
import {reflections} from './reflections';
import type {DynamicTexture} from '@babylonjs/core/Materials/Textures/dynamicTexture';
import type {CubeTexture} from '@babylonjs/core/Materials/Textures/cubeTexture';
import type { Scene } from '@babylonjs/core/scene';
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder';
import { Quaternion } from '@babylonjs/core/Maths/math.vector';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import { ribbons,type XYZ } from './ribbons';
import { returnStation } from './ball-return';
import {pocketLight} from './pocket-light';
import {inReceiver} from './pocket-receiver';
import { decal, finish, painted } from './materials';

const poolPalette=['#f1e8d6','#efa90c','#1556a5','#c62d29','#62347c','#e26422','#18764a','#7b2430','#111517'];
const snookerPalette=['#e9bd20','#17935b','#845738','#2671c0','#dc8495','#252626'];

function ballMaterial(scene:Scene,sport:Sport,id:number,environment:CubeTexture,polish:DynamicTexture){
  const snooker=sport==='snooker',ink=id===0?poolPalette[0]:snooker?(id<=15?'#be1828':snookerPalette[id-16]):poolPalette[1+(id-1)%8];
  const m=finish(scene,'phenolic '+id,snooker||id===0?ink:'#ffffff',.203);
  m.reflectionTexture=environment;m.environmentIntensity=.85;m.indexOfRefraction=1.57;m.backFaceCulling=true;
  m.metallicTexture=polish;m.useRoughnessFromMetallicTextureGreen=true;
  m.useRoughnessFromMetallicTextureAlpha=false;m.useMetallnessFromMetallicTextureBlue=true;
  // A single polished phenolic surface avoids superimposing two white highlights.
  m.clearCoat.isEnabled=false;
  if(!snooker&&id===0){
    m.albedoColor=Color3.White();
    m.albedoTexture=painted(scene,'cue-ball rotation sights',1024,512,ctx=>{
      ctx.scale(2,2);
      // Six equal angular caps, including the two texture poles. Every sight stays round as it rolls.
      const radius=.088,scale=256/Math.PI;
      ctx.fillStyle='#f2ebdc';ctx.fillRect(0,0,512,256);ctx.fillStyle='#a64232';
      ctx.fillRect(0,0,512,radius*scale);ctx.fillRect(0,256-radius*scale,512,radius*scale);
      for(const cx of [64,192,320,448]){
        ctx.beginPath();
        for(let i=0;i<=64;i++){
          const a=i*Math.PI/32;
          const x=cx+scale*Math.atan2(Math.sin(radius)*Math.cos(a),Math.cos(radius));
          const y=128+scale*Math.asin(Math.sin(radius)*Math.sin(a));
          if(i)ctx.lineTo(x,y);else ctx.moveTo(x,y);
        }
        ctx.closePath();ctx.fill();
      }
    });
  }
  if(!snooker&&id>0){
    m.albedoTexture=painted(scene,'ball number '+id,512,256,ctx=>{
      ctx.scale(2,2);
      ctx.fillStyle=id>=9?'#f1e9d8':ink;ctx.fillRect(0,0,256,128);
      if(id>=9){ctx.fillStyle=ink;ctx.fillRect(0,38,256,52);}
      for(const cx of [32,160]){
        ctx.fillStyle='#f8edda';ctx.beginPath();ctx.ellipse(cx,64,15.6,15.0,0,0,2*Math.PI);ctx.fill();
        ctx.fillStyle='#20211e';ctx.textAlign='center';ctx.textBaseline='middle';
        // The sphere's texture V increases from the north pole to the south pole.
        ctx.save();ctx.translate(cx,64);ctx.scale(1,-1);
        ctx.font='bold '+(id>=10?19:22)+'px Arial';ctx.fillText(String(id),0,1);
        if(id===6||id===9)ctx.fillRect(-3.5,10,7,.9);
        ctx.restore();
      }
    });
  }
  return m;
}

export function buildBalls(scene:Scene,sport:Sport,venue:VenueId='club'){
  const r=TABLES[sport].radius;
  const environment=reflections(scene,sport,'ball',venue);
  // Shared linear micro-roughness. Handling changes the width of a glint without painting marks into the resin.
  const polish=painted(scene,'phenolic polish roughness',256,128,ctx=>{
    ctx.fillStyle='rgb(255,152,0)';ctx.fillRect(0,0,256,128);
    let seed=8143;const random=()=>(seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296;
    for(let i=0;i<150;i++){
      const x=random()*256,y=random()*128,r=2+random()*23,arc=random()*Math.PI*2;
      ctx.strokeStyle='rgba(255,242,0,.29)';ctx.lineWidth=.24+random()*.52;
      for(const wrap of [-256,0,256]){
        ctx.beginPath();ctx.arc(x+wrap,y,r,arc,arc+.14+r*.014);ctx.stroke();
      }
    }
  });
  polish.gammaSpace=false;
  const extent=r*3;
  const shade=decal(scene,'sphere contact on cloth',painted(scene,'cosine-weighted sphere occlusion',128,128,ctx=>{
    const pixels=ctx.createImageData(128,128);
    for(let y=0;y<128;y++)for(let x=0;x<128;x++){
      const d=Math.hypot(x-63.5,y-63.5)*3/64,i=(y*128+x)*4;
      // Integrate the cosine-weighted solid angle subtended by a sphere above a diffuse plane.
      // Fade the last half radius where the finite decal meets the fully lit cloth.
      const occlusion=(1+d*d)**-1.5*Math.min(1,Math.max(0,(3-d)*2));
      pixels.data.set([5,12,10,Math.round(232*occlusion)],i);
    }
    ctx.putImageData(pixels,0,0);
  }));
  const source=CreateSphere('ball prototype',{diameter:2*r,segments:32},scene);
  source.isVisible=false;source.isPickable=false;
  shade.disableDepthWrite=true;
  const contacts=ribbons(scene,'ball contact shadows',shade,sport==='pool'?16:22);
  const items=new Map<number,{ball:Mesh,art:Quaternion}>();
  const materials:ReturnType<typeof ballMaterial>[]=[];
  let collected:number[]=[];
  function apply(balls:readonly Ball[]){
    const visible=new Set<number>();let added=false;
    contacts.begin();
    if(sport==='pool'){
      const down=balls.filter(b=>b.id>0&&b.pocketed).map(b=>b.id);
      collected=collected.filter(id=>down.includes(id));
      for(const id of down)if(!collected.includes(id))collected.push(id);
    }
    for(const b of balls) {
      let item=items.get(b.id);
      if(!item){
        added=true;const ball=source.clone('ball '+b.id)!;ball.material=ballMaterial(scene,sport,b.id,environment,polish);materials.push(ball.material as ReturnType<typeof ballMaterial>);
        const art=b.id===0||sport==='snooker'?Quaternion.RotationYawPitchRoll(.54+(b.id%5)*.19,.72,1):
          Quaternion.RotationYawPitchRoll(.48+(b.id*7%11)*.13,.36+(b.id*5%9)*.085,.68+(b.id*3%10)*.094);
        ball.rotationQuaternion=Quaternion.Identity();ball.isPickable=false;ball.receiveShadows=true;
        item={ball,art}; items.set(b.id,item);
      }
      const {ball,art}=item;
      ball.isVisible=!b.pocketed;
      if(!b.pocketed){
        const pos=b.z!==undefined&&b.z<r?inReceiver(sport,b.x,b.y,b.z):b
        visible.add(b.id);ball.position.copyFromFloats(pos.x,b.z??r,-pos.y);
        const reach=pocketLight(sport,venue,pos.x,pos.y,b.z??r);
        const finish=ball.material as ReturnType<typeof ballMaterial>;
        finish.environmentIntensity=(venue==='arena'?.81:.76)*(.14+.86*reach.sky);
        finish.directIntensity=.17+.83*reach.lamp;
        if(b.q){const [x,y,z,w]=b.q; ball.rotationQuaternion!.copyFromFloats(x,z,-y,w).multiplyInPlace(art);}
        else ball.rotationQuaternion!.copyFrom(art);
        const height=Math.max(1,(b.z??r)/r);
        if((b.z??r)>=r-.004){
          const size=extent*height,width:XYZ=[size,0,0];
          contacts.strip([b.x,b.y-size,.00034],[b.x,b.y+size,.00034],width,width,[1,1,1],reach.sky/(height*height));
        }
      }else if(sport==='pool'&&b.id>0){
        const at=returnStation(TABLES.pool.length/2,r,collected.indexOf(b.id));
        visible.add(b.id);ball.isVisible=true;ball.position.copyFromFloats(at.x,at.height,-at.y);
        const finish=ball.material as ReturnType<typeof ballMaterial>;
        finish.directIntensity=.41;finish.environmentIntensity=.32;
        if(b.q){const [x,y,z,w]=b.q;ball.rotationQuaternion!.copyFromFloats(x,z,-y,w).multiplyInPlace(art);}
      }
    }
    contacts.finish();
    for(const [id,item] of items)if(!visible.has(id))item.ball.isVisible=false;
    return added;
  }
  return {apply,casters:()=>Array.from(items.values(),item=>item.ball),dispose:()=>{for(const i of items.values())i.ball.dispose();
    for(const m of materials){m.reflectionTexture=null;m.metallicTexture=null;m.dispose(false,true);}polish.dispose();environment.dispose();source.dispose();contacts.dispose();shade.dispose(false,true);}};
}

export interface AimState {angle:number;side:number;top:number;power:number;visible:boolean;elevation?:number;precision?:boolean;guide?:boolean;longGuide?:boolean;pullback?:number;anchor?:{x:number;y:number};lift?:number;opacity?:number}

export { buildCue } from './cue';
export { buildGuide, type Zone } from './guide';
