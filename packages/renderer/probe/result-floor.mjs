import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
const root=process.env.ROOKIE_RENDER_EVIDENCE,origin=process.env.ROOKIE_PROBE_ORIGIN??'http://127.0.0.1:5194'
const baseline=process.env.ROOKIE_FLOOR_BASELINE==='1'
if(!root)throw Error('Choose an external evidence directory')
await mkdir(root,{recursive:true})
const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-webgpu']})
try{
  const records=[]
  for(const backend of ['webgpu','webgl2']){
    const page=await browser.newPage({viewport:{width:1280,height:800},reducedMotion:'reduce'})
    await page.addInitScript(()=>localStorage.setItem('rookie-picture-quality','high'))
    await page.goto(origin+'/packages/renderer/probe/?sport=pool&backend='+backend)
    await page.waitForFunction(()=>window.rookieProbe)
    for(const venue of ['arena','foundry','club']){
      const {photo,...row}=await page.evaluate(async venue=>{
        const {resultFloor}=await import('/packages/renderer/probe/result-floor.ts')
        return resultFloor(window.rookieProbe,venue)
      },venue)
      const expectedGap=baseline?(venue==='club'?1:6):0
      assert(Math.abs(row.baseGapMm-expectedGap)<.1,'Unexpected floor clearance in '+venue)
      assert(row.shoeShadow.samples>100 && row.shoeShadow.medianFraction>(baseline?.25:.50),'Missing contact beneath the visible shoe')
      await writeFile(join(root,backend+'-'+venue+'.jpg'),Buffer.from(photo.split(',')[1],'base64'))
      records.push({backend,...row});console.log(backend,venue,row.baseGapMm,row.shoeShadow,row.seating)
    }
    await page.close()
  }
  await writeFile(join(root,'measurements.json'),JSON.stringify(records,null,2))
}finally{await browser.close()}
