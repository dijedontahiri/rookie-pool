import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {readFile,readdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {cpus,arch,release} from 'node:os';
const origin=process.env.ROOKIE_PROBE_ORIGIN??'http://127.0.0.1:5194',base=origin+'/packages/renderer/probe/';
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader','--enable-unsafe-webgpu']});
console.log('Browser',await browser.version());
const viewport={width:1440,height:900};
const rows=[],fallbacks={};
let contextRestored=false;
try{
  for(const backend of ['webgl2','webgpu']){
    const page=await browser.newPage({viewport});
    const errors=[],external=[];
    page.on('pageerror',e=>errors.push(String(e)));page.on('request',r=>{if(!r.url().startsWith(origin)&&!r.url().startsWith('data:')&&!r.url().startsWith('blob:'))external.push(r.url());});
    await page.goto(base+'?backend='+backend);
    await page.waitForFunction(()=>window.rookieProbe,undefined,{timeout:35000});
    await page.waitForTimeout(700);
    const before=await page.evaluate(()=>window.rookieProbe.diagnostics());
    await page.waitForTimeout(1800);const after=await page.evaluate(()=>window.rookieProbe.diagnostics());
    assert.equal(before.frames,after.frames);assert.equal(after.backend,backend==='webgpu'?'WebGPU':'WebGL 2');
    await page.evaluate(()=>window.rookieProbe.setCamera('overhead'));await page.waitForFunction(()=>!window.rookieProbe.cameraMoving());
    const axes=await page.evaluate(()=>[window.rookieProbe.pick(720,450),window.rookieProbe.pick(1000,450),window.rookieProbe.pick(720,700)]);
    console.log("table-plane pick",axes);
    assert(Math.hypot(axes[0].x,axes[0].y)<.0002&&axes[1].y>0&&axes[2].x>0);
    const measures={};
    for(const camera of ['broadcast','cue','player']){
      await page.evaluate(camera=>window.rookieProbe.setCamera(camera),camera);
      await page.waitForFunction(()=>!window.rookieProbe.cameraMoving());
      measures[camera]=await page.evaluate(()=>window.rookieDenseBreak());
      if(camera==='player')assert(measures[camera].phases.includes('pack'),'The break did not exercise the player camera');
      console.log(backend,camera,'dense break',JSON.stringify(measures[camera]));
    }
    console.log(backend,'idle',before.frames,after.frames,'projection',JSON.stringify(axes));
    assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
    await page.goto(base+'?backend='+backend+'&sport=snooker&camera=player');
    await page.waitForFunction(()=>window.rookieProbe,undefined,{timeout:35000});
    const snookerBreak=await page.evaluate(()=>window.rookieDenseBreak());
    assert(snookerBreak.phases.includes('pack'));
    assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
    rows.push({backend:before.backend,adapter:before.renderer,venue:before.venue,quality:before.quality,idle:{seconds:1.8,before:before.frames,after:after.frames},signedPlanePick:axes,measures,snookerBreak,errors,externalRequests:external});
    await page.close();
  }
  for(const scenario of ['no-webgpu','no-modern-gpu']){
    const page=await browser.newPage({viewport});
    await page.addInitScript(scenario=>{
      Object.defineProperty(navigator,'gpu',{value:{requestAdapter:async()=>null},configurable:true});
      if(scenario==='no-modern-gpu'){const get=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(kind,...args){if(kind==='webgl2')return null;return get.call(this,kind,...args);};}
    },scenario);
    await page.goto(base);await page.waitForFunction(()=>window.rookieProbe||document.querySelector('output').textContent.includes('Enable hardware acceleration'),undefined,{timeout:35000});
    const result=await page.evaluate(()=>window.rookieProbe?.diagnostics().backend??document.querySelector('output').textContent);
    if(scenario==='no-webgpu')assert.equal(result,'WebGL 2');else assert.match(result,/WebGL 1|WebGL 2 or WebGPU/);
    fallbacks[scenario]=result;console.log(scenario,result);await page.close();
  }
  // Run deliberate context loss after every timed scene. Chrome can delay fresh
  // WebGL contexts on an origin that just lost its previous context.
  const lossPage=await browser.newPage({viewport})
  await lossPage.goto(base+'?backend=webgl2')
  await lossPage.waitForFunction(()=>window.rookieProbe,undefined,{timeout:35000})
  await lossPage.evaluate(()=>{
    window.lossExt=document.querySelector('canvas').getContext('webgl2').getExtension('WEBGL_lose_context')
    window.lossExt.loseContext()
  })
  await lossPage.waitForFunction(()=>document.querySelector('canvas').getContext('webgl2').isContextLost())
  await lossPage.waitForTimeout(280)
  await lossPage.evaluate(()=>window.lossExt.restoreContext())
  await lossPage.waitForFunction(()=>!document.querySelector('canvas').getContext('webgl2').isContextLost())
  contextRestored=true;await lossPage.close()
  if(process.env.ROOKIE_PERFORMANCE_REPORT){
    const root=new URL('../',import.meta.url),inventory=JSON.parse(await readFile(new URL('assets-manifest.json',root),'utf8'));
    const paths=[...(await readdir(new URL('src/',root))).filter(f=>f.endsWith('.ts')).map(f=>'src/'+f),...inventory.shipped.map(f=>f.file)].sort();
    const hash=createHash('sha256');
    for(const name of paths){hash.update(name);hash.update(Buffer.of(0));hash.update(await readFile(new URL(name,root)));}
    const build=JSON.parse(await readFile(new URL('../../../apps/web/dist/offline.json',import.meta.url),'utf8'));
    const receipt={measuredAt:new Date().toISOString(),associatedProductionRelease:build.id,rendererSHA256:hash.digest('hex'),
      engine:'Babylon.js 9.37.1',browser:browser.version(),hardware:cpus()[0].model,arch:arch(),kernel:release(),viewport,
      method:'Development probe using the production renderer at 1440 by 900. One pinned pool break per camera and a full snooker break in Player on each backend. Inter-frame intervals and main-thread submission exclude the first 250 ms. Idle measured separately.',
      rows,fallbacks,contextRestored};
    await writeFile(process.env.ROOKIE_PERFORMANCE_REPORT,JSON.stringify(receipt,null,2)+'\n');
  }
}finally{await browser.close();}
