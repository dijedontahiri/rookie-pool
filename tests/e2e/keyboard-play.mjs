import {trainingTable} from './entry.mjs'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { guidedAim, powerToSpeed } from '../../packages/domain/index.ts'
import { fineAimStep } from '../../packages/ui/cue-keys.ts'

const url = process.env.ROOKIE_URL ?? 'http://127.0.0.1:4176/'
const out = process.env.ROOKIE_INPUT_EVIDENCE
if (out) await mkdir(out, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-webgpu'] })
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  reducedMotion: 'reduce',
})
page.setDefaultTimeout(13000)
const errors = [],
  report = {}
page.on('pageerror', (e) => errors.push(e.message))
const key = (k) => page.keyboard.press(k)
const ready = () => page.waitForSelector('button.strike:enabled')
const count = () => page.evaluate(() => window.strokeInputs.length)
const strength = async () => Number(await page.locator('#power').inputValue())
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} differs from ${b}`)
const readDot = () =>
  page.locator('.spindot').evaluate((d) => [parseFloat(d.style.left), parseFloat(d.style.top)])
const screenshot = (name) =>
  out && page.screenshot({ path: join(out, name + '.jpg'), type: 'jpeg', quality: 85 })
async function navigate(target, move = 'Tab') {
  // Use the real focus order. No clicks or programmatic target.focus() in this journey.
  for (let i = 0; i < 55; i++) {
    if (await target.evaluate((b) => b === document.activeElement)) return
    await key(move)
  }
  throw Error('Could not reach ' + (await target.textContent()) + ' via ' + move)
}
const button = (name) => page.getByRole('button', { name, exact: true })
async function match(sport) {
  await key('Escape')
  await navigate(button('Multiplayer'),'ArrowDown')
  await key('Enter')
  const opt = button('Pass and play')
  await navigate(opt, 'ArrowDown')
  await key('Enter')
  if(sport==='American 8-ball'){await navigate(page.getByLabel('Tournament pool calls'));await key('Space')}
  const choose = page
    .locator('.discipline-select')
    .filter({ has: page.getByRole('heading', { name: sport, exact: true }) })
    .getByRole('button', { name: /Two players/ })
  await navigate(choose, 'ArrowDown')
  await key('Enter')
  await page.waitForSelector('.venue-intro,.boot-screen', { state: 'hidden' })
  await page.locator('.hud-score').waitFor()
}
try {
  await page.addInitScript(() => {
    window.strokeInputs = []
    window.inputWork = { frames: 0, workerMessages: 0 }
    const raf = window.requestAnimationFrame.bind(window)
    window.requestAnimationFrame = (fn) =>
      raf((t) => {
        window.inputWork.frames++
        fn(t)
      })
    const post = Worker.prototype.postMessage
    Worker.prototype.postMessage = function (w, ...rest) {
      window.inputWork.workerMessages++
      if (w?.balls && w?.shot) window.strokeInputs.push(w.shot)
      return post.call(this, w, ...rest)
    }
  })
  await page.goto(url)
  await page.locator('[data-cue-command=enter-snooker]').waitFor()
  await trainingTable(page,'pool','opening',true)
  await ready()
  assert.equal(await page.evaluate(() => document.activeElement.tagName), 'CANVAS')
  report.backend = await page.locator('canvas').getAttribute('data-graphics')
  if (new URL(url).searchParams.get('backend') === 'webgl2') assert.equal(report.backend, 'WebGL 2')
  assert.equal(await page.locator('.hud-score').isVisible(),false)
  await key('h')
  assert.equal(await page.locator('.hud-score').isVisible(),true)
  const prompt = await page.locator('.shot-feedback').innerText()
  assert.match(prompt, /aim.*power.*Space/i)
  await screenshot('keyboard-table')
  const start = await strength()
  const dial = page.getByLabel('Shot power', { exact: true })
  await navigate(dial)
  await key('ArrowRight')
  assert.equal(await strength(), start + 1)
  await key('w')
  await key('Space')
  assert.deepEqual(await readDot(), [50, 50])
  assert.equal(await count(), 0)
  await key('ArrowLeft')
  await navigate(page.locator('canvas'))
  report.nativeSliderKeyboard = true
  await page.keyboard.down('ArrowUp')
  await page.waitForTimeout(700)
  await page.keyboard.up('ArrowUp')
  const peak = await strength()
  assert.ok(peak > start + 15)
  await page.waitForTimeout(180)
  assert.equal(await strength(), peak)
  // Read counters outside the page. Playwright waits that poll on rAF would add callbacks here.
  await page.waitForTimeout(480)
  const idleStart = await page.evaluate(() => ({ ...window.inputWork }))
  await page.waitForTimeout(1000)
  const idleEnd = await page.evaluate(() => ({ ...window.inputWork }))
  assert.deepEqual(idleEnd, idleStart)
  report.idleAfterKeyRelease = {
    windowMs: 1000,
    animationFrameCallbacks: idleEnd.frames - idleStart.frames,
    workerPosts: idleEnd.workerMessages - idleStart.workerMessages,
  }
  await page.keyboard.down('ArrowDown')
  await page.waitForTimeout(260)
  await key('Escape')
  await page.keyboard.up('ArrowDown')
  await page.locator('dialog[open]').waitFor()
  const cancelled = await strength()
  await page.waitForTimeout(280)
  assert.equal(await strength(), cancelled)
  await key('Space') // the dialog handles this natively, and no shot may be sent
  if (await page.locator('dialog[open]').count()) await key('Escape')
  await ready()
  assert.equal(await count(), 0)
  for (let v = await strength(); v !== start; v += Math.sign(start - v))
    await key(v > start ? 'ArrowDown' : 'ArrowUp')
  assert.equal(await strength(), start)
  await key('w')
  await key('d')
  let [left, top] = await readDot()
  assert.ok(left > 50 && top < 50)
  await key('x')
  assert.deepEqual(await readDot(), [50, 50])
  await key('ArrowLeft')
  await key('Shift+ArrowLeft')
  await key('f')
  assert.equal(
    await page.locator('button[aria-label="Fine aim"]').getAttribute('aria-pressed'),
    'true',
  )
  await key('ArrowLeft')
  await key('f')
  await key('w')
  await key('d')
  await key('ArrowUp')
  const chosen = await strength()
  // A retriggered physical key cannot submit a second shot, even after settlement.
  await page.keyboard.down('Space')
  await page.keyboard.down('Space')
  assert.equal(await count(), 0)
  await page.keyboard.up('Space')
  await page.waitForFunction(() => window.strokeInputs.length === 1)
  const shot = await page.evaluate(() => window.strokeInputs[0])
  near(shot.aimRadians, guidedAim('pool') + 0.006 + 2 * fineAimStep)
  near(shot.cueSpeedMps, powerToSpeed(chosen))
  near(shot.tipTop, 0.08)
  near(shot.tipSide, 0.08)
  await page.waitForFunction(() => document.querySelector('.shot-count')?.textContent === '01')
  await page.keyboard.up('Space')
  assert.equal(await count(), 1)
  await key('p')
  await page.locator('.replay-bar').waitFor()
  await key('Escape')
  await page.locator('.replay-bar').waitFor({ state: 'detached' })
  await key('r')
  await ready()
  report.stroke = {
    startPower: start,
    heldPower: peak,
    requestedHoldMs: 700,
    powerWhenPaused: cancelled,
    heldRepeatCommits: 1,
    accepted: shot,
  }
  await key('?')
  await page.locator('.cue-key-settings').waitFor()
  const rebind = button('Rebind Shoot')
  await navigate(rebind, 'ArrowDown')
  await key('Enter')
  await key('q')
  assert.equal(await rebind.locator('kbd').textContent(), 'Q')
  assert.equal(await button('Rebind Call or nominate').locator('kbd').textContent(), 'Space')
  const nominate = button('Rebind Call or nominate')
  await navigate(nominate, 'ArrowDown')
  await key('Enter')
  await key('Space')
  assert.equal(await nominate.getAttribute('aria-pressed'), 'false')
  await screenshot('keyboard-settings')
  await key('Escape')
  await ready()
  await key('Space')
  assert.equal(await count(), 1)
  await page.reload()
  await page.locator('[data-cue-command=enter-snooker]').waitFor()
  await trainingTable(page,'pool','opening',true)
  await ready()
  await key('q')
  await page.waitForFunction(
    () =>
      window.strokeInputs.length === 1 &&
      document.querySelector('.pot-count')?.textContent === '01',
  )
  await navigate(button('Break a full rack'))
  await key('Enter')
  await ready()
  await navigate(page.locator('canvas'))
  await key('q')
  await page.waitForFunction(
    () =>
      window.strokeInputs.length === 2 &&
      document.querySelector('.shot-count')?.textContent === '01',
  )
  report.guideAndFullRackPlayed = true
  await key('?')
  await page.locator('.cue-key-settings').waitFor()
  const restore = button('Restore default keys')
  await navigate(restore, 'ArrowDown')
  await key('Enter')
  assert.equal(await rebind.locator('kbd').textContent(), 'Space')
  await key('Escape')
  await match('American 8-ball')
  await ready()
  await key('Space')
  await page.waitForSelector('button[data-cue-command=call]:enabled')
  await key('q')
  await page.getByRole('dialog', { name: 'Call a ball' }).waitFor()
  await key('ArrowRight')
  await key('Enter')
  await page.getByRole('dialog', { name: 'Call a pocket' }).waitFor()
  await key('ArrowRight')
  await key('Enter')
  await page.waitForSelector('dialog.table-picker', { state: 'detached' })
  await key('v')
  assert.equal(await button('Safety').getAttribute('aria-pressed'), 'true')
  await key('v')
  report.poolBallPocketAndSafety = true
  await match('Snooker')
  const place = page.locator('button[data-cue-command=place]')
  await place.waitFor()
  await key('b')
  await page.waitForSelector('[data-fit="clear"]')
  await key('ArrowRight')
  await key('Enter')
  await ready()
  await key('Space')
  await page.waitForFunction(() => window.strokeInputs.length === 4)
  report.snookerPlacementAndStroke = true
  assert.deepEqual(errors, [])
  Object.assign(report, {
    build: await page.locator('meta[name=rookie-build]').getAttribute('content'),
    browser: browser.version(),
    errors,
  })
  if (out) await writeFile(join(out, 'keyboard-play.json'), JSON.stringify(report, null, 2) + '\n')
  console.log(JSON.stringify(report, null, 2))
} catch (e) {
  console.error(
    'Keyboard play state:',
    await page.evaluate(() => ({
      focus: document.activeElement?.outerHTML.slice(0, 240),
      open: document.querySelector('dialog[open] h2')?.textContent,
      result: document.querySelector('.shot-feedback')?.textContent,
      shots: window.strokeInputs?.length,
    })),
  )
  throw e
} finally {
  await browser.close()
}
