import {trainingTable} from './entry.mjs'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import {arrangePoolNumbers} from '../../packages/domain/pool-order.ts'
import {createLayout} from '../../packages/domain/index.ts'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
const url = process.env.ROOKIE_URL ?? 'http://127.0.0.1:4175',
  out = process.env.ROOKIE_STROKE_EVIDENCE
if (!out) throw Error('Set ROOKIE_STROKE_EVIDENCE')
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
      reducedMotion: 'reduce',
    }),
    errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const btn = (name) => page.getByRole('button', { name, exact: true })
  await page.addInitScript(()=>{
    window.poolSeeds=[]
    const random=crypto.getRandomValues.bind(crypto)
    crypto.getRandomValues=array=>{
      const result=random(array)
      if(array instanceof Uint32Array&&array.length===1)window.poolSeeds.push(array[0])
      return result
    }
  })
  await page.goto(url)
  await trainingTable(page)
  await btn('Shoot').waitFor()
  await page.waitForFunction(() => !document.querySelector('button.strike')?.disabled)
  await page.screenshot({ path: path.join(out, 'practice-hud.jpg'), quality: 86 })
  assert.equal(await page.locator('.hud-score').isVisible(),false)
  await btn('Score and table controls').click()
  const dial = await page.locator('.stroke-dial').boundingBox()
  const moveArc = (a) => ({
    x: dial.x + dial.width * (0.5 + 0.42 * Math.sin(a)),
    y: dial.y + dial.height * (0.5 - 0.42 * Math.cos(a)),
  })
  const a = moveArc(-1),
    b = moveArc(1)
  await page.mouse.move(a.x, a.y)
  await page.mouse.down()
  await page.mouse.move(b.x, b.y, { steps: 12 })
  await page.mouse.up()
  assert.equal(await page.locator('#power').inputValue(), '72')
  await page.locator('#power').focus()
  await page.keyboard.press('ArrowLeft')
  assert.equal(await page.locator('#power').inputValue(), '71')
  await page.locator('.spinball').focus()
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  assert.match(await page.locator('.reset-spin').innerText(), /top/i)
  await btn('Reset spin').click()
  assert.match(await page.locator('.reset-spin').innerText(), /centre/i)
  const initialGuide = await btn('Aim guide').getAttribute('aria-pressed')
  await btn('Aim guide').click()
  assert.equal(await btn('Aim guide').getAttribute('aria-pressed'), initialGuide === 'true' ? 'false' : 'true')
  await btn('Aim guide').click()
  assert.equal(await btn('Aim guide').getAttribute('aria-pressed'), initialGuide)
  const checkMatch = async (name, file, format) => {
    await btn('Pause menu').click()
    await btn('Multiplayer').click();await btn('Pass and play').click()
    const section = page
      .locator('.discipline-select')
      .filter({ has: page.getByRole('heading', { name }) })
    await section.getByRole('button', { name: format }).click()
    await page.waitForFunction(
      () =>
        !!document.querySelector('.strike:not(:disabled)') &&
        !document.querySelector('.venue-intro,.boot-screen,.recovery'),
    )
    const score = page.locator('.hud-score')
    await score.locator('.hud-side.active').waitFor()
    await page.waitForTimeout(450)
    await page.screenshot({ path: path.join(out, file), quality: 86 })
    assert.equal(await score.locator('.hud-side').count(), 2)
    assert.equal(await score.locator('.hud-side.active').count(), 1)
    for(const side of await score.locator('.hud-side').all()){
      const name=await side.locator('.board-player > span').last().boundingBox()
      const number=await side.locator(':scope > b').boundingBox()
      assert(name&&name.width>35&&number.width<55,'A name and its score must both be readable on each side')
    }
  }
  await checkMatch('American 8-ball', 'pool-hud.jpg', /Four players/)
  await btn('Shoot').click()
  await page.locator('.game.in-motion').waitFor()
  assert.equal(await page.locator('.hud-instrument').count(), 0)
  assert(await page.locator('.hud-score').isVisible())
  await page.screenshot({ path: path.join(out, 'pool-motion-hud.jpg'), quality: 84 })
  await page.waitForFunction(() => !document.querySelector('.game.in-motion'))
  const rackSeed=await page.evaluate(()=>window.poolSeeds.at(-1))
  assert(Number.isInteger(rackSeed))
  const archived=await page.waitForFunction(async()=>{
    const rows=await new Promise((resolve,reject)=>{
      const open=indexedDB.open('rookie-replays-v1',2)
      open.onerror=()=>reject(open.error)
      open.onsuccess=()=>{
        const db=open.result
        const read=db.transaction('replays','readonly').objectStore('replays').getAll()
        read.onsuccess=()=>{db.close();resolve(read.result)}
        read.onerror=()=>{db.close();reject(read.error)}
      }
    })
    return rows.find(entry=>entry.run.before.match?.sport==='pool')?.run.before.balls
  })
  const preShot=await archived.jsonValue()
  const coordinates=balls=>balls.map(({id,x,y})=>({id,x,y}))
  assert.deepEqual(coordinates(preShot),coordinates(arrangePoolNumbers(createLayout('pool','rack'),rackSeed,1)))
  await checkMatch('Snooker', 'snooker-hud.jpg', /Two players/)
  assert.match(await page.locator('.hud-ball-on').innerText(), /red on/i)
  await page.setViewportSize({ width: 844, height: 390 })
  await page.waitForTimeout(200)
  await page.screenshot({ path: path.join(out, 'landscape-hud.jpg'), quality: 86 })
  const score = await page.locator('.hud-score').boundingBox(),
    stroke = await page.locator('.hud-instrument').boundingBox()
  assert(
    score.x >= 0 &&
      score.x + score.width < stroke.x &&
      stroke.x + stroke.width <= 844 &&
      stroke.y + stroke.height <= 390,
  )
  assert.deepEqual(errors, [])
  await writeFile(
    path.join(out, 'hud.json'),
    JSON.stringify(
      {
        release: await page.locator('meta[name="rookie-build"]').getAttribute('content'),
        viewport: [1440, 900],
        checks: [
          'power arc drag 72%',
          'keyboard power 71%',
          'contact point via keyboard and reset',
          'guide toggle',
          'pool doubles score and active side',
          'actual local opening rack matches its observed seed, with the eight in the centre and mixed corner groups',
          'moving pool retains score only',
          'snooker ball on and break',
          '844×390 instrument bounds',
        ],
        localPoolSeed:rackSeed,
        score,
        stroke,
        errors,
      },
      null,
      2,
    ) + '\n',
  )
} finally {
  await browser.close()
}
