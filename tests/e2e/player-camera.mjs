import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {chromium,webkit} from 'playwright-core'
import {trainingTable} from './entry.mjs'
import {makeSetup} from '../../packages/practice/drills.ts'

const root=process.env.ROOKIE_URL??'http://127.0.0.1:4176'
const out=process.env.ROOKIE_CAMERA_EVIDENCE
if(!out)throw Error('Set ROOKIE_CAMERA_EVIDENCE to the capture folder.')
await mkdir(out,{recursive:true})
const wk=process.env.ROOKIE_WEBKIT
const browser=wk?await webkit.launch({executablePath:wk}):await chromium.launch({channel:'chrome',args:['--enable-unsafe-webgpu']})
const errors=[],report={browser:browser.version(),errors,shots:[],viewports:[]}
const shot=(p,name)=>p.screenshot({path:join(out,name+'.jpg'),quality:91})
const phase=async(p,name)=>{
  try{await p.waitForFunction(name=>document.querySelector('canvas[data-camera="'+name+'"]:not([data-travelling])'),name,{timeout:18000})}
  catch(error){throw Error('Expected '+name+'; '+await p.evaluate(()=>JSON.stringify({
    canvases:Array.from(document.querySelectorAll('canvas')).map(el=>({...el.dataset})),
    dialogs:Array.from(document.querySelectorAll('dialog[open]')).map(el=>el.ariaLabel),focus:document.activeElement?.outerHTML.slice(0,155)
  })),{cause:error})}
}
const ready=p=>p.waitForFunction(()=>document.querySelector('button.strike:enabled')&&!document.querySelector('.venue-intro,.boot-screen,.title-screen,.recovery'))
const seeTarget=async p=>{await p.keyboard.press('e');await phase(p,'selection');assert.equal(await p.locator('dialog:modal').getAttribute('data-purpose'),'aim')}
async function entry(options={}){
  const ctx=await browser.newContext({viewport:{width:1440,height:900},deviceScaleFactor:1,...options})
  const p=await ctx.newPage()
  p.on('pageerror',e=>errors.push(e.message))
  await p.addInitScript(()=>{
    window.inputLog=[];window.lensLog=[];window.frameCallbacks=0
    const request=window.requestAnimationFrame.bind(window)
    window.requestAnimationFrame=callback=>request(t=>{window.frameCallbacks++;callback(t)})
    const send=Worker.prototype.postMessage
    Worker.prototype.postMessage=function(msg,...args){
      if(msg.shot&&msg.balls)window.inputLog.push(msg.shot)
      return send.call(this,msg,...args)
    }
    const observer=new MutationObserver(()=>{
      const el=document.querySelector('canvas[data-camera]')
      if(!el)return
      const phase=el.dataset.camera,id=el.dataset.subject
      const prev=window.lensLog.at(-1)
      if(!prev||prev.phase!==phase||prev.id!==id)window.lensLog.push({phase,id,t:Math.round(performance.now())})
    })
    observer.observe(document,{subtree:true,attributes:true,attributeFilter:['data-camera','data-subject']})
  })
  await p.goto(root)
  return {ctx,p}
}
try{
  {
    const {ctx,p}=await entry()
    await p.getByRole('button',{name:'Play snooker',exact:true}).click()
    await ready(p);await phase(p,'stance')
    const board=p.getByRole('region',{name:'Match scoreboard'})
    const strip=await board.boundingBox()
    assert.ok(strip.height<=46)
    assert.match(await board.innerText(),/Red/)
    assert.doesNotMatch(await board.innerText(),/147 remaining/)
    report.release=await p.locator('meta[name=rookie-build]').getAttribute('content')
    report.board={size:strip,text:await board.innerText(),backend:await p.locator('canvas').getAttribute('data-graphics')}
    await shot(p,'01-player-at-baulk')
    await p.keyboard.press('h')
    assert.match(await board.innerText(),/147 remaining/)
    await p.keyboard.press('h')
    await seeTarget(p)
    const ids=await p.locator('.table-target').evaluateAll(els=>els.map(e=>e.dataset.target))
    assert.equal(ids.length,15)
    assert.ok(ids.every(id=>/^ball-([1-9]|1[0-5])$/.test(id)))
    assert.equal(await p.locator('.target-confirm').evaluate(e=>e===document.activeElement),true)
    const previous=await p.locator('.target-confirm').innerText()
    await p.keyboard.press('ArrowRight')
    if((await p.locator('.target-confirm').innerText())===previous)await p.keyboard.press('ArrowLeft')
    const selected=await p.locator('.target-confirm').innerText()
    assert.notEqual(selected,previous)
    await shot(p,'02-overhead-target')
    await p.keyboard.press('Enter')
    await phase(p,'stance')
    assert.equal(await p.locator('dialog[open]').count(),0)
    assert.equal(await p.locator('canvas').evaluate(e=>e===document.activeElement),true)
    await shot(p,'03-selected-red')
    await seeTarget(p)
    assert.equal(await p.locator('.target-confirm').innerText(),selected)
    await p.keyboard.press('Escape');await phase(p,'stance')
    assert.equal(await p.evaluate(()=>window.inputLog.length),0)
    await p.waitForTimeout(250)
    const idleBefore=await p.evaluate(()=>window.frameCallbacks)
    await p.waitForTimeout(1300)
    const idleAfter=await p.evaluate(()=>window.frameCallbacks)
    assert.equal(idleBefore,idleAfter)
    report.playerIdle={milliseconds:1300,before:idleBefore,after:idleAfter}
    await p.keyboard.press('c');await phase(p,'broadcast')
    await seeTarget(p);await p.keyboard.press('Escape');await phase(p,'broadcast')
    await p.keyboard.press('c');await phase(p,'overhead')
    await seeTarget(p);await p.locator('[data-target=ball-1]').click();await phase(p,'overhead')
    await p.keyboard.press('c');await phase(p,'cue')
    await p.keyboard.press('c');await phase(p,'stance')
    for(const [width,height] of [[844,390],[390,844]]){
      await p.setViewportSize({width,height});await p.mouse.move(100,100)
      const bounds=await board.boundingBox();assert(bounds.x>=0&&bounds.x+bounds.width<=width+.5)
      const target=p.locator('.choose-line')
      assert(await target.evaluate(e=>{const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}))
      await seeTarget(p);await p.keyboard.press('Enter');await phase(p,'stance')
      report.viewports.push({width,height,strip:bounds})
      await shot(p,'match-'+width+'x'+height)
    }
    await ctx.close()
  }
  for(const reduced of [false,true]){
    const {ctx,p}=await entry({reducedMotion:reduced?'reduce':'no-preference'})
    await trainingTable(p,'pool','stop')
    await ready(p);await phase(p,'stance')
    await seeTarget(p)
    await p.locator('[data-target=ball-1]').click()
    await phase(p,'stance')
    await p.getByRole('slider',{name:'Shot power',exact:true}).fill('48')
    await p.locator('canvas').focus()
    await p.keyboard.press('Space')
    await p.locator('main.in-motion').waitFor()
    if(!reduced){
      await p.waitForFunction(()=>window.lensLog.some(e=>e.phase==='follow'&&e.id==='1'),undefined,{polling:20})
      const firstShot=!wk&&await p.locator('canvas[data-camera=follow][data-subject="1"]').count()?shot(p,'04-object-ball-tracking'):null
      await p.waitForFunction(()=>window.lensLog.some(e=>e.phase==='pocket'&&e.id==='1'),undefined,{polling:20})
      await firstShot
      if(!wk&&await p.locator('canvas[data-camera=pocket][data-subject="1"]').count())await shot(p,'05-pocket-follow')
    }else await phase(p,'broadcast')
    await p.waitForFunction(()=>document.querySelector('.pot-count')?.textContent==='01')
    await phase(p,'stance')
    const state=await p.evaluate(()=>({lens:window.lensLog,inputs:window.inputLog}))
    assert.equal(state.inputs.length,1)
    const [white,one]=makeSetup('pool','stop').balls
    assert(Math.abs(state.inputs[0].aimRadians-Math.atan2(white.x-one.x,one.y-white.y))<1e-7)
    if(reduced)assert(!state.lens.some(e=>e.phase==='follow'))
    else assert(state.lens.some(e=>e.phase==='impact'&&e.id==='0')&&state.lens.some(e=>e.phase==='follow'&&e.id==='1'))
    await p.keyboard.press('p')
    await p.getByRole('button',{name:'Exit replay'}).waitFor()
    await p.getByRole('button',{name:'Exit replay'}).click()
    assert.equal(await p.locator('.pot-count').textContent(),'01')
    report.shots.push({reducedMotion:reduced,pots:1,...state})
    await ctx.close()
  }
  assert.deepEqual(errors,[])
  await writeFile(join(out,'session.json'),JSON.stringify(report,null,2)+'\n')
  console.log('Player camera, keyboard and pointer selection, compact score, reduced motion, real pot and replay passed',report.release)
}finally{await browser.close()}
