import {chromium} from 'playwright-core'
import {mkdir,writeFile} from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'

const target=process.env.ROOKIE_RENDER_EVIDENCE
if(!target)throw Error('Choose an evidence directory with ROOKIE_RENDER_EVIDENCE.')
const origin=process.env.ROOKIE_PROBE_ORIGIN??'http://127.0.0.1:5194'
const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-webgpu']})
const errors=[],shots=[]
try{
  await mkdir(target,{recursive:true})
  for(const sport of ['pool','snooker']){
    const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'})
    page.on('pageerror',error=>errors.push(error.message))
    await page.goto(origin+'/packages/renderer/probe/?sport='+sport+'&camera=cue')
    await page.waitForFunction(()=>window.rookieProbe||document.querySelector('output').textContent.startsWith('Error:'))
    assert.ok(await page.evaluate(()=>!!window.rookieProbe),await page.locator('output').innerText())
    for(const venue of ['arena','foundry','club']){
      const parts=venue==='arena'?['corner','middle','rail','base','seats','seated','architecture','cue','head','foot','address']:['seats','seated','architecture']
      for(const part of parts){
        const receipt=await page.evaluate(async({sport,venue,part})=>{
          const {venueFrame}=await import('./venue-frames.ts')
          return venueFrame(window.rookieProbe,sport,venue,part)
        },{sport,venue,part})
        const file=venue+'-'+sport+'-'+part+'.jpg'
        await page.screenshot({path:path.join(target,file),quality:90})
        shots.push({file,sport,venue,part,...receipt})
      }
    }
    await page.close()
  }
  assert.deepEqual(errors,[])
  await writeFile(path.join(target,'shots.json'),JSON.stringify({browser:await browser.version(),viewport:[1440,900],shots,errors},null,2)+'\n')
  console.log(shots.length+' venue frames captured')
}finally{await browser.close()}
