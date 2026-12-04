import assert from 'node:assert/strict'
import { mkdir,writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium,webkit } from 'playwright-core'

const origin=process.env.ROOKIE_URL??'http://127.0.0.1:4176/'
const out=process.env.ROOKIE_CHAMPIONSHIP_EVIDENCE
if(!out)throw Error('Set ROOKIE_CHAMPIONSHIP_EVIDENCE to the capture directory.')
await mkdir(out,{recursive:true})
const wk=process.env.ROOKIE_WEBKIT
const browser=wk?await webkit.launch({executablePath:wk}):await chromium.launch({channel:'chrome',args:['--enable-unsafe-webgpu']})
const context=await browser.newContext({viewport:{width:1440,height:900},reducedMotion:'no-preference'})
const page=await context.newPage(), errors=[],outside=new Set()
page.setDefaultTimeout(25000)
page.on('pageerror',e=>errors.push(e.message))
page.on('request',r=>{if(/^https?:/.test(r.url())&&new URL(r.url()).origin!==new URL(origin).origin)outside.add(r.url())})
const button=name=>page.getByRole('button',{name,exact:true})
const snap=name=>page.screenshot({path:join(out,name+'.jpg'),quality:90})
const advance=()=>page.locator('[data-cue-command="cup-advance"]').click()
const ready = async () => {
  await page.waitForFunction(() => !!document.querySelector('button.strike:enabled') &&
    !document.querySelector('dialog[open],.venue-intro,.recovery,.boot-screen,main.front-end'))
  await page.getByRole('region', { name: 'Cup scoreboard' }).waitFor({ state: 'visible' })
}
async function stroke(power){
  await ready()
  if(power!==42)await page.getByRole('slider',{name:'Shot power'}).fill(String(power))
  await page.locator('.world canvas').focus()
  await page.keyboard.press('Space')
  await page.locator('.cup-result[open]').waitFor()
}
async function enterTour(){await button('Cup Tour').click();await page.locator('.club-tour').waitFor()}
const report={browser:browser.version(),release:'',venues:[],strokes:[],errors}
try{
  const url=origin+'?backend='+(wk?'webgl2':'webgpu')
  for(const [cup,venue,city,name] of [['sheffield','arena','Sheffield','Sheffield Invitational'],['osaka','foundry','Osaka','Osaka Masters'],['vardar','club','Skopje','Skopje 8-Ball Open']]){
    await page.goto(url);await enterTour()
    await page.locator('[data-cue-command="cup-'+cup+'"]').click()
    await button('Enter solo cup').click()
    await page.waitForFunction(()=>performance.getEntriesByName('rookie:intro-start').length>0)
    assert.match(await page.locator('.entrance-slate').innerText(),new RegExp(city,'i'))
    assert.equal(await page.locator('.entrance-slate strong').innerText(),name)
    assert.equal(await page.locator('.world canvas').getAttribute('data-venue'),venue)
    await snap(cup+'-entrance')
    const cut=cup==='sheffield'?1100:850
    await page.waitForFunction(t=>performance.now()-performance.getEntriesByName('rookie:intro-start').at(-1).startTime>=t,cut)
    await snap(cup+'-insert')
    if(await page.locator('.venue-intro').count())await button('Skip Enter').or(page.locator('.venue-intro button')).first().click()
    await ready();assert.ok(await page.getByRole('region',{name:'Cup scoreboard'}).isVisible())
    report.venues.push({cup,venue,city})
  }
  report.release=await page.locator('meta[name=rookie-build]').getAttribute('content')
  await page.emulateMedia({reducedMotion:'reduce'})
  await stroke(1);await advance()
  for(let i=0;i<3;i++){await stroke(42);if(i<2)await advance()}
  assert.deepEqual(await page.locator('.award-card li b').allTextContents(),['2','1','1'])
  assert.equal(await page.locator('.personal-best').innerText(),'First solo finish')
  await advance();await button('Enter Cup Tour').click()
  await button('Play solo cup again').click()
  for(let i=0;i<3;i++){await stroke(42);if(i<2)await advance()}
  assert.equal(await page.locator('.personal-best').innerText(),'New personal best · 1 stroke better')
  assert.deepEqual(await page.locator('.award-card li b').allTextContents(),['1','1','1'])
  await snap('personal-best');await advance();await button('Enter Cup Tour').click()
  await button('Local knockout').click();await button('2 players').click();await button('Best of three sets').click()
  await page.getByLabel('Player 2 name').fill('Vale');await button('Start knockout').click()
  for(let set=0;set<3;set++)for(let i=0;i<6;i++){
    await ready()
    const visibleTurn = await page.waitForFunction(expected => {
      const fixture = document.querySelector('.cup-score-title span')?.innerText
      const striker = document.querySelector('.cup-striker b')?.innerText
      return fixture === expected && striker ? striker : false
    }, 'Final · Set '+(set+1))
    const player = await visibleTurn.jsonValue()
    if(i===0)assert.equal(player,set===1?'Vale':'Player One')
    const power=(player==='Vale')===(set===0)?42:1
    await stroke(power);report.strokes.push({set:set+1,player,power})
    if(set===2&&i===5)break
    if(set===1&&i===2){
      await page.reload();await enterTour();await button('Knockout draw').click();await button('Resume knockout').click()
    }else await advance()
  }
  assert.equal(await page.locator('.result-copy h1').innerText(),'Player One')
  assert.deepEqual(await page.locator('.award-card li b').allTextContents(),['0 – 3','3 – 0','3 – 0'])
  assert.match(await page.locator('.result-description').innerText(),/2 – 1 sets vs Vale/)
  await snap('championship-final');await advance()
  await page.reload();await enterTour();await button('Results').click()
  assert.match(await page.locator('.cup-history').innerText(),/Final 2 – 1 sets/)
  await snap('championship-history');assert.deepEqual(errors,[]);assert.deepEqual([...outside],[])
  await writeFile(join(out,'championship.json'),JSON.stringify(report,null,2)+'\n')
  console.log(report.browser,report.release,'three venue intros, improved record, eighteen championship strokes, resume, final and history')
}catch(e){await snap('failed');console.error((await page.locator('body').innerText()).slice(-1600));throw e}
finally{await browser.close()}
