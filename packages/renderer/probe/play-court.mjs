import{chromium}from'playwright-core';
import assert from'node:assert/strict';
import{mkdir,writeFile}from'node:fs/promises';
import{join}from'node:path';
const out=process.env.ROOKIE_RENDER_EVIDENCE;
if(!out)throw Error('Set ROOKIE_RENDER_EVIDENCE.');
await mkdir(out,{recursive:true});
const base=process.env.ROOKIE_URL??'http://127.0.0.1:4176';
const browser=await chromium.launch({channel:'chrome',headless:true});
const checks=[];
try{
 for(const target of ['webgl2','webgpu']){
  const ctx=await browser.newContext({viewport:{width:1440,height:900},reducedMotion:'reduce'});
  if(target==='webgl2')await ctx.addInitScript(()=>Object.defineProperty(navigator,'gpu',{value:{requestAdapter:async()=>null},configurable:true}));
  const p=await ctx.newPage(),errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  const button=name=>p.getByRole('button',{name,exact:true});
  await p.goto(base);await p.getByRole('button',{name:/take the table/i}).click();
  await p.waitForFunction(()=>document.querySelector('button.strike')?.disabled===false);
  await button('Pause menu').click();await button('Settings').click();
  const backend=await p.locator('.setting').filter({hasText:'Graphics backend'}).innerText();
  assert(backend.includes(target==='webgpu'?'WebGPU':'WebGL 2'),backend);
  await button('Close dialog').click();
  await p.mouse.move(696,449);await p.mouse.down();await p.mouse.move(714,449,{steps:4});await p.mouse.move(696,449,{steps:4});await p.mouse.up();
  await p.waitForTimeout(220);
  assert.equal(await p.locator('.pot-count').textContent(),'00');
  await p.screenshot({path:join(out,'practice-'+target+'-aim.jpg'),type:'jpeg',quality:88});
  await p.locator('button.strike').click();
  await p.waitForFunction(()=>document.querySelector('.pot-count').textContent==='01');
  assert.deepEqual(await p.locator('.scoreline b').allTextContents(),['01','01']);
  await p.screenshot({path:join(out,'practice-'+target+'-pot.jpg'),type:'jpeg',quality:88});
  assert.deepEqual(errors,[]);checks.push({build:await p.locator('meta[name="rookie-build"]').getAttribute('content'),backend:backend.replace(/\s+/g,' '),realPointerDragReturnedToAim:true,stroke:1,pots:1,pageErrors:errors});
  await ctx.close();
 }
 await writeFile(join(out,'real-court-pots.json'),JSON.stringify(checks,null,2)+'\n');
}finally{await browser.close();}
