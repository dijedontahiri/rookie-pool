import assert from 'node:assert/strict'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {chromium} from 'playwright-core'
import {enterRookie} from './entry.mjs'
import {adjudicateStroke} from '../../packages/rules/snooker-frame.ts'
import {loadBilliards} from '../../packages/physics/solve.ts'
import {canPlace} from '../../packages/rules/index.ts'
import {obstructedEight} from '../practice/obstructed-eight.mjs'

const out=process.env.ROOKIE_DECISION_EVIDENCE
assert(out,'Set ROOKIE_DECISION_EVIDENCE to the local evidence folder')
await mkdir(out,{recursive:true})
const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-webgpu']})
const page=await browser.newPage({viewport:{width:1440,height:900},serviceWorkers:'block'})
const command=id=>page.locator('[data-cue-command="'+id+'"]')
const report={browser:browser.version(),errors:[]}
page.on('pageerror',e=>report.errors.push(e.message))
try {
  await page.addInitScript(()=>{
    const put=IDBObjectStore.prototype.put
    window.computerRulingShots=[]
    window.rulingIntervals=[]
    let seenAt=null
    new MutationObserver(()=>{
      const card=document.querySelector('[aria-label="Referee decision"]')
      if(card&&seenAt===null)seenAt=performance.now()
      if(!card&&seenAt!==null){window.rulingIntervals.push(Math.round(performance.now()-seenAt));seenAt=null}
    }).observe(document,{subtree:true,childList:true})
    IDBObjectStore.prototype.put=function(entry,...args){
      if(this.name==='replays'&&entry.run?.before.match){
        const {before,trace}=entry.run
        window.computerRulingShots.push({before,trace:{...trace,frames:[]}})
      }
      return put.call(this,entry,...args)
    }
  })
  await page.goto(process.env.ROOKIE_URL??'http://127.0.0.1:4176')
  await enterRookie(page)
  report.release=await page.locator('meta[name="rookie-build"]').getAttribute('content',{timeout:1000}).catch(()=>'development')
  await command('play').click()
  for(const id of ['sport-pool','opponent-computer','level-league','venue-arena','start-match'])await command(id).click()
  await page.locator('.strike:enabled').waitFor()
  const power=page.getByRole('slider',{name:'Shot power',exact:true})
  if(!await power.isVisible())await page.getByRole('button',{name:'Power and spin',exact:true}).click()
  await power.fill('1')
  await page.locator('.world canvas').focus()
  await page.keyboard.press('Space')
  await page.waitForFunction(()=>window.computerRulingShots.length===1)
  await page.waitForFunction(()=>document.querySelector('.turn-announcement')?.textContent?.startsWith('Computer'))
  if(process.env.ROOKIE_PAUSE_RULING==='1'){
    await page.getByLabel('Referee decision').waitFor()
    await page.locator('.world canvas').focus();await page.keyboard.press('Escape')
    await command('resume-play').waitFor()
    await page.waitForTimeout(1700)
    assert.equal(await page.evaluate(()=>window.computerRulingShots.length),1)
    await command('resume-play').click()
    report.pause='Paused for 1.7 seconds inside the ruling; zero additional strokes before resume.'
  }
  await page.screenshot({path:join(out,'waiting-computer.jpg'),quality:87})
  await page.waitForFunction(()=>window.computerRulingShots.length>=2,null,{timeout:45000})
  const [human,cpu]=await page.evaluate(()=>window.computerRulingShots)
  report.rulingVisibleMs=await page.evaluate(()=>window.rulingIntervals[0])
  for(const run of [human,cpu]){
    const m=adjudicateStroke(run.before.match,run.trace,run.before.declaration)
    const first=run.trace.events.find(e=>e.type==='ball'&&(e.ball===0||e.other===0))
    const rails=new Set(run.trace.events.filter(e=>e.type==='cushion'&&e.ball>0).map(e=>e.ball))
    const objectPots=run.trace.events.filter(e=>e.type==='pocket'&&e.ball!==0)
    const value={seat:run.before.match.active,break:run.before.match.isBreak,reasonsBefore:run.before.match.reasons,
      result:m.reasons,choices:m.pending,power:run.before.draft.power,firstContact:first?(first.ball===0?first.other:first.ball):null,
      objectRails:rails.size,objectPots:objectPots.length,stroke:run.trace.resultHash}
    if(run===human)report.human=value;else report.computer=value
  }
  assert.equal(report.human.firstContact,null)
  assert.ok(report.human.choices.includes('RERACK_SELF_BREAK'))
  assert.deepEqual(report.computer.reasonsBefore,['RERACK_SELF_BREAK'])
  assert.equal(report.computer.break,true)
  assert.ok(report.rulingVisibleMs>=1000)
  assert.ok(report.computer.objectRails>=4||report.computer.objectPots>0)
  await page.reload()
  await enterRookie(page);await command('play').click()
  for(const id of ['sport-snooker','opponent-doubles','venue-arena','start-match'])await command(id).click()
  const handover=command('take-turn'),owner=page.locator('.decision-owner'),canvas=page.locator('.world canvas')
  await handover.waitFor();await page.locator('.venue-intro').waitFor({state:'hidden'})
  const offender=await owner.innerText()
  await handover.click();await page.locator('.strike:enabled').waitFor()
  if(!await power.isVisible())await page.getByRole('button',{name:'Power and spin',exact:true}).click()
  await power.fill('1');await canvas.focus();await page.keyboard.press('Space')
  await handover.waitFor();const incoming=await owner.innerText()
  assert.notEqual(incoming,offender)
  await canvas.focus();await page.keyboard.press('Space')
  assert.equal(await page.evaluate(()=>window.computerRulingShots.length),1)
  await handover.click()
  const returnToOffender=page.locator('[data-decision="OPPONENT_PLAYS_LEFT"]')
  await returnToOffender.click()
  await handover.waitFor()
  assert.equal(await owner.innerText(),offender)
  await page.waitForFunction(()=>document.querySelector('.world canvas')?.dataset.camera==='broadcast')
  await canvas.focus();await page.keyboard.press('Space')
  assert.equal(await page.evaluate(()=>window.computerRulingShots.length),1)
  await page.screenshot({path:join(out,'return-to-offender.jpg'),quality:87})
  await handover.click()
  await page.waitForFunction(()=>document.querySelector('.world canvas')?.dataset.camera==='stance')
  await page.locator('.strike:enabled').waitFor()
  report.snookerDoubles={offender,incoming,choice:'OPPONENT_PLAYS_LEFT',returnedTo:offender,
    attemptsWhileAwaitingHandover:2,additionalAcceptedStrokes:0,returnedCamera:await canvas.getAttribute('data-camera')}
  if(process.env.ROOKIE_POSITION_FIXTURE==='1'){
    const bytes=await readFile(new URL('../../packages/physics/rookie-billiards.wasm',import.meta.url))
    const fixture=await obstructedEight(await loadBilliards(Uint8Array.from(bytes).buffer))
    await page.reload();await enterRookie(page);await command('play').click()
    // Seed only the adjudicated, rare late-rack position on the isolated Vite client.
    // The application owns the placement, planning, stroke, camera, replay and result.
    await page.evaluate(async fixture=>{
      const resource=performance.getEntriesByType('resource').find(e=>new URL(e.name).pathname.endsWith('/packages/practice/session.ts'))
      if(!resource)throw Error('The controlled position requires the isolated Vite source origin')
      const {PracticeSession}=await import(resource.name),start=PracticeSession.prototype.startMatch
      PracticeSession.prototype.startMatch=function(...args){
        const result=start.apply(this,args)
        this.balls=fixture.balls
        this.applyMatch(fixture.match)
        PracticeSession.prototype.startMatch=start
        return result
      }
    },fixture)
    for(const id of ['sport-pool','opponent-computer','level-league','venue-arena','start-match'])await command(id).click()
    await page.locator('.frame-result').waitFor({timeout:30000})
    await page.waitForFunction(()=>window.computerRulingShots.length===1)
    const run=await page.evaluate(()=>window.computerRulingShots[0])
    const result=adjudicateStroke(run.before.match,run.trace,run.before.declaration)
    const before=fixture.balls.find(b=>!b.id),placed=run.trace.initial.find(b=>!b.id)
    assert.ok(canPlace('pool',fixture.balls,before,'playing_surface'))
    assert.ok(canPlace('pool',fixture.balls,placed,'playing_surface'))
    assert.ok(Math.hypot(before.x-placed.x,before.y-placed.y)>.16)
    assert.equal(run.before.match.active,'B1');assert.equal(result.winner,'B');assert.equal(result.foul,false)
    assert.deepEqual(run.before.declaration.call,{ball:8,pocket:'side-right'})
    await page.screenshot({path:join(out,'called-eight-result.jpg'),quality:87})
    report.controlledPosition={foulStroke:fixture.foulStroke,ownership:run.before.match.active,
      resting:{x:before.x,y:before.y},placed:{x:placed.x,y:placed.y},called:run.before.declaration.call,
      winningStroke:run.trace.resultHash,outcome:result.reasons}
  }
  assert.deepEqual(report.errors,[])
}finally{
  await writeFile(join(out,'ruling.json'),JSON.stringify(report,null,2)+'\n')
  await browser.close()
}
