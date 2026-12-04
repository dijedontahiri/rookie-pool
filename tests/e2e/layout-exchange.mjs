import {trainingTable} from './entry.mjs'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {writeFile} from 'node:fs/promises'
const {chromium,firefox,webkit}=await import(process.env.PLAYWRIGHT_DRIVER||'playwright-core')
const url=new URL(process.env.ROOKIE_URL||'http://127.0.0.1:4176/');url.searchParams.set('backend','webgl2')
const report={date:new Date().toISOString(),producers:[],consumers:[],externalRequests:[]}
const label='Club transfer fixture'
const button=(p,name)=>p.getByRole('button',{name,exact:true})
const menu=async(p,name)=>{await button(p,'Pause menu').click();await button(p,name).click()}
const ready=p=>p.waitForFunction(()=>document.querySelector('.strike:not(:disabled)')&&!document.querySelector('.title-screen,.venue-intro,.boot-screen'))
const enter=async p=>{await trainingTable(p);await ready(p)}
const workshop=async p=>{await menu(p,'Session tools');await p.getByRole('button',{name:/Layout workshop/}).click()}
const driver={Chromium:chromium,Firefox:firefox,WebKit:webkit}
async function session(name,run){
  const opts={headless:true}
  if(name==='Chromium')opts.channel='chrome'
  if(name==='Firefox')opts.firefoxUserPrefs={'webgl.force-enabled':true,'webgl.disabled':false,'gfx.webrender.all':true}
  const browser=await driver[name].launch(opts)
  try{
    const ctx=await browser.newContext({viewport:{width:1200,height:800},reducedMotion:'reduce',acceptDownloads:true})
    await ctx.addInitScript(()=>{window.solves=0;const post=Worker.prototype.postMessage;Worker.prototype.postMessage=function(...a){if(a[0]?.shot&&a[0]?.sport)window.solves++;return post.apply(this,a)}})
    const p=await ctx.newPage();const problems=[];p.on('pageerror',e=>problems.push(e.message));p.setDefaultTimeout(22000)
    ctx.on('request',r=>{if(r.url().startsWith('http')&&new URL(r.url()).origin!==url.origin)report.externalRequests.push(r.url())})
    try{await p.goto(url.href);await enter(p);report.build??=await p.locator('meta[name="rookie-build"]').getAttribute('content');await run(p,browser.version());assert.deepEqual(problems,[])}
    catch(e){console.error(name,await p.locator('body').innerText().catch(()=>''),problems);throw e}
  }finally{await browser.close()}
}
async function tagOldTrace(p){
  return p.evaluate(()=>new Promise((resolve,reject)=>{
    const req=indexedDB.open('rookie-replays-v1',2);req.onerror=()=>reject(req.error)
    req.onsuccess=()=>{const db=req.result;const tx=db.transaction('replays','readwrite'),s=tx.objectStore('replays'),q=s.openCursor();let info
      q.onsuccess=()=>{const cursor=q.result;if(!cursor){tx.abort();return}const entry=cursor.value;const t=entry.run.trace
        info={id:entry.summary.id,storedFrames:t.frames.reduce((n,f)=>n+f.data.length/9,0),physicalResult:t.resultHash}
        t.physicsHash='f'.repeat(64);cursor.update(entry)}
      tx.oncomplete=()=>{db.close();resolve(info)};tx.onabort=tx.onerror=()=>{db.close();reject(tx.error||Error('Archive entry unavailable'))}}
  }))
}
let file
try{
  await session('Chromium',async(p,version)=>{
    await workshop(p);await p.getByLabel('Layout name').fill(label);await button(p,'Save layout').click();await button(p,label).waitFor()
    const event=p.waitForEvent('download');await button(p,'Export').click();const dl=await event;const stream=await dl.createReadStream();const chunks=[]
    for await(const chunk of stream)chunks.push(chunk);file=Buffer.concat(chunks)
    const data=JSON.parse(file);assert.equal(data.name,label);assert.equal(data.sport,'pool');assert.equal(data.balls.length,2)
    report.producers.push({engine:'Chromium',version,bytes:file.length,sha256:createHash('sha256').update(file).digest('hex'),filename:dl.suggestedFilename()})
  })
  for(const name of Object.keys(driver))await session(name,async(p,version)=>{
    await menu(p,'Settings');const guide=p.locator('.setting').filter({hasText:'Aim guide'}).getByRole('button');assert.equal(await guide.innerText(),'Enabled');await guide.click();assert.equal(await guide.innerText(),'Off')
    assert.equal(await p.locator('.strike').isDisabled(),true)
    await p.evaluate(()=>document.querySelector('.strike').click());assert.equal(await p.evaluate(()=>window.solves),0);await button(p,'Close dialog').click()
    await workshop(p);const input=p.locator('input[type=file]')
    const upload=async(body)=>input.setInputFiles({name:'fixture.json',mimeType:'application/json',buffer:body})
    await upload(file);await button(p,label).waitFor()
    await upload(Buffer.alloc(16385,65));await p.getByText('Layout exceeds 16 KiB.').waitFor()
    const bad=JSON.parse(file);bad.balls[1].x=bad.balls[0].x;bad.balls[1].y=bad.balls[0].y
    await upload(Buffer.from(JSON.stringify(bad)));await p.getByText('Balls must fit on the table without overlapping.').waitFor()
    await button(p,label).click();await ready(p);await p.getByRole('heading',{name:label,exact:true}).waitFor()
    await p.locator('.strike').click();await p.waitForFunction(()=>Number(document.querySelector('.pot-count')?.textContent)===1);assert.equal(await p.evaluate(()=>window.solves),1)
    await menu(p,'Replay room');await p.locator('.archives').waitFor();const archive=await tagOldTrace(p)
    await p.reload();await enter(p);await menu(p,'Settings');assert.equal(await guide.innerText(),'Off');await button(p,'Close dialog').click()
    await workshop(p);await button(p,label).click();await ready(p);await menu(p,'Replay room');await p.locator('.archives').getByRole('button',{name:'Watch',exact:true}).first().click()
    const timeline=p.getByLabel('Replay timeline');await timeline.waitFor();await p.waitForFunction(()=>Number(document.querySelector('.replay-bar input')?.value)>.1)
    await timeline.fill('0.65');await button(p,'Exit replay').click();assert.equal(await p.evaluate(()=>window.solves),0)
    report.consumers.push({engine:name,version,importedName:label,pots:1,invalidFilesRejected:['16385-byte file','overlapping balls'],guideAfterReload:'Off',solvesWhileSettingsOpen:0,retainedArchive:{simulatedLegacyPin:true,...archive,newSolverJobs:0}})
    console.log('PASS layout exchange, guide, archived trajectory',name,version)
  })
  assert.deepEqual(report.externalRequests,[]);report.passed=true
} catch(e){report.passed=false;report.error=String(e);throw e}
finally{await writeFile(new URL('../../docs/evidence/review/layout-exchange.json',import.meta.url),JSON.stringify(report,null,2)+'\n')}
