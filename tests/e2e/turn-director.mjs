import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {chromium} from 'playwright-core'

const url=process.env.ROOKIE_URL??'http://127.0.0.1:4176'
const output=process.env.ROOKIE_DIRECTOR_EVIDENCE
if(!output)throw Error('Set ROOKIE_DIRECTOR_EVIDENCE')
await mkdir(output,{recursive:true})
const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-webgpu']})
const report={browser:browser.version(),viewport:[1440,900],matches:[],errors:[]}
const command=(page,id)=>page.locator('[data-cue-command="'+id+'"]')
const camera=(page,mode)=>page.waitForFunction(mode=>{const c=document.querySelector('.world canvas');return c?.dataset.camera===mode&&!c.dataset.travelling},mode)
const photo=(page,id)=>page.screenshot({path:join(output,id+'.jpg'),type:'jpeg',quality:89})

async function match(sport,opponent,fast=false) {
  const ctx=await browser.newContext({viewport:{width:1440,height:900},serviceWorkers:'block'})
  const page=await ctx.newPage()
  page.on('pageerror',e=>report.errors.push(e.message))
  page.setDefaultTimeout(35000)
  await page.addInitScript(fast=>{
    if(fast)localStorage.setItem('rookie-fast-play','on')
    window.directorRows=[]
    window.directorMarks=[]
    new PerformanceObserver(list=>{
      for(const m of list.getEntries())if(['rookie:impact','rookie:computer-address','rookie:first-motion'].includes(m.name))window.directorMarks.push({name:m.name,t:Math.round(m.startTime)})
    }).observe({type:'mark'})
    new MutationObserver(()=>{
      const canvas=document.querySelector('.world canvas')
      const turn=document.querySelector('.turn-announcement')?.textContent
      const camera=canvas?.dataset.camera
      const last=window.directorRows.at(-1)
      if(camera&&(last?.turn!==turn||last?.camera!==camera))
        window.directorRows.push({t:Math.round(performance.now()),camera,turn})
    }).observe(document,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['data-camera']})
  },fast)
  await page.goto(url)
  await page.locator('#enter-rookie').click()
  const skip=page.locator('#skip-rookie')
  if(await skip.isVisible())await skip.click()
  await command(page,'play').click()
  await command(page,'sport-'+sport).click()
  await command(page,'opponent-'+opponent).click()
  if(opponent==='computer')await command(page,'level-league').click()
  await command(page,'venue-arena').click()
  await command(page,'start-match').click()
  await page.locator('.venue-intro').waitFor({state:'hidden'})
  const info=async()=>page.evaluate(()=>({
    backend:document.querySelector('.world canvas')?.dataset.graphics,
    release:document.querySelector('meta[name=rookie-build]')?.content??'development',
    rows:window.directorRows,
    marks:window.directorMarks
  }))
  return {ctx,page,info}
}
async function playComputer(sport,fast){
  const {ctx,page,info}=await match(sport,'computer',fast)
  try{
    await page.locator('.strike:enabled').waitFor()
    await camera(page,'stance')
    await photo(page,'after-'+sport+'-address')
    await page.locator('.world canvas').focus()
    await page.keyboard.press('Space')
    const watch=command(page,'watch-angle')
    await watch.waitFor({state:'visible'})
    await camera(page,'broadcast')
    const state=await info()
    assert.equal(state.rows.at(-1).turn.startsWith('Computer'),true)
    if(!fast){
      await photo(page,'after-'+sport+'-broadcast')
      await watch.click()
      await camera(page,'seated')
      await page.waitForFunction(()=>document.querySelector('.turn-announcement')?.textContent.includes('Preparing the stroke'))
      await page.waitForTimeout(360)
      await photo(page,'after-'+sport+'-seated')
    }
    await page.waitForFunction(()=>window.directorMarks.filter(m=>m.name==='rookie:impact').length>=2)
    const after=await info()
    const incoming=after.rows.find(row=>row.turn?.startsWith('Computer'))
    const impacts=after.marks.filter(m=>m.name==='rookie:impact')
    const observed=impacts[1].t-incoming.t
    assert.ok(fast?observed<3000:observed>=3000&&observed<10000,'computer prepared for '+observed+' ms')
    assert.ok(after.rows.filter(r=>r.t>=incoming.t&&r.t<=impacts[1].t&&r.turn?.startsWith('Computer')).every(row=>!['stance','impact','follow','cue'].includes(row.camera)))
    if(!fast)assert.equal(await page.locator('.world canvas').getAttribute('data-camera'),'seated')
    await page.waitForFunction(()=>document.querySelector('.turn-announcement')?.textContent?.startsWith('You')&&document.querySelector('.world canvas')?.dataset.camera==='stance',null,{timeout:100000})
    report.matches.push({sport,opponent:'computer',fast,observedPreparationMs:observed,...await info()})
  }catch(err){report.failure={sport,opponent:'computer',fast,...await info()};throw err}finally{await ctx.close()}
}
async function playLocal(){
  const {ctx,page,info}=await match('snooker','doubles')
  try{
    const take=command(page,'take-turn')
    await take.waitFor({state:'visible'})
    await camera(page,'broadcast')
    const previous=await page.locator('.decision-owner').innerText()
    await page.locator('.world canvas').focus()
    await page.keyboard.press('Space')
    assert.equal(await page.evaluate(()=>performance.getEntriesByName('rookie:impact').length),0)
    await take.click()
    await camera(page,'stance')
    await page.locator('.world canvas').focus()
    await page.keyboard.press('Space')
    await take.waitFor({state:'visible'})
    await camera(page,'broadcast')
    const next=await page.locator('.decision-owner').innerText()
    assert.notEqual(next,previous)
    assert.equal(await take.evaluate(el=>el===document.activeElement),true)
    await photo(page,'after-local-handover')
    await page.locator('.world canvas').focus()
    await page.keyboard.press('r')
    await camera(page,'broadcast')
    assert.equal(await page.locator('.decision-owner').innerText(),previous)
    await take.click()
    await camera(page,'stance')
    await page.locator('.world canvas').focus()
    await page.keyboard.press('Space')
    await take.waitFor({state:'visible'})
    assert.equal(await page.locator('.decision-owner').innerText(),next)
    await take.click()
    await camera(page,'stance')
    await page.locator('.world canvas').focus()
    await page.keyboard.press('r')
    await take.waitFor({state:'visible'})
    await camera(page,'broadcast')
    assert.equal(await page.locator('.decision-owner').innerText(),previous)
    assert.equal(await page.locator('.strike:enabled').count(),0)
    await take.click()
    await camera(page,'stance')
    report.matches.push({sport:'snooker',opponent:'doubles',from:previous,to:next,...await info()})
  }finally{await ctx.close()}
}
try{
  await playComputer('snooker',false)
  await playComputer('pool',true)
  await playLocal()
  assert.deepEqual(report.errors,[])
}finally{
  await writeFile(join(output,'local-director.json'),JSON.stringify(report,null,2))
  await browser.close()
}
console.log(report.matches.map(({sport,opponent,observedPreparationMs})=>({sport,opponent,observedPreparationMs})))
