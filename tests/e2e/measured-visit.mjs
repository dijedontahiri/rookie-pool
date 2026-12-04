import {enterRookie,trainingTable} from './entry.mjs'
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { powerToSpeed } from '../../packages/domain/index.ts'
import { loadBilliards } from '../../packages/physics/solve.ts'

const origin=process.env.ROOKIE_URL??'http://127.0.0.1:4176'
const solve=await loadBilliards(Uint8Array.from(await readFile(new URL('../../packages/physics/rookie-billiards.wasm',import.meta.url))).buffer)
const rows=[],browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-webgpu']})
try{
  for(const backend of ['webgpu','webgl2']){
    const url=new URL(origin);url.searchParams.set('backend',backend)
    const page=await browser.newPage({reducedMotion:'reduce',viewport:{width:1440,height:900}})
    const errors=[];page.on('pageerror',e=>errors.push(e.message))
    await page.addInitScript(()=>{
      window.strokes=[]
      const post=Worker.prototype.postMessage
      Worker.prototype.postMessage=function(message,...args){
        if(message?.shot&&message.balls)window.strokes.push(structuredClone(message))
        return post.call(this,message,...args)
      }
    })
    const key=k=>page.keyboard.press(k),down=k=>page.keyboard.down(k),up=k=>page.keyboard.up(k)
    const canvas=page.locator('canvas'),meter=page.locator('.draw-meter'),shoot=page.getByRole('button',{name:'Shoot',exact:true})
    const count=()=>page.evaluate(()=>window.strokes.length)
    const focus=()=>canvas.focus()
    const ready=()=>page.waitForFunction(()=>document.querySelector('.strike:enabled')&&!document.querySelector('.title-screen,.boot-screen,.venue-intro,dialog[open]'))
    await page.goto(url.href)
    await enterRookie(page);await page.locator('[data-cue-command=play]').waitFor();await trainingTable(page,'pool','opening',true);await ready()
    assert.equal(await canvas.getAttribute('data-graphics'),backend==='webgpu'?'WebGPU':'WebGL 2')
    const frame=async()=>(await canvas.screenshot({animations:'disabled'})).toString('base64')
    const changed=(a,b)=>page.evaluate(async([a,b])=>{
      const read=async encoded=>{
        const img=new Image();img.src='data:image/png;base64,'+encoded;await img.decode()
        const c=document.createElement('canvas');c.width=img.width;c.height=img.height
        const ctx=c.getContext('2d');ctx.drawImage(img,0,0)
        return ctx.getImageData(0,0,c.width,c.height).data
      }
      const [x,y]=await Promise.all([read(a),read(b)])
      let count=0
      for(let i=0;i<x.length;i+=4)if([0,1,2].some(j=>Math.abs(x[i+j]-y[i+j])>12))count++
      return count/(x.length/4)
    },[a,b])
    // The production default is now at the cue. Exercise the hold-to-address change from broadcast.
    for(let i=0;i<4&&await canvas.getAttribute('data-camera')!=='broadcast';i++){
      await focus();await key('c');await page.waitForFunction(()=>!document.querySelector('.world canvas[data-travelling]'))
    }
    assert.equal(await canvas.getAttribute('data-camera'),'broadcast')
    const before=await frame()
    await down('z');await page.waitForTimeout(280)
    const addressDelta=await changed(before,await frame());assert.ok(addressDelta>.35)
    await up('z');await page.waitForTimeout(280)
    const returnDelta=await changed(before,await frame());assert.ok(returnDelta<.002,'return changed '+returnDelta+' of the picture above a 12-level RGB threshold')
    await down('Space')
    await page.waitForFunction(()=>document.querySelector('.draw-meter:not([hidden])')?.getAttribute('aria-valuenow')==='100')
    assert.equal(await count(),0)
    await key('Escape');await up('Space');await page.locator('dialog[open]').waitFor()
    await key('Escape');await ready();await focus()
    await down('Space');await meter.waitFor();await key('Tab');await up('Space')
    assert.equal(await meter.isVisible(),false);assert.equal(await count(),0)
    await focus();await down('z');await page.waitForTimeout(220)
    // This band shows the club wall at cue height. No ball, cue or table control crosses it.
    const wall=async()=>(await page.screenshot({clip:{x:250,y:24,width:550,height:115}})).toString('base64')
    const sightAtAddress=await wall()
    await key('Space')
    await page.waitForFunction(()=>performance.getEntriesByName('rookie:first-motion').length>0)
    const heldSightDelta=await changed(sightAtAddress,await wall())
    assert.ok(heldSightDelta<.01,'sight moved off the stroke before Z was released: '+heldSightDelta)
    await up('z')
    await page.waitForFunction(()=>document.querySelector('.pot-count')?.textContent==='01')
    const first=await page.evaluate(()=>window.strokes[0]);assert.equal(first.balls.length,8)
    assert.ok(Math.abs(first.shot.cueSpeedMps-powerToSpeed(42))<1e-10)
    const trace=await solve({sport:'pool',balls:first.balls,shot:first.shot})
    await key('h')
    const box=await shoot.boundingBox();assert.ok(box)
    const centre=[box.x+box.width/2,box.y+box.height/2]
    await page.mouse.move(...centre);await page.mouse.down();await meter.waitFor()
    await page.mouse.move(box.x-35,box.y-20);await page.mouse.up()
    assert.equal(await count(),1);assert.equal(await meter.isVisible(),false)
    await page.mouse.move(...centre);await page.mouse.down()
    await page.waitForFunction(()=>Number(document.querySelector('.draw-meter:not([hidden])')?.getAttribute('aria-valuenow'))>=48)
    assert.equal(await count(),1);await page.mouse.up()
    await page.waitForFunction(()=>window.strokes.length===2)
    const second=await page.evaluate(()=>window.strokes[1])
    const coords=balls=>balls.map(({id,x,y,pocketed})=>[id,x,y,pocketed])
    assert.deepEqual(coords(second.balls),coords(trace.settled),'next shot must use the actual leave')
    assert.ok(second.shot.cueSpeedMps>=powerToSpeed(48)&&second.shot.cueSpeedMps<=powerToSpeed(70))
    await page.waitForFunction(()=>document.querySelector('.shot-count')?.textContent==='02')
    await page.getByRole('button',{name:'Retry shot',exact:true}).click()
    assert.equal(await page.locator('.shot-count').textContent(),'01')
    assert.equal(await count(),2);assert.deepEqual(errors,[])
    rows.push({backend:await canvas.getAttribute('data-graphics'),release:await page.locator('meta[name=rookie-build]').getAttribute('content').catch(()=>null),
      addressChangedPixelFraction:addressDelta,returnChangedPixelFraction:returnDelta,wallChangedDuringStroke:heldSightDelta,
      saturatedDrawBeforeRelease:100,cancelled:['Escape','Tab','pointer released outside'],acceptedCommands:2,
      firstPot:trace.events.find(e=>e.type==='pocket')?.pocket,firstHash:trace.resultHash,remaining:second.balls.filter(b=>b.id&&!b.pocketed).length,
      pointerPower:Math.round(100*((second.shot.cueSpeedMps-.15)/6.35)**(1/1.45)),errors})
    await page.close()
  }
  if(process.env.ROOKIE_VISIT_REPORT)await writeFile(process.env.ROOKIE_VISIT_REPORT,JSON.stringify(rows,null,2)+'\n')
  console.log(JSON.stringify(rows))
}finally{await browser.close()}
