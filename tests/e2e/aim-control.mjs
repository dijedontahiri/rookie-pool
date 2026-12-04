import {trainingTable} from './entry.mjs'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createLayout, TABLES, guidedAim } from '../../packages/domain/index.ts'
const url = process.env.ROOKIE_URL ?? 'http://127.0.0.1:4175',
  out = process.env.ROOKIE_STROKE_EVIDENCE
if (!out) throw Error('Set ROOKIE_STROKE_EVIDENCE')
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    reducedMotion: 'no-preference',
  })
  await page.addInitScript(() => {
    window.acceptedInputs = []
    const send = Worker.prototype.postMessage
    Worker.prototype.postMessage = function (m, ...rest) {
      if (m?.shot && m?.balls) window.acceptedInputs.push(m.shot)
      return send.call(this, m, ...rest)
    }
  })
  await page.goto(url)
  await trainingTable(page)
  const active = () =>
    page.waitForFunction(
      () =>
        !document.querySelector('.venue-intro,.boot-screen,.recovery') &&
        !!document.querySelector('button.strike:not(:disabled)'),
    )
  await active()
  const details=page.getByRole('button',{name:'Score and table controls',exact:true})
  if(await details.getAttribute('aria-pressed')==='false')await details.click()
  const shoot = page.getByRole('button', { name: 'Shoot', exact: true })
  const trial = async () => {
    const n = await page.evaluate(() => window.acceptedInputs.length)
    await shoot.click()
    await page.waitForFunction((n) => window.acceptedInputs.length > n, n)
    await page.getByRole('button', { name: 'Retry shot' }).waitFor()
    const angle = await page.evaluate(() => window.acceptedInputs.at(-1).aimRadians)
    await page.getByRole('button', { name: 'Retry shot' }).click()
    await active()
    return angle
  }
  await page.getByRole('button',{name:'Camera: Player',exact:true}).click()
  await page.waitForFunction(()=>!document.querySelector('canvas[data-travelling]'))
  const camera = page.getByRole('button', { name: 'Camera: Broadcast', exact: true })
  await camera.click()
  // Both ends of this drag occur during the lens move, so the committed aim must stay at its original value.
  await page.mouse.move(800, 450)
  await page.mouse.down()
  await page.mouse.move(1010, 330, { steps: 2 })
  await page.mouse.up()
  await page.waitForTimeout(650)
  const original = await trial()
  assert(Math.abs(original - guidedAim('pool')) < 1e-9)
  const table = TABLES.pool,
    white = createLayout('pool', 'guided').find((b) => b.id === 0),
    aspect = 1440 / 900
  const k = 900 / (2 * 1.065 * Math.max(table.width / 2 + 0.18, (table.length / 2 + 0.18) / aspect))
  const px = 720 + (white.y + 0.00001) * k,
    py = 450 + white.x * k
  const start = { x: px + 180, y: py },
    end = { x: px + 96, y: py + 87 }
  const click = async () => {
    await page.mouse.click(start.x, start.y)
  }
  const drag = async () => {
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    await page.mouse.move(end.x, end.y, { steps: 8 })
    await page.mouse.up()
  }
  await click()
  const clickAngle = await trial()
  assert(Math.abs(clickAngle) < 0.008)
  await click()
  await drag()
  const normal = await trial()
  await click()
  await page.keyboard.down('Shift')
  await drag()
  await page.keyboard.up('Shift')
  const fine = await trial()
  const expected = Math.atan2(-87, 96)
  assert(Math.abs(normal - expected) < 0.02)
  assert(Math.abs(fine - expected * 0.08) < 0.01)
  await page.getByRole('button', { name: 'Camera: Overhead' }).click()
  await page.waitForTimeout(650)
  await page.mouse.move(770, 510)
  await page.mouse.down()
  await page.mouse.move(814, 510, { steps: 6 })
  await page.mouse.up()
  const cue = await trial()
  assert(Math.abs(cue - (fine - 44 * 0.0032)) < 0.008)
  await writeFile(
    path.join(out, 'mouse-aim.json'),
    JSON.stringify(
      {
        original,
        clickAngle,
        worldRayDrag: normal,
        expectedWorldRayDrag: expected,
        fineRayDrag: fine,
        cueYawDrag: cue,
        ignoredDuringCameraTransition: true,
      },
      null,
      2,
    ) + '\n',
  )
  console.log({ original, clickAngle, normal, fine, cue })
} finally {
  await browser.close()
}
