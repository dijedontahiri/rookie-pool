import assert from 'node:assert/strict';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';

import {createLayout,TABLES} from '../../domain/index.ts';
import {loadBilliards} from '../../physics/solve.ts';
import {sampleShot} from '../../physics/sample.ts';

const solve=await loadBilliards(Uint8Array.from(await readFile(new URL('../../physics/rookie-billiards.wasm',import.meta.url))).buffer);
const trace=await solve({sport:'pool',balls:createLayout('pool','rack'),shot:{aimRadians:0,cueSpeedMps:5.9,tipSide:.01,tipTop:.07}});
const rackContact=trace.events.find(e=>e.type==='ball').time;
const spherePixels=TABLES.pool.radius*640/.088;

const output=process.env.ROOKIE_RENDER_EVIDENCE;
if(!output) throw Error('Set ROOKIE_RENDER_EVIDENCE.');
await mkdir(output,{recursive:true});
const origin=process.env.ROOKIE_PROBE_ORIGIN??'http://127.0.0.1:5194';
const browser=await chromium.launch({channel:'chrome',headless:true});
const evidence=[];
try{
 for(const backend of ['webgl2','webgpu']){
  const page=await browser.newPage({viewport:{width:640,height:640},reducedMotion:'reduce'});
  await page.goto(origin+'/packages/renderer/probe/?backend='+backend+'&camera=overhead');
  await page.waitForFunction(()=>window.rookieInspectBallRotation||document.querySelector('output')?.textContent.startsWith('Error'));
  assert(await page.evaluate(()=>!!window.rookieInspectBallRotation),await page.locator('output').innerText());
  const rotations=[0,+.37,-.37],measured=[];
  for(const angle of rotations){
   await page.evaluate(angle=>window.rookieInspectBallRotation(angle),angle);
   const pixels=await page.screenshot({type:'png'});
   const dots=await readSights(page,pixels);
   measured.push(dots);
   await writeFile(join(output,backend+'-rotation-'+(angle===0?'start':angle>0?'positive':'negative')+'.png'),pixels);
  }
  async function readSights(page,pixels){
   return page.evaluate(async data=>{
    const image=await createImageBitmap(await(await fetch('data:image/png;base64,'+data)).blob());
    const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;
    const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);
    const {data:rgba}=ctx.getImageData(0,0,canvas.width,canvas.height);
    const cx=canvas.width/2,cy=canvas.height/2,flags=new Uint8Array(canvas.width*canvas.height);
    for(let y=0;y<canvas.height;y++)for(let x=0;x<canvas.width;x++){
     if(Math.hypot(x-cx,y-cy)>198)continue;
     const i=y*canvas.width+x,r=rgba[4*i],g=rgba[4*i+1],b=rgba[4*i+2];
     if(r>45&&r>g*1.4&&r>b*1.45)flags[i]=1;
    }
    const found=[];
    for(let i=0;i<flags.length;i++)if(flags[i]){
     const pending=[i];flags[i]=0;let sx=0,sy=0,count=0;
     while(pending.length){
      const j=pending.pop();sx+=j%canvas.width;sy+=Math.floor(j/canvas.width);count++;
      for(const d of [-1,1,-canvas.width,canvas.width])if(flags[j+d]){flags[j+d]=0;pending.push(j+d);}
     }
     if(count>=7)found.push({x:sx/count-cx,y:sy/count-cy,pixels:count});
    }
    return found;
   },pixels.toString('base64'));
  }
  const reference=measured[0].filter(dot=>Math.hypot(dot.x,dot.y)>40&&Math.hypot(dot.x,dot.y)<180).sort((a,b)=>b.pixels-a.pixels)[0];
  assert(reference,'visible non-axial red sight on the real cue-ball shader');
  const positions=[];
  for(const [index,angle] of rotations.entries()){
   const x=reference.x*Math.cos(angle)+reference.y*Math.sin(angle);
   const y=-reference.x*Math.sin(angle)+reference.y*Math.cos(angle);
   const near=measured[index].map(dot=>({...dot,error:Math.hypot(dot.x-x,dot.y-y)})).sort((a,b)=>a.error-b.error)[0];
   console.log(backend,angle,reference,near);
   assert(near&&near.error<3,'positive canonical vertical rotation turns counter-clockwise in a signed overhead projection');
   positions.push({angle,expected:[x,y],sight:[near.x,near.y],errorPx:near.error,pixels:near.pixels});
  }
  const path=[];
  const local=[reference.y,reference.x,Math.sqrt(spherePixels**2-reference.x**2-reference.y**2)];
  const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  // Compare rendered centers against independent Hamilton-vector rotation of the visible sight.
  for(const [phase,start,end] of [['approach',.014,rackContact-.002],['after rack impact',rackContact+.003,rackContact+.22]]){
   let expected;
   for(let t=start;t<=end;t+=.001){
    const frame=sampleShot(trace,t),q=frame[0].q,v=cross(q,local),u=cross(q,v);
    const rotated=local.map((value,k)=>value+2*(q[3]*v[k]+u[k]));
    const [y,x,z]=rotated;
    if(z>.62*spherePixels&&Math.hypot(x-reference.x,y-reference.y)>14){
     expected={phase,t,x,y,frame};break;
    }
   }
   assert(expected,'visible off-axis sight during '+phase);
   await page.evaluate(frame=>window.rookieInspectBallRotation(0,frame),expected.frame);
   const pixels=await page.screenshot({type:'png'}),dots=await readSights(page,pixels);
   const nearest=dots.map(d=>({...d,error:Math.hypot(d.x-expected.x,d.y-expected.y)})).sort((a,b)=>a.error-b.error)[0];
   console.log(backend,phase,expected.t,nearest);
   assert(nearest&&nearest.error<3,'rendered full-rack Wasm quaternion matches the signed sight');
   path.push({phase,timeSeconds:expected.t,quaternion:expected.frame[0].q,expected:[expected.x,expected.y],sight:[nearest.x,nearest.y],errorPx:nearest.error});
   await writeFile(join(output,backend+'-tangent-'+(phase==='approach'?'approach':'after-impact')+'.png'),pixels);
  }
  evidence.push({poolBreak:{traceHash:trace.resultHash,rackContactSeconds:rackContact,path},backend:await page.evaluate(()=>window.rookieProbe.diagnostics().backend),viewport:[640,640],positions});
  await page.close();
 }
 await writeFile(join(output,'spin-marker.json'),JSON.stringify(evidence,null,2)+'\n');
}finally{await browser.close();}
