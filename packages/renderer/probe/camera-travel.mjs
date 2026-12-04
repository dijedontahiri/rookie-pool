import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'
import {chromium} from 'playwright-core'

const origin=process.env.ROOKIE_PROBE_ORIGIN??'http://127.0.0.1:5194'
const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-webgpu']})
const results=[]
try{
  for(const backend of ['webgl2','webgpu'])for(const sport of ['pool','snooker']){
    const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'no-preference'})
    await page.goto(origin+'/packages/renderer/probe/?backend='+backend+'&sport='+sport)
    await page.waitForFunction(()=>window.rookieInspectCameraTravel)
    for(const venue of ['club','foundry','arena']){
      await page.evaluate(venue=>window.rookieProbe.setVenue(venue),venue)
      const moves=[]
      for(const camera of ['overhead','cue','broadcast']){
        const result=await page.evaluate(camera=>window.rookieInspectCameraTravel(camera),camera)
        assert(result.frames>=3,'Expected an animated camera change')
        assert.deepEqual(result.blocked,[],sport+' '+venue+' '+backend+' travelling to '+camera)
        moves.push(result)
      }
      results.push({backend,sport,venue,moves})
    }
    await page.close()
  }
  if(process.env.ROOKIE_CAMERA_REPORT)await writeFile(process.env.ROOKIE_CAMERA_REPORT,JSON.stringify(results,null,2)+'\n')
  console.log(results.length*3+' unobstructed camera transitions.')
}finally{await browser.close()}
