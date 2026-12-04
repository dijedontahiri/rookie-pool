import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { enterRookie } from './entry.mjs'

const base = process.env.ROOKIE_URL || 'http://127.0.0.1:4176/'
const evidence = process.env.ROOKIE_JOURNEY_EVIDENCE
assert(evidence, 'Choose an evidence directory for the coaching checks')
await mkdir(evidence, { recursive: true })
const browser = await chromium.launch({channel:'chrome'})
const receipt = {browser:browser.version(), runs:[], errors:[]}

async function run(touch) {
  const viewport = touch ? {width:390,height:844} : {width:1440,height:900}
  const context = await browser.newContext({viewport, hasTouch:touch, isMobile:touch, reducedMotion:'reduce', serviceWorkers:'block'})
  const page = await context.newPage()
  page.on('pageerror', e=>receipt.errors.push(e.message))
  const command = id => page.locator(`[data-cue-command="${id}"]`)
  const activate = async locator => {
    if (touch) await locator.tap()
    else {await locator.focus(); await page.keyboard.press('Enter')}
  }
  const selected = () => page.locator('.setup-options [aria-pressed=true]').evaluateAll(items=>items.map(b=>b.dataset.cueCommand))
  const scene = () => page.locator('.world canvas').evaluate(c=>({venue:c.dataset.venue,cloth:c.dataset.tableCloth,timber:c.dataset.tableTimber,cue:c.dataset.cueFinish,camera:c.dataset.camera}))
  const setupReady = () => page.locator('.start-match:enabled').waitFor()
  const mode = touch?'touch':'keyboard'
  const capture = name=>page.screenshot({path:join(evidence,`${mode}-${name}.jpg`),quality:85})
  try {
    await page.addInitScript(()=>{
      window.coachedShots=[]
      const put=IDBObjectStore.prototype.put
      IDBObjectStore.prototype.put=function(value,...rest){
        if(this.name==='replays'&&value.run?.before.layout==='guided'){
          const {before,trace}=value.run
          window.coachedShots.push({draft:before.draft,venue:before.venue,shot:trace.shot,hash:trace.resultHash})
        }
        return put.call(this,value,...rest)
      }
    })
    await page.goto(base); await enterRookie(page); await activate(command('play'))
    const options=touch?['sport-snooker','opponent-doubles','length-3','venue-foundry']:['sport-pool','opponent-computer','level-expert','length-2','venue-club']
    for(const id of [...options,'setup-options',...(touch?[]:['rules-tournament']),'guide-off','wood-honey','cloth-sage','cue-tideline']) await activate(command(id))
    await setupReady()
    const original=await selected()
    await activate(command('setup-lesson'))
    const card=page.getByRole('complementary',{name:'Playable introduction'})
    await card.waitFor()
    const lessonTable=await scene()
    assert.deepEqual(lessonTable,{venue:touch?'foundry':'club',cloth:'sage',timber:'honey',cue:'tideline',camera:'stance'})
    const firstHint=await card.locator('p').innerText()
    if(touch){
      assert.match(firstHint,/slider/); assert.doesNotMatch(firstHint,/Space|←/)
      const canvas=page.locator('.world canvas'),table=await canvas.boundingBox();assert(table)
      await canvas.tap({position:{x:table.width*.54,y:table.height*.57}})
      const power=page.getByRole('slider',{name:'Shot power',exact:true})
      const size=await power.boundingBox(); assert(size)
      await power.tap({position:{x:size.width/2,y:size.height*.35}})
      const firstPower=Number(await power.inputValue())
      assert.notEqual(firstPower,42)
      await page.locator('.strike:enabled').tap(); await command('lesson-next').waitFor()
      assert.match(await card.innerText(),new RegExp(`${firstPower}% power`))
      await activate(command('lesson-next'))
      await page.getByText('Spin and sightline',{exact:true}).waitFor()
      assert.match(await card.innerText(),/topspin/); assert.doesNotMatch(await card.innerText(),/Press C|W, A/)
      await capture('spin')
      await page.locator('.strike:enabled').tap()
      await page.getByText('Centre-ball contact',{exact:true}).waitFor()
      await activate(command('lesson-repeat'))
      const spin=page.locator('.spinball'),ball=await spin.boundingBox(); assert(ball)
      await spin.tap({position:{x:ball.width*.58,y:ball.height*.23}})
      await activate(command('lesson-camera'))
      await page.waitForFunction(()=>document.querySelector('.world canvas').dataset.camera==='broadcast')
      await page.locator('.strike:enabled').tap()
      await page.getByText('Spin applied',{exact:true}).waitFor()
      await activate(command('lesson-next'))
      await page.waitForFunction(()=>window.coachedShots.length===3)
    } else {
      assert.match(firstHint,/Space/)
      await activate(command('lesson-skip'))
    }
    await setupReady(); await activate(command('setup-options'))
    assert.deepEqual(await selected(),original)
    assert.equal(await page.evaluate(()=>localStorage.getItem('rookie27-match-setup-v1')),null)
    const shots=await page.evaluate(()=>window.coachedShots)
    if(touch){assert.notEqual(shots[0].shot.aimRadians,shots[1].shot.aimRadians);assert.equal(shots[1].shot.tipTop,0);assert(shots[2].shot.tipTop>.1);assert.equal(shots[2].venue,'foundry')}
    else assert.equal(shots.length,0)
    await capture('returned-setup');await activate(command('start-match'))
    await page.getByLabel('Match scoreboard',{exact:true}).waitFor()
    if(touch){await command('take-turn').waitFor();assert.equal(await page.locator('.strike').count(),0);await activate(command('take-turn'))}
    await page.waitForFunction(()=>document.querySelector('.world canvas').dataset.camera==='stance')
    const match=await scene()
    assert.deepEqual(match,lessonTable)
    const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('rookie27-match-setup-v1')))
    assert.equal(saved.sport,touch?'snooker':'pool');assert.equal(saved.opponent,touch?'doubles':'computer');assert.equal(saved.guide,false)
    assert.equal(saved.targetWins,touch?3:2)
    const scoreboard=await page.getByLabel('Match scoreboard',{exact:true}).innerText()
    assert(scoreboard.includes(`(${2*saved.targetWins-1})`),'The broadcast strip shows the selected best-of length')
    await capture('match')
    receipt.runs.push({input:mode,viewport,action:touch?'complete and retry spin':'skip before first stroke',selection:original,lessonTable,match,saved,coachedShots:shots})
    console.log('PASS',mode,original,shots.map(s=>s.hash))
    receipt.release=await page.evaluate(()=>document.querySelector('meta[name=rookie-build]')?.content??'development checkout')
  } catch(error){await capture('failure').catch(()=>{});console.error(await page.locator('body').innerText());throw error}
  finally {await context.close()}
}
try {await run(true);await run(false);assert.deepEqual(receipt.errors,[]);await writeFile(join(evidence,'coaching.json'),JSON.stringify(receipt,null,2)+'\n')}
finally {await browser.close()}
