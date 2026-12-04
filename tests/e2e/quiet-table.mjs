import {enterRookie,trainingTable} from './entry.mjs'
import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {chromium} from 'playwright-core'

const root=process.env.ROOKIE_URL??'http://127.0.0.1:4176/'
const output=process.env.ROOKIE_RENDER_EVIDENCE
if(output)await mkdir(output,{recursive:true})
const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-webgpu']})
const runs=[]
async function checkPracticeHUD(page){
  const text=await visibleTableText(page)
  for(const token of text)assert.match(token,/^(Shots|Pots|[0-9]{1,3}|Space|Target|E)$/,'Unexpected copy at the practice table: '+text.join(' '))
  assert.equal(await page.locator('main.game.clean-view').count(),1)
  return text
}
async function visibleTableText(page){
  return page.locator('main.game').evaluate(main=>{
    const words=[],walker=document.createTreeWalker(main,NodeFilter.SHOW_TEXT)
    for(let node;node=walker.nextNode();){
      const el=node.parentElement
      if(!el||!node.textContent.trim()||el.closest('canvas,script,style,svg'))continue
      const range=document.createRange();range.selectNodeContents(node)
      const r=range.getBoundingClientRect()
      if(r.width<=1||r.height<=1||r.right<=0||r.bottom<=0||r.top>=innerHeight||r.left>=innerWidth)continue
      let visible=true
      for(let n=el;n&&n!==document.documentElement;n=n.parentElement){
        const c=getComputedStyle(n)
        if(c.display==='none'||c.visibility==='hidden'||Number(c.opacity)<.02){visible=false;break}
      }
      if(visible)words.push(node.textContent.trim())
    }
    return words
  })
}
try{
  for(const backend of ['webgpu','webgl2']){
    const p=await browser.newPage({viewport:{width:1500,height:960},reducedMotion:'reduce'})
    const errors=[];p.on('pageerror',e=>errors.push(e.message))
    const button=name=>p.getByRole('button',{name,exact:true})
    const snap=async name=>output&&p.screenshot({path:join(output,backend+'-'+name+'.jpg'),quality:91,type:'jpeg'})
    await p.goto(root+'?backend='+backend)
    await enterRookie(p);await p.locator('[data-cue-command=play]').waitFor()
    assert.equal(await button('Online').count(),1)
    const gpu=await p.locator('canvas').getAttribute('data-graphics')
    assert.equal(gpu,backend==='webgpu'?'WebGPU':'WebGL 2')
    await trainingTable(p,'pool','opening',true)
    await p.waitForFunction(()=>!document.querySelector('.title-screen,.boot-screen,.venue-intro')&&document.querySelector('.strike:enabled'))
    await p.waitForTimeout(400)
    const addressLabels=await checkPracticeHUD(p)
    assert.equal(await p.locator('.venue-bug').evaluate(e=>Number(getComputedStyle(e).opacity)),0)
    await snap('broadcast')
    const idle=await p.screenshot();await p.waitForTimeout(420);assert.equal(Buffer.compare(idle,await p.screenshot()),0)
    await p.keyboard.press('h')
    await p.getByRole('region',{name:'Practice scoreboard'}).waitFor()
    assert.equal(await p.evaluate(()=>localStorage.getItem('rookie-table-details')),'shown')
    await p.keyboard.press('h')
    await p.mouse.move(1100,110)
    await p.waitForFunction(()=>getComputedStyle(document.querySelector('.venue-bug')).opacity==='1')
    await checkPracticeHUD(p)
    await p.keyboard.press('c');await p.keyboard.press('c')
    await p.waitForTimeout(190);await snap('cue')
    await p.keyboard.press('Space')
    await p.waitForFunction(()=>document.querySelector('.pot-count')?.textContent==='01'&&document.querySelector('[data-cue-command=continue]'))
    await checkPracticeHUD(p)
    await p.keyboard.press('h')
    await button('Break a full rack').click()
    await p.waitForFunction(()=>document.querySelector('.strike:enabled')&&!document.querySelector('[data-cue-command=continue]'))
    await p.locator('canvas').focus()
    await p.keyboard.press('h')
    await p.keyboard.press('c');await p.waitForTimeout(220);await snap('rack')
    await p.keyboard.press('Space')
    await p.waitForFunction(()=>document.querySelector('.game.in-motion'))
    await p.waitForFunction(()=>document.querySelector('.shot-count')?.textContent==='01'&&!document.querySelector('.game.in-motion'))
    await p.keyboard.press('Escape');await button('Multiplayer').click()
    await button('Pass and play').waitFor();await button('Invite a friend').waitFor();await snap('friends')
    await button('Pass and play').click()
    await p.locator('.discipline-select').filter({has:p.getByRole('heading',{name:'Snooker',exact:true})}).getByRole('button',{name:/Two players/}).click()
    await p.locator('[data-cue-command=take-turn]').click()
    await p.waitForFunction(()=>document.querySelector('.match-active .strike:enabled')&&!document.querySelector('.venue-intro'))
    assert.ok((await visibleTableText(p)).length>0)
    assert.equal(await p.locator('.match-board.tv-board').isVisible(),true)
    await snap('snooker')
    await button('Score and table controls').click()
    await p.getByRole('region',{name:'Match scoreboard'}).waitFor()
    assert.match(await p.locator('.match-board').innerText(),/Snooker/i)
    await button('Pause menu').click();await button('Multiplayer').click();await button('Invite a friend').click()
    await p.getByRole('heading',{name:'Invitation table'}).waitFor()
    await button('Join with an invitation').click()
    await p.getByRole('heading',{name:'Join a table'}).waitFor()
    assert.deepEqual(errors,[])
    const release=await p.locator('meta[name="rookie-build"]').getAttribute('content',{timeout:1200}).catch(()=>null)
    runs.push({release,backend:gpu,viewport:[1500,960],visibleOverlayLabelsAtAddress:addressLabels,idleImageIdentical:true,guidedPots:1,breakSettled:true,sharedScreenSnooker:true,invitationEntry:true,errors})
    await p.close()
  }
  if(output)await writeFile(join(output,'checks.json'),JSON.stringify(runs,null,2)+'\n')
  console.log(JSON.stringify(runs))
}finally{await browser.close()}
