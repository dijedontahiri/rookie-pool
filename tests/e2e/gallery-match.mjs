import {trainingTable} from './entry.mjs'
import assert from 'node:assert/strict'
import { mkdir,writeFile } from 'node:fs/promises'
import { cpus,release } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

const out=process.env.ROOKIE_ROOM_EVIDENCE
if(!out)throw Error('Set ROOKIE_ROOM_EVIDENCE to a capture directory.')
await mkdir(out,{recursive:true})
const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-webgpu']})
const report={device:cpus()[0].model,os:release(),browser:browser.version(),viewport:[1440,900],runs:[]}
const base=process.env.ROOKIE_URL??'http://127.0.0.1:4176/'
async function imageDiff(page,before,after){
  return page.evaluate(async([a,b])=>{
    const pixels=async(data)=>{
      const image=new Image();image.src='data:image/png;base64,'+data;await image.decode()
      const c=new OffscreenCanvas(image.width,image.height),ctx=c.getContext('2d');ctx.drawImage(image,0,0)
      return ctx.getImageData(0,0,c.width,c.height).data
    }
    const [left,right]=await Promise.all([pixels(a),pixels(b)])
    let changed=0,max=0
    for(let i=0;i<left.length;i+=4){
      const d=Math.max(...[0,1,2].map(c=>Math.abs(left[i+c]-right[i+c])));if(d>5)changed++;max=Math.max(d,max)
    }
    return {changed,max}
  },[before,after].map(b=>b.toString('base64')))
}
try{
  for(const backend of (process.env.ROOKIE_GAME_BACKENDS??'webgpu,webgl2').split(',')){
    const reduced=process.env.ROOKIE_FULL_MOTION!=='1'&&backend==='webgl2',ctx=await browser.newContext({viewport:{width:1440,height:900},deviceScaleFactor:1,reducedMotion:reduced?'reduce':'no-preference'})
    const page=await ctx.newPage(),errors=[],external=new Set()
    page.on('pageerror',e=>errors.push(e.message))
    page.on('request',req=>{if(req.url().startsWith('http')&&new URL(req.url()).origin!==new URL(base).origin)external.add(req.url())})
    page.setDefaultTimeout(30000)
    await page.addInitScript(()=>{
      window.galleryTest={frames:0,workers:0,voices:[],activeFrames:[]}
      const before=requestAnimationFrame.bind(window)
      window.requestAnimationFrame=fn=>before(t=>{
        galleryTest.frames++
        if(document.querySelector('main.in-motion')&&galleryTest.activeFrames.at(-1)!==t)galleryTest.activeFrames.push(t)
        return fn(t)
      })
      const send=Worker.prototype.postMessage
      Worker.prototype.postMessage=function(...a){galleryTest.workers++;return send.apply(this,a)}
      const edges=new WeakMap(),connect=AudioNode.prototype.connect,start=AudioBufferSourceNode.prototype.start
      AudioNode.prototype.connect=function(dest,...a){edges.set(this,[...(edges.get(this)??[]),dest]);return connect.call(this,dest,...a)}
      AudioBufferSourceNode.prototype.start=function(...args){
        const gain=edges.get(this)?.[0],sends=edges.get(gain)??[],dry=sends.find(n=>n instanceof StereoPannerNode)
        galleryTest.voices.push({pan:dry?.pan.value,delays:sends.filter(n=>n instanceof DelayNode).map(n=>n.delayTime.value)})
        return start.apply(this,args)
      }
    })
    const button=name=>page.getByRole('button',{name,exact:true})
    const ready=()=>page.waitForFunction(()=>document.querySelector('.strike:enabled')&&!document.querySelector('.venue-intro,.boot-screen'))
    const snap=name=>page.screenshot({path:join(out,backend+'-'+name+'.jpg'),quality:89})
    const caseCrop=()=>page.screenshot({clip:{x:747,y:0,width:205,height:65}})
    const idle=()=>page.evaluate(()=>[galleryTest.frames,galleryTest.workers])
    await page.goto(base+'?backend='+backend)
    report.build=await page.locator('meta[name="rookie-build"]').getAttribute('content',{timeout:1000}).catch(()=>'development')
    await trainingTable(page);await ready();await button('Score and table controls').click()
    const actual=await page.evaluate(()=>document.querySelector('canvas').getContext('webgpu')?'webgpu':'webgl2')
    assert.equal(actual,backend)
    await page.waitForTimeout(500);await snap('pool-table');const zero=await caseCrop()
    const still=await idle();await page.waitForTimeout(800);assert.deepEqual(await idle(),still)
    await page.locator('.strike').click();await page.waitForFunction(()=>document.querySelector('.pot-count')?.textContent==='01')
    await page.waitForTimeout(440)
    const settled=await caseCrop(),digits=await imageDiff(page,zero,settled)
    assert.ok(digits.changed>12&&digits.max>10,'The physical scoring reels must change')
    const audio=await page.evaluate(()=>galleryTest.voices.filter(s=>s.delays.length))
    assert.ok(audio.length>=3&&audio.every(s=>s.delays.length===2&&s.delays.every(d=>d>0&&d<.1)))
    assert.ok(new Set(audio.map(v=>Math.round(v.pan*100))).size>1)
    assert.equal(await page.evaluate(()=>performance.getEntriesByName('rookie:replay-angle').length),0)
    const metrics=await page.evaluate(()=>{
      const frames=galleryTest.activeFrames,delta=frames.slice(1).map((v,i)=>v-frames[i]).sort((a,b)=>a-b)
      return {samples:delta.length,p50:delta[Math.floor(delta.length*.5)],p95:delta[Math.floor(delta.length*.95)]}
    })
    await button('Watch replay').click()
    const bar=page.locator('.replay-bar')
    await bar.getByRole('button',{name:'Pause',exact:true}).click()
    const scrub=page.getByLabel('Replay timeline')
    await scrub.fill('0.15');await page.waitForTimeout(100)
    const insert=()=>page.screenshot({clip:{x:160,y:110,width:1100,height:570}})
    const approach=await insert()
    await scrub.fill('0.29');await page.waitForTimeout(100);const near=await insert()
    await snap('corner-replay')
    if(!reduced)assert.ok((await imageDiff(page,approach,near)).changed>30000,'The approach lens must travel with the recorded ball')
    await scrub.fill('0.15');await page.waitForTimeout(100)
    const returnedFrame=await insert(),repeated=await imageDiff(page,approach,returnedFrame)
    if(repeated.changed>=180){
      await writeFile(join(out,backend+'-first-seek.png'),approach)
      await writeFile(join(out,backend+'-repeated-seek.png'),returnedFrame)
    }
    assert.ok(repeated.changed<180,'Seeking twice to one time must restore the picture '+JSON.stringify(repeated))
    await button('Exit replay').click();await button('Retry shot').click();await page.waitForTimeout(500)
    const returned=await imageDiff(page,zero,await caseCrop())
    assert.ok(returned.changed<12,'Undo must restore the original physical counter')
    await page.keyboard.press('c');await page.waitForTimeout(350);await snap('overhead')
    await page.keyboard.press('c');await page.waitForTimeout(350);await snap('cue-eye')
    await page.keyboard.press('c');await page.waitForTimeout(350)
    await button('Pause menu').click();await button('Multiplayer').click();await button('Pass and play').click()
    await page.locator('.discipline-select').filter({has:page.getByRole('heading',{name:'American 8-ball'})}).getByRole('button',{name:/Two players/}).click()
    await ready();await snap('pool-rack');await page.locator('.strike').click()
    await button('Watch replay').waitFor()
    const score=await page.getByRole('region',{name:'Match scoreboard'}).innerText()
    await button('Watch replay').click()
    await page.waitForFunction(()=>performance.getEntriesByName('rookie:replay-angle').some(e=>e.detail.kind==='pack'))
    await bar.getByRole('button',{name:'Pause',exact:true}).click();await scrub.fill('0.090')
    await page.waitForTimeout(160);await snap('break-replay')
    await button('Exit replay').click();assert.equal(await page.getByRole('region',{name:'Match scoreboard'}).innerText(),score)
    await button('Pause menu').click();await button('Practice & drills').click();await button('Snooker').click()
    await page.getByRole('button',{name:/Free rack/}).click();await ready();await page.waitForTimeout(420);await snap('snooker-table')
    await page.keyboard.press('c');await page.waitForTimeout(350);await page.keyboard.press('c');await page.waitForTimeout(350);await snap('snooker-cue')
    await page.keyboard.press('c');await page.waitForTimeout(360)
    await button('Pause menu').click();await button('Multiplayer').click();await button('Pass and play').click()
    await page.locator('.discipline-select').filter({has:page.getByRole('heading',{name:'Snooker',exact:true})}).getByRole('button',{name:/Two players/}).click()
    await ready()
    await page.getByLabel('Shot power',{exact:true}).fill('2');await page.locator('.strike').click()
    const scores=page.locator('.hud-side b[aria-label$="score"]')
    await page.waitForFunction(()=>Array.from(document.querySelectorAll('.hud-side b[aria-label$="score"]')).some(e=>+e.textContent===4))
    await page.waitForTimeout(390);const foulScore=await scores.allTextContents()
    await button('Watch replay').click()
    await bar.getByRole('button',{name:'Pause',exact:true}).click()
    assert.deepEqual(await scores.allTextContents(),['0','0'])
    await button('Exit replay').click();assert.deepEqual(await scores.allTextContents(),foulScore)
    assert.deepEqual(errors,[]);assert.equal(external.size,0)
    report.runs.push({backend:actual,reducedMotion:reduced,changedReelPixels:digits,undoPixels:returned,
      repeatedSeekPixels:repeated,voices:audio,snookerFoulScores:foulScore,openingFrameIntervalsMs:metrics,idle:{durationMs:800,callbacks:0,workerMessages:0},errors,externalRequests:external.size})
    await ctx.close()
  }
  await writeFile(join(out,'gallery-match.json'),JSON.stringify(report,null,2)+'\n')
  console.log(JSON.stringify(report))
}finally{await browser.close()}
