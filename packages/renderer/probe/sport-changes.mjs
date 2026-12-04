import { chromium } from 'playwright-core';
import { writeFile,mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import assert from 'node:assert/strict';
const output=process.env.ROOKIE_RENDER_EVIDENCE;
if(!output)throw Error('Set ROOKIE_RENDER_EVIDENCE to the evidence directory');
await mkdir(output,{recursive:true});
const browser=await chromium.launch({channel:'chrome',headless:true});
try{
  const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'});
  const errors=[];page.on('pageerror',e=>errors.push(String(e)));page.on('console',m=>{if(m.type()==='error')console.log(m.text().slice(0,180));});
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  await page.goto(process.env.ROOKIE_GAME_URL??'http://127.0.0.1:4175/');
  await page.getByRole('button',{name:/Take the table/i}).click();
  const ready=()=>page.waitForFunction(()=>document.querySelector('button.strike')?.disabled===false,undefined,{timeout:35000});
  await ready();
  for(const [i,sport] of ['Snooker','8-Ball Pool','Snooker'].entries()){
    await click('Pause menu');await click('Practice & drills');await click(sport);
    await page.getByRole('dialog').getByRole('button',{name:/Free rack/i}).click();await ready();
    for(const delay of [350,1650]){
      await page.waitForTimeout(delay);
      const screenshot=await page.screenshot({type:'png'}),name='switch-'+(i+1)+'-'+delay+'ms.png';
      const fraction=await page.evaluate(async data=>{
        const res=await fetch('data:image/png;base64,'+data),image=await createImageBitmap(await res.blob());
        const canvas=document.createElement('canvas');canvas.width=360;canvas.height=225;const c=canvas.getContext('2d');
        c.drawImage(image,0,0,360,225);
        function clothCoverage(x,y,width,height){
          const pixels=c.getImageData(x,y,width,height).data;let green=0;
          for(let i=0;i<pixels.length;i+=4)if(pixels[i+1]>pixels[i]*1.30&&pixels[i+1]>pixels[i+2]*1.06&&pixels[i+1]>45)green++;
          return green/(pixels.length/4);
        }
        return {centralBed:clothCoverage(113,99,118,35),wideScene:clothCoverage(36,60,288,88)};
      },screenshot.toString('base64'));
      console.log(sport,name,'playing-cloth coverage',JSON.stringify(fraction));
      await writeFile(join(output,name),screenshot);assert(fraction.centralBed>.86&&fraction.wideScene>.50,'Visible central bed and broad table coverage required after switch');
    }
  }
  assert.deepEqual(errors,[]);
}finally{await browser.close();}
