import {trainingTable} from './entry.mjs'
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const url = process.env.ROOKIE_URL ?? 'http://127.0.0.1:4176'
const report = { date: new Date().toISOString(), checks: [] }
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  report.browser = browser.version()
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
    reducedMotion: 'reduce',
  })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(() => {
    const state = (window.testState = {
      locked: true,
      blocked: 0,
      sources: 0,
      jobs: [],
      pointer: null,
    })
    const Native = AudioContext
    window.AudioContext = class extends Native {
      get state() {
        return state.locked ? 'suspended' : super.state
      }
      resume() {
        if (state.locked) {
          state.blocked++
          return Promise.reject(new DOMException('Gesture recovery fixture', 'NotAllowedError'))
        }
        return super.resume()
      }
    }
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args) {
      state.sources++
      return start.apply(this, args)
    }
    const post = Worker.prototype.postMessage
    Worker.prototype.postMessage = function (message, ...args) {
      if (message?.shot) state.jobs.push(message.shot)
      return post.call(this, message, ...args)
    }
    document.addEventListener('gotpointercapture', (e) => {
      state.pointer = e.pointerId
    })
  })
  const btn = (name) => page.getByRole('button', { name, exact: true })
  await page.goto(url)
  await trainingTable(page)
  await page.waitForFunction(() => document.querySelector('.strike:not(:disabled)'))
  const dial = await page.locator('.stroke-ring').boundingBox()
  await page.mouse.move(dial.x + dial.width * 0.52, dial.y + dial.height * 0.08)
  await page.mouse.down()
  await page.mouse.move(dial.x + dial.width * 0.65, dial.y + dial.height * 0.12)
  await page
    .locator('.stroke-ring')
    .evaluate((el) => el.releasePointerCapture(window.testState.pointer))
  await page.mouse.move(dial.x + dial.width * 0.82, dial.y + dial.height * 0.14)
  const captured = await page.locator('#power').inputValue()
  await page.mouse.move(420, 350)
  await page.mouse.up()
  assert.equal(await page.locator('#power').inputValue(), captured)
  assert.equal(await page.evaluate(() => testState.jobs.length), 0)
  report.checks.push({ id: 'ACC-011', lostCapture: true, powerAfterRelease: captured, solves: 0 })
  await page.locator('#power').fill('42')
  await btn('Camera: Broadcast').click()
  await btn('Camera: Overhead').waitFor()
  await btn('Controls help').click()
  await btn('Close dialog').click()
  assert.equal(await page.evaluate(() => testState.jobs.length), 0)
  report.checks.push({ id: 'ACC-012', cameraAndHelp: true, solves: 0 })
  await page.locator('canvas').focus()
  await page.keyboard.press('Space')
  await btn('Break a full rack').waitFor()
  const locked = await page.evaluate(() => ({
    sources: testState.sources,
    attempts: testState.blocked,
    solves: testState.jobs.length,
  }))
  assert.equal(locked.sources, 0)
  assert.equal(locked.solves, 1)
  assert(locked.attempts > 0)
  await page.evaluate(() => (testState.locked = false))
  await btn('Retry shot').click()
  await page.locator('canvas').focus()
  await page.keyboard.press('Space')
  await btn('Break a full rack').waitFor()
  const after = await page.evaluate(() => testState.sources)
  assert(after > 0)
  report.checks.push({ id: 'ACC-014', blockedShot: locked, recoveredSources: after })
  await btn('Watch replay').click()
  await page.locator('.replay-bar').getByRole('button', { name: 'Pause', exact: true }).click()
  const sources = await page.evaluate(() => testState.sources)
  for (const pos of ['.89', '.35', '.07', '.78', '.2', '.002'])
    await page.getByLabel('Replay timeline').fill(pos)
  await page.waitForTimeout(180)
  assert.equal(await page.evaluate(() => testState.sources), sources)
  report.checks.push({ id: 'ACC-015', pausedSeeks: 6, newSources: 0 })
  assert.deepEqual(errors, [])
  report.pageErrors = errors
  await writeFile(
    new URL('../../docs/evidence/gameplay/input-audio.json', import.meta.url),
    JSON.stringify(report, null, 2) + '\n',
  )
  console.log(report)
} finally {
  await browser.close()
}
