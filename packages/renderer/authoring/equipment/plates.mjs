/** Render the original game meshes into static plates for devices without a 3D context. */
import { chromium } from 'playwright-core'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
const output = process.env.ROOKIE_ART_SCRATCH
if (!output) throw Error('Set ROOKIE_ART_SCRATCH to the external working directory for the plates.')
await mkdir(output, { recursive: true })
const url = new URL(process.env.ROOKIE_URL || 'http://127.0.0.1:4176/')
url.hash = 'equipment'
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-webgpu'] })
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  await page.goto(url.href)
  const canvas = page.locator('.equipment-canvas'),
    button = (name) => page.getByRole('button', { name, exact: true })
  await page.waitForFunction(
    () => document.querySelector('.equipment-canvas')?.dataset.ready === 'ready',
    null,
    { timeout: 35000 },
  )
  async function save(subject, name) {
    await page.waitForFunction(
      (s) => document.querySelector('.equipment-canvas').dataset.subject === s,
      subject,
    )
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    )
    await canvas.screenshot({
      path: join(output, name + '.png'),
      style: '.bench-family,.bench-gesture,.bench-views{visibility:hidden!important}',
    })
  }
  for (const sport of process.argv.includes('--rests') ? [] : ['snooker', 'pool']) {
    await button(sport === 'pool' ? 'Pool' : 'Snooker').click()
    for (const [id, name] of [
      ['house', 'House Standard'],
      ['meridian', 'Meridian'],
      ['tideline', 'Tideline'],
      ['nocturne', 'Nocturne'],
    ]) {
      await page.locator('.cue-strip button').filter({ hasText: name }).click()
      for (const view of ['Splice', 'Joint', 'Tip', 'Full cue']) {
        await button(view).click()
        await save(
          [sport, id, view].join('/'),
          ['bench', sport, id, view.toLowerCase().replace(' ', '-')].join('-'),
        )
      }
    }
  }
  await page.getByRole('button', { name: /Rest heads/ }).click()
  for (const [id, name] of [
    ['cross', 'Cross rest'],
    ['spider', 'Spider rest'],
    ['extended', 'Extended spider'],
    ['swan', 'Swan neck'],
  ]) {
    await page.locator('.cue-strip button').filter({ hasText: name }).click()
    await save(id, 'rest-' + id)
  }
} finally {
  await browser.close()
}
