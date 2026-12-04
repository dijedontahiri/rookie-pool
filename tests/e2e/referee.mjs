import assert from 'node:assert/strict'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium, webkit } from 'playwright-core'
import { createLayout, guidedAim, powerToSpeed } from '../../packages/domain/index.ts'
import { createPlayingMatch, adjudicateStroke } from '../../packages/rules/snooker-frame.ts'
import { loadBilliards } from '../../packages/physics/solve.ts'
import { installArchivedPosition } from './archive-position.mjs'

const root = process.env.ROOKIE_URL ?? 'http://127.0.0.1:4176/'
const out = process.env.ROOKIE_RULE_EVIDENCE
if (!out) throw Error('Set ROOKIE_RULE_EVIDENCE to the screenshot directory.')
await mkdir(out,{recursive:true})
const solve = await loadBilliards(Uint8Array.from(await readFile(new URL('../../packages/physics/rookie-billiards.wasm',import.meta.url))).buffer)
const ball = (id,x,y) => ({id,x,y,pocketed:false})
const pink = {...createPlayingMatch('snooker',false,false,true), isBreak:false, inHand:null, reds:0, ballOn:20,
  removed:Array.from({length:19},(_,i)=>i+1), score:{A:70,B:38}, revision:52}
const open = {...createPlayingMatch('pool',false,false,false), isBreak:false, inHand:null, revision:24,
  removed:[1,2,3,4,5,6,7,9,10,11,12,13,14,15]}
async function archive(name,match,balls,angle,power,broadcast) {
  const sport=match.sport, trace=await solve({sport,balls,shot:{aimRadians:angle,cueSpeedMps:powerToSpeed(power),tipSide:0,tipTop:0}})
  return {id:crypto.randomUUID(),name,sport,createdAt:Date.now(),before:{match,balls,broadcast,draft:{angle,side:0,top:0,power},shots:match.revision,
    pots:match.removed.length,completed:false,camera:'broadcast',result:'',declaration:{},layout:'rack',customName:'',zone:null},
    trace:{...trace,frames:trace.frames.map(f=>({...f,data:Array.from(f.data)}))}}
}
const start=await archive('Free ball on pink',pink,[ball(0,-.52,0),ball(21,.18,0),ball(20,.62,0)],-Math.PI/2,1,
  {frame:1,wins:{A:0,B:0},visit:[0,0,0,0,0,0,0],highBreaks:{A:33,B:12}})
assert.ok(adjudicateStroke(pink,start.trace).freeBall)
const straightPink=createLayout('snooker','guided').map(b=>({...b,id:b.id?20:0}))
straightPink.push(ball(21,-.35,-.5))
const claim=await archive('Clearance with a lead',{...pink,score:{A:38,B:36}},straightPink,guidedAim('snooker'),42)
const eight=await archive('Open table on the eight',open,[ball(0,-.28,0),ball(8,.33,0)],-Math.PI/2,42)
const webkitPath=process.env.ROOKIE_RULE_WEBKIT
const browser=webkitPath ? await webkit.launch({executablePath:webkitPath})
  : await chromium.launch({channel:'chrome',args:['--enable-unsafe-webgpu']})
