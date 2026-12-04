import {chromium} from 'playwright-core';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
const output=process.env.ROOKIE_RENDER_EVIDENCE;
if(!output)throw new Error('Set ROOKIE_RENDER_EVIDENCE to an output directory');
await mkdir(output,{recursive:true});
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader','--enable-unsafe-webgpu']});
try{
for(const backend of (process.env.ROOKIE_BACKENDS??'webgl2,webgpu').split(',')){
  const page=await browser.newPage({viewport:{width:Number(process.env.ROOKIE_WIDTH??1440),height:Number(process.env.ROOKIE_HEIGHT??900)},deviceScaleFactor:1});
  page.on('pageerror',e=>console.error(e));
  page.on('console',m=>{if(m.type()==='error'||m.type()==='warning')console.log(m.type(),m.text().slice(0,500));});
  for(const sport of ['pool','snooker']){
    await page.goto((process.env.ROOKIE_PROBE_ORIGIN??'http://127.0.0.1:5194')+'/packages/renderer/probe/?backend='+backend+'&sport='+sport);
    await page.waitForFunction(()=>window.rookieProbe||document.querySelector('output')?.textContent?.startsWith('Error'),undefined,{timeout:35000});
    if(!await page.evaluate(()=>!!window.rookieProbe))throw Error(await page.locator('output').innerText());
    for(const camera of ['broadcast','overhead','cue']){
      await page.evaluate(camera=>window.rookieProbe.setCamera(camera),camera);
      await page.waitForFunction(()=>!window.rookieProbe.cameraMoving());
      console.log(backend,sport,camera,JSON.stringify(await page.evaluate(()=>window.rookieProbe.diagnostics())));
      await page.screenshot({path:join(output,[sport,backend,camera].join('-')+'.png')});
    }
  }
  await page.close();
}
}finally{await browser.close();}
