import {chromium} from 'playwright-core';
import {writeFile,readFile} from 'node:fs/promises';
const [source,target]=process.argv.slice(2);
if(!source||!target)throw Error('Usage: node prefilter.mjs source.hdr room.env (renderer probe server running)');
const browser=await chromium.launch({channel:'chrome',headless:true});
try{const page=await browser.newPage();
  page.on('pageerror',e=>console.error(e));page.on('console',c=>{if(c.type()==='error')console.error(c.text());});
  await page.route('**/calibration-input.hdr',async r=>r.fulfill({contentType:'application/octet-stream',body:await readFile(source)}));
  await page.goto('http://127.0.0.1:5194/packages/renderer/tools/prefilter.html');
  await page.waitForFunction(()=>typeof window.bake==='function');
  const base64=await page.evaluate(()=>window.bake('/calibration-input.hdr'));
  await writeFile(target,Buffer.from(base64,'base64'));
}finally{await browser.close();}
