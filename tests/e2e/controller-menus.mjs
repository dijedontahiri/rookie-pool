import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {chromium} from 'playwright-core'

const out=process.env.ROOKIE_CONTROLLER_EVIDENCE
if(!out)throw Error('Set ROOKIE_CONTROLLER_EVIDENCE')
await mkdir(out,{recursive:true})
const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-webgpu']})
const table=await browser.newPage({viewport:{width:1360,height:820},reducedMotion:'reduce'})
const phone=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true})
const errors=[]
for(const p of [table,phone]){p.setDefaultTimeout(14000);p.on('pageerror',err=>errors.push(err.message))}
const button=id=>phone.locator('[data-cue="'+id+'"]')
async function choose(id){await button(id).tap()}
async function write(id,value){
  await choose(id);await phone.locator('#field-value').fill(value)
  await phone.getByRole('button',{name:'Apply',exact:true}).tap()
}
async function reach(id){
  for(let i=0;i<9&&!await button(id).isVisible();i++){
    const before=await phone.locator('#choices [data-cue]').evaluateAll(nodes=>nodes.map(n=>n.dataset.cue).join('/'))
    await choose('menu-next')
    await phone.waitForFunction(ids=>[...document.querySelectorAll('#choices [data-cue]')].map(n=>n.dataset.cue).join('/')!==ids,before)
  }
  await choose(id)
}
const report={checked:[]}
try{
  await table.goto(process.env.ROOKIE_URL??'http://127.0.0.1:4176')
  await table.locator('#enter-rookie').click()
  await table.getByRole('button',{name:'Phone cue',exact:true}).click()
  const link=await table.getByRole('link',{name:'Open phone controller link'}).getAttribute('href')
  await phone.goto(link);await choose('return-table')
  await choose('settings');await choose('tab-audio')
  const slider=table.getByRole('slider',{name:'Master volume'})
  const before=Number(await slider.inputValue()),direction=before>.1?'down':'up'
  await choose('volume-'+direction)
  const expect=Math.round(before*100+(direction==='up'?10:-10))/100
  await table.waitForFunction(value=>Number(document.querySelector('[data-cue-level=volume]').value)===value,expect)
  report.checked.push('Phone changed master volume through the game’s settings')
  await choose('back-to-lobby');await choose('profile')
  await write('player-name','Match Guest');await table.waitForFunction(()=>document.querySelector('[data-cue-text=player-name]').value==='Match Guest')
  await choose('countries');await write('country-search','Japan');await choose('country-jp');await choose('save-player')
  await table.locator('.lobby-player').getByText('Match Guest',{exact:true}).waitFor()
  assert.equal(await table.locator('.lobby-player [role=img]').getAttribute('aria-label'),'Japan')
  report.checked.push('Saved a player name and country from the handset in isolated browser storage')
  await choose('friends');await button('invite-friend').waitFor();await button('quick-match').waitFor();await choose('back-to-lobby')
  report.checked.push('Online offered a quick match and a friend invitation, and returned to the lobby')
  await choose('play');await choose('sport-snooker');await phone.locator('[data-cue=sport-snooker][aria-pressed=true]').waitFor()
  await choose('opponent-doubles');await phone.locator('[data-cue=opponent-doubles][aria-pressed=true]').waitFor()
  const local=button('opponent-local');await local.scrollIntoViewIfNeeded()
  const option=await local.boundingBox();assert.ok(option)
  const setupTouch=await phone.context().newCDPSession(phone)
  await setupTouch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:option.x+option.width/2,y:option.y+option.height/2}]})
  const other=await table.locator('[data-cue-command=length-2]').getAttribute('aria-pressed')==='true'?'length-1':'length-2'
  await table.locator('[data-cue-command='+other+']').click()
  await phone.locator('[data-cue='+other+'][aria-pressed=true]').waitFor()
  await setupTouch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
  await setupTouch.detach()
  await phone.locator('[data-cue=opponent-local][aria-pressed=true]').waitFor()
  report.checked.push('A stable opponent selection survived an unrelated match length change while held on the phone')
  await reach('setup-options');await phone.locator('[data-cue=setup-options][aria-pressed=true]').waitFor()
  await reach('guide-off')
  assert.equal(await table.locator('[data-cue-command=guide-off]').getAttribute('aria-pressed'),'true')
  await button('start-match').waitFor();await choose('start-match')
  await table.waitForFunction(()=>{const c=document.querySelector('main:not(.front-end):not(.introducing) canvas');return c&&!document.querySelector('dialog[open]')})
  await phone.waitForFunction(()=>document.querySelector('#discipline').textContent.includes('Snooker'))
  report.checked.push('Started local snooker through paged rules and equipment with Start match available throughout')
  const take=table.locator('[data-cue-command=take-turn]')
  await take.waitFor()
  const firstPlayer=await table.locator('.decision-owner').innerText()
  await choose('take-turn');await phone.locator('#shoot:enabled').waitFor()
  const bounds=await phone.locator('#shoot').boundingBox();assert(bounds)
  const touch=await phone.context().newCDPSession(phone)
  await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:bounds.x+bounds.width/2,y:bounds.y+bounds.height/2}]})
  await table.locator('.world canvas').focus();await table.keyboard.press('Space')
  await take.waitFor()
  assert.notEqual(await table.locator('.decision-owner').innerText(),firstPlayer)
  const strokeTime=()=>table.evaluate(()=>performance.getEntriesByName('rookie:stroke-input').at(-1)?.startTime??-1)
  const beforeRelease=await strokeTime();assert(beforeRelease>0)
  await take.click();await phone.locator('#shoot:enabled').waitFor()
  await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
  await table.waitForTimeout(420);assert.equal(await strokeTime(),beforeRelease)
  await phone.locator('#shoot').tap()
  await table.waitForFunction(t=>performance.getEntriesByName('rookie:stroke-input').at(-1)?.startTime>t,beforeRelease)
  report.checked.push('A held Shoot touch survived a desktop shot and real two-player handover without firing; a fresh touch started the next striker’s stroke')
  report.release=await table.locator('meta[name=rookie-build]').getAttribute('content')
  assert.deepEqual(errors,[]);report.errors=errors
  await writeFile(join(out,'remote-menus.json'),JSON.stringify(report,null,2)+'\n');console.log(report)
}catch(e){console.log(await phone.locator('#status').textContent(),await phone.locator('#choices button').allTextContents());throw e}
finally{await browser.close()}
