import {chromium} from 'playwright-core';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {TABLES} from '../../domain/index.ts';

const output=process.env.ROOKIE_RENDER_EVIDENCE;
if(!output)throw Error('Set ROOKIE_RENDER_EVIDENCE.');
await mkdir(output,{recursive:true});
const origin=process.env.ROOKIE_PROBE_ORIGIN??'http://127.0.0.1:5194';
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-webgpu']});
const evidence=[];
try{
 for(const backend of ['webgl2','webgpu'])for(const sport of ['pool','snooker']){
  const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'});
  await page.goto(origin+'/packages/renderer/probe/?backend='+backend+'&sport='+sport);
  await page.waitForFunction(()=>window.rookieInspectCue);
  assert.equal(await page.evaluate(()=>window.rookieProbe.diagnostics().backend),backend==='webgpu'?'WebGPU':'WebGL 2');
  const change=id=>page.evaluate(id=>window.rookieInspectFinish(id),id);
  const house=await change('house');
  for(const id of ['meridian','tideline','nocturne']){
    const equipped=await change(id);
    assert.match(equipped.shaft.texture,sport==='snooker'||id!=='meridian'?/ash-turned/:/white-maple-turned/);
    assert.equal(equipped.forearm.texture,house.forearm.texture);
    assert.notEqual(equipped.linen.tint,house.linen.tint);
    assert.notEqual(equipped.inlay.tint,house.inlay.tint);
  }
  assert.deepEqual(await change('house'),house);
  const table=TABLES[sport],r=table.radius;
  const ball=(id,x,y)=>({id,x,y,pocketed:false});
  const aim={angle:0,side:0,top:0,power:.58,visible:true,guide:true,longGuide:true,pullback:0};
  const balls=[ball(0,0,-.54),ball(1,0,.49)];
  await page.evaluate(async({balls,aim})=>{const v=window.rookieProbe;v.setBalls(balls);v.setAim(aim);
    v.setCamera('broadcast');await v.whenPresented();v.presentFrame();},{balls,aim});
  await page.waitForFunction(()=>window.rookieInspectCue().quads>25,undefined,{timeout:3500});
  const long=await page.evaluate(()=>window.rookieInspectCue());
  assert.equal(long.sport,sport);assert(Math.abs(Math.hypot(long.tip[0],long.tip[1]+.54,long.tip[2]-r)-r)<.000003);
  await page.screenshot({path:join(output,sport+'-'+backend+'-long-guide.jpg'),type:'jpeg',quality:88});
  await page.evaluate(a=>{window.rookieProbe.setAim({...a,longGuide:false});window.rookieProbe.presentFrame();},aim);
  await page.waitForFunction(()=>{const q=window.rookieInspectCue().quads;return q>0&&q<16;},undefined,{timeout:3500});
  const short=await page.evaluate(()=>window.rookieInspectCue());
  console.log(sport,'guide quads',short.quads,long.quads);
  assert(short.quads>0&&long.quads>short.quads+15,'long aid adds authorized contact station; short ends early');
  await page.evaluate(a=>{window.rookieProbe.setAim({...a,guide:false});window.rookieProbe.presentFrame();},aim);
  assert.equal(await page.evaluate(()=>window.rookieInspectCue().quads),0);
  const sideShot={...aim,side:.22,top:-.29,angle:-Math.PI/2};
  const frozen=[ball(0,-table.width/2+.044,.24),ball(1,.31,.24)];
  await page.evaluate(async({balls,aim})=>{const v=window.rookieProbe;v.setBalls(balls);v.setAim(aim);v.setCamera('cue');
    await v.whenPresented();v.presentFrame();},{balls:frozen,aim:sideShot});
  await page.waitForTimeout(550);
  const rail=await page.evaluate(()=>window.rookieInspectCue());
  const t=(-table.width/2-.057-rail.tip[0])/rail.axis[0],clearance=rail.tip[2]+rail.axis[2]*t-.052;
  assert(clearance>.004,'shaft must clear the rail top');
  assert(Math.abs(Math.hypot(rail.tip[0]-frozen[0].x,rail.tip[1]-frozen[0].y,rail.tip[2]-r)-r)<.000003);
  await page.screenshot({path:join(output,sport+'-'+backend+'-raised-bridge.jpg'),type:'jpeg',quality:88});
  const movingAim=await page.evaluate(async a=>{
    const v=window.rookieProbe,interval=[],renders=[];
    let last=0;
    for(let i=0;i<60;i++){
      const at=await new Promise(requestAnimationFrame);
      v.setAim({...a,angle:a.angle+Math.sin(i/20)*.025});v.presentFrame();
      if(last){interval.push(at-last);renders.push(v.diagnostics().mainRenderMs);}
      last=at;
    }
    const distribution=series=>{const values=series.sort((a,b)=>a-b);
      return Object.fromEntries([50,95,99].map(q=>['p'+q,+values[Math.floor((values.length-1)*q/100)].toFixed(2)]));};
    return {framesSampled:renders.length,frameIntervalMs:distribution(interval),mainRenderMs:distribution(renders)};
  },sideShot);
  evidence.push({sport,backend:await page.evaluate(()=>window.rookieProbe.diagnostics().backend),scannedShopFinishes:3,houseRestored:true,movingAim,shortGuideQuads:short.quads,longGuideQuads:long.quads,disabledGuideQuads:0,
    spin:[sideShot.side,sideShot.top],tipSphereErrorMicrons:Math.round(Math.abs(Math.hypot(rail.tip[0]-frozen[0].x,rail.tip[1]-frozen[0].y,rail.tip[2]-r)-r)*1e6),
    nearRailCentrelineClearanceMm:+(clearance*1000).toFixed(2)});
  await page.close();
 }
 await writeFile(join(output,'cue-check.json'),JSON.stringify(evidence,null,2)+'\n');
}finally{await browser.close();}
