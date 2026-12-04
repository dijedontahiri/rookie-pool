import {enterRookie,trainingTable} from './entry.mjs'
import { chromium } from 'playwright-core'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { resolve, sep } from 'node:path'
const soundManifest=JSON.parse(await readFile(new URL('../../packages/audio/manifest.json',import.meta.url),'utf8'))
const bank=soundManifest.samples
const soundFiles=[...bank.map(({file,sha256})=>({file,sha256})),...soundManifest.commentary.takes.map(({id,sha256})=>({file:'audio/commentary/'+id+'.wav',sha256}))]
const base=process.env.ROOKIE_URL || 'http://127.0.0.1:4176/'
const evidence=process.env.ROOKIE_PRACTICE_EVIDENCE ? resolve(process.env.ROOKIE_PRACTICE_EVIDENCE)+sep : fileURLToPath(new URL('../../docs/evidence/browser/',import.meta.url))
await mkdir(evidence,{recursive:true})
const browser=await chromium.launch({channel:process.env.ROOKIE_CHROME_CHANNEL || 'chrome',headless:true,args:['--enable-unsafe-webgpu','--disable-background-timer-throttling']})
const context=await browser.newContext({viewport:{width:1440,height:900},deviceScaleFactor:1,serviceWorkers:'allow',
  ...(process.env.ROOKIE_RECORD_DIR?{recordVideo:{dir:process.env.ROOKIE_RECORD_DIR,size:{width:1440,height:900}}}:{})})
