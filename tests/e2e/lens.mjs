import {trainingTable} from './entry.mjs'
import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'
const url=process.env.ROOKIE_URL??'http://127.0.0.1:4176/'
const browser=await chromium.launch({channel:'chrome',headless:true})
const report={checked:new Date().toISOString(),checks:[],errors:[]}
try{
 const p=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'no-preference'})
 await p.addInitScript(()=>{
   const send=Worker.prototype.postMessage;window.jobs=0
   Worker.prototype.postMessage=function(...args){window.jobs++;return send.apply(this,args)}
 })
 p.on('pageerror',e=>report.errors.push(e.message));p.setDefaultTimeout(24000)
 await p.goto(url);report.release=await p.locator('meta[name="rookie-build"]').getAttribute('content');await trainingTable(p);await p.getByRole('button',{name:/Skip/i}).click()
 await p.waitForFunction(()=>document.querySelector('.strike')?.disabled===false)
 await p.waitForTimeout(500)
 const clip={x:325,y:210,width:710,height:440}
 const shot=async()=>(await p.screenshot({clip})).toString('base64')
 const distance=(reference,actual)=>p.evaluate(async([a,b])=>{
   const read=async(input)=>{
     const image=new Image();image.src='data:image/png;base64,'+input;await image.decode()
     const canvas=new OffscreenCanvas(image.width,image.height),ctx=canvas.getContext('2d')
     ctx.drawImage(image,0,0);return ctx.getImageData(0,0,image.width,image.height).data
   }
   const [first,next]=await Promise.all([read(a),read(b)])
   let sum=0;for(let i=0;i<first.length;i++)if((i&3)!==3)sum+=Math.abs(first[i]-next[i])
   return sum/(first.length*.75)
 },[reference,actual])
 const first=await shot(),jobs=await p.evaluate(()=>window.jobs)
 await p.mouse.move(690,450);await p.mouse.down({button:'right'});await p.mouse.move(830,479,{steps:12});await p.waitForTimeout(120)
 const orbit=await distance(first,await shot());assert.ok(orbit>6)
 await p.mouse.up({button:'right'});await p.waitForTimeout(390)
 const restored=await distance(first,await shot());assert.ok(restored<.5)
 await p.mouse.wheel(0,-85);await p.waitForTimeout(100);const zoom=await distance(first,await shot());assert.ok(zoom>4)
 await p.mouse.wheel(0,85);await p.waitForTimeout(150);const zoomBack=await distance(first,await shot());assert.ok(zoomBack<.5)
 assert.equal(await p.evaluate(()=>window.jobs),jobs);assert.equal(await p.locator('.shot-count').innerText(),'00')
 report.checks.push({flow:'Right-drag orbit and wheel zoom visibly reframe, release/inverse zoom restore the rendered view',draftCommitted:false,workerJobs:0,meanAbsoluteRGBDifference:{orbit,restored,zoom,zoomBack}})
 await p.getByRole('button',{name:'Pause menu'}).click();await p.waitForTimeout(350);assert.ok(await distance(first,await shot())>6)
 await p.getByRole('button',{name:'Resume play'}).click();await p.waitForTimeout(420);assert.ok(await distance(first,await shot())<.5)
 report.checks.push({flow:'In-world pause shot returns to exact live lens'})
 await p.locator('.strike').click();await p.waitForFunction(()=>+document.querySelector('.pot-count')?.textContent===1)
 await p.getByRole('button',{name:'Watch replay'}).click()
 await p.waitForFunction(()=>performance.getEntriesByName('rookie:replay-pocket').some(e=>e.detail?.pocket))
 await p.screenshot({path:new URL('../../docs/evidence/gameplay/rail-replay.jpg',import.meta.url).pathname,type:'jpeg',quality:88})
 await p.waitForFunction(()=>!document.querySelector('.replay-bar'))
 const entries=await p.evaluate(()=>performance.getEntriesByName('rookie:replay-pocket').map(e=>e.detail.pocket))
 assert.equal(entries[0],'foot-right');assert.equal(entries.at(-1),null)
 assert.equal(await p.locator('.shot-count').innerText(),'01');assert.equal(await p.locator('.pot-count').innerText(),'01')
 report.checks.push({flow:'Recorded capture cut to its true pocket and restored the playing camera with the score intact',cameraEvents:entries})
 const touchContext=await browser.newContext({viewport:{width:915,height:412},deviceScaleFactor:1,hasTouch:true,isMobile:true,reducedMotion:'reduce'})
 const touchPage=await touchContext.newPage(),cdp=await touchContext.newCDPSession(touchPage)
 touchPage.on('pageerror',e=>report.errors.push(e.message))
 await touchPage.goto(url)
 await trainingTable(touchPage)
 await touchPage.waitForFunction(()=>document.querySelector('.strike:not(:disabled)'))
 const touch=(type,points)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:points.map(([id,x,y])=>({id,x,y,radiusX:5,radiusY:5}))})
 const clipMobile={x:240,y:90,width:360,height:200}
 const touchShot=async()=>(await touchPage.screenshot({clip:clipMobile})).toString('base64')
 const initial=await touchShot()
 await touch('touchStart',[[1,365,200]])
 await touch('touchStart',[[1,365,200],[2,505,202]])
 await touch('touchMove',[[1,331,204],[2,560,208]])
 await touchPage.waitForTimeout(80)
 const pinch=await distance(initial,await touchShot())
 assert.ok(pinch>4,'A real two-finger spread must reframe the court')
 await touch('touchEnd',[])
 await touchPage.waitForTimeout(260)
 assert.equal(await touchPage.locator('.shot-count').innerText(),'00')
 await touchPage.locator('.strike').tap()
 await touchPage.waitForFunction(()=>+document.querySelector('.pot-count')?.textContent===1)
 assert.equal(await touchPage.locator('.shot-count').innerText(),'01')
 report.checks.push({flow:'Two-finger pinch reframed the landscape court, preserved the opening shot and released without striking. A deliberate touchscreen stroke then potted.',viewport:'915×412, Chromium touch emulation',meanAbsoluteRGBDifference:pinch})
 await touchContext.close()
 assert.deepEqual(report.errors,[])
}finally{
 await browser.close()
 await writeFile(new URL('../../docs/evidence/gameplay/lens.json',import.meta.url),JSON.stringify(report,null,2)+'\n')
}
