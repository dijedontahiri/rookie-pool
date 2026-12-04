import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {chromium} from 'playwright-core'
import {enterRookie} from './entry.mjs'

const url=process.env.ROOKIE_URL??'http://127.0.0.1:4176/'
const dir=process.env.ROOKIE_JOURNEY_EVIDENCE
assert(dir,'Choose a directory for entry and setup evidence')
await mkdir(dir,{recursive:true})
const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-webgpu']})
const report={browser:browser.version(),viewport:[1440,900],errors:[],checks:[]}
const ctx=await browser.newContext({viewport:{width:1440,height:900},serviceWorkers:'block'})
const page=await ctx.newPage()
page.on('pageerror',e=>report.errors.push(e.message))
const button=(name)=>page.getByRole('button',{name,exact:true})
const cmd=id=>page.locator('[data-cue-command="'+id+'"]')
const capture=name=>page.screenshot({path:join(dir,name+'.jpg'),quality:88})
const record=name=>{report.checks.push(name);console.log('PASS',name)}
const ready=()=>page.locator('.start-match:enabled').waitFor()
page.setDefaultTimeout(45000)
try{
  await page.addInitScript(()=>{
    window.arenaPlayers=[]
    for(const Context of [window.CanvasRenderingContext2D,window.OffscreenCanvasRenderingContext2D].filter(Boolean)){
      const write=Context.prototype.fillText
      Context.prototype.fillText=function(label,x,y,...rest){
        if(this.canvas.width===1280&&this.canvas.height===448&&y===150)window.arenaPlayers.push(label)
        return write.call(this,label,x,y,...rest)
      }
    }
  })
  const requests=[]
  page.on('request',r=>requests.push(r.url()))
  let allowMain,seenMain
  const hold=new Promise(ok=>{allowMain=ok}),intercepted=new Promise(ok=>{seenMain=ok})
  const matcher=/\/assets\/main-[\w-]+\.js$/
  const intercept=async route=>{seenMain();await hold;await route.continue()}
  await page.route(matcher,intercept)
  await page.goto(url)
  await page.locator('#enter-rookie:enabled').waitFor()
  report.release=await page.locator('meta[name=rookie-build]').getAttribute('content')
  report.entry=await page.evaluate(()=>({timeToCheckMs:Math.round(performance.now()),
    requests:performance.getEntriesByType('resource').length,
    decodedScriptBytes:performance.getEntriesByType('resource').filter(r=>r.name.endsWith('.js')).reduce((n,r)=>n+r.decodedBodySize,0)}))
  assert.ok(requests.every(u=>!matcher.test(u)&&!u.includes('.wasm')&&!/\/audio\//.test(u)))
  await capture('after-entry');record('Fresh entry became interactive before loading the game, Wasm or audio')
  await page.locator('#enter-rookie').click();await intercepted;await page.locator('#skip-rookie').click()
  assert.equal(await page.locator('#arrival').getAttribute('data-state'),'loading')
  assert.equal(await page.locator('#root').getAttribute('inert'),'')
  allowMain();await page.locator('#arrival').waitFor({state:'detached'});await cmd('play').waitFor()
  await page.unroute(matcher,intercept)
  record('Skipping the brand reveal kept the game gated until the real delayed dependency completed')
  assert.deepEqual(await page.locator('.lobby-actions button').evaluateAll(items=>items.map(item=>item.dataset.cueCommand)),
    ['play','pocket-run','friends','training','profile','settings'])
  assert.equal(await page.evaluate(()=>document.fonts.check('600 16px "Instrument Sans"')&&document.fonts.check('600 22px "Barlow Condensed"')),true)
  await page.waitForTimeout(1500);await capture('after-lobby')
  await cmd('play').click();await cmd('venue-club').click();await cmd('sport-snooker').click();await cmd('venue-foundry').click()
  await cmd('sport-pool').click();await cmd('venue-arena').click();await ready()
  assert.match(await page.locator('.setup-venue').innerText(),/Meridian Arena[\s\S]*9 ft/)
  assert.equal(await page.locator('.world canvas').getAttribute('data-venue'),'arena')
  await cmd('back-to-lobby').click();await cmd('play').click();await ready()
  await cmd('sport-snooker').click();await cmd('opponent-local').click();await cmd('length-2').click()
  await cmd('venue-foundry').click();await cmd('setup-options').click();await cmd('cloth-sage').click()
  await ready();await capture('after-snooker-setup')
  await cmd('start-match').dblclick({delay:45})
  const intro=page.locator('.venue-intro')
  await intro.waitFor();assert.match(await intro.innerText(),/Foundry Hall[\s\S]*Snooker[\s\S]*First to 2/i)
  await intro.getByRole('button',{name:/Skip/}).click()
  await cmd('take-turn').click();await page.locator('.strike:enabled').waitFor()
  const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('rookie27-match-setup-v1')))
  assert.deepEqual([saved.sport,saved.venue,saved.opponent,saved.targetWins,saved.dress.cloth],['snooker','foundry','local',2,'sage'])
  assert.equal(await page.locator('.world canvas').getAttribute('data-venue'),'foundry')
  record('Rapid preview changes, cancellation, snooker configuration, repeated Start and actual loaded room agree')
  await button('Pause menu').click();await cmd('title').click();await cmd('play').click();await ready()
  assert.equal(await cmd('length-2').getAttribute('aria-pressed'),'true')
  await cmd('back-to-lobby').click()
  await cmd('training').click();await cmd('learn-controls').click()
  if(await intro.isVisible())await intro.getByRole('button',{name:/Skip/}).click()
  await page.locator('.strike:enabled').waitFor();await page.locator('.world canvas').focus();await page.keyboard.press('Space')
  await cmd('lesson-next').click();await page.locator('.first-lesson').filter({hasText:'Spin and sightline'}).waitFor()
  await page.locator('.world canvas').focus();await page.keyboard.press('w');await page.keyboard.press('c');await page.keyboard.press('Space')
  await cmd('lesson-next').click();await ready()
  assert.equal(await cmd('setup-lesson').count(),0)
  record('The optional introduction returned to match setup after two actual strokes, spin and a camera change')
  await page.reload();await page.locator('#enter-rookie').click()
  assert.equal(await page.locator('#skip-rookie').isVisible(),false)
  await cmd('play').waitFor();record('Returning entry skipped the reveal and preserved match preferences')
  await page.setViewportSize({width:390,height:844});await cmd('play').click();await ready()
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
  const box=await cmd('start-match').boundingBox(),scene=await page.locator('.world canvas').boundingBox(),panel=await page.locator('.setup-pane').boundingBox()
  assert(box&&box.y>=0&&box.y+box.height<=844)
  assert(scene&&panel&&scene.y===0&&scene.height>175&&Math.abs(scene.height-panel.y)<=2,'The renderer frames the full table inside the visible portrait preview')
  await capture('after-portrait-setup');record('Portrait setup kept the real preview and Start within the viewport')
  await page.setViewportSize({width:1440,height:900})
  await cmd('sport-pool').click();await cmd('venue-arena').click();await cmd('opponent-computer').click();await ready()
  await cmd('start-match').click()
  await page.waitForFunction(()=>window.arenaPlayers.includes('You')&&window.arenaPlayers.includes('Computer'))
  record('The Meridian LED scoreboard painted the same two competitors named on the match strip')
  if(await intro.isVisible())await intro.getByRole('button',{name:/Skip/}).click()
  const playerLabel=page.locator('.score-name>span').first()
  await playerLabel.waitFor()
  const textSize=()=>playerLabel.evaluate(el=>parseFloat(getComputedStyle(el).fontSize))
  const originalSize=await textSize()
  await button('Pause menu').click();await button('Settings').click()
  await button('High contrast interface').click();await button('Larger match score').click();await button('Close dialog').click()
  assert(await textSize()>originalSize,'Larger match score must enlarge the actual name glyphs in the broadcast strip')
  await page.reload();await enterRookie(page);await cmd('play').waitFor()
  assert.equal(await page.evaluate(()=>document.documentElement.hasAttribute('data-large-score')&&document.documentElement.hasAttribute('data-solid-hud')),true)
  record('High contrast and larger scores survived a restart and enlarged the live player names')
  const failure=await browser.newContext({viewport:{width:1024,height:640},reducedMotion:'reduce',serviceWorkers:'block'})
  const fault=await failure.newPage()
  await fault.addInitScript(()=>localStorage.setItem('rookie-controls-v1',JSON.stringify({muted:true,volume:.7})))
  const revealSounds=[]
  fault.on('request',r=>{if(r.url().endsWith('/brand_reveal.wav'))revealSounds.push(r.url())})
  let failures=0,restored=false
  await fault.route(matcher,async route=>{if(!restored){failures++;await route.fulfill({status:503,body:'Temporarily unavailable'})}else await route.continue()})
  await fault.goto(url);await fault.locator('#enter-rookie').click();await fault.locator('#retry-rookie').waitFor()
  restored=true;await fault.locator('#retry-rookie').click();await fault.locator('#enter-rookie:enabled').waitFor();await enterRookie(fault)
  await fault.locator('[data-cue-command=play]').waitFor()
  assert.ok(failures>0);assert.equal(revealSounds.length,0)
  await failure.close()
  record('A genuine 503 on the game bundle showed Retry and recovered; mute and reduced motion suppressed reveal audio')
  assert.deepEqual(report.errors,[])
  await writeFile(join(dir,'entry-setup.json'),JSON.stringify(report,null,2)+'\n')
}catch(error){
  await capture('entry-setup-failure').catch(()=>{})
  console.error(await page.locator('body').innerText().catch(()=>''),report)
  throw error
}finally{await browser.close()}
