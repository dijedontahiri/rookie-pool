import {trainingTable} from './entry.mjs'
import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'
import {cpus} from 'node:os'
import {chromium} from 'playwright-core'

const origin=process.env.ROOKIE_URL??'http://127.0.0.1:4176/'
const switchCount=32
const browser=await chromium.launch({channel:'chrome',headless:true})
const evidence=new URL('../../docs/evidence/renderer/rack-lifetime.json',import.meta.url)
try {
  const context=await browser.newContext({viewport:{width:1440,height:900},reducedMotion:'reduce'})
  await context.addInitScript(()=>{
    Object.defineProperty(navigator,'gpu',{value:{requestAdapter:async()=>null},configurable:true})
    const ledger={},gl=WebGL2RenderingContext.prototype
    for(const kind of ['Texture','Buffer','Framebuffer','Renderbuffer','VertexArray','Program']){
      const counters={created:0,released:0},live=new WeakSet()
      ledger[kind]=counters
      const make=gl['create'+kind],drop=gl['delete'+kind]
      gl['create'+kind]=function(...args){
        const item=make.apply(this,args)
        if(item){live.add(item);counters.created++}
        return item
      }
      gl['delete'+kind]=function(item){
        if(item&&live.delete(item))counters.released++
        return drop.call(this,item)
      }
    }
    window.resourceCounts=()=>Object.fromEntries(Object.entries(ledger).map(([kind,c])=>[kind,c.created-c.released]))
  })
  const page=await context.newPage(),cdp=await context.newCDPSession(page)
  const errors=[],samples=[]
  page.on('pageerror',e=>errors.push(e.message))
  const button=name=>page.getByRole('button',{name,exact:true})
  const ready=()=>page.waitForFunction(()=>document.querySelector('.strike:not(:disabled)'))
  await page.goto(origin)
  const build=await page.locator('meta[name="rookie-build"]').getAttribute('content')
  await trainingTable(page)
  await ready()
  for(let turn=1;turn<=switchCount;turn++){
    const sport=turn%2?'Snooker':'8-Ball Pool'
    await button('Pause menu').click()
    await button('Practice & drills').click()
    await button(sport).click()
    await page.getByRole('dialog').getByRole('button',{name:/Free rack/i}).click()
    await ready()
    await page.waitForTimeout(350)
    await cdp.send('HeapProfiler.collectGarbage')
    const heap=await cdp.send('Runtime.getHeapUsage')
    const gl=await page.evaluate(()=>window.resourceCounts())
    const dom=await cdp.send('Memory.getDOMCounters')
    samples.push({turn,sport,gl,jsHeapMiB:+(heap.usedSize/1048576).toFixed(2),dom})
  }
  await page.locator('.strike').click()
  await page.waitForFunction(()=>document.querySelector('.shot-count')?.textContent==='01')
  assert.deepEqual(errors,[])
  const delta=Object.fromEntries(['Snooker','8-Ball Pool'].map(sport=>{
    const rows=samples.filter(s=>s.sport===sport),warm=rows[1],end=rows.at(-1)
    return [sport,Object.fromEntries(Object.keys(end.gl).map(k=>[k,end.gl[k]-warm.gl[k]]))]
  }))
  const report={checked:new Date().toISOString(),build,browser:browser.version(),device:cpus()[0].model,backend:'WebGL2',viewport:'1440×900 DPR 1',method:'Thirty-two sport switches via visible controls. Native WebGL allocation and explicit deletion calls, live JS heap after diagnostic garbage collection, total DOM counters. Driver-internal memory and textures allocated in a worker are outside this test.',deltaAfterWarmup:delta,samples,finalShotSettled:true,errors}
  await writeFile(evidence,JSON.stringify(report,null,2)+'\n')
  console.log(JSON.stringify({delta,heap:samples.map(s=>s.jsHeapMiB)}))
  for(const [sport,kinds] of Object.entries(delta)){
    for(const [kind,increase] of Object.entries(kinds))assert.ok(increase<=1,sport+' retained '+increase+' additional '+kind+' objects after warming')
  }
} finally {await browser.close()}
