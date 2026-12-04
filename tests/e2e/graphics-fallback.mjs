import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
const out = process.env.ROOKIE_EQUIPMENT_EVIDENCE
if (!out) throw Error('Set ROOKIE_EQUIPMENT_EVIDENCE to the evidence directory.')
const root = process.env.ROOKIE_URL || 'http://127.0.0.1:4176/'
const rows = []
for (const software of [false, true]) {
  const browser = await chromium.launch({
    channel: 'chrome',
    args: software
      ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
      : ['--enable-unsafe-webgpu'],
  })
  try {
    const page = await browser.newPage({
      viewport: { width: 1024, height: 640 },
      reducedMotion: 'reduce',
    })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'gpu', {
        value: { requestAdapter: async () => null },
        configurable: true,
      })
    })
    const start = Date.now()
    await page.goto(root + '#equipment')
    await page.waitForFunction(
      () => document.querySelector('.world canvas')?.dataset.graphics === 'WebGL 2',
      null,
      { timeout: 75000 },
    )
    const table = page.locator('.world canvas').first(),
      canvas = page.locator('.equipment-canvas')
    const quality = await table.getAttribute('data-quality')
    const info = await table.evaluate((c) => {
      const g = c.getContext('webgl2'),
        ext = g.getExtension('WEBGL_debug_renderer_info')
      return ext ? g.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unreported'
    })
    if (software) {
      assert.match(info, /swiftshader/i)
      assert.equal(quality, 'performance')
      await page.getByRole('button', { name: 'Inspect in 3D' }).waitFor()
      await page.getByRole('button', { name: 'Tip', exact: true }).click()
      assert.match(
        await page.locator('.bench-photo').evaluate((el) => getComputedStyle(el).backgroundImage),
        /house-tip.webp/,
      )
      await page.getByRole('button', { name: 'Inspect in 3D' }).click()
    }
    await page.waitForFunction(
      () => document.querySelector('.equipment-canvas')?.dataset.ready === 'ready',
      null,
      { timeout: 90000 },
    )
    assert.equal(await canvas.getAttribute('data-graphics'), 'WebGL 2')
    await canvas.focus()
    await page.keyboard.press('ArrowRight')
    await page.getByRole('button', { name: 'Back to clubhouse' }).click()
    for (const id of ['training', 'train-pool', 'drill-guided'])
      await page.locator('[data-cue-command="' + id + '"]').click({ timeout: 90000 })
    await page.waitForFunction(
      () =>
        !!document.querySelector('.strike:enabled') &&
        !document.querySelector('.venue-intro,.boot-screen,.recovery'),
      null,
      { timeout: 90000 },
    )
    await page.locator('.strike').click()
    await page.waitForSelector('main.in-motion', { timeout: 30000 })
    await page.waitForFunction(
      () => !!document.querySelector('.strike:enabled') && !document.querySelector('main.in-motion'),
      null,
      { timeout: 60000 },
    )
    assert.deepEqual(errors, [])
    rows.push({
      software,
      renderer: info,
      quality,
      table: 'WebGL 2',
      studio: 'WebGL 2',
      completedStroke: true,
      flowWallClockMs: Date.now() - start,
    })
    console.log(rows.at(-1))
  } finally {
    await browser.close()
  }
}
await writeFile(join(out, 'fallback.json'), JSON.stringify(rows, null, 2) + '\n')
