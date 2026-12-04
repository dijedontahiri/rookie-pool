import {trainingTable} from './entry.mjs'
import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {chromium} from 'playwright-core'
import {createLayout,guidedAim,powerToSpeed,TABLES} from '../../packages/domain/index.ts'

const base=process.env.ROOKIE_URL??'http://127.0.0.1:4176/'
const evidence=process.env.ROOKIE_TABLE_EVIDENCE??fileURLToPath(new URL('../../docs/evidence/gameplay/',import.meta.url))
await mkdir(evidence,{recursive:true})
const browser=await chromium.launch({channel:'chrome'})
const page=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:1,reducedMotion:'reduce'})
const errors=[]
page.on('pageerror',e=>errors.push(e.message))
const button=name=>page.getByRole('button',{name,exact:true})
const power=page.getByLabel('Shot power',{exact:true})
const shotCount=()=>page.evaluate(()=>window.strokeInputs.length)
const snap=name=>page.screenshot({path:join(evidence,name+'.jpg'),quality:86,type:'jpeg'})
const ready=()=>page.waitForFunction(()=>!document.querySelector('.venue-intro,.boot-screen,.recovery')&&document.querySelector('.strike:not(:disabled)'))
try{
  await page.addInitScript(()=>{
    window.strokeInputs=[]
    const send=Worker.prototype.postMessage
    Worker.prototype.postMessage=function(input,...rest){
      if(input?.shot&&input?.balls)window.strokeInputs.push(input.shot)
      return send.call(this,input,...rest)
    }
  })
  await page.goto(base)
  await trainingTable(page)
  await button('Score and table controls').click()
  await ready()
  await button('Camera: Player').click()
  await button('Camera: Broadcast').click()
  await button('Camera: Overhead').waitFor()
  const release=await page.locator('meta[name="rookie-build"]').getAttribute('content')
  const white=createLayout('pool','guided').find(b=>b.id===0), angle=guidedAim('pool')
  const k=900/(2*1.065*Math.max(TABLES.pool.width/2+.18,(TABLES.pool.length/2+.18)/1.6))
  const dx=-Math.cos(angle),dy=Math.sin(angle)
  const shaft=d=>[720+(white.y+.00001)*k+dx*k*d,450+white.x*k+dy*k*d]
  const original=Number(await power.inputValue())
  const drag=async()=>{
    await page.mouse.move(...shaft(.34));await page.mouse.down()
    await page.mouse.move(...shaft(.44),{steps:8})
    const proposed=parseInt(await page.locator('[data-grip-power]').getAttribute('data-grip-power'),10)
    assert(proposed>original+24&&proposed<original+40)
    assert.equal(Number(await power.inputValue()),original)
    return proposed
  }
  await drag();await page.keyboard.press('Escape');await page.mouse.up()
  assert.equal(Number(await power.inputValue()),original)
  assert.equal(await shotCount(),0)
  const chosen=await drag()
  await page.mouse.up()
  assert.equal(Number(await power.inputValue()),chosen)
  assert.equal(await shotCount(),0)
  await button('Shoot').click()
  await page.waitForFunction(()=>window.strokeInputs.length===1)
  const accepted=await page.evaluate(()=>window.strokeInputs[0])
  assert(Math.abs(accepted.aimRadians-angle)<1e-9)
  assert(Math.abs(accepted.cueSpeedMps-powerToSpeed(chosen))<1e-9)
  await page.getByRole('button',{name:'Retry shot'}).waitFor()
  await button('Retry shot').click();await ready()
  await button('Pause menu').click();await button('Session tools').click()
  await page.getByRole('button',{name:/Layout workshop/}).click()
  await page.getByRole('button',{name:/Move a ball/}).click()
  await page.locator('[data-target="ball-1"]').click()
  await page.locator('.placement').waitFor()
  await page.mouse.click(720+(white.y+.00001)*k,450+white.x*k)
  assert(await page.locator('.placement').isVisible())
  assert.equal(await page.locator('.placement').getAttribute('data-fit'),'blocked')
  assert.match(await page.locator('.placement').innerText(),/Choose a clear spot/)
  await page.mouse.click(720,450)
  assert.equal(await page.locator('.placement').count(),0)
  assert.equal(await page.locator('.shot-feedback').innerText(),'Ball placed.')
  assert.equal(await shotCount(),1)
  await button('Pause menu').click();await button('Multiplayer').click();await button('Pass and play').click();await page.getByLabel('Tournament pool calls').check()
  await page.locator('.discipline-select').filter({has:page.getByRole('heading',{name:'American 8-ball'})})
    .getByRole('button',{name:/Two players/}).click()
  await ready()
  assert.equal(Number(await power.inputValue()),82)
  await button('Shoot').click()
  await page.waitForFunction(()=>window.strokeInputs.length===2&&!document.querySelector('.game.in-motion')&&
    /break|pocketed|off the table/i.test(document.querySelector('.shot-feedback')?.textContent??''))
  for(const decision of ['Play as left','Spot eight and continue']){
    const action=button(decision)
    if(await action.isVisible())await action.click()
  }
  const call=button('Call shot')
  await call.waitFor()
  assert(await button('Shoot').isDisabled())
  await call.click()
  const objects=page.locator('[data-target^="ball-"]')
  assert(await objects.count()>=7)
  const target=objects.first(), id=await target.getAttribute('aria-label')
  assert.equal(await target.evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)')
  await snap('calling-a-ball')
  await target.click()
  assert.equal(await page.locator('.mouth-target').count(),6)
  await snap('calling-a-pocket')
  await page.keyboard.press('Escape')
  assert.equal(await call.innerText(),'Call shot')
  assert(await button('Shoot').isDisabled())
  await call.click();await target.click();await page.locator('[data-target="side-left"]').click()
  assert.match(await call.innerText(),new RegExp(id+' · Side left'))
  assert(await button('Shoot').isEnabled())
  await snap('called-shot')
  // A replacement is atomic. Small screens can reach every legal ball through the same native modal.
  await page.setViewportSize({width:390,height:844})
  await call.click();await page.keyboard.press('ArrowRight');await page.keyboard.press('Enter')
  await page.getByRole('dialog',{name:'Call a pocket'}).waitFor()
  await button('Cancel selection').click()
  assert.match(await call.innerText(),new RegExp(id+' · Side left'))
  await button('Safety').click()
  assert.equal(await button('Safety').getAttribute('aria-pressed'),'true')
  assert.equal(await call.innerText(),'Call shot')
  assert.equal(await shotCount(),2)
  assert.deepEqual(errors,[])
  const report={release,browser:browser.version(),originalPower:original,gripPower:chosen,accepted,
    cancelledGripRetainedDraft:true,shotsBeforeExplicitShoot:0,defaultPoolBreak:82,
    calledBall:id,explicitPocket:'side-left',cancelledReplacementPreservedCall:true,
    workshopRejectedOverlapThenMovedObject:true,keyboardIn390x844:true,actualWorkerStrokes:2,errors}
  await writeFile(join(evidence,'table-play.json'),JSON.stringify(report,null,2)+'\n')
  console.log(report)
}finally{await browser.close()}
