import {trainingTable} from './entry.mjs'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {mkdir,writeFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {cpus,arch,release} from 'node:os'
const root=process.env.ROOKIE_URL||'http://127.0.0.1:4176/'
const evidence=fileURLToPath(new URL('../../docs/evidence/browser/',import.meta.url))
const browser=await chromium.launch({channel:process.env.ROOKIE_CHROME_CHANNEL||'chrome',headless:true,args:['--enable-unsafe-webgpu']})
const report={browser:browser.version(),hardware:cpus()[0].model,arch:arch(),osKernel:release(),viewport:'1440×900 DPR 1',checks:[]}
const check=(name,observed)=>{report.checks.push({name,observed});console.log(name,observed)}
const mark=(page,label)=>page.evaluate(label=>performance.getEntriesByName('rookie:'+label).at(-1)?.startTime??null,label)
const near=n=>Number(n.toFixed(2))
const waitReady=page=>page.waitForFunction(()=>!document.querySelector('.title-screen,.venue-intro,.boot-screen')&&document.querySelector('.strike:not(:disabled)'))
const snap=(p,name)=>p.screenshot({type:'jpeg',quality:84,path:evidence+name+'.jpg'})
const failures=[]
async function open(motion){
  const context=await browser.newContext({viewport:{width:1440,height:900},deviceScaleFactor:1,reducedMotion:motion})
  await context.addInitScript(()=>{
    window.shotFrames=[];window.pageErrors=[]
    const raf=requestAnimationFrame.bind(window);window.requestAnimationFrame=fn=>raf(t=>{
      if(document.querySelector('.game.in-motion')&&window.shotFrames.at(-1)!==t)window.shotFrames.push(t)
      fn(t)
    })
  })
  const p=await context.newPage();p.on('pageerror',e=>failures.push(e.message));p.setDefaultTimeout(22000)
  const start=performance.now();await p.goto(root);await p.locator('[data-cue-command=enter-snooker]').waitFor();report.titleReadyMs??=near(performance.now()-start)
  report.build??=await p.locator('meta[name="rookie-build"]').getAttribute('content')
  report.graphics??=await p.evaluate(async()=>{const c=document.querySelector('canvas'),gl=c.getContext('webgl2'),info=gl?.getExtension('WEBGL_debug_renderer_info');
    const adapter=gl?null:await navigator.gpu?.requestAdapter();return {backend:gl?'WebGL2':'WebGPU',adapter:gl&&info?gl.getParameter(info.UNMASKED_RENDERER_WEBGL):adapter?.info?.description||adapter?.info?.architecture||'unreported',width:c.width,height:c.height,dpr:devicePixelRatio}})
  return {p,context}
}
async function exercise(mode){
  const {p,context}=await open(mode==='reduced'?'reduce':'no-preference')
  try {
    await trainingTable(p)
    if(mode==='reduced'){
      await waitReady(p);assert.equal(await p.locator('.venue-intro').count(),0);assert.equal(await mark(p,'intro-start'),null)
      check('Reduced motion enters without camera reveal',{entryAtMs:await mark(p,'entry'),introStarts:0});return
    }
    await p.locator('.venue-intro').waitFor();assert.equal(await p.locator('.strike').isDisabled(),true)
    if(mode==='skip'){
      await p.getByRole('button',{name:/Skip/i}).click();await waitReady(p)
      const duration=near(await mark(p,'intro-end')-await mark(p,'intro-start'));assert.ok(duration>=0 && duration<report.normalIntroMs)
      check('Skip cancels the live venue reveal',{introMs:duration,normalIntroMs:report.normalIntroMs});return
    }
    const entranceSamples=[]
    for(const [file,after] of [['intro-reveal',230],['intro-cue-detail',970],['intro-broadcast',1680]]){
      await p.waitForFunction(ms=>performance.now()-performance.getEntriesByName('rookie:intro-start').at(-1).startTime>ms,after)
      const at=await p.evaluate(()=>performance.now()-performance.getEntriesByName('rookie:intro-start').at(-1).startTime)
      await snap(p,file);entranceSamples.push({file:file+'.jpg',elapsedMs:near(at)})
    }
    await waitReady(p)
    const begin=await mark(p,'intro-start'), end=await mark(p,'intro-end');assert.ok(begin!==null&&end!==null&&end>begin)
    report.normalIntroMs=near(end-begin);check('Normal venue reveal gates controls',{entryAtMs:await mark(p,'entry'),introMs:report.normalIntroMs,entranceSamples})
    await p.getByRole('button',{name:'Score and table controls'}).click()
    await p.locator('.strike').click();await p.locator('.game.in-motion').waitFor()
    const hud=await p.evaluate(()=>{
      const score=document.querySelector('.scoreline'),label=document.querySelector('.scorebug'),style=getComputedStyle(score)
      return {sport:label.innerText.trim(),score:score.innerText.trim(),visible:score.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}),opacity:style.opacity}
    });assert.equal(hud.visible,true);assert.match(hud.score,/Shots\s*00/i);assert.match(hud.score,/Pots\s*00/i)
    await snap(p,'mid-stroke');await p.waitForFunction(()=>Number(document.querySelector('.pot-count')?.textContent)===1)
    const times={};for(const label of ['stroke-input','impact','first-motion','sound-scheduled']){times[label]=await mark(p,label);assert.ok(times[label]!==null,`Missing ${label}`)}
    assert.ok(times.impact>=times['stroke-input']);assert.ok(times['first-motion']>=times.impact)
    const audio=await p.evaluate(()=>performance.getEntriesByName('rookie:sound-scheduled').at(-1).detail)
    const intervals=await p.evaluate(()=>shotFrames.slice(1).map((t,i)=>t-shotFrames[i]).filter(v=>v>0).sort((a,b)=>a-b));assert.ok(intervals.length>2)
    const pcent=q=>near(intervals[Math.max(0,Math.ceil(intervals.length*q)-1)])
    check('Guided shot HUD, authored timing and loop cadence',{hudDuringMotion:hud,scoreAfter:await p.locator('.scoreline').innerText(),inputToImpactMs:near(times.impact-times['stroke-input']),
      firstMotionAfterImpactMs:near(times['first-motion']-times.impact),cueSchedulingAfterImpactMs:near(times['sound-scheduled']-times.impact),requestedAudioLeadMs:near((audio.audioTime-audio.contextTime)*1000),audioBaseLatencyMs:near(audio.baseLatency*1000),
      uniqueMotionFrameIntervals:intervals.length,p50FrameMs:pcent(.5),p95FrameMs:pcent(.95),p99FrameMs:pcent(.99)})
    await p.getByRole('button',{name:/Retry shot/i}).click();await p.locator('.strike').click();await p.waitForFunction(()=>Number(document.querySelector('.pot-count')?.textContent)===1)
    const strike=await mark(p,'stroke-input'),impact=await mark(p,'impact'),motion=await mark(p,'first-motion'),sound=await mark(p,'sound-scheduled');assert.ok(strike>times.impact&&impact>=strike&&sound!==null)
    check('Warm retry timing',{inputToImpactMs:near(impact-strike),firstMotionAfterImpactMs:near(motion-impact),cueSchedulingAfterImpactMs:near(sound-impact)})
  } finally {await context.close()}
}
try {await mkdir(evidence,{recursive:true});await exercise('normal');await exercise('skip');await exercise('reduced');assert.deepEqual(failures,[]);report.passed=true}
catch(e){report.error=String(e);report.passed=false;throw e}
finally{await browser.close();await writeFile(evidence+'presentation.json',JSON.stringify(report,null,2)+'\n')}
