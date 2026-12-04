import {trainingTable} from './entry.mjs'
import assert from 'node:assert/strict'
import {releaseFixture} from './release-fixture.mjs'
import {spawn} from 'node:child_process'
import {readFile,writeFile,mkdir,mkdtemp,rm,access} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {chromium} from 'playwright-core'
const root=process.env.ROOKIE_TEST_DIST||fileURLToPath(new URL('../../apps/web/dist/',import.meta.url)), reportFile=fileURLToPath(new URL('../../docs/evidence/browser/recovery.json',import.meta.url))
const delay=ms=>new Promise(r=>setTimeout(r,ms))
const site=await releaseFixture(root),{base,original,edition}=site
const {files:next,manifest:revised}=edition('second')
const profile=await mkdtemp(join(process.env.ROOKIE_TEST_TMP||tmpdir(),'rookie-recovery-'))
// Playwright normally forces every page to emulate focus. Attach without overrides to exercise actual tab visibility.
const chrome=spawn(process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',['--headless=new','--user-data-dir='+profile,'--remote-debugging-port=0','--no-first-run','--no-default-browser-check','--mute-audio','about:blank'],{stdio:'ignore'})
let browser,page
const report={date:'2026-11-18',fixtureBuild:original.id,secondFixture:revised.id,checks:[]}
const record=(name,observed)=>{report.checks.push({name,observed});console.log(name,observed)}
const btn=(p,label)=>p.getByRole('button',{name:label,exact:true})
const menu=async(p,label)=>{await btn(p,'Pause menu').click();await btn(p,label).click()}
const enter=async p=>{await trainingTable(p);await p.waitForFunction(()=>document.querySelector('button.strike')?.disabled===false)}
const rpc=(p,action)=>p.evaluate(async action=>{
  const reg=await navigator.serviceWorker.ready,channel=new MessageChannel(),version=document.querySelector('meta[name="rookie-build"]').content
  return new Promise((resolve,reject)=>{const deadline=setTimeout(()=>{channel.port1.close();reject(Error('Worker message timed out'))},30000);channel.port1.onmessage=({data})=>{if(data.done!==undefined||data.error){clearTimeout(deadline);channel.port1.close();resolve(data)}};reg.active.postMessage({action,version},[channel.port2])})
},action)
const current=p=>p.locator('meta[name="rookie-build"]').getAttribute('content')
const logo=p=>p.evaluate(()=>fetch('./club.svg').then(r=>r.text()))
try {
  for(let i=0;i<120;i++){try{await access(join(profile,'DevToolsActivePort'));break}catch{await delay(75)}}
  const chromePort=(await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]
  browser=await chromium.connectOverCDP(`http://127.0.0.1:${chromePort}`,{noDefaults:true});report.browser=browser.version()
  const context=browser.contexts()[0];page=context.pages()[0];page.setDefaultTimeout(18000)
  await context.addInitScript(()=>{
    Object.defineProperty(navigator,'gpu',{get:()=>undefined,configurable:true})
    const measure=window.recoveryMeasure={jobs:0,returns:0,frames:0,visibility:[],hold:false}
    document.addEventListener('visibilitychange',()=>measure.visibility.push(document.visibilityState))
    const raf=requestAnimationFrame.bind(window);window.requestAnimationFrame=fn=>raf(t=>{measure.frames++;fn(t)})
    const Base=Worker;window.Worker=class extends Base {
      set onmessage(handler){ super.onmessage=e=>{const deliver=()=>{measure.returns++;handler.call(this,e)};if(measure.hold)window.releaseShot=deliver;else deliver()} }
      postMessage(...args){measure.jobs++;return super.postMessage(...args)}
    }
  })
  await page.goto(base);await enter(page);const cdp=await context.newCDPSession(page)
  // Native hidden state while a bounded solve is accepted. Hold only delivery of the already actual Wasm result.
  await page.evaluate(()=>recoveryMeasure.hold=true);await page.locator('button.strike').click();await page.waitForFunction(()=>typeof window.releaseShot==='function')
  const newPage=context.waitForEvent('page');await cdp.send('Target.createTarget',{url:'about:blank',newWindow:false,background:false});const other=await newPage
  await other.bringToFront();await page.waitForFunction(()=>document.hidden,{},{polling:100})
  await page.evaluate(()=>{recoveryMeasure.hold=false;window.releaseShot();document.querySelector('button.strike').click()})
  const a=await page.evaluate(()=>({...recoveryMeasure}));await delay(900);const b=await page.evaluate(()=>({...recoveryMeasure}));
  assert.equal(b.jobs,1);assert.equal(b.returns,1);assert.equal(a.frames,b.frames)
  await page.bringToFront();await page.waitForFunction(()=>document.querySelector('.game')?.classList.contains('in-motion'))
  await other.bringToFront();await page.waitForFunction(()=>document.hidden,{},{polling:100});const playing=await page.evaluate(()=>recoveryMeasure.frames);await delay(900);assert.equal(await page.evaluate(()=>recoveryMeasure.frames),playing)
  await page.bringToFront();await page.waitForFunction(()=>Number(document.querySelector('.pot-count')?.textContent)===1)
  record('ACC-020 hidden solve and playback',{accepted:b.jobs,returned:b.returns,framesDuringHiddenSolve:b.frames-a.frames,framesDuringHiddenPlayback:0,potsAfterResume:1,visibility:await page.evaluate(()=>recoveryMeasure.visibility)})
  // A real WebGL2 loss and restoration with a settled position, score, camera and power in progress.
  const visibleState=()=>page.evaluate(()=>({score:document.querySelector('.scoreline').innerText,power:document.querySelector('input[type="range"]')?.value,title:document.querySelector('.lower-left h1')?.textContent}))
  const before=await visibleState();await page.evaluate(()=>{const gl=document.querySelector('canvas').getContext('webgl2');window.lose=gl.getExtension('WEBGL_lose_context');if(!window.lose)throw Error('WEBGL_lose_context unavailable');window.lose.loseContext()})
  await page.getByRole('heading',{name:'Graphics interrupted'}).waitFor();await page.evaluate(()=>window.lose.restoreContext());await page.getByRole('heading',{name:'Graphics interrupted'}).waitFor({state:'hidden'});assert.deepEqual(await visibleState(),before)
  await page.getByRole('button',{name:/Retry shot/i}).click();await page.locator('button.strike').click();await page.waitForFunction(()=>Number(document.querySelector('.pot-count')?.textContent)===1)
  record('ACC-021 WebGL2 context loss',{state:before,restored:true,repeatPot:true})
  await page.getByRole('button',{name:/Retry shot/i}).click();await page.locator('button.strike').click();await page.waitForFunction(()=>performance.getEntriesByName('rookie:first-motion').length>0)
  const during=await page.evaluate(()=>{window.priorGameCanvas=document.querySelector('canvas');window.priorGameCanvas.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext();return recoveryMeasure.jobs})
  await page.getByRole('button',{name:'Restart with WebGL2'}).click();await page.waitForFunction(()=>Number(document.querySelector('.pot-count')?.textContent)===1)
  assert.equal(await page.evaluate(()=>document.querySelector('canvas')!==window.priorGameCanvas),true)
  assert.equal(await page.evaluate(()=>recoveryMeasure.jobs),during)
  record('ACC-021 manual replacement while balls are moving',{freshCanvas:true,acceptedShotRecovered:true,duplicateSimulations:0})
  await menu(page,'Session tools');await page.getByRole('button',{name:/Layout workshop/}).click();await page.getByLabel('Layout name').fill('Recovery test');await btn(page,'Save layout').click();await btn(page,'Recovery test').waitFor();await btn(page,'Close dialog').click()
  const sentinel=original.entries.find(e=>e.url.includes('ball')&&e.url.endsWith('.ogg'))?.url||original.entries[Math.floor(original.entries.length/2)].url
  site.fail=sentinel;await menu(page,'Settings');await page.getByRole('tab',{name:'System',exact:true}).click();await page.getByRole('button',{name:/Save for offline/i}).click();await page.getByText(/download interrupted/i).waitFor();assert.deepEqual(await rpc(page,'status'),{done:false})
  record('ACC-017 interrupted download',{file:sentinel,ready:false})
  site.fail='';const used=(await cdp.send('Storage.getUsageAndQuota',{origin:base})).usage
  await cdp.send('Storage.overrideQuotaForOrigin',{origin:base,quotaSize:used+1024});const quota=await rpc(page,'save');assert.match(quota.error,/storage|quota/i);assert.equal((await rpc(page,'status')).done,false)
  await btn(page,'Close dialog').click();await menu(page,'Session tools');await page.getByRole('button',{name:/Layout workshop/}).click();await btn(page,'Recovery test').waitFor();await btn(page,'Close dialog').click();await page.getByRole('button',{name:/Retry shot/i}).click();await page.locator('button.strike').click();await page.waitForFunction(()=>Number(document.querySelector('.pot-count')?.textContent)===1)
  record('ACC-018 real quota failure',{chromeQuota:used+1024,error:quota.error,layoutPreserved:true,repeatPot:true})
  await cdp.send('Storage.overrideQuotaForOrigin',{origin:base});assert.deepEqual(await rpc(page,'save'),{done:true});assert.deepEqual(await rpc(page,'status'),{done:true})
  site.release=next;await page.evaluate(async()=>{const reg=await navigator.serviceWorker.ready;const event=new Promise(resolve=>navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true}));await reg.update();await event})
  await other.bringToFront();await other.goto(base);await enter(other);assert.equal(await current(other),revised.id);assert.equal(await current(page),original.id)
  assert.ok(!(await logo(page)).includes('second edition'));assert.ok((await logo(other)).includes('second edition'))
  site.fail=sentinel;assert.match((await rpc(other,'save')).error,/interrupted/);assert.equal((await rpc(other,'status')).done,false)
  await context.setOffline(true);await other.reload();await enter(other);assert.equal(await current(other),original.id);assert.equal((await rpc(other,'status')).done,true)
  await other.locator('button.strike').click();await other.waitForFunction(()=>Number(document.querySelector('.pot-count')?.textContent)===1)
  await context.setOffline(false);site.fail='';await other.reload();await enter(other);assert.equal(await current(other),revised.id);assert.equal((await rpc(other,'save')).done,true)
  assert.ok(!(await logo(page)).includes('second edition'));assert.ok((await logo(other)).includes('second edition'))
  record('Release isolation and last-known-good recovery',{old:original.id,new:revised.id,oldWindowRetainedOriginalLogo:true,interruptedUpdatePlayedOffline:true,foregroundRetryInstalledNewRelease:true})
  const third=edition('third'),fourth=edition('fourth')
  async function replaceBuild(fixture){
    site.release=fixture.files
    await other.evaluate(async()=>{const reg=await navigator.serviceWorker.ready;const changed=new Promise(resolve=>navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true}));await reg.update();await changed})
    await other.reload();assert.equal(await current(other),fixture.manifest.id);assert.equal((await rpc(other,'save')).done,true)
  }
  await replaceBuild(third)
  let packs=await other.evaluate(()=>caches.keys());assert.ok(packs.some(name=>name.endsWith(original.id)));assert.ok(!(await logo(page)).includes('edition'))
  await page.close();await replaceBuild(fourth)
  packs=await other.evaluate(()=>caches.keys());assert.ok(!packs.some(name=>name.endsWith(original.id)));assert.ok(packs.some(name=>name.endsWith(third.manifest.id)))
  record('Busy old table survives three releases; retired caches are collected',{activeOldVersionKept:true,oldVersionReleasedAfterClose:true,lastKnownGoodRetained:true})
  report.passed=true
} catch(e){report.passed=false;report.error=String(e);report.screen=await page?.locator('body').innerText().catch(()=>undefined);throw e}
finally {
  await mkdir(fileURLToPath(new URL('../../docs/evidence/browser',import.meta.url)),{recursive:true});await writeFile(reportFile,JSON.stringify(report,null,2)+'\n')
  await browser?.close();chrome.kill();await site.close();await delay(400);await rm(profile,{recursive:true,force:true,maxRetries:4})
}
