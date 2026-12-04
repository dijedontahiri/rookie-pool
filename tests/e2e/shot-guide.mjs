import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {chromium} from 'playwright-core'
import {trainingTable} from './entry.mjs'

const out=process.env.ROOKIE_CLUB_EVIDENCE
if(!out)throw Error('Set ROOKIE_CLUB_EVIDENCE to an evidence directory.')
const browser=await chromium.launch({channel:'chrome'})
try{
  const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'})
  await page.goto(process.env.ROOKIE_URL??'http://127.0.0.1:4196')
  await trainingTable(page,'pool','half')
  await page.locator('.strike:enabled').waitFor()
  const canvas=page.locator('canvas').first();await canvas.focus()
  for(let i=0;i<4&&await canvas.getAttribute('data-camera')!=='overhead';i++){
    await page.keyboard.press('c')
    await page.waitForTimeout(350)
  }
  assert.equal(await canvas.getAttribute('data-camera'),'overhead')
  const withGuide=await page.screenshot()
  await page.screenshot({path:join(out,'Half-ball-cut.jpg'),quality:94})
  const aim=page.getByRole('button',{name:'Aim guide',exact:true})
  const collapsed=!(await aim.isVisible())
  if(collapsed)await page.keyboard.press('h')
  const shortcut=(await aim.getAttribute('title')).match(/\((.+)\)/)[1]
  await canvas.focus();if(collapsed)await page.keyboard.press('h')
  await page.keyboard.press(shortcut.toLowerCase())
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('rookie-controls-v1')??'{}').guide===false)
  await page.waitForTimeout(180)
  const withoutGuide=await page.screenshot()
  const metrics=await page.evaluate(async ([on,off])=>{
    async function pixels(base64){
      const bytes=Uint8Array.from(atob(base64),c=>c.charCodeAt(0)),bitmap=await createImageBitmap(new Blob([bytes],{type:'image/png'}))
      const cvs=document.createElement('canvas');cvs.width=bitmap.width;cvs.height=bitmap.height
      const ctx=cvs.getContext('2d');ctx.drawImage(bitmap,0,0);return ctx.getImageData(0,0,cvs.width,cvs.height)
    }
    const a=await pixels(on),b=await pixels(off),ink=[]
    for(let y=Math.round(a.height*.19);y<a.height*.81;y++)for(let x=Math.round(a.width*.13);x<a.width*.87;x++){
      const i=(y*a.width+x)*4
      if(a.data[i]>b.data[i]+40&&a.data[i]>a.data[i+2]+18&&a.data[i+1]>a.data[i+2]+10)ink.push([x,y])
    }
    return {goldPixels:ink.length,spanX:Math.max(...ink.map(p=>p[0]))-Math.min(...ink.map(p=>p[0])),spanY:Math.max(...ink.map(p=>p[1]))-Math.min(...ink.map(p=>p[1]))}
  },[withGuide,withoutGuide].map(p=>p.toString('base64')))
  assert(metrics.goldPixels>50&&Math.max(metrics.spanX,metrics.spanY)>80,'The outgoing path should extend visibly beyond contact')
  await writeFile(join(out,'cut-guide.json'),JSON.stringify(metrics,null,2));console.log(metrics)
}finally{await browser.close()}
