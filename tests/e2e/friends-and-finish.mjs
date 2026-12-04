import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {chromium} from 'playwright-core'
import {openPrivateSetup,trainingTable} from './entry.mjs'
const base=process.env.ROOKIE_URL??'http://127.0.0.1:4196',out=process.env.ROOKIE_CLUB_EVIDENCE
if(!out)throw Error('Choose a club evidence directory.')
await mkdir(out,{recursive:true})
const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-webgpu']})
const make=()=>browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'})
const a=await make(),b=await make(),errors=[],report={}
for(const page of [a,b]){page.setDefaultTimeout(28000);page.on('pageerror',e=>errors.push(e.message))}
const button=(p,name)=>p.getByRole('button',{name,exact:true})
const pic=(p,file)=>p.screenshot({path:join(out,file+'.jpg'),quality:91})
const ready=p=>p.locator('.strike:enabled').waitFor()
async function openVenues(p){
  await button(p,'Pause menu').click()
  await button(p,'Venues').click()
}
try{
  await a.goto(base);await trainingTable(a);await openVenues(a)
  const previousFinish=await a.evaluate(()=>localStorage.getItem('rookie-table-finish-v1'))
  report.release=await a.locator('meta[name="rookie-build"]').getAttribute('content')
  const dialog=a.getByRole('dialog',{name:'Venues'})
  await dialog.locator('[data-swatch=honey]').click();await dialog.locator('[data-swatch=petrol]').click()
  await a.waitForFunction(()=>document.querySelector('canvas[data-table-timber=honey][data-table-cloth=petrol]'))
  await a.waitForFunction(()=>document.querySelector('canvas[data-rail-inspection=true]'));await a.waitForTimeout(380)
  await pic(a,'Table-workshop');await button(a,'View whole table').click();await a.waitForTimeout(350);await pic(a,'Venue-wide');await button(a,'Close venues').click()
  assert.equal(await a.evaluate(()=>localStorage.getItem('rookie-table-finish-v1')),previousFinish)
  await openVenues(a);await a.locator('[data-swatch=espresso]').click();await button(a,'Use venue').click()
  await a.reload();await trainingTable(a);await openVenues(a);assert.equal(await a.locator('[data-swatch=espresso]').getAttribute('aria-pressed'),'true')
  await button(a,'Close venues').click();report.finish='Honey and teal previewed, cancellation discarded both, espresso survived a reload'
  await a.goto(base);await openPrivateSetup(a);await a.getByRole('button',{name:/Friends & leaderboard/}).click()
  await a.getByLabel('Club name').fill('Aster');await button(a,'Join friends club').click()
  await button(a,'Open club on Wi-Fi').click()
  const address=await a.locator('.club-address').inputValue();assert(new URL(address).hostname!==new URL(base).hostname)
  await b.goto(address);await b.getByLabel('Club name').fill('Birch');await button(b,'Join friends club').click()
  const guest=await b.locator('[data-my-code]').innerText()
  await a.getByLabel('Friend code',{exact:true}).fill(guest);await button(a,'Add friend').click();await button(b,'Accept').click()
  await button(a,'Invite to play').click();await button(b,'Play now').click()
  await Promise.all([a,b].map(p=>button(p,'Ready').click()))
  const shooter=await Promise.race([a,b].map(async p=>{await ready(p);return p}))
  await shooter.locator('canvas').first().focus();await shooter.keyboard.press('Space')
  await a.waitForFunction(()=>performance.getEntriesByName('rookie:network-first-motion').length)
  await b.waitForFunction(()=>performance.getEntriesByName('rookie:network-first-motion').length)
  await b.waitForFunction(()=>!document.querySelector('main.in-motion'))
  await button(b,'Match menu').click();await button(b,'Concede rack').click();await button(b,'Confirm concession').click()
  await b.locator('.frame-result').waitFor()
  await button(b,'Back to clubhouse').click()
  await b.locator('.friends-ranking tbody tr').nth(1).waitFor()
  const ranking=await b.locator('.friends-ranking tbody tr').allTextContents();assert.deepEqual(ranking,['Aster11','Birch10']);report.standings=ranking
  await pic(b,'Friends-standings')
  assert.deepEqual(errors,[]);await writeFile(join(out,'club.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report))
}catch(e){console.log('Screens',await Promise.all([a,b].map(p=>p.getByRole('heading').allTextContents())),errors);throw e}finally{await browser.close()}
