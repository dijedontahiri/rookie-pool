import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createRequire} from 'node:module'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import {chromium} from 'playwright-core'
import {startServer} from '../../apps/server/main.mjs'
import {venues} from '../../packages/domain/club-room.ts'
import {openPrivateSetup,setOnlinePower} from './entry.mjs'

const output=process.env.ROOKIE_RESULT_EVIDENCE
assert(output,'Set the scorecard evidence directory')
const baseline=process.env.ROOKIE_RESULT_BASELINE==='1'
const venue=process.env.ROOKIE_RESULT_VENUE??'arena'
const fallback=process.env.ROOKIE_RESULT_GRAPHICS==='webgl2'
assert(['arena','foundry','club'].includes(venue))
const pg=createRequire(new URL('../../apps/server/package.json',import.meta.url))('pg')
const database=new URL(process.env.ROOKIE_TEST_ADMIN_URL??'postgresql://127.0.0.1/postgres')
assert(['127.0.0.1','localhost','[::1]'].includes(database.hostname))
const name='rookie_scorecard_'+randomUUID().replaceAll('-','')
const admin=new pg.Client({connectionString:database.href})
const report={baseline,venue,sports:{},errors:[]}
let server,browser,created=false
const button=(p,name)=>p.getByRole('button',{name,exact:true})
async function until(check,description){
  const started=Date.now()
  while(Date.now()-started<30000){if(check())return;await wait(50)}
  throw Error('Timed out waiting for '+description)
}
async function player(){
  const ctx=await browser.newContext({viewport:{width:1440,height:900},reducedMotion:'reduce',serviceWorkers:'block'})
  const page=await ctx.newPage()
  const user={ctx,page}
  if(fallback)await page.addInitScript(()=>Object.defineProperty(navigator,'gpu',{value:{requestAdapter:async()=>null},configurable:true}))
  await page.addInitScript(()=>{
    window.arenaScore={}
    for(const Context of [window.CanvasRenderingContext2D,window.OffscreenCanvasRenderingContext2D].filter(Boolean)){
      const draw=Context.prototype.fillText
      Context.prototype.fillText=function(label,x,y,...rest){
        if(this.canvas.width===1280&&this.canvas.height===448){
          if(y===277)window.arenaScore[x===326?'A':'B']=String(label)
          if(y===413)window.arenaScore.unit=label
        }
        return draw.call(this,label,x,y,...rest)
      }
    }
  })
  page.on('pageerror',e=>report.errors.push(e.message))
  page.on('websocket',socket=>socket.on('framereceived',({payload})=>{
    const msg=JSON.parse(payload)
    if(msg.type==='snapshot')user.snap=msg
    if(msg.type==='session.bound')user.seat=msg.seat
  }))
  return user
}
async function readCard(page){
  const card=page.locator('.frame-result')
  await card.waitFor()
  return {
    columns:await card.locator('.ledger-head > :not(:first-child)').allTextContents(),
    sides:await card.locator('[data-winner]').evaluateAll(rows=>rows.map(row=>Array.from(row.children,cell=>cell.textContent))),
    duplicateScoreboard:await page.locator('.score-ribbon').isVisible(),
    caption:await card.locator('.result-caption').innerText()
  }
}
async function run(sport){
  const [host,guest]=await Promise.all([player(),player()])
  const users=[host,guest]
  const origin='http://127.0.0.1:'+server.port
  const sum={A:0,B:0},shots={A:0,B:0},fouls={A:0,B:0}
  const series={rounds:[]}
  report.sports[sport]=series
  try{
    await host.page.goto(origin)
    await openPrivateSetup(host.page)
    report.release=await host.page.locator('meta[name="rookie-build"]').getAttribute('content')
    if(sport==='snooker')await button(host.page,'Snooker').click()
    if(venue!=='arena'){
      const options=host.page.locator('details.room-options:has([aria-label="Venue"])')
      await options.locator('summary').click()
      await button(options,venues[venue].name).click()
    }
    await button(host.page,'First to 2').click()
    await button(host.page,'Create table').click()
    await host.page.locator('summary[aria-label="Show player invitation"]').click()
    const invite=await host.page.locator('.invite-link').inputValue()
    await guest.page.goto(invite)
    await button(guest.page,'Join table').click()
    await Promise.all(users.map(u=>button(u.page,'Ready').click()))
    for(const round of [1,2]){
      await until(()=>users.every(u=>u.seat&&u.snap?.rulesState.frame===round&&u.snap.authoritativePhase==='AIMING'),'ready break '+round)
      const actor=users.find(u=>u.seat===host.snap.rulesState.active)
      const beforeId=host.snap.lastShotId
      const tool=button(actor.page,'Score and table controls')
      if(await tool.getAttribute('aria-pressed')==='false')await tool.click()
      await setOnlinePower(actor.page,1)
      await button(actor.page,'Shoot online').click()
      await until(()=>users.every(u=>u.snap.lastShotId&&u.snap.lastShotId!==beforeId&&['AIMING','DECISION'].includes(u.snap.authoritativePhase)),'both settlements')
      const ruling=host.snap.rulesState
      const side=actor.seat[0]
      shots[side]++
      if(ruling.foul)fouls[side]++
      if(sport==='snooker')assert(ruling.foul&&ruling.penaltyPoints>=4)
      for(const side of ['A','B'])sum[side]+=ruling.score[side]
      await button(guest.page,'Match menu').click()
      await button(guest.page,'Concede '+(sport==='pool'?'rack':'frame')).click()
      await button(guest.page,'Confirm concession').click()
      const card=await readCard(host.page)
      if(!baseline){
        const lens=host.page.locator('.world canvas[data-venue="'+venue+'"][data-stage="result"]:not([data-travelling])')
        await lens.waitFor()
        report.graphics=await lens.getAttribute('data-graphics')
        if(fallback)assert.equal(report.graphics,'WebGL 2')
      }
      assert.deepEqual((await readCard(guest.page)).sides,card.sides)
      const snapshot={round,shooter:actor.seat,shotRuling:ruling.reasons,points:ruling.score,matchPoints:{...sum},shots:{...shots},fouls:{...fouls},card}
      series.rounds.push(snapshot)
      if(!baseline){
        assert.equal(card.duplicateScoreboard,false)
        if(sport==='pool'){
          assert.deepEqual(card.columns,['Shots','Fouls','Racks'])
          assert.deepEqual(card.sides.map(row=>row.slice(1)),['A','B'].map(s=>[String(shots[s]),String(fouls[s]),String(s==='A'?round:0)]))
        }else{
          const points=round===2?sum:ruling.score
          assert.deepEqual(card.columns,[round===2?'Match pts':'Frame pts','High break','Frames'])
          assert.deepEqual(card.sides.map(row=>row.slice(1)),['A','B'].map(s=>[String(points[s]),'0',String(s==='A'?round:0)]))
        }
        if(venue==='arena'){
          const wall=await host.page.evaluate(()=>window.arenaScore)
          assert.deepEqual(wall,{A:String(round),B:'0',unit:sport==='pool'?'RACKS WON':'FRAMES WON'})
          snapshot.arenaDisplay=wall
        }
      }
      if(round===2){
        await host.page.screenshot({path:join(output,sport+'-match.jpg'),quality:88})
        await guest.page.setViewportSize({width:390,height:844})
        if(!baseline){
          const layout=await guest.page.locator('.frame-result').evaluate(card=>{
            const box=card.getBoundingClientRect()
            const menu=document.querySelector('.venue-bug button').getBoundingClientRect()
            const world=document.querySelector('.world canvas').getBoundingClientRect()
            return {fits:box.left>=0&&box.right<=innerWidth&&box.top>=0&&box.bottom<=innerHeight&&card.clientWidth>=card.scrollWidth,
              menuTop:Math.round(menu.top),cardTop:Math.round(box.top),worldBottom:Math.round(world.bottom),height:innerHeight}
          })
          assert.ok(layout.fits&&layout.menuTop<30&&layout.cardTop>300&&layout.worldBottom===layout.height,
            'Portrait scorecard, camera and menu composition '+JSON.stringify(layout))
          series.portrait=layout
          const primary=host.page.locator('.interval-primary')
          await primary.focus()
          await host.page.keyboard.press('ArrowRight')
          assert.equal(await button(host.page,'Replay last shot').evaluate(b=>document.activeElement===b),true)
          await host.page.keyboard.press('ArrowLeft')
          assert.equal(await primary.evaluate(b=>document.activeElement===b),true)
        }
        await guest.page.screenshot({path:join(output,sport+'-portrait.jpg'),quality:88})
        await button(host.page,'Replay last shot').click()
        if(!baseline)await host.page.locator('.world canvas[data-stage="table"]').waitFor()
        await button(host.page,'Back to match').click()
        assert.deepEqual(await readCard(host.page),card)
        guest.snap=null
        await guest.page.reload()
        await button(guest.page,'Resume my seat').click()
        await until(()=>guest.snap?.authoritativePhase==='FINISHED','reconnected result')
        assert.deepEqual((await readCard(guest.page)).sides,card.sides)
      }
      const vote=round===2?'Vote for rematch':'Ready for next '+(sport==='pool'?'rack':'frame')
      await Promise.all(users.map(u=>button(u.page,vote).click()))
    }
    await until(()=>users.every(u=>u.snap.rulesState.frame===3&&u.snap.authoritativePhase==='AIMING'),'unanimous fresh match')
    if(!baseline){
      for(const u of users){
        await u.page.locator('.world canvas[data-stage="table"]').waitFor()
        assert.equal(await u.page.locator('.tv-edition').textContent(),sport==='pool'?'Rack 1':'Frame 1 · Points')
        assert.equal(await u.page.locator('.frame-result').count(),0)
      }
    }
    if(sport==='pool'){
      series.freshRackLabel=await host.page.locator('.match-tally').getAttribute('aria-label')
      if(!baseline)assert.equal(series.freshRackLabel,'Rack 1')
    }
    series.resetWins=host.snap.broadcast.seriesStart
    assert.deepEqual(series.resetWins,{A:2,B:0})
    if(!baseline&&sport==='pool')assert.deepEqual(host.snap.broadcast.stats.shots,{A:0,B:0})
  }finally{await Promise.all(users.map(u=>u.ctx.close()))}
}
try{
  await mkdir(output,{recursive:true})
  await admin.connect()
  await admin.query('CREATE DATABASE '+name)
  created=true
  database.pathname='/'+name
  server=await startServer({databaseUrl:database.href,port:0,staticRoot:process.env.ROOKIE_STATIC_ROOT})
  browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-webgpu']})
  report.browser=browser.version()
  for(const sport of ['pool','snooker'])await run(sport)
  assert.deepEqual(report.errors,[])
  await writeFile(join(output,'scorecards.json'),JSON.stringify(report,null,2)+'\n')
  console.log('Checked two racks, two frames, scoreboard, recovery, replay and two rematches on',report.release)
}finally{
  await browser?.close()
  await server?.close()
  if(created)await admin.query('DROP DATABASE '+name+' WITH (FORCE)')
  await admin.end()
}