const report={browser:browser.version(),runs:[]}
try {
  for(const backend of webkitPath ? ['webgl2'] : ['webgl2','webgpu']){
    const ctx=await browser.newContext({viewport:{width:1440,height:900},reducedMotion:'reduce'})
    const page=await ctx.newPage(), errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    const button=n=>page.getByRole('button',{name:n,exact:true})
    const board=page.getByRole('region',{name:'Match scoreboard'})
    const ready=()=>page.waitForFunction(()=>document.querySelector('.strike:enabled')&&!document.querySelector('.boot-screen,.venue-intro,.recovery'))
    const strike=async()=>{await page.locator('canvas').first().focus();await page.keyboard.press('Space')}
    const capture=n=>page.screenshot({path:join(out,backend+'-'+n+'.jpg'),quality:88})
    const menu=async()=>{await page.keyboard.press('Escape');await button('Replay room').click()}
    async function retry(position){
      await menu()
      await page.locator('.archives .setting').filter({hasText:position.name}).getByRole('button',{name:'Retry',exact:true}).click()
      await board.waitFor({state:'attached'})
      const details=button('Score and table controls')
      if(await details.getAttribute('aria-pressed')==='false')await details.click()
    }
    try{
      await page.goto(root+'?backend='+backend)
      const release=await page.locator('meta[name=rookie-build]').getAttribute('content')
      if(backend==='webgl2' && !webkitPath){
        await button('Settings').click()
        await page.getByRole('tab',{name:'System',exact:true}).click()
        await page.getByRole('button',{name:/^Save for offline/}).click()
        await page.getByRole('button',{name:/^Saved for offline/}).waitFor({timeout:90000})
        await ctx.setOffline(true);await page.reload()
      }
      await button('Multiplayer').click();await button('Pass and play').click()
      await page.locator('.discipline-select').filter({has:page.getByRole('heading',{name:'Snooker',exact:true})})
        .getByRole('button',{name:/Two players/}).click()
      await ready()
      await menu()
      for(const run of [start,claim,eight])await installArchivedPosition(page,run)
      await button('Close dialog').click()
      await retry(start);await strike()
      await button('Play with free ball available').click()
      assert.match(await board.innerText(),/13 on table/i)
      assert.match(await board.innerText(),/19 maximum with free ball/i)
      assert.match(await board.innerText(),/7 penalty points to tie/i)
      assert.equal(await board.locator('.tv-strap > b').innerText(),'Free ball')
      await capture('free-ball')
      await page.setViewportSize({width:390,height:844})
      await page.waitForFunction(()=>document.querySelector('canvas').clientWidth<=390)
      await page.waitForTimeout(350)
      const rect=await board.boundingBox()
      assert.ok(rect.x>=0&&rect.x+rect.width<=390.5)
      await capture('free-ball-portrait')
      await page.setViewportSize({width:1440,height:900})
      await button('Nominate free ball').click()
      await page.locator('[data-target="ball-21"]').click()
      await page.locator('#power').fill('45')
      await strike()
      const result=page.getByRole('region',{name:'Frame result'})
      await result.waitFor()
      assert.match(await result.innerText(),/20 points ahead with only black left/)
      assert.deepEqual(await result.locator('.result-ledger b').allTextContents(),['70','50'])
      const highs=await result.locator('[data-winner] > span:nth-child(3)').allTextContents()
      assert.deepEqual(highs,['33','12'])
      await capture('frame-awarded')
      await result.getByRole('button',{name:'Play next frame'}).click()
      await retry(start);await strike();await button('Ask offender to play again').click()
      await ready();assert.match(await board.innerText(),/13 remaining/)
      assert.equal(await button('Nominate free ball').count(),0)
      await retry(claim);await strike()
      await button('Claim frame').click()
      await result.waitFor();assert.match(await result.innerText(),/Frame claimed/)
      assert.deepEqual(await result.locator('.result-ledger b').allTextContents(),['44','36'])
      await result.getByRole('button',{name:'Play next frame'}).click()
      await retry(eight)
      const cleared=button('Claim cleared solids')
      await cleared.click();await cleared.click();assert.equal(await cleared.getAttribute('aria-pressed'),'false')
      await cleared.click();await button('Choose a pocket for the eight').click()
      await page.locator('[data-target="side-right"]').click();await strike()
      await page.getByRole('region',{name:'Rack result'}).waitFor()
      assert.match(await page.getByRole('region',{name:'Rack result'}).innerText(),/Called eight pocketed/)
      const actualBackend=await page.locator('canvas').first().getAttribute('data-graphics')
      assert.equal(actualBackend,backend==='webgpu'?'WebGPU':'WebGL 2')
      assert.deepEqual(errors,[])
      report.runs.push({backend:actualBackend,release,offline:await page.evaluate(()=>!navigator.onLine),
        completed:['free ball offered and nominated','13 ordinary / 19 with free ball / 7 penalty points to tie','play again voids free ball',
          'automatic final-black award 70–50','optional claim 44–36','open-table eight pocketed'],highBreaks:highs.map(Number),pageErrors:errors})
    }catch(err){await capture('failure').catch(()=>{});console.error(backend,(await page.locator('body').innerText()).slice(-1300));throw err}
    finally{await ctx.close()}
  }
  await writeFile(join(out,'browser.json'),JSON.stringify(report,null,2)+'\n')
  console.log(JSON.stringify(report))
}finally{await browser.close()}
