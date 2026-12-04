import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { cpus } from 'node:os'
import { chromium } from 'playwright-core'
import { enterRookie, trainingTable } from './entry.mjs'
const root = process.env.ROOKIE_URL || 'http://127.0.0.1:4176/',
  out = process.env.ROOKIE_EQUIPMENT_EVIDENCE
if (!out) throw Error('Set ROOKIE_EQUIPMENT_EVIDENCE for the captures')
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-webgpu'] })
const report = { browser: browser.version(), device: cpus()[0].model, runs: [] }
const digest = (buf) => createHash('sha256').update(buf).digest('hex')
try {
  for (const backend of ['webgpu', 'webgl2']) {
    const ctx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: 'reduce',
    })
    const page = await ctx.newPage(),
      errors = [],
      network = new Set()
    page.setDefaultTimeout(30000)
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('response', (res) => {
      if (res.status() >= 400) errors.push(res.status() + ' ' + new URL(res.url()).pathname)
    })
    page.on('request', (req) => {
      if (/^https?:/.test(req.url()) && new URL(req.url()).origin !== new URL(root).origin)
        network.add(req.url())
    })
    const url = new URL(root)
    url.searchParams.set('backend', backend)
    url.hash = 'equipment'
    const button = (name) => page.getByRole('button', { name, exact: true }),
      byId = (id) => page.locator('[data-cue-command="' + id + '"]')
    const canvas = page.locator('.equipment-canvas'),
      world = page.locator('.world canvas').first()
    const ready = () =>
      page.waitForFunction(
        () => document.querySelector('.equipment-canvas')?.dataset.ready === 'ready',
        null,
        { timeout: 50000 },
      )
    const shot = (label) =>
      page.screenshot({ path: join(out, label + '.jpg'), quality: 90, type: 'jpeg' })
    const waitView = (subject) =>
      page.waitForFunction(
        (s) => document.querySelector('.equipment-canvas')?.dataset.subject === s,
        subject,
      )
    const settle = () =>
      page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))))
    await page.goto(url.href)
    await enterRookie(page)
    await ready()
    assert.equal(await canvas.getAttribute('data-graphics'), backend === 'webgpu' ? 'WebGPU' : 'WebGL 2')
    await button('Equipped').waitFor()
    await byId('shelf-meridian').click()
    assert.equal(await button('Buy & equip · 90 CR').getAttribute('data-cue-command'), 'equip-finish')
    await button('Buy & equip · 90 CR').click()
    await button('Equipped').waitFor()
    await page.waitForFunction(
      () => document.querySelector('.world canvas')?.dataset.cueFinish === 'meridian',
    )
    assert.equal((await page.locator('.credit-balance').innerText()).replace(/\s/g, ''), '10CR')
    await byId('shelf-nocturne').click()
    assert.equal(await button('Buy & equip · 280 CR').isDisabled(), true)
    await byId('collection-locker').click()
    assert.equal(await page.locator('.cue-strip button').count(), 2)
    await byId('shelf-house').focus()
    await page.keyboard.press('ArrowRight')
    await waitView('snooker/meridian/Splice')
    await byId('collection-all').click()
    await settle()
    if (backend === 'webgpu') await shot('Equipment-shop')
    const images = []
    for (const v of ['Splice', 'Joint', 'Tip', 'Full cue']) {
      await button(v).click()
      await waitView('snooker/meridian/' + v)
      await settle()
      images.push(digest(await canvas.screenshot()))
    }
    assert.equal(new Set(images).size, 4)
    await byId('bench-pool').click()
    await button('Splice').click()
    await waitView('pool/meridian/Splice')
    await settle()
    const bounds = await canvas.boundingBox(),
      x = bounds.x + bounds.width * 0.56,
      y = bounds.y + bounds.height * 0.53
    await page.mouse.move(x, y)
    const before = digest(await canvas.screenshot())
    await page.mouse.down()
    await page.mouse.move(x + 85, y + 38, { steps: 8 })
    await page.mouse.up()
    await page.mouse.wheel(0, -120)
    await settle()
    assert.notEqual(digest(await canvas.screenshot()), before)
    await canvas.focus()
    await page.keyboard.press('Home')
    await settle()
    const frames = Number(await canvas.getAttribute('data-frames'))
    await page.waitForTimeout(1000)
    assert.equal(Number(await canvas.getAttribute('data-frames')) - frames, 0)
    await byId('collection-tools').click()
    const tools = []
    for (const id of ['cross', 'spider', 'extended', 'swan']) {
      await byId('shelf-' + id).click()
      await waitView(id)
      await settle()
      tools.push(digest(await canvas.screenshot()))
    }
    assert.equal(new Set(tools).size, 4)
    if (backend === 'webgpu') await shot('Workshop-rest')
    const layouts = []
    for (const [width, height] of [
      [1440, 900],
      [1024, 768],
      [844, 390],
      [390, 844],
    ]) {
      await page.setViewportSize({ width, height })
      await settle()
      const boxes = await page.evaluate(() => {
        const rect = (selector) => {
          const r = document.querySelector(selector).getBoundingClientRect()
          return { x: r.x, y: r.y, r: r.right, b: r.bottom }
        }
        return {
          heading: rect('.equipment-index h1'),
          canvas: rect('.workbench'),
          item: rect('.equipment-label h2'),
          last: rect('.equipment-strip button:last-child'),
          width: innerWidth,
          overflowing: document.querySelector('.equipment-gallery').scrollWidth > innerWidth,
        }
      })
      assert.equal(boxes.overflowing, false)
      assert.ok(boxes.last.r <= width + 0.5 && boxes.canvas.x >= 0)
      assert.ok(boxes.heading.r <= boxes.canvas.x + 1 || boxes.heading.b <= boxes.canvas.y + 1)
      layouts.push({ width, height, boxes })
      if (width === 390 && backend === 'webgpu') await shot('Equipment-portrait')
    }
    await page.setViewportSize({ width: 1440, height: 900 })
    await button('Back to clubhouse').click()
    assert.equal(new URL(page.url()).hash, '')
    await trainingTable(page, 'pool', 'guided')
    await page.waitForFunction(
      () =>
        !!document.querySelector('.strike:enabled') &&
        !document.querySelector('.boot-screen,.venue-intro,.recovery'),
    )
    await button('Pause menu').click()
    await button('Settings').click()
    await page.getByRole('tab',{name:'System',exact:true}).click()
    const q = page.getByRole('button', { name: /^Picture quality/ })
    for (const v of ['performance', 'balanced', 'high']) {
      await q.click()
      await page.waitForFunction(
        (value) => document.querySelector('.world canvas')?.dataset.quality === value,
        v,
      )
    }
    await page.getByRole('button', { name: /Save for offline/i }).click()
    await page.getByRole('button', { name: /Saved for offline/i }).waitFor({ timeout: 120000 })
    await button('Close dialog').click()
    await page.waitForFunction(() => !!navigator.serviceWorker.controller)
    await ctx.setOffline(true)
    await page.goto(url.href)
    await page.reload()
    await enterRookie(page)
    await ready()
    await button('Equipped').waitFor()
    await byId('collection-tools').click()
    await byId('shelf-extended').click()
    await waitView('extended')
    const release = await page.locator('meta[name=rookie-build]').getAttribute('content')
    const still = await page.evaluate(async () => {
      const t = await fetch('/circuit/bench-pool-nocturne-tip.webp')
      const bitmap = await createImageBitmap(await t.blob())
      return [t.status, bitmap.width, bitmap.height]
    })
    assert.equal(still[0], 200)
    assert.ok(still[1] > 500)
    await button('Back to clubhouse').click()
    await trainingTable(page, 'pool', 'guided')
    await page.waitForFunction(
      () =>
        !!document.querySelector('.strike:enabled') &&
        !document.querySelector('.boot-screen,.venue-intro,.recovery'),
    )
    await page.locator('.strike').click()
    await page.waitForSelector('main.in-motion')
    await page.waitForFunction(
      () => !!document.querySelector('.strike:enabled') && !document.querySelector('main.in-motion'),
      null,
      { timeout: 30000 },
    )
    assert.deepEqual(errors, [])
    assert.deepEqual([...network], [])
    report.runs.push({
      backend,
      release,
      layouts,
      distinctCameras: new Set(images).size,
      restHeads: new Set(tools).size,
      idleFrames: 0,
      offlineShot: true,
      offlinePlate: still,
    })
    await ctx.close()
    console.log(
      backend,
      'purchase, physical inspection, four rest heads, layouts, quality switches and offline stroke passed',
    )
  }
  const fallback = await browser.newContext({
    viewport: { width: 1000, height: 720 },
    reducedMotion: 'reduce',
  })
  await fallback.route('**/assets/equipment-studio-*.js', (r) => r.abort())
  const p = await fallback.newPage()
  await p.goto(root + '#equipment')
  await enterRookie(p)
  await p.waitForFunction(() => document.querySelector('.equipment-canvas')?.dataset.ready === 'photo')
  const plate = () => p.locator('.bench-photo').evaluate((el) => getComputedStyle(el).backgroundImage)
  const first = await plate()
  await p.getByRole('button', { name: 'Tip', exact: true }).click()
  assert.notEqual(await plate(), first)
  assert.match(await plate(), /house-tip.webp/)
  await fallback.unrouteAll()
  await p.getByRole('button', { name: 'Retry 3D' }).click()
  await p.waitForFunction(
    () => document.querySelector('.equipment-canvas')?.dataset.ready === 'ready',
    null,
    { timeout: 45000 },
  )
  report.retry = await p.locator('.equipment-canvas').getAttribute('data-ready')
  assert.equal(report.retry, 'ready')
  await fallback.close()
  await writeFile(join(out, 'shop-e2e.json'), JSON.stringify(report, null, 2) + '\n')
} finally {
  await browser.close()
}
