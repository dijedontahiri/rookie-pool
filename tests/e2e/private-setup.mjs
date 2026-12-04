import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdir,writeFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {chromium} from 'playwright-core'
import {createRequire} from 'node:module'
import {startServer} from '../../apps/server/main.mjs'
import {enterRookie} from './entry.mjs'

const pg=createRequire(new URL('../../apps/server/package.json',import.meta.url))('pg')
const directory=process.env.ROOKIE_JOURNEY_EVIDENCE
assert.ok(directory,'Set the evidence directory for the invitation fixture')
const url=new URL(process.env.ROOKIE_TEST_ADMIN_URL??'postgresql://127.0.0.1/postgres')
assert.ok(['127.0.0.1','localhost','[::1]'].includes(url.hostname))
const admin=new pg.Client({connectionString:url.href}),db='rookie_browser_agreement_'+randomUUID().replaceAll('-','')
await admin.connect();await admin.query('CREATE DATABASE '+db);url.pathname='/'+db
let app,browser,releaseGate,host,guest
const errors=[],checks=[]
try{
  await mkdir(directory,{recursive:true})
  app=await startServer({databaseUrl:url.href,port:0,staticRoot:resolve(process.env.ROOKIE_STATIC_ROOT??'apps/web/dist')})
  const base='http://127.0.0.1:'+app.port+'/'
  browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-webgpu']})
  const profile=async()=>{
    const context=await browser.newContext({viewport:{width:1366,height:768},reducedMotion:'reduce',serviceWorkers:'block'})
    const page=await context.newPage()
    page.setDefaultTimeout(35_000);page.on('pageerror',err=>errors.push(err.message));return page
  }
  host=await profile();guest=await profile()
  const cmd=(page,id)=>page.locator('[data-cue-command="'+id+'"]')
  const btn=(page,name)=>page.getByRole('button',{name,exact:true})
  await host.goto(base);await enterRookie(host);await cmd(host,'play').click()
  for(const id of ['sport-pool','opponent-local','length-2','venue-foundry','setup-options','rules-tournament','guide-off','wood-honey','cloth-sage'])await cmd(host,id).click()
  await cmd(host,'online-setup').click();await host.locator('h1').filter({hasText:'Invitation table'}).waitFor({timeout:8000})
  assert.equal(await btn(host,'First to 2').getAttribute('aria-pressed'),'true')
  await host.locator('summary').filter({hasText:'Pool rules'}).click()
  assert.equal(await host.getByRole('checkbox',{name:'Tournament calls on every shot'}).isChecked(),true)
  await btn(host,'Create table').click();await host.locator('.invite-link').waitFor({state:'attached'})
  const invite=await host.locator('.invite-link').inputValue()
  const ready=p=>btn(p,'Ready'),returns=p=>btn(p,'Ready to play')
  await ready(host).click();await returns(host).waitFor()
  let firstModel
  const discovered=new Promise(resolve=>{firstModel=resolve}),gate=new Promise(resolve=>{releaseGate=resolve})
  await guest.route(/\/foundry-pool-gallery-[^/]+\.env(?:\?|$)/,async route=>{firstModel();await gate;await route.continue()})
  await guest.addInitScript(()=>{localStorage.setItem('rookie-venue','club');localStorage.setItem('rookie-table-finish-v1',JSON.stringify({cloth:'petrol',timber:'espresso'}))})
  await guest.goto(invite);await btn(guest,'Join table').click()
  await Promise.race([discovered,new Promise((_,reject)=>{const timer=setTimeout(()=>reject(Error('No room lighting request on the joining display')),20000);timer.unref()})])
  assert.equal(await ready(guest).isDisabled(),true)
  assert.equal(await returns(host).isVisible(),true)
  releaseGate()
  const canvases=[host,guest].map(p=>p.locator('canvas[data-venue=foundry][data-table-cloth=sage][data-table-timber=honey]'))
  for(let i=0;i<2;i++)await canvases[i].waitFor({state:'attached'})
  assert.equal(await guest.locator('.fixture-line').innerText(),await host.locator('.fixture-line').innerText())
  assert.match(await guest.locator('.fixture-line').innerText(),/Foundry Hall[\s\S]*First to 2[\s\S]*Tournament calls/)
  await ready(guest).click()
  await Promise.all([host,guest].map(p=>p.locator('.active-network-table').waitFor()))
  checks.push('Tournament pool, room, timber, cloth and race length transferred from match setup to both independent renderers.')
  checks.push('The host could ready first. The guest could ready only after its deliberately delayed 3D assets arrived.')
  const concede=async scope=>{
    await btn(host,'Match menu').click()
    await btn(host,'Concede '+scope).click();await btn(host,'Confirm concession').click()
    await Promise.all([host,guest].map(p=>p.locator('.frame-result').waitFor()))
  }
  await concede('rack')
  for(const p of [host,guest])await btn(p,'Ready for next rack').click()
  await Promise.all([host,guest].map(p=>p.locator('.frame-result').waitFor({state:'detached'})))
  await concede('match')
  const result=await guest.locator('.frame-result').innerText()
  assert.match(result,/Match result/i);assert.match(result,/Match conceded/i)
  const resultHeadings=await Promise.all([host,guest].map(p=>p.locator('.frame-result h2').evaluate(async heading=>{
    await Promise.all(heading.getAnimations().map(animation=>animation.finished))
    return {title:heading.textContent,opacity:getComputedStyle(heading).opacity}
  })))
  assert(resultHeadings.every(heading=>heading.title.trim()&&heading.opacity==='1'))
  await guest.screenshot({path:join(directory,'private-match-result.jpg'),quality:88})
  await cmd(host,'change-setup').click()
  assert.equal(await btn(host,'First to 2').getAttribute('aria-pressed'),'true')
  assert.equal(await host.locator('summary').filter({hasText:'Foundry Hall'}).count(),1)
  await cmd(guest,'leave-match').click();await cmd(guest,'play').waitFor()
  checks.push('Both seats confirmed the next rack. A match concession ended the race and the host returned to the agreed settings.')
  assert.deepEqual(errors,[])
  const report={release:await host.locator('meta[name=rookie-build]').getAttribute('content'),browser:browser.version(),checks,resultHeadings,errors}
  await writeFile(join(directory,'private-setup.json'),JSON.stringify(report,null,2)+'\n');console.log(report)
}catch(error){
  console.error('Host',await host?.locator('body').innerText().catch(()=>''),'Guest',await guest?.locator('body').innerText().catch(()=>''),'Page errors',errors)
  await host?.screenshot({path:join(directory,'private-setup-failure.jpg'),quality:80}).catch(()=>{})
  throw error
}finally{
  releaseGate?.();await browser?.close();await app?.close();await admin.query('DROP DATABASE '+db);await admin.end()
}
