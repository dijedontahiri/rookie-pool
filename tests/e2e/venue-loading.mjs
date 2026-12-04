import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { enterRookie } from './entry.mjs'

const evidence=process.env.ROOKIE_JOURNEY_EVIDENCE
assert(evidence,'Choose a directory for the venue loading evidence')
await mkdir(evidence,{recursive:true})
const browser=await chromium.launch({channel:'chrome'})
const receipt={browser:browser.version(),runs:[]}
const names={arena:'Meridian Arena',club:'ROOKIE Club',foundry:'Foundry Hall'}
try {
  for(const [venue,name] of Object.entries(names)){
    const context=await browser.newContext({viewport:{width:1280,height:800},serviceWorkers:'block',reducedMotion:'reduce'})
    const page=await context.newPage(),errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    await page.addInitScript(room=>{
      localStorage.setItem('rookie-venue',room)
      localStorage.setItem('rookie27-match-setup-v1',JSON.stringify({sport:'snooker',venue:room}))
      window.loadingPhases={cold:[],change:[],recovery:[]};window.loadingRun='cold'
      const track=()=>{
        const el=document.querySelector('.loading-venue progress')
        if(el){const steps=window.loadingPhases[window.loadingRun];if(steps.at(-1)!==el.value)steps.push(el.value)}
      }
      new MutationObserver(track).observe(document,{subtree:true,childList:true,attributes:true})
    },venue)
    let allowEnvironment
    const hold=new Promise(ok=>{allowEnvironment=ok})
    const prefix=venue==='club'?'':venue+'-'
    const environment=new RegExp('/'+prefix+'snooker-gallery[^/]*\\.env(?:\\?.*)?$')
    await page.route(environment,async route=>{await hold;await route.continue()})
    const base=new URL(process.env.ROOKIE_URL||'http://127.0.0.1:4176/')
    if(venue==='club')base.searchParams.set('backend','webgl2')
    const cmd=id=>page.locator(`[data-cue-command="${id}"]`)
    try {
      const requested=page.waitForRequest(environment)
      await page.goto(base.href);await enterRookie(page);await requested
      await page.waitForFunction(()=>{const img=document.querySelector('img.loading-room');return img?.complete&&img.naturalWidth>0&&document.querySelector('.loading-venue progress')?.value>=2})
      const loading=page.locator('.loading-venue')
      assert.equal(await loading.getAttribute('data-venue'),venue)
      assert.match(await loading.innerText(),new RegExp(name,'i'))
      const artwork=await loading.locator('.loading-room').getAttribute('src')
      assert.equal(artwork,venue==='arena' ? '/presentation/arena-snooker-loading.webp' : `/presentation/${venue}-snooker.webp`)
      await page.screenshot({path:join(evidence,venue+'-loading.jpg'),quality:85})
      allowEnvironment();await cmd('training').click();await cmd('train-pool').click()
      await page.evaluate(()=>{window.loadingRun='change'})
      await cmd('drill-opening').click();await page.locator('.strike:enabled').waitFor()
      const canvas=page.locator('.world canvas')
      assert.equal(await canvas.getAttribute('data-venue'),venue)
      if(venue==='club'){
        await page.evaluate(()=>{window.loadingRun='recovery';const gpu=document.querySelector('.world canvas').getContext('webgl2');gpu.getExtension('WEBGL_lose_context').loseContext()})
        await page.getByRole('button',{name:'Restart with WebGL2'}).click()
        await page.locator('.strike:enabled').waitFor();await page.locator('.recovery').waitFor({state:'detached'})
      }
      await page.locator('.strike:enabled').click()
      await page.waitForFunction(()=>Number(document.querySelector('.pot-count')?.textContent)===1)
      const phases=await page.evaluate(()=>window.loadingPhases)
      const observed=[phases.cold,phases.change]
      if(venue==='club')observed.push(phases.recovery)
      for(const steps of observed){
        assert(steps.length>=2,JSON.stringify(phases));assert.deepEqual(steps,[...steps].sort((a,b)=>a-b));assert.equal(steps.at(-1),3)
      }
      assert.equal(phases.cold[0],0);assert(phases.change[0]<=2);if(venue==='club')assert.equal(phases.recovery[0],0)
      assert.deepEqual(errors,[])
      receipt.release=await page.evaluate(()=>document.querySelector('meta[name=rookie-build]')?.content??'development checkout')
      receipt.runs.push({venue,artwork,phases,backend:await canvas.getAttribute('data-graphics'),settledPots:1,errors});console.log('PASS',venue,phases)
    }finally{allowEnvironment();await context.close()}
  }
  await writeFile(join(evidence,'venue-loading.json'),JSON.stringify(receipt,null,2)+'\n')
}finally{await browser.close()}
