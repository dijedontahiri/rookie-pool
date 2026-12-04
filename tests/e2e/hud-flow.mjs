import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

import { initialMatch, settleMatch } from '../../packages/rules/index.ts'
import { createLayout, guidedAim, powerToSpeed } from '../../packages/domain/index.ts'
import { loadBilliards } from '../../packages/physics/solve.ts'
import { installArchivedPosition } from './archive-position.mjs'

const root = process.env.ROOKIE_URL ?? 'http://127.0.0.1:4176'
const out = process.env.ROOKIE_FLOW_EVIDENCE
if (!out) throw Error('Set ROOKIE_FLOW_EVIDENCE to a capture directory.')
await mkdir(out,{recursive:true})
const browser = await chromium.launch({channel:'chrome',args:['--enable-unsafe-webgpu']})
const errors = [], report = {browser:browser.version(), viewports:[], media:{}, errors}
const button = (p,name) => p.getByRole('button',{name,exact:true})
const image = (p,name) => p.screenshot({path:join(out,name+'.jpg'),quality:89})
const ready = p => p.waitForFunction(()=>document.querySelector('.strike:enabled') && !document.querySelector('.boot-screen,.venue-intro,.recovery'))
const open = async (ctx) => {
  const p = await ctx.newPage()
  p.on('pageerror',err=>errors.push(err.message))
  return p
}
async function loadFilm() {
  const recordDir = process.env.ROOKIE_FLOW_RECORDING
  if (recordDir) await mkdir(recordDir,{recursive:true})
  const context = await browser.newContext({viewport:{width:1440,height:900},deviceScaleFactor:1,serviceWorkers:'block',
    ...(recordDir ? {recordVideo:{dir:recordDir,size:{width:1440,height:900}}} : {})})
  const p = await open(context)
  let proceed
  const held = new Promise(resolve=>proceed=resolve)
  await p.route(/\/assets\/[^/]+\.js(?:\?|$)/,async route=>{await held;await route.continue()})
  await p.goto(root,{waitUntil:'commit'})
  await p.locator('.first-arrival').waitFor()
  await p.locator('.first-arrival').evaluate(async el=>{await document.fonts.ready; const bg=new Image();bg.src='/club-keyart.webp';await bg.decode();if(!el.isConnected)throw Error('Missing shell')})
  await image(p,'01-opening')
  await p.waitForTimeout(400)
  proceed()
  const room=p.locator('canvas[data-stage="home"]')
  await room.waitFor()
  report.home=await room.evaluate(el=>({backend:el.dataset.graphics,width:el.width,height:el.height,venue:el.dataset.venue}))
  assert.ok(report.home.width>=1000)
  assert.equal(await p.locator('.title-screen video').count(),0)
  const paint = await p.evaluate(()=>performance.getEntriesByType('paint').map(e=>({name:e.name,ms:Math.round(e.startTime)})))
  report.coldPaintWithScriptHeld = paint
  report.release=await p.locator('meta[name=rookie-build]').getAttribute('content')
  await image(p,'02-home')
  await button(p,'Play snooker').click()
  await p.locator('.entrance-slate').waitFor()
  await p.waitForTimeout(850)
  await image(p,'03-arena-entry')
  await p.locator('.venue-intro').getByRole('button').click()
  await ready(p)
  await p.keyboard.press('ArrowLeft')
  const board = p.getByRole('region',{name:'Match scoreboard'})
  assert((await board.boundingBox()).height<=46)
  assert.match(await board.innerText(),/Red/)
  assert.doesNotMatch(await board.innerText(),/147 remaining/)
  await p.keyboard.press('h')
  assert.match(await board.innerText(),/Frames/i)
  assert.match(await board.innerText(),/Break\s*0/i)
  assert.match(await board.innerText(),/147 remaining/)
  assert.match(await board.innerText(),/15 reds/)
  await p.keyboard.press('h')
  await image(p,'04-snooker')
  await p.keyboard.press('ArrowUp')
  await p.locator('.shot-adjustment').waitFor()
  const displayed = Number(await p.locator('.shot-adjustment strong').innerText().then(text=>text.replace('%','')))
  assert.equal(displayed, Number(await p.locator('#power').inputValue()))
  await p.locator('.shot-adjustment').waitFor({state:'detached'})
  await p.keyboard.press('Space')
  await p.locator('main.in-motion').waitFor()
  await p.locator('.game.in-motion').waitFor({state:'detached'})
  const recording = p.video()
  await context.close()
  if (recording) console.log('Cold start recording',await recording.path())
}
async function sameScreenMatch(p,sport,format) {
  if (await p.locator('.title-screen').isVisible()) await button(p,'Multiplayer').click()
  else {await p.keyboard.press('Escape');await button(p,'Multiplayer').click()}
  await button(p,'Pass and play').click()
  await p.locator('.discipline-select').filter({has:p.getByRole('heading',{name:sport,exact:true})}).getByRole('button',{name:format}).click()
  await ready(p)
}
async function matchFlow() {
  const ctx = await browser.newContext({viewport:{width:1440,height:900},deviceScaleFactor:1,reducedMotion:'reduce'})
  const p = await open(ctx)
  await p.goto(root+'?backend=webgl2')
  await button(p,'Settings').click()
  await button(p,'High contrast interface').click()
  assert.equal(await button(p,'High contrast interface').getAttribute('aria-pressed'),'true')
  await button(p,'Menu motion').click()
  await button(p,'Larger match score').click()
  await button(p,'Close dialog').click()
  await p.reload()
  await button(p,'Settings').click()
  assert.equal(await button(p,'Menu motion').getAttribute('aria-pressed'),'false')
  assert.equal(await button(p,'High contrast interface').getAttribute('aria-pressed'),'true')
  assert.equal(await button(p,'Larger match score').getAttribute('aria-pressed'),'true')
  await button(p,'Larger match score').click()
  await button(p,'High contrast interface').focus()
  await p.getByRole('complementary',{name:'Setting preview'}).getByRole('heading',{name:'High contrast interface'}).waitFor()
  await image(p,'05-preferences')
  await button(p,'High contrast interface').click()
  await button(p,'Close dialog').click()
  await sameScreenMatch(p,'Snooker',/Four players/)
  const board = p.locator('.score-ribbon')
  assert.match(await board.locator('.rotation-line').innerText(),/Next team visit/)
  const snapshots=[[1920,1080],[2100,900],[844,390],[390,844],[1440,900]]
  async function inspectScore(w,h,size){
    await p.setViewportSize({width:w,height:h})
    await p.waitForTimeout(300)
    const box = await board.boundingBox(),controls=await p.locator('.hud-instrument').boundingBox()
    assert(box.x>=0 && box.y>=0 && box.x+box.width<=w+.5 && box.y+box.height<=h+.5)
    const separate=(a,b)=>a.x+a.width<=b.x||a.y+a.height<=b.y||b.x+b.width<=a.x||b.y+b.height<=a.y
    assert(separate(box,controls),'Score and stroke controls overlap at '+w+'×'+h+' '+JSON.stringify({box,controls}))
    if (w===844) assert(box.height<=50 && box.width<w*.55)
    if (w===390) {
      const dock=await p.locator('.venue-bug').boundingBox()
      assert(dock.y>=0&&dock.y+dock.height<=h&&separate(box,dock)&&separate(controls,dock),'Menu buttons cover the portrait score or shot controls')
      for(const name of ['Pause menu','Score and table controls']) {
        const clickable=await button(p,name).evaluate(el=>{
          const r=el.getBoundingClientRect()
          return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
        })
        assert(clickable,name+' is covered on the portrait table')
      }
    }
    const overflow=await board.evaluate(el=>Array.from(el.querySelectorAll('.tv-foot,.tv-strap,.tv-score,.rotation-line')).some(row=>row.scrollWidth>row.clientWidth+2))
    assert.equal(overflow,false,'score graphic overflows at '+w+'×'+h)
    const scoreFont=await board.locator('.hud-side>b').first().evaluate(el=>parseFloat(getComputedStyle(el).fontSize))
    report.viewports.push({width:w,height:h,size,scoreFont,ribbon:box,controls})
    if(size==='standard' || w===1440) await image(p,'snooker-'+w+'x'+h+(size==='large'?'-large':''))
  }
  for(const [w,h] of snapshots) await inspectScore(w,h,'standard')
  await p.keyboard.press('Escape')
  await button(p,'Settings').click()
  await button(p,'Larger match score').click()
  await button(p,'Close dialog').click()
  await ready(p)
  for(const [w,h] of snapshots) {
    await inspectScore(w,h,'large')
    assert(report.viewports.at(-1).scoreFont>report.viewports.find(row=>row.width===w&&row.size==='standard').scoreFont)
  }
  await p.locator('#power').focus()
  await p.keyboard.press('Home')
  await button(p,'Shoot').click()
  await p.locator('main.in-motion').waitFor()
  assert.equal(await p.locator('.hud-instrument').count(),0)
  await image(p,'06-rolling')
  await p.locator('.referee-card').waitFor()
  assert.match(await p.locator('.referee-card').innerText(),/to choose/)
  await image(p,'07-ruling')
  const ruling = await board.locator('.hud-side>b').allTextContents()
  assert.deepEqual(ruling.map(Number).sort(),[0,4])
  await button(p,'Play as left').click()
  await ready(p)
  const beforeReplay=await board.innerText()
  await p.keyboard.press('p')
  await p.locator('.replay-bar').waitFor()
  await p.locator('.replay-bar').getByRole('button',{name:'Pause',exact:true}).click()
  await button(p,'Replay speed').click()
  await p.getByRole('slider',{name:'Replay timeline'}).fill('.4')
  await p.locator('.replay-bar').getByRole('button',{name:/Replay camera/}).click()
  const bed=await p.locator('.world').boundingBox(),transport=await p.locator('.replay-bar').boundingBox()
  assert(bed.y+bed.height<=transport.y,'Replay transport overlaps the table viewport')
  await image(p,'08-replay')
  await button(p,'Exit replay').click()
  assert.equal(await board.innerText(),beforeReplay)
  await sameScreenMatch(p,'American 8-ball',/Four players/)
  assert.match(await board.innerText(),/Open table/i)
  assert.equal(await board.locator('.rack-marble').count(),15)
  assert.match(await board.locator('.rotation-line').innerText(),/Next team stroke/)
  await p.keyboard.press('ArrowLeft')
  await image(p,'09-pool')
  await p.keyboard.press('Escape')
  await p.getByText('Play paused',{exact:true}).waitFor()
  await image(p,'10-pause')
  await button(p,'Settings').click()
  await p.getByRole('tab',{name:'System',exact:true}).click()
  await p.getByRole('button',{name:/Save for offline/i}).click()
  await p.getByRole('button',{name:/Saved for offline/i}).waitFor({timeout:120000})
  await p.waitForFunction(()=>!!navigator.serviceWorker.controller)
  await ctx.setOffline(true)
  await p.reload()
  await button(p,'Play snooker').click()
  await ready(p)
  await p.keyboard.press('h')
  assert.match(await p.locator('.score-ribbon').innerText(),/147 remaining/)
  report.offlineRelease=await p.locator('meta[name=rookie-build]').getAttribute('content')
  assert.equal(report.offlineRelease,report.release)
  await ctx.close()
}
async function finalBlack() {
  const ctx = await browser.newContext({viewport:{width:1440,height:900},reducedMotion:'reduce'})
  const p = await open(ctx)
  await p.goto(root)
  const name = 'Aleksandar 山本-Vale'
  await button(p,'My player').click()
  await p.getByLabel('Display name').fill(name)
  await button(p,'Save player').click()
  await button(p,'Player saved').waitFor()
  await button(p,'Back to clubhouse').click()
  await sameScreenMatch(p,'Snooker',/Two players/)
  await p.keyboard.press('Escape'); await button(p,'Replay room').click()
  const sport='snooker', match=initialMatch(sport)
  Object.assign(match,{isBreak:false,ballOn:21,inHand:null,reds:0,revision:58,score:{A:42,B:40},
    removed:Array.from({length:20},(_,i)=>i+1)})
  const balls=createLayout(sport,'guided').map(b=>({...b,id:b.id ? 21 : 0}))
  const draft={angle:guidedAim(sport),side:.04,top:.15,power:43}
  const wasm=await readFile(new URL('../../packages/physics/rookie-billiards.wasm',import.meta.url))
  const solve=await loadBilliards(Uint8Array.from(wasm).buffer)
  const trace=await solve({sport,balls,shot:{aimRadians:draft.angle,cueSpeedMps:powerToSpeed(draft.power),tipSide:draft.side,tipTop:draft.top}})
  assert.equal(settleMatch(match,trace).winner,'A')
  const id=crypto.randomUUID(), fixture='Final black position'
  await installArchivedPosition(p,{id,name:fixture,sport,createdAt:Date.now(),before:{match,balls,draft,shots:58,pots:19,
    completed:false,camera:'broadcast',result:'',declaration:{},layout:'rack',customName:'',zone:null},
    trace:{...trace,frames:trace.frames.map(f=>({...f,data:Array.from(f.data)}))}})
  await button(p,'Close dialog').click()
  await p.keyboard.press('Escape'); await button(p,'Replay room').click()
  await p.locator('.archives .setting').filter({hasText:fixture}).getByRole('button',{name:'Retry',exact:true}).click()
  await ready(p)
  await button(p,'Score and table controls').click()
  assert.match(await p.locator('.roster-detail').innerText(),new RegExp(name))
  await button(p,'Shoot').click()
  const result=p.getByRole('region',{name:'Frame result'})
  await result.getByRole('heading',{name:name+' wins'}).waitFor()
  assert.match(await result.innerText(),/Final black decides the frame/)
  assert.equal(await p.locator('.score-ribbon').isVisible(),false)
  assert.deepEqual(await result.locator('.result-ledger b').allTextContents(),['49','40'])
  await image(p,'12-final-black')
  await result.getByRole('button',{name:'Replay last shot'}).click()
  const pause=p.locator('.replay-bar').getByRole('button',{name:'Pause',exact:true})
  await pause.click()
  await p.getByRole('slider',{name:'Replay timeline'}).fill('.75')
  await button(p,'Exit replay').click()
  await result.getByRole('heading',{name:name+' wins'}).waitFor()
  await result.getByRole('button',{name:'Play next frame'}).click()
  await ready(p)
  const board=p.locator('.score-ribbon')
  assert.match(await board.locator('.tv-edition').innerText(),/Frame 2/)
  assert.deepEqual(await board.locator('.hud-side>b').allTextContents(),['0','0'])
  assert.deepEqual(await board.locator('.match-tally>b').allTextContents(),['1','0'])
  assert.match(await board.locator('.series-score>b').innerText(),/1\s*–\s*0/)
  await image(p,'13-next-frame')
  report.lastBlack={fixture:'Archived final-black position, final shot played through the normal controls',framePoints:[49,40],nextFrame:2,framesWon:[1,0]}
  await ctx.close()
}
async function fallback() {
  const ctx=await browser.newContext({viewport:{width:950,height:700},serviceWorkers:'block'})
  const p=await open(ctx)
  await p.route('**/films/*.mp4',route=>route.abort('failed'))
  await p.goto(root)
  await p.locator('canvas[data-stage="home"]').waitFor()
  await image(p,'11-live-title')
  await button(p,'Play 8-ball').click()
  await p.locator('.venue-intro').getByRole('button').click()
  await ready(p)
  report.failedFilmReachedRack=true
  await ctx.close()
  const blocked=await browser.newContext({viewport:{width:950,height:700},serviceWorkers:'block'})
  await blocked.addInitScript(()=>{
    const play=HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play=function(){
      if(this instanceof HTMLVideoElement){
        window.blockedDecorativeVideo=true
        return Promise.reject(new DOMException('User activation required','NotAllowedError'))
      }
      return play.call(this)
    }
  })
  const q=await open(blocked)
  await q.goto(root)
  await q.locator('canvas[data-stage="home"]').waitFor()
  assert.equal(await q.evaluate(()=>!!window.blockedDecorativeVideo),false)
  await button(q,'Play snooker').click()
  await q.locator('.venue-intro').getByRole('button').click()
  await ready(q)
  report.refusedAutoplayReachedFrame=true
  await blocked.close()
}
async function portraitTouch() {
  const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce'})
  const p=await open(ctx)
  await p.goto(root)
  await button(p,'Play snooker').tap()
  await ready(p)
  const details=button(p,'Score and table controls')
  if(await details.getAttribute('aria-pressed')==='false') await details.tap()
  for(const label of ['Score and table controls','Pause menu','Camera: Player','Shoot']) {
    const target=button(p,label), bounds=await target.boundingBox()
    assert(bounds && bounds.width>=44 && bounds.height>=44,label+' is too small for touch')
    await target.tap({trial:true})
  }
  await image(p,'14-portrait-controls')
  await button(p,'Pause menu').tap()
  await button(p,'Settings').tap()
  await button(p,'Larger match score').waitFor()
  report.portraitTouch={width:390,height:844,minimumCheckedHitArea:44,enteredSettingsByTap:true}
  await ctx.close()
}
try {
  await loadFilm()
  await matchFlow()
  await finalBlack()
  await fallback()
  await portraitTouch()
  assert.deepEqual(errors,[])
  await writeFile(join(out,'flow.json'),JSON.stringify(report,null,2)+'\n')
  console.log(JSON.stringify(report))
} finally { await browser.close() }
