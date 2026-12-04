import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium} from 'playwright-core';

const output=process.env.ROOKIE_RENDER_EVIDENCE;
if(!output)throw Error('Set ROOKIE_RENDER_EVIDENCE.');
const origin=process.env.ROOKIE_PROBE_ORIGIN??'http://127.0.0.1:5194';
const browser=await chromium.launch({channel:'chrome',headless:true});
const checks=[];
try{
  for(const backend of ['webgl2','webgpu']){
    const page=await browser.newPage({viewport:{width:1440,height:900}});
    await page.goto(origin+'/packages/renderer/probe/?guided&backend='+backend);
    await page.waitForFunction(()=>window.rookieInspectCue?.().quads>0);
    const count=()=>page.evaluate(()=>window.rookieInspectCue().quads);
    const before=await count();
    const stages=[];
    for(const stage of ['club','practice','match','replay']){
      await page.evaluate(stage=>window.rookieProbe.showStage(stage),stage);
      await page.waitForFunction(()=>!window.rookieProbe.cameraMoving());
      const shown=await count();assert.equal(shown,0);stages.push({stage,guideQuads:shown});
    }
    await page.evaluate(()=>window.rookieProbe.showStage(null));
    await page.waitForFunction(()=>!window.rookieProbe.cameraMoving());
    const returned=await count();assert.equal(returned,before);
    await page.evaluate(()=>{
      window.rookieProbe.showStage('club');
      window.rookieProbe.setAim({angle:.25,side:.2,top:0,power:.4,visible:true,guide:true,longGuide:true});
    });
    await page.waitForFunction(()=>!window.rookieProbe.cameraMoving());assert.equal(await count(),0);
    await page.evaluate(()=>window.rookieProbe.showStage(null));
    await page.waitForFunction(()=>!window.rookieProbe.cameraMoving());assert(await count()>0);
    checks.push({backend,before,stages,returned,aimChangedBehindMenu:'hidden until return'});
    await page.close();
  }
  await writeFile(join(output,'menu-guide.json'),JSON.stringify(checks,null,2)+'\n');
}finally{await browser.close();}