const page=await context.newPage()
const errors=[],foreign=new Set(),failed=[],checks=[]
page.on('pageerror',e=>errors.push(e.message))
context.on('request',r=>{if(r.url().startsWith('http')&&!r.url().startsWith(new URL(base).origin)) foreign.add(r.url())})
page.on('requestfailed',r=>{if(!r.url().endsWith('sw.js'))failed.push([r.url().split('/').pop(),r.failure()?.errorText])})
await page.addInitScript(()=>{
  window.measure={calls:0,intervals:[],workers:0,tasks:0,sounds:[],decoded:0,cues:[],last:0}
  const raf=window.requestAnimationFrame.bind(window)
  window.requestAnimationFrame=fn=>raf(t=>{window.measure.calls++;if(t!==window.measure.last){window.measure.intervals.push(t-window.measure.last);window.measure.last=t}fn(t)})
  const WorkerClass=window.Worker
  window.Worker=class extends WorkerClass{constructor(...args){super(...args);window.measure.workers++}postMessage(...args){window.measure.tasks++;return super.postMessage(...args)}}
  const start=AudioBufferSourceNode.prototype.start
  AudioBufferSourceNode.prototype.start=function(...args){window.measure.sounds.push(this.buffer?.duration??0);return start.apply(this,args)}
  const decode=BaseAudioContext.prototype.decodeAudioData
  BaseAudioContext.prototype.decodeAudioData=function(...args){return decode.apply(this,args).then(b=>{window.measure.decoded++;return b})}
})
page.setDefaultTimeout(18000)
const button=(name)=>page.getByRole('button',{name,exact:true})
const click=async name=>button(name).click()
const strike=page.locator('button.strike')
const waitReady=()=>page.waitForFunction(()=>document.querySelector('button.strike')?.disabled===false)
const stats=()=>page.locator('.scoreline b').allTextContents()
const menu=async label=>{await click('Pause menu');await button(label).click()}
const enter=async()=>{await trainingTable(page);await waitReady()}
const train=async(sport,drill)=>{await menu('Practice & drills');await click(sport);await page.getByRole('dialog').getByRole('button',{name:drill}).click();await waitReady()}
const check=(name,detail)=>{checks.push({name,detail});console.log('PASS',name,detail??'')}
try {
  const t=performance.now()
  await page.goto(base)
  await enterRookie(page);await page.locator('[data-cue-command=play]').waitFor()
  assert.equal(await page.locator('.hud-score').isVisible(),false,'Scoreboard is hidden on title');assert.equal(await page.locator('.hud-instrument').isVisible(),false,'Stroke controls hidden on title')
  await page.screenshot({path:evidence+'00-title.jpg',type:'jpeg',quality:87})
  await enter()
  const readyMs=Math.round(performance.now()-t)
  await page.waitForTimeout(800)
  await page.screenshot({path:evidence+'01-guided-pool.jpg',type:'jpeg',quality:88})
  await click('Score and table controls')
  const before=await page.evaluate(()=>[measure.calls,measure.tasks])
  await page.waitForTimeout(1200)
  const after=await page.evaluate(()=>[measure.calls,measure.tasks]);assert.deepEqual(before,after);check('Still table scheduled zero new RAF callbacks or worker tasks over 1.2 seconds',after)
  await menu('Settings');await page.getByRole('tab',{name:'System',exact:true}).click();const backend=await page.locator('.setting').filter({hasText:'Graphics backend'}).innerText();await click('Close dialog')
  await strike.click();await page.waitForFunction(()=>document.querySelector('.pot-count').textContent==='01')
  assert.deepEqual(await stats(),['01','01'])
  const audio=await page.evaluate(()=>({decoded:measure.decoded,scheduled:measure.sounds.length}));assert(audio.decoded>=bank.filter(v=>!['room_tone','brand_reveal'].includes(v.family)).length);assert(audio.scheduled>=2);check('Opening pool pot with decoded, timed effects',audio)
  await click('Watch replay');await page.getByRole('button',{name:'Exit replay'}).waitFor()
  await page.getByLabel('Replay timeline').fill('.25');await click('Exit replay')
  assert.deepEqual(await stats(),['01','01']);await click('Retry shot');assert.deepEqual(await stats(),['00','00']);check('Replay+scrub leaves settlement intact and retry restores counters')
  await click('Camera: Player');await click('Camera: Broadcast');await click('Camera: Overhead');await click('Camera: Cue view')
  const cueControl=page.locator('.spinball');await cueControl.focus();await page.keyboard.press('ArrowUp');await page.keyboard.press('ArrowUp')
  assert.match(await page.locator('.reset-spin').innerText(),/top/i)
  await click('Reset spin');await page.getByRole('slider',{name:/^shot power$/i}).fill('47')
  await click('Fine aim');await page.locator('canvas').focus();await page.keyboard.press('ArrowLeft');await page.keyboard.press('ArrowRight');await click('Pause menu')
  assert(await strike.isDisabled());await click('Resume play')
  check('Camera, fine aim, tip, power, pause and explicit strike controls')
  await train('Snooker',/Fundamentals Straight pot/i)
  await page.locator('canvas').focus();await page.keyboard.press('Space')
  await page.waitForFunction(()=>document.querySelector('.pot-count').textContent==='01')
  assert.deepEqual(await stats(),['01','01']);check('Keyboard snooker strike and pot')
  await menu('Session tools');await page.getByRole('button',{name:/Reset to a full rack/}).click();await waitReady();await page.waitForTimeout(350)
  await page.screenshot({path:evidence+'02-snooker-rack.jpg',type:'jpeg',quality:87})
  await click('Camera: Player');await click('Camera: Broadcast');await click('Camera: Overhead');await page.waitForTimeout(150);await page.screenshot({path:evidence+'03-cue-camera.jpg',type:'jpeg',quality:87})
  await click('Camera: Cue view');await train('8-Ball Pool',/Free rack/i)
  await page.waitForTimeout(350);await page.screenshot({path:evidence+'04-pool-rack.jpg',type:'jpeg',quality:89})
  await page.getByRole('slider',{name:/^shot power$/i}).fill('93');await strike.click()
  await page.waitForFunction(()=>document.querySelector('main').classList.contains('in-motion'))
  await click('Pause menu')
  const paused=await page.evaluate(()=>measure.tasks);await page.waitForTimeout(300);assert.equal(await page.evaluate(()=>measure.tasks),paused)
  await click('Resume play');await page.waitForFunction(()=>document.querySelector('.shot-count').textContent==='01',{},{timeout:45000})
  check('Dense-break playback and pause/resume')
  await menu('Practice & drills');await page.getByRole('button',{name:/Cue control Follow through/i}).click()
  assert.match(await page.locator('.lower-left h1').innerText(),/follow through/i)
  await menu('Session tools');await page.getByRole('button',{name:/Layout workshop/}).click()
  await page.getByLabel('Layout name').fill('Practice check');await click('Save layout');await button('Practice check').waitFor()
  await click('Close dialog');check('Drill selection and local layout storage')
  await menu('Settings');await page.getByRole('tab',{name:'System',exact:true}).click();await page.getByRole('button',{name:/Save for offline/i}).click()
  await page.getByRole('dialog').getByRole('button',{name:/Saved for offline/i}).waitFor({timeout:120000})
  await click('Close dialog');await context.setOffline(true);await page.reload();await enter()
  await strike.click();await page.waitForFunction(()=>document.querySelector('.pot-count').textContent==='01')
  const offlineSounds=await page.evaluate(async files=>{
    const decoder=new OfflineAudioContext(1,1,44100)
    const report=[]
    for(const {file} of files){
      const response=await fetch(new URL(file,document.baseURI))
      if(!response.ok)throw Error('Offline audio missing: '+file)
      const data=await response.arrayBuffer(),hash=await crypto.subtle.digest('SHA-256',data)
      const clip=await decoder.decodeAudioData(data)
      if(!clip.length||clip.duration<=0)throw Error('Offline audio is empty: '+file)
      report.push({file,sha256:Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('')})
    }
    return report
  },soundFiles)
  assert.deepEqual(offlineSounds,soundFiles)
  const offlineAudio=offlineSounds.length
  check('Network-disabled clean reload and cached Wasm pot; every shipped effect and commentary take matched its digest and decoded',offlineAudio)
  await menu('Session tools');await page.getByRole('button',{name:/Layout workshop/}).click();await click('Practice check');await waitReady();assert.match(await page.locator('.lower-left h1').innerText(),/practice check/i)
  check('Named layout survives offline reload')
  await menu('Replay room');await page.getByRole('heading',{name:/Saved on this device/i}).waitFor();await page.getByRole('button',{name:'Watch',exact:true}).first().click();await click('Exit replay');check('Archived trace plays offline after reload and live table is restored')
  await page.setViewportSize({width:390,height:844});await page.waitForTimeout(200)
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await page.screenshot({path:evidence+'05-mobile.jpg',type:'jpeg',quality:84,fullPage:true});check('390 px portrait viewport has no horizontal overflow')
  assert.deepEqual(errors,[])
  assert.deepEqual([...foreign],[])
  assert.deepEqual(failed,[])
  const release=await page.locator('meta[name="rookie-build"]').getAttribute('content')
  const metrics={release,checks,errors,externalRequests:[...foreign],failedRequests:failed,browser:browser.version(),viewport:'1440x900 DPR 1',readyMs,backend:backend.trim(),base,offlineAudio}
  await writeFile(evidence+'practice.json',JSON.stringify(metrics,null,2)+'\n')
  console.log(JSON.stringify(metrics,null,2))
} catch(e){
  console.error('PAGE',await page.locator('body').innerText().catch(()=>''),'ERRORS',errors,'REQUESTS',failed,'EXTERNAL',[...foreign])
  await page.screenshot({path:evidence+'failure.png'}).catch(()=>{});throw e
} finally{await context.close();await browser.close()}
