/** Exercise the three layouts through the same desk, keyboard and touch controls as a player. */
import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {chromium,webkit} from 'playwright-core'

const root=process.env.ROOKIE_URL??'http://127.0.0.1:4176/'
const output=process.env.ROOKIE_IDENTITY_EVIDENCE
if(!output)throw Error('Set ROOKIE_IDENTITY_EVIDENCE to a capture directory')
await mkdir(output,{recursive:true})
const browser=process.env.ROOKIE_WEBKIT?await webkit.launch({executablePath:process.env.ROOKIE_WEBKIT}):await chromium.launch({channel:'chrome'})
const checks=[],errors=[]
const button=(p,name)=>p.getByRole('button',{name,exact:true})
const shotReady=p=>p.waitForFunction(()=>document.querySelector('main:not(.front-end):not(.introducing) .strike:enabled')&&!document.querySelector('dialog[open]'))
const mark=(p,name)=>p.evaluate(name=>performance.getEntriesByName('rookie:'+name).length,name)
let current
async function capture(p,name){
  await p.evaluate(()=>Promise.all(Array.from(document.querySelectorAll('.dialog-inner')).flatMap(el=>el.getAnimations().map(a=>a.finished.catch(()=>{})))))
  await p.screenshot({path:join(output,name+'.jpg'),quality:91})
}
async function visibleAt(p,selector){
  return p.locator(selector).evaluate(el=>{
    const r=el.getBoundingClientRect()
    return r.width>2&&r.height>2&&r.top>=0&&r.bottom<=innerHeight+1&&getComputedStyle(el).visibility==='visible'
  })
}
try{
  const context=await browser.newContext({viewport:{width:1440,height:900},deviceScaleFactor:1})
  const p=await context.newPage()
  current=p
  p.on('pageerror',e=>errors.push(e.message))
  p.setDefaultTimeout(24000)
  await p.goto(root);await button(p,'Play snooker').waitFor();await p.waitForTimeout(1600)
  const release=await p.evaluate(()=>document.querySelector('meta[name=rookie-build]')?.content??'development')
  const backend=await p.locator('canvas').getAttribute('data-graphics')
  await capture(p,'01-home')
  await button(p,'Settings').click()
  const hud=p.getByRole('button',{name:/^HUD layout,/})
  await hud.focus()
  assert.equal(await hud.innerText(),'Score only')
  assert.equal(await p.locator('.preview-power').count(),0)
  assert.equal(await p.locator('.preview-score').count(),1)
  assert.equal(await p.locator('.preview-marker').count(),0)
  await p.keyboard.press('ArrowRight')
  assert.equal(await hud.innerText(),'Striker indicator');assert.equal(await p.locator('.preview-score').count(),0)
  assert.equal(await p.locator('.preview-marker').innerText(),'Player One')
  await p.keyboard.press('ArrowRight');assert.equal(await hud.innerText(),'Score and indicator')
  assert.equal(await p.locator('.preview-score').count(),1)
  assert.equal(await p.locator('.preview-marker[data-pointer-only]').count(),1)
  await capture(p,'02-visual')
  await p.keyboard.press('PageDown');assert.equal(await p.getByRole('tab',{name:'Controls'}).getAttribute('aria-selected'),'true')
  await p.keyboard.press('ArrowRight');assert.equal(await p.getByRole('tab',{name:'Audio'}).getAttribute('aria-selected'),'true')
  await p.getByRole('slider',{name:'Commentary level'}).fill('0.55')
  await button(p,'Play audio preview').click();await p.waitForFunction(()=>performance.getEntriesByName('rookie:audio-preview').length===1)
  await button(p,'Play audio preview').click();await p.waitForFunction(()=>performance.getEntriesByName('rookie:audio-preview').length===2)
  assert.equal(await mark(p,'commentary'),0)
  await capture(p,'03-audio')
  await p.getByRole('tab',{name:'Visual',exact:true}).click()
  await button(p,'Next HUD layout').click()
  await button(p,'Close dialog').click();await p.reload();await button(p,'Play snooker').click()
  await shotReady(p);assert.equal(await p.locator('html').getAttribute('data-hud-layout'),'score')
  await p.waitForFunction(()=>performance.getEntriesByName('rookie:commentary').some(e=>e.detail.line==='opening_snooker'))
  assert.equal(await p.locator('.stroke-fader').isVisible(),false);assert.equal(await p.locator('.spinball').isVisible(),false)
  assert(await visibleAt(p,'.score-ribbon'));assert(await button(p,'Shoot').isVisible())
  await capture(p,'04-score-only')
  await button(p,'Power and spin').click();await p.getByRole('slider',{name:'Shot power',exact:true}).fill('65')
  assert.equal(await button(p,'Power and spin').getAttribute('aria-expanded'),'true')
  await button(p,'Power and spin').click();await p.locator('canvas').focus();await p.keyboard.press('e')
  await p.waitForFunction(()=>document.querySelector('canvas[data-camera=selection]:not([data-travelling])'))
  await p.keyboard.press('ArrowRight');await p.keyboard.press('Enter')
  await p.waitForFunction(()=>document.querySelector('canvas[data-camera=stance]:not([data-travelling])'))
  await p.keyboard.press('Space');await p.locator('main.in-motion').waitFor()
  await p.locator('main.in-motion').waitFor({state:'detached'});assert(await mark(p,'impact')>0)
  await p.keyboard.press('Escape');await p.locator('.match-tiles').waitFor()
  await button(p,'Resume play').focus();await p.keyboard.press('ArrowRight');assert.equal(await p.evaluate(()=>document.activeElement.textContent.trim()),'Cup Tour')
  await capture(p,'05-pause')
  await button(p,'Settings').click();await p.getByRole('tab',{name:'Audio',exact:true}).click()
  assert.equal(await p.getByRole('slider',{name:'Commentary level'}).inputValue(),'0.55')
  await button(p,'Restore audio defaults').click()
  assert.equal(await p.getByRole('slider',{name:'Commentary level'}).inputValue(),'0.9')
  await p.getByRole('tab',{name:'Visual',exact:true}).click();await button(p,'Next HUD layout').click()
  await button(p,'Close dialog').click();await p.keyboard.press('Escape');await button(p,'Title screen').click()
  await button(p,'Play 8-ball').click();await shotReady(p)
  assert.equal(await p.locator('html').getAttribute('data-hud-layout'),'instruments')
  assert(!await visibleAt(p,'.score-ribbon'));assert(await p.locator('.stroke-fader').isVisible())
  await p.locator('.striker-marker').waitFor()
  assert.doesNotMatch(await p.locator('.striker-marker').innerText(),/You/i)
  await capture(p,'06-instruments')
  const before=await p.locator('.striker-marker').boundingBox()
  await p.locator('canvas').focus();await p.keyboard.press('c')
  await p.waitForFunction(()=>document.querySelector('canvas[data-camera]:not([data-travelling])'))
  await p.waitForFunction(y=>Math.abs(document.querySelector('.striker-marker').getBoundingClientRect().top-y)>5,before.y)
  assert(await visibleAt(p,'.striker-marker'))
  await p.locator('canvas').focus();await p.keyboard.press('h')
  assert(await visibleAt(p,'.score-ribbon'));await p.keyboard.press('h')
  assert(!await visibleAt(p,'.score-ribbon'))
  await p.keyboard.press('Escape');await button(p,'Title screen').click()
  await button(p,'Multiplayer').click();await capture(p,'07-multiplayer')
  await button(p,'Pass and play').click();assert(await p.locator('.discipline-select').first().isVisible())
  checks.push('Hud layouts round-trip and persist','All three preview states reflect the chosen layout','Horizontal, vertical and page keys operate desk and tiles','Audio audition repeats independently of match commentary','Commentary mix survives reload','Score-only mouse power and explicit delivery remain available','Overhead selection restores stance and keyboard shot settles','The optional legal target indicator follows the white as the camera moves. The details key restores the score','Multiplayer tile enters a real discipline selector')
  const mobile=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,deviceScaleFactor:1,reducedMotion:'reduce'})
  const m=await mobile.newPage();m.on('pageerror',e=>errors.push(e.message))
  current=m
  await m.goto(root);await button(m,'Play snooker').waitFor()
  await capture(m,'08-mobile-home');await button(m,'Settings').tap();await button(m,'Next HUD layout').tap()
  await capture(m,'09-mobile-settings')
  assert(await m.evaluate(()=>document.documentElement.scrollWidth===innerWidth))
  await button(m,'Restore visual defaults').tap()
  assert.equal(await m.getByRole('button',{name:/^HUD layout,/}).innerText(),'Score only')
  await button(m,'Close dialog').tap();await button(m,'Play snooker').tap();await shotReady(m)
  await m.waitForFunction(()=>performance.getEntriesByName('rookie:commentary').some(e=>e.detail.line==='opening_snooker'))
  await button(m,'Power and spin').tap();assert(await m.locator('.spinball').isVisible())
  const rect=await button(m,'Shoot').boundingBox();assert(rect.width>=44&&rect.height>=44)
  await button(m,'Shoot').tap();await m.locator('main.in-motion').waitFor()
  checks.push('390 × 844 touch layout selects a HUD and shoots','Visual and audio defaults restore through the onscreen buttons')
  await mobile.close();await context.close()
  assert.deepEqual(errors,[])
  const result={release,browser:browser.version(),backend,checks,errors}
  await writeFile(join(output,'checked.json'),JSON.stringify(result,null,2)+'\n')
  console.log(JSON.stringify(result))
}catch(error){
  if(current&&!current.isClosed()){
    await current.screenshot({path:join(output,'failure.jpg'),quality:85})
    console.error(await current.evaluate(()=>({screen:document.querySelector('main')?.className,dialog:document.querySelector('dialog[open]')?.getAttribute('aria-label'),focus:document.activeElement?.outerHTML.slice(0,150)})))
  }
  throw error
}finally{await browser.close()}
