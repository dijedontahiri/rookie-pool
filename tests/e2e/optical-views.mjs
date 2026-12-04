import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

const directory=process.env.ROOKIE_OPTICAL_EVIDENCE
if(!directory) throw Error('Set ROOKIE_OPTICAL_EVIDENCE to a capture directory')
await mkdir(directory,{recursive:true})
const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-webgpu']})
const records=[]
try {
  for(const [venue,sport] of [['arena','snooker'],['club','pool'],['foundry','pool']]){
    const page=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:1})
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    await page.addInitScript(v=>{localStorage.setItem('rookie-venue',v)},venue)
    await page.goto((process.env.ROOKIE_PROBE??'http://127.0.0.1:5194')+'/packages/renderer/probe/?sport='+sport+'&backend='+(process.env.ROOKIE_BACKEND??'webgpu'))
    await page.waitForFunction(()=>!!window.rookieProbe,{},{timeout:100000})
    await page.evaluate(()=>window.rookieProbe.whenPresented())
    assert.equal(await page.locator('canvas').getAttribute('data-venue'),venue)
    const net=await page.evaluate(()=>window.rookieNetAttachment())
    if(sport==='snooker')assert.ok(net<-.040&&net>-.054,'Net must be tied below the saddle and wrap the outside of the leather boot')
    else assert.equal(net,null)
    for(const view of ['broadcast','venue','home','cue','pocket','jaw']){
      await page.evaluate(view=>{
        const v=window.rookieProbe
        v.showStage(view==='venue'||view==='home'?view:null)
        if(view==='cue'||view==='pocket')v.setCamera('cue')
      },view)
      await page.waitForFunction(()=>!window.rookieProbe.cameraMoving())
      if(view==='pocket'||view==='jaw')await page.evaluate(view=>window.rookieEquipmentInsert(view),view)
      await page.evaluate(()=>window.rookieProbe.presentFrame())
      await page.waitForTimeout(160)
      await page.locator('canvas').screenshot({path:join(directory,venue+'-'+view+'.jpg'),quality:91})
    }
    records.push({venue,sport,netAttachmentM:net,errors,stats:await page.evaluate(()=>window.rookieProbe.diagnostics())})
    assert.deepEqual(errors,[])
    await page.close()
  }
  await writeFile(join(directory,'views.json'),JSON.stringify(records,null,2)+'\n')
}finally{await browser.close()}
