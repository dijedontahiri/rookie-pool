import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {chromium} from 'playwright-core'
import {TABLES,powerToSpeed} from '../../packages/domain/index.ts'
import {trainingTable} from './entry.mjs'

const out=process.env.ROOKIE_ENDURANCE_EVIDENCE
assert(out,'Set ROOKIE_ENDURANCE_EVIDENCE for the screenshots and acceptance record')
await mkdir(out,{recursive:true})
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-webgpu']})
const page=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:1})
page.setDefaultTimeout(45000)
const errors=[],shots=[]
page.on('pageerror',e=>errors.push(e.message))
await page.addInitScript(()=>{
  window.strokeHistory=[]
  const put=IDBObjectStore.prototype.put
  IDBObjectStore.prototype.put=function(value,...other){
    if(this.name==='replays'&&value?.run){
      const {trace,before}=value.run
      window.strokeHistory.push({angle:before.draft.angle,power:before.draft.power,tip:[before.draft.side,before.draft.top],
        speed:trace.shot.cueSpeedMps,contacts:trace.events.filter(e=>e.type==='ball'||e.type==='pocket'),id:trace.resultHash})
    }
    return put.call(this,value,...other)
  }
})
const report={shots,errors,browser:browser.version(),viewport:[1440,900],method:'Eight legal two-ball layouts imported using the in-game layout workshop. Real keyboard target picking, camera cycling, mouse aim and bounded wheel zoom, sight key, fine yaw, power keys and Space. The accepted local Wasm replay supplies the contact and physical pocket results.'}
const canvas=page.locator('.world canvas')
const cmd=id=>page.locator('[data-cue-command="'+id+'"]')
const button=name=>page.getByRole('button',{name,exact:true})
const snap=(name,suffix)=>page.screenshot({path:join(out,name+'-'+suffix+'.jpg'),quality:87})
const waiting=()=>page.waitForFunction(()=>!document.querySelector('.world canvas[data-travelling],.boot-screen,.venue-intro'))
const phase=name=>page.waitForFunction(value=>{const el=document.querySelector('.world canvas');return el?.dataset.camera===value&&!el.dataset.travelling},name)
async function selectCamera(name){
  await waiting()
  for(let i=0;i<4&&await canvas.getAttribute('data-camera')!==name;i++){
    await canvas.focus();await page.keyboard.press('c');await waiting()
  }
  await phase(name)
}
function cases(sport){
  const t=TABLES[sport],w=t.width/2,l=t.length/2
  return [['head',-.17*w,-l+.049,'foot-right'],['foot',.17*w,l-.049,'head-left'],
    ['left',-w+.049,.47*l,'head-right'],['right',w-.049,-.47*l,'foot-left']].map(([edge,x,y,pocket])=>{
    const p=t.pockets.find(p=>p.id===pocket),dx=Math.sign(p.x)*Math.SQRT1_2,dy=Math.sign(p.y)*Math.SQRT1_2
    const target={x:p.x-.24*dx,y:p.y-.24*dy},ghost={x:target.x-2*t.radius*dx,y:target.y-2*t.radius*dy}
    return {edge,pocket,ghost,metres:Math.hypot(target.x-x,target.y-y),angle:Math.atan2(x-ghost.x,ghost.y-y),
      layout:{version:1,sport,name:sport+' '+edge+' rail long pot',angle:0,
        balls:[{id:0,x,y,pocketed:false},{id:1,...target,pocketed:false}]}}
  })
}
function project(sport,point){
  const table=TABLES[sport],scale=450/(1.065*Math.max(table.width/2+.18,(table.length/2+.18)/1.6))
  return [720+(point.y+.00001)*scale,450+point.x*scale]
}
try{
  await page.goto(process.env.ROOKIE_URL??'http://127.0.0.1:4176/')
  await trainingTable(page,'pool','stop');await page.locator('.strike:enabled').waitFor();await waiting()
  report.release=await page.locator('meta[name=rookie-build]').getAttribute('content');report.backend=await canvas.getAttribute('data-graphics')
  for(const sport of ['pool','snooker'])for(const shot of cases(sport)){
    const {edge,layout,ghost,pocket,angle}=shot,name=sport+'-'+edge
    await button('Pause menu').click();await button('Session tools').click()
    await page.getByRole('button',{name:/Layout workshop/}).click()
    await page.locator('input[type=file]').setInputFiles({name:name+'.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(layout))})
    await button(layout.name).click();await page.locator('.strike:enabled').waitFor();await waiting();await phase('stance')
    await canvas.focus();await page.keyboard.press('e');await page.locator('.table-picker[open]').waitFor();await waiting()
    await page.keyboard.press('Enter');await phase('stance')
    await selectCamera('overhead')
    // The cloth click changes the target bearing into the cut required for this pot.
    const point=project(sport,ghost)
    assert.equal(await page.evaluate(([x,y])=>document.elementFromPoint(x,y)?.tagName,point),'CANVAS')
    await page.mouse.click(...point);await selectCamera('stance')
    if(await canvas.getAttribute('data-sight')==='fine'){await page.keyboard.press('f');await waiting()}
    await snap(name,'address');await canvas.focus();await page.keyboard.down('z');await phase('cue');await snap(name,'sight')
    await page.keyboard.up('z');await phase('stance');await page.keyboard.press('f');await waiting()
    assert.equal(await canvas.getAttribute('data-sight'),'fine');await page.keyboard.press('ArrowLeft')
    const power=sport==='pool'?52:60
    for(let i=42;i<power;i++)await page.keyboard.press('ArrowUp')
    const n=await page.evaluate(()=>window.strokeHistory.length)
    await page.mouse.move(740,390);await page.mouse.wheel(0,-90);await page.waitForTimeout(140)
    await snap(name,'fine');await canvas.focus();await page.keyboard.press('Space')
    await page.waitForFunction(n=>window.strokeHistory.length>n,n)
    const result=await page.evaluate(n=>window.strokeHistory[n],n)
    assert.equal(result.power,power);assert.deepEqual(result.tip,[0,0]);assert.ok(Math.abs(result.speed-powerToSpeed(power))<1e-5)
    // Pointer positions may be quantized to a CSS pixel by the desktop environment.
    const error=Math.atan2(Math.sin(result.angle-angle-.00045),Math.cos(result.angle-angle-.00045))
    assert.ok(Math.abs(error)<.0018,'Mouse ray with one fine-aim tick '+name+': '+error)
    assert.equal(result.contacts.find(e=>e.type==='ball')?.other,1)
    assert.deepEqual(result.contacts.filter(e=>e.type==='pocket').map(e=>[e.ball,e.pocket]),[[1,pocket]])
    shots.push({sport,from:edge,cueCentreToCushionM:.049,cueToObjectM:+shot.metres.toFixed(3),target:pocket,
      pointerRayErrorRadians:+error.toFixed(7),power,acceptedSpeedMps:+result.speed.toFixed(4),result:result.id,whiteStayedOnTable:true})
    console.log('pot',sport,edge,pocket,shot.metres.toFixed(3),error.toFixed(7))
    await page.waitForFunction(()=>!document.querySelector('.game.in-motion'));await phase('stance')
  }
  assert.deepEqual(errors,[]);report.passed=true
}catch(e){report.failure=String(e);console.error(await page.locator('body').innerText().catch(()=>''));await snap('failure','table').catch(()=>{});throw e}
finally{await writeFile(join(out,'long-shots.json'),JSON.stringify(report,null,2)+'\n');await browser.close()}
