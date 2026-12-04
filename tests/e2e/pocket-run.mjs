import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { enterRookie } from './entry.mjs'

const browser = await chromium.launch({channel:'chrome',args:['--enable-unsafe-webgpu']})
const page = await browser.newPage({viewport:{width:1440,height:900},serviceWorkers:'block'})
const out = process.env.ROOKIE_JOURNEY_EVIDENCE
const errors = []
page.on('pageerror', error => errors.push(error.message))
page.setDefaultTimeout(45000)
const cmd = id => page.locator('[data-cue-command="'+id+'"]')
const board = page.getByRole('region',{name:'Pocket Run score'})
const canvas = page.locator('.world canvas')
async function play(turns = 0) {
  await page.locator('.strike:enabled').waitFor()
  await canvas.focus()
  for (let i=0; i<Math.abs(turns); i++) await page.keyboard.press(turns>0?'ArrowLeft':'ArrowRight')
  await page.keyboard.press('Space')
  await cmd('finish-roll').click()
  await cmd('continue').waitFor()
  return board.innerText()
}
async function openRun() {
  await enterRookie(page)
  await cmd('pocket-run').click()
  await board.waitFor()
}
try {
  await page.goto(process.env.ROOKIE_URL??'http://127.0.0.1:4176/')
  await openRun()
  if(out){await mkdir(out,{recursive:true});await page.screenshot({path:join(out,'pocket-run.jpg'),quality:90})}
  assert.match(await play(),/First try\. \+2/)
  await cmd('continue').click()
  assert.match(await play(10),/Pocket missed/)
  await cmd('continue').click()
  assert.match(await play(-15),/Recovered\. \+1/)
  await cmd('continue').click()
  assert.match(await play(-1),/Run complete/)
  await board.getByText('Personal best 5 / 6').waitFor()
  if(out)await page.screenshot({path:join(out,'pocket-run-result.jpg'),quality:90})
  await cmd('continue').click()
  assert.match(await board.innerText(),/Corner opener/)
  for(const station of [0,1,2]){
    await play(20);await cmd('continue').click()
    const feedback=await play()
    if(station===2)assert.match(feedback,/Run complete/)
    else await cmd('continue').click()
  }
  assert.match(await board.innerText(),/Personal best 5 \/ 6/)
  await cmd('finish-run').click()
  await page.reload();await openRun()
  assert.match(await play(),/First try\. \+2/)
  await cmd('continue').click();await play(-5);await cmd('continue').click();await play(-1)
  await board.getByText('Personal best 6 / 6').waitFor()
  assert.deepEqual(errors,[])
  console.log('Pocket Run passed: three called pockets, retry with retained aim, six misses, replaying the run, best score and exit.')
} finally {
  await browser.close()
}
