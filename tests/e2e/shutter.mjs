import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {chromium} from 'playwright-core'
const directory=process.env.ROOKIE_OPTICAL_EVIDENCE
if(!directory)throw Error('Set ROOKIE_OPTICAL_EVIDENCE')
await mkdir(directory,{recursive:true})
const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-webgpu']})
const records=[]
try{
  for(const backend of ['webgpu','webgl2']){
    const page=await browser.newPage({viewport:{width:1280,height:800}})
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,550))})
    await page.goto((process.env.ROOKIE_PROBE??'http://127.0.0.1:5194')+'/packages/renderer/probe/?sport=pool&camera=overhead&backend='+backend)
    await page.waitForFunction(()=>typeof window.rookiePrepareExposure==='function',null,{timeout:90000})
    await page.evaluate(async()=>{window.expose=await window.rookiePrepareExposure()})
    await page.evaluate(()=>{window.expose(false);window.rookieProbe.presentFrame()})
    const photos=[]
    let model
    for(const label of ['sharp','exposed','clear']){
      model=await page.evaluate(active=>window.expose(active),label==='exposed')
      await page.evaluate(()=>window.rookieProbe.presentFrame())
      const photo=await page.locator('canvas').screenshot({path:join(directory,backend+'-'+label+'.png')})
      photos.push(photo.toString('base64'))
      if(label==='exposed')assert.equal(model.diagnostics.shutter.balls,1,JSON.stringify({errors,model}))
      else assert.equal(model.diagnostics.shutter.balls,0)
    }
    const measurement=await page.evaluate(async({photos,at})=>{
      const read=async source=>{
        const bitmap=await createImageBitmap(await (await fetch('data:image/png;base64,'+source)).blob())
        const canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height
        const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);bitmap.close()
        return ctx.getImageData(0,0,canvas.width,canvas.height)
      }
      const [a,b,c]=await Promise.all(photos.map(read))
      let near=0,far=0,restore=0,weight=0,x=0,y=0
      for(let i=0;i<a.data.length;i+=4){
        const delta=Math.max(...[0,1,2].map(k=>Math.abs(a.data[i+k]-b.data[i+k])))
        const back=Math.max(...[0,1,2].map(k=>Math.abs(a.data[i+k]-c.data[i+k])))
        if(back>8)restore++
        if(delta<12)continue
        const xx=(i/4)%a.width,yy=Math.floor(i/4/a.width)
        if(Math.hypot(xx-at.x,yy-at.y)<32){near++;weight+=delta;x+=xx*delta;y+=yy*delta}else far++
      }
      return {near,far,restore,centre:[x/weight,y/weight],projected:[at.x,at.y]}
    },{photos,at:model.cue})
    console.log(backend,JSON.stringify(measurement),errors)
    assert.ok(measurement.near>40,'Travel must be visible on the white')
    assert.ok(measurement.far<30,'Background changed outside the moving silhouette')
    assert.equal(measurement.restore,0,'Clearing exposure must restore the original frame')
    assert.deepEqual(errors,[])
    await page.emulateMedia({reducedMotion:'reduce'})
    assert.equal((await page.evaluate(()=>expose(true))).diagnostics.shutter.balls,0)
    records.push({backend,hash:model.hash,measurement})
    await page.close()
  }
  assert.equal(records[0].hash,records[1].hash)
  await writeFile(join(directory,'shutter.json'),JSON.stringify(records,null,2)+'\n')
}finally{await browser.close()}
