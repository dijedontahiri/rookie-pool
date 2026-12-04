/** A player drives the real browser with mouse and keyboard. Read accepted replays to plan the next stroke. */
import assert from 'node:assert/strict'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {chromium} from 'playwright-core'
import {enterRookie} from './entry.mjs'
import {TABLES} from '../../packages/domain/index.ts'
import {loadBilliards} from '../../packages/physics/solve.ts'
import {adjudicateStroke} from '../../packages/rules/snooker-frame.ts'
import {clubDecision} from '../../packages/rules/club.ts'
import {canPlace,respotBalls} from '../../packages/rules/index.ts'
import {chooseComputerRuling,computerPlacement,planComputer} from '../../packages/practice/opponent.ts'

const sport=process.env.ROOKIE_JOURNEY_SPORT??'pool'
assert(['pool','snooker'].includes(sport))
const race=process.env.ROOKIE_JOURNEY_SERIES==='2'
const fastPlay=race||process.env.ROOKIE_JOURNEY_FAST==='1'
if(race)assert.equal(sport,'pool')
const venue=race?'foundry':'arena'
const out=process.env.ROOKIE_JOURNEY_EVIDENCE
assert(out,'Set ROOKIE_JOURNEY_EVIDENCE to the evidence destination')
await mkdir(out,{recursive:true})
const solve=await loadBilliards(Uint8Array.from(await readFile(new URL('../../packages/physics/rookie-billiards.wasm',import.meta.url))).buffer)
const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-webgpu']})
const page=await browser.newPage({viewport:{width:1440,height:900},serviceWorkers:'block'})
const rows=[],issues=[],base=process.env.ROOKIE_URL??'http://127.0.0.1:4176/'
page.setDefaultTimeout(45000)
page.on('pageerror',e=>issues.push(e.message))
const command=id=>page.locator('[data-cue-command="'+id+'"]'),canvas=page.locator('.world canvas')
const capture=label=>page.screenshot({path:join(out,sport+'-'+label+'.jpg'),quality:87})
const result=page.locator('.frame-result')
async function verifyResultStats(){
  assert.equal(await page.locator('.score-ribbon').isVisible(),false)
  for(const side of ['A','B']){
    const sideRow=result.locator('.result-ledger [data-side="'+side+'"]')
    if(sport==='pool'){
      const strokes=rows.filter(row=>row.seat[0]===side)
      assert.equal(await sideRow.locator('[data-stat=shots]').textContent(),String(strokes.length))
      assert.equal(await sideRow.locator('[data-stat=fouls]').textContent(),String(strokes.filter(row=>row.foul).length))
    }else{
      const lastScoreByFrame=new Map(rows.map(row=>[row.frame,row.score[side]]))
      const points=[...lastScoreByFrame.values()].reduce((a,b)=>a+b,0)
      assert.equal(await sideRow.locator('[data-stat=points]').textContent(),String(points))
    }
  }
}
async function captureResult(label){
  await result.getByRole('heading').evaluate(async heading=>{
    const reveal=heading.getAnimations().filter(a=>Number.isFinite(a.effect?.getComputedTiming().endTime))
    await Promise.allSettled(reveal.map(a=>a.finished))
  })
  await capture(label)
}
const intervals=[],openings=[],rulings=[],wins={A:0,B:0}
let seriesReport,returnedRuling
const settled=()=>page.waitForFunction(()=>!document.querySelector('.world canvas[data-travelling]')&&!document.querySelector('.venue-intro'))
async function setupSnapshot(){
  return page.evaluate(()=>{
    const court=document.querySelector('.world canvas').dataset
    return {options:JSON.parse(localStorage.getItem('rookie27-match-setup-v1')),venue:court.venue,finish:court.cueFinish,
      timber:court.tableTimber,cloth:court.tableCloth,scope:document.querySelector('.tv-scope')?.textContent}
  })
}
const liveTally=()=>page.locator('.tv-score .match-side > b').allTextContents()
function project(x,y,targeting=false){
  const t=TABLES[sport],half=Math.max(t.width/2+.18,(t.length/2+.18)/1.6)*(targeting?1.21:1.065)
  return [720+(y+.00001)*450/half,450+x*450/half]
}
async function shoot(){
  await canvas.focus()
  await page.keyboard.press('Space')
}
async function choose(d){
  if(d.temporaryClaim)await command('claim-'+d.temporaryClaim).click()
  if(d.nomination){
    await command('colour').click();await page.locator('[data-target="ball-'+d.nomination+'"]').click()
  }
  if(d.freeBall){
    await command('free').click();await page.locator('[data-target="ball-'+d.freeBall+'"]').click()
  }
  if(d.call){
    await command('call').click()
    if(await page.getByRole('dialog',{name:'Call a ball'}).isVisible())await page.locator('[data-target="ball-'+d.call.ball+'"]').click()
    await page.locator('[data-target="'+d.call.pocket+'"]').click()
  }
}
async function playFrom(m,balls){
  if(m.inHand){
    const white=balls.find(b=>!b.id)
    if(white.pocketed||!canPlace(sport,balls,white,m.inHand)){
      const pos=computerPlacement(m,balls);assert(pos)
      await page.locator('.placement').waitFor();await settled()
      await page.mouse.click(...project(pos.x,pos.y,true))
      await page.locator('.placement').waitFor({state:'hidden'})
      balls=balls.map(b=>b.id?b:{...b,...pos,pocketed:false})
    }
  }
  const plan=await planComputer(m,balls,shot=>solve({sport,balls,shot}),()=>true,'expert')
  assert(plan)
  await choose(plan.declaration)
  if(await canvas.getAttribute('data-camera')!=='overhead'){
    for(let i=0;i<4&&await canvas.getAttribute('data-camera')!=='overhead';i++){
      await canvas.focus();await page.keyboard.press('c');await settled()
    }
  }
  await page.waitForFunction(()=>document.querySelector('.world canvas')?.dataset.camera==='overhead')
  const white=balls.find(b=>!b.id)
  let length=1.75
  let point
  while(length>.026){
    point=project(white.x-Math.sin(plan.angle)*length,white.y+Math.cos(plan.angle)*length)
    if(await page.evaluate(([x,y])=>document.elementFromPoint(x,y)?.tagName==='CANVAS',point))break
    length*=.78
  }
  assert(length>.026,'A clear address line must be clickable in the viewport')
  await page.mouse.click(...point)
  const power=page.getByRole('slider',{name:'Shot power',exact:true})
  if(!await power.isVisible())await page.getByRole('button',{name:'Power and spin',exact:true}).click()
  await power.fill(String(plan.power))
  await canvas.focus();await page.keyboard.press('x')
  if(plan.top>0)await page.keyboard.press('w')
  await shoot()
}
try{
  await page.addInitScript(()=>{
    window.rackShots=[]
    const put=IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put=function(value,...rest){
      if(this.name==='replays'&&value.run?.before.match){
        const {id,before,trace}=value.run
        window.rackShots.push({id,match:before.match,declaration:before.declaration,trace:{...trace,frames:[]}})
      }
      return put.call(this,value,...rest)
    }
  })
  await page.goto(base);await enterRookie(page)
  if(fastPlay){
    await command('settings').click()
    const pace=page.getByRole('switch',{name:'Fast Play'})
    if(!await pace.isVisible())await page.getByRole('tab',{name:'Controls',exact:true}).click()
    if(await pace.getAttribute('aria-checked')!=='true')await pace.click()
    assert.equal(await pace.getAttribute('aria-checked'),'true')
    await page.getByRole('button',{name:'Close dialog'}).click()
  }
  await command('play').click()
  await command('sport-'+sport).click();await command('opponent-computer').click()
  await command('level-league').click();await command('venue-'+venue).click()
  if(race){
    await command('length-2').click();await command('setup-options').click()
    for(const id of ['rules-club','guide-off','cloth-petrol','wood-honey'])await command(id).click()
  }
  await command('start-match').click()
  await page.locator('.strike:enabled').waitFor();await settled();await capture('opening')
  const original=race?await setupSnapshot():null
  if(race){
    assert.deepEqual(await liveTally(),['0','0'])
    assert.equal(original.venue,'foundry');assert.equal(original.timber,'honey');assert.equal(original.cloth,'petrol')
    assert.match(original.scope,/First to 2/i)
  }
  await shoot()
  let consumed=0
  while(consumed<(race?230:115)){
    // A won rack draws its result before IndexedDB starts writing the winning stroke.
    await page.waitForFunction(({seen,requireStroke})=>window.rackShots.length>seen||!requireStroke&&!!document.querySelector('.frame-result'),{seen:consumed,requireStroke:sport==='pool'})
    const accepted=await page.evaluate(index=>window.rackShots[index],consumed)
    if(!accepted){await result.waitFor();break}
    consumed++
    if(returnedRuling){
      assert.equal(accepted.match.active,returnedRuling.nextSeat)
      assert.deepEqual(accepted.match.reasons,[returnedRuling.choice])
      returnedRuling.verifiedAtStroke=consumed
      returnedRuling=null
    }
    let m=adjudicateStroke(accepted.match,accepted.trace,accepted.declaration)
    let balls=respotBalls(sport,accepted.trace.settled,m.respots)
    rows.push({frame:m.frame,seat:accepted.match.active,shot:accepted.trace.resultHash,score:m.score,foul:m.foul,objectPots:accepted.trace.events.filter(e=>e.type==='pocket'&&e.ball>0).length,reason:m.reasons})
    if(race&&!openings.some(row=>row.rack===m.frame)){
      assert.equal(accepted.match.isBreak,true)
      const side=m.frame%2?'A':'B'
      assert.equal(accepted.match.openingSide,side);assert.equal(accepted.match.active,side+'1')
      openings.push({rack:m.frame,seat:accepted.match.active,trace:accepted.trace.resultHash})
    }
    if(consumed===1||consumed%8===0)console.log(sport,consumed,m.score,m.reasons)
    if(m.winner){
      if(!race)break
      wins[m.winner]++
      await result.waitFor()
      await verifyResultStats()
      const action=await result.locator('.interval-primary').innerText()
      const ledger=await result.locator('.result-ledger [data-stat="wins"]').allTextContents()
      assert.deepEqual(ledger,[String(wins.A),String(wins.B)])
      assert.deepEqual(await liveTally(),ledger)
      intervals.push({rack:m.frame,winner:m.winner,wins:{...wins},action,reason:m.reasons[0]})
      await captureResult('rack-'+m.frame+'-result')
      if(wins[m.winner]>=2){assert.equal(action,'Rematch');break}
      assert.equal(action,'Play next rack');assert.match(await result.locator('.result-caption').textContent(),new RegExp('Rack '+m.frame,'i'))
      await result.locator('.interval-primary').click();await result.waitFor({state:'hidden'});await settled()
      assert.deepEqual(await liveTally(),ledger)
      assert.deepEqual(await setupSnapshot(),original)
      if(m.frame%2===0){await page.locator('.strike:enabled').waitFor();await shoot()}
      continue
    }
    if(m.side==='B'&&m.pending.length){
      // A referee decision can give the controls back without creating a shot replay.
      const observed=await page.waitForFunction(seen=>{
        if(window.rackShots.length>seen)return 'stroke'
        if(document.querySelector('.frame-result'))return 'result'
        if(!document.querySelector('[aria-label="Referee decision"]')&&
          document.querySelector('.turn-announcement')?.textContent?.startsWith('You at the table.'))return 'handback'
        return false
      },consumed)
      const response=await observed.jsonValue()
      await observed.dispose()
      if(response==='result'){if(sport==='pool')continue;break}
      if(response==='stroke'){
        const next=await page.evaluate(index=>window.rackShots[index].match,consumed)
        assert.ok(m.pending.includes(next.reasons[0]),'The next stroke must follow an offered decision')
        rulings.push({afterStroke:consumed,offered:m.pending,choice:next.reasons[0],nextSeat:next.active,response,verifiedAtStroke:consumed+1})
        continue
      }
      const pick=chooseComputerRuling(m,balls,'league')
      const decided=clubDecision(m,pick)
      assert.equal(decided.side,'A','The observed handback must agree with the awarded ruling')
      returnedRuling={afterStroke:consumed,score:m.score,offered:m.pending,choice:pick,nextSeat:decided.active,response}
      rulings.push(returnedRuling)
      console.log(sport,'ruling after',consumed,returnedRuling)
      m=decided;balls=respotBalls(sport,m.restoreLayout??balls,m.respots)
      if(m.resetLayout){await page.locator('.strike:enabled').waitFor();await shoot();continue}
    }
    if(m.side!=='A')continue
    if(m.pending.length){
      const pick=['TAKE_TABLE','SPOT_EIGHT_AND_CONTINUE','SPOT_EIGHT_WITH_BALL_IN_HAND_KITCHEN','START_A1'].find(v=>m.pending.includes(v))??m.pending[0]
      await page.locator('[data-decision="'+pick+'"]').click()
      m=clubDecision(m,pick);balls=respotBalls(sport,balls,m.respots)
      if(m.side!=='A')continue
    }
    if(await command('claim-frame').isVisible()){await command('claim-frame').click();break}
    await playFrom(m,balls)
  }
  await result.waitFor();await verifyResultStats();await captureResult('result')
  const final=await result.innerText()
  assert.match(final,/Match result/i)
  await page.getByRole('button',{name:'Replay last shot'}).click()
  await page.getByRole('button',{name:'Exit replay'}).click()
  assert.equal(await result.innerText(),final)
  if(sport==='pool'){
    await command('rematch').click()
    await page.locator('.strike:enabled').waitFor()
    if(race){
      await settled()
      assert.equal(await result.count(),0)
      assert.deepEqual(await setupSnapshot(),original)
      const tally=await liveTally();assert.deepEqual(tally,['0','0'])
      await capture('new-race')
      await shoot()
      await page.waitForFunction(seen=>window.rackShots.length>seen,consumed)
      const fresh=await page.evaluate(index=>window.rackShots[index],consumed)
      assert.equal(fresh.match.frame,1);assert.equal(fresh.match.isBreak,true)
      assert.equal(fresh.match.active,'A1');assert.deepEqual(fresh.match.score,{A:0,B:0})
      assert.equal(fresh.match.poolCalls,'black')
      seriesReport={sport,origin:base,version:await page.locator('meta[name=rookie-build]').getAttribute('content',{timeout:700}).catch(()=>'development'),
        browser:browser.version(),graphics:await canvas.getAttribute('data-graphics'),acceptedStrokes:consumed,openings,intervals,
        confirmedSetup:original,rematch:{firstRack:fresh.match.frame,openingSeat:fresh.match.active,initialScore:fresh.match.score,racks:tally,stroke:fresh.trace.resultHash},
        replayReturnedToSameResult:true,rows,errors:issues}
      assert.deepEqual(issues,[]);assert.equal(Math.max(wins.A,wins.B),2)
    }
    await page.getByRole('button',{name:'Pause menu'}).click();await command('title').click();await command('play').click()
  }else await command('change-setup').click()
  assert.equal(await command('sport-'+sport).getAttribute('aria-pressed'),'true')
  assert.equal(await command('venue-'+venue).getAttribute('aria-pressed'),'true')
  if(race)assert.equal(await command('length-2').getAttribute('aria-pressed'),'true')
  await command('back-to-lobby').click();await command('play').waitFor()
  await command('play').click();await command('start-match').click()
  await page.locator('.strike:enabled').waitFor()
  assert.deepEqual(issues,[])
  if(seriesReport){
    seriesReport.setupReopenedWithConfirmedSportVenueAndLength=true
    await writeFile(join(out,'first-to-two.json'),JSON.stringify(seriesReport,null,2)+'\n')
    console.log('PASS first to two',consumed,intervals)
  }else{
    const report={sport,release:await page.locator('meta[name=rookie-build]').getAttribute('content',{timeout:700}).catch(()=>'development'),engine:await canvas.getAttribute('data-graphics'),
      browser:browser.version(),viewport:[1440,900],fastPlay,acceptedStrokes:consumed,rows,rulings,final,errors:issues,realReplay:true,setupReturn:true,resultAction:sport==='pool'?'Rematch':'Change setup',secondMatch:true}
    await writeFile(join(out,sport+'-journey.json'),JSON.stringify(report,null,2)+'\n')
    console.log('PASS',sport,consumed,final)
  }
}catch(e){
  const failure='failure-'+Date.now()
  await capture(failure).catch(()=>{})
  const table=await page.evaluate(()=>{
    const last=window.rackShots?.at(-1)
    return {turn:document.querySelector('.turn-announcement')?.textContent,
      ruling:document.querySelector('[aria-label="Referee decision"]')?.textContent,
      camera:document.querySelector('.world canvas')?.dataset.camera,
      lastStroke:last&&{id:last.id,before:last.match,declaration:last.declaration,settled:last.trace.settled}}
  }).catch(()=>null)
  await writeFile(join(out,sport+'-'+failure+'.json'),JSON.stringify({rows,rulings,table,issues},null,2)+'\n')
  console.error('After strokes',rows.length,await page.locator('body').innerText().catch(()=>''),issues)
  throw e
}finally{await browser.close()}
