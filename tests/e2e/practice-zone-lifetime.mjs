import assert from 'node:assert/strict'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {chromium} from 'playwright-core'
import {TABLES} from '../../packages/domain/index.ts'
import {makeSetup} from '../../packages/practice/drills.ts'
import {trainingTable} from './entry.mjs'

function verifyAttempts(attempts){
  assert.equal(attempts.length,8);assert.equal(new Set(attempts.map(r=>r.hash)).size,1)
  for(const row of attempts.slice(2))assert.deepEqual(row.native,attempts[1].native)
}
if(process.argv[2]==='--verify'){
  const raw=JSON.parse(await readFile(process.argv[3],'utf8'));verifyAttempts(raw.attempts??raw.rows)
  console.log('PASS',raw.release,'eight accepted Undo attempts');process.exit(0)
}
const output=process.env.ROOKIE_ENDURANCE_EVIDENCE,url=process.env.ROOKIE_URL
assert.ok(output&&url,'Set ROOKIE_ENDURANCE_EVIDENCE and ROOKIE_URL for the local release')
await mkdir(output,{recursive:true})
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-webgpu']})
const page=await browser.newPage({viewport:{width:1440,height:900}}),cdp=await page.context().newCDPSession(page)
const report={release:'',browser:browser.version(),attempts:[],zones:[],errors:[]}
page.setDefaultTimeout(22000);page.on('pageerror',error=>report.errors.push(error.message))
await page.addInitScript(()=>{
  let device
  const books=new WeakMap(),configure=GPUCanvasContext.prototype.configure
  GPUCanvasContext.prototype.configure=function(options){
    if(this.canvas.parentElement?.classList.contains('world'))device=options.device
    return configure.call(this,options)
  }
  for(const kind of ['Buffer','Texture','BindGroup','RenderPipeline']){
    const create=GPUDevice.prototype['create'+kind]
    GPUDevice.prototype['create'+kind]=function(...args){
      const item=create.apply(this,args),resources=books.get(this)??{};books.set(this,resources)
      const references=resources[kind]??=[];references.push(new WeakRef(item));return item
    }
  }
  window.zoneNativeCounts=()=>Object.fromEntries(Object.entries(books.get(device)).map(([kind,refs])=>{
    const live=refs.filter(ref=>ref.deref());books.get(device)[kind]=live;return [kind,live.length]
  }))
  window.zoneStrokes=[]
  const put=IDBObjectStore.prototype.put
  IDBObjectStore.prototype.put=function(value,...args){
    if(this.name==='replays'&&value?.run){const t=value.run.trace;window.zoneStrokes.push({hash:t.resultHash,contact:t.events.find(e=>e.type==='ball')?.other})}
    return put.call(this,value,...args)
  }
})
const cmd=id=>page.locator('[data-cue-command="'+id+'"]'),btn=name=>page.getByRole('button',{name}),canvas=page.locator('.world canvas')
const ready=()=>page.waitForFunction(()=>!document.querySelector('.venue-intro,.boot-screen,canvas[data-travelling]'))
async function undo(){await btn('Pause menu').click();await btn('Session tools').click();await btn(/Undo last shot/).click()}
async function stroke(){
  await ready();await page.locator('.strike:not(.continuation-button):enabled').waitFor();await canvas.focus()
  const count=await page.evaluate(()=>window.zoneStrokes.length);await page.keyboard.press('Space')
  await page.waitForFunction(n=>window.zoneStrokes.length===n+1,count);await ready()
  return await page.evaluate(()=>window.zoneStrokes.at(-1))
}
async function change(sport,drill){
  await btn('Pause menu').click();await cmd('training').click();await cmd('train-'+sport).click();await cmd('drill-'+drill).click();await ready()
}
async function visibleRing(sport,drill,expectZone){
  await ready();await canvas.focus()
  for(let i=0;i<5&&await canvas.getAttribute('data-camera')!=='overhead';i++){await page.keyboard.press('c');await ready()}
  assert.equal(await canvas.getAttribute('data-camera'),'overhead')
  const bytes=await page.screenshot({path:join(output,sport+'-'+drill+'-overhead.png')})
  const table=TABLES[sport],scale=450/(1.065*Math.max(table.width/2+.18,(table.length/2+.18)/1.6))
  const origin=await canvas.boundingBox();assert.equal(origin.width,1440);assert.equal(origin.height,900)
  // Sample the authored physical annulus in the actual displayed screenshot. Adjacent
  // cloth provides a local reference across both the blue and green table finishes.
  const rings={}
  for(const id of ['stop','follow']){
    const zone=makeSetup(sport,id).zone,cx=720+(zone.y+.00001)*scale,cy=450+zone.x*scale
    rings[id]=await page.evaluate(async({png,cx,cy,r})=>{
      const data=Uint8Array.from(atob(png),c=>c.charCodeAt(0)),im=await createImageBitmap(new Blob([data],{type:'image/png'}))
      const ctx=new OffscreenCanvas(im.width,im.height).getContext('2d');ctx.drawImage(im,0,0);im.close()
      const pixels=ctx.getImageData(0,0,ctx.canvas.width,ctx.canvas.height).data
      let present=0
      for(let i=0;i<96;i++){
        const angle=2*Math.PI*i/96
        const red=d=>pixels[4*(Math.round(cy+(r+d)*Math.sin(angle))*ctx.canvas.width+Math.round(cx+(r+d)*Math.cos(angle)))]
        const cloth=(red(-7)+red(7))*.5
        if(Math.max(red(-2),red(-1),red(0),red(1),red(2))-cloth>18)present++
      }
      return present
    },{png:bytes.toString('base64'),cx,cy,r:zone.radius*scale})
  }
  report.zones.push({sport,drill,expected:expectZone,sampledPoints:96,ringPixels:rings})
  for(const [id,count] of Object.entries(rings))assert.ok(id===expectZone?count>=75:count<26,`${sport} ${drill} ${id} ring sampled ${count}/96`)
}
try{
  const route=new URL(url);route.searchParams.set('backend','webgpu');await page.goto(route.href)
  await trainingTable(page,'pool','stop');await ready()
  report.release=await page.locator('meta[name=rookie-build]').getAttribute('content');assert.equal(await canvas.getAttribute('data-graphics'),'WebGPU')
  for(let i=0;i<8;i++){
    if(i)await undo();const shot=await stroke();assert.equal(shot.contact,1)
    await page.waitForTimeout(650);await cdp.send('HeapProfiler.collectGarbage')
    const native=await page.evaluate(()=>window.zoneNativeCounts());report.attempts.push({...shot,native});console.log(i+1,native)
  }
  verifyAttempts(report.attempts)
  await undo();await visibleRing('pool','stop','stop');await change('pool','follow');await visibleRing('pool','follow','follow')
  await change('pool','guided');await visibleRing('pool','guided',null)
  await change('snooker','follow');await visibleRing('snooker','follow','follow');report.switchedSportStroke=await stroke();assert.equal(report.switchedSportStroke.contact,1)
  assert.deepEqual(report.errors,[]);report.passed=true
}catch(error){report.failure=String(error);throw error}
finally{await writeFile(join(output,'practice-zone-lifetime.json'),JSON.stringify(report,null,2)+'\n');await browser.close()}
