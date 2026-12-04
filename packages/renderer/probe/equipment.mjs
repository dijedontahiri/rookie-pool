import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { cpus, release } from 'node:os'
import { chromium } from 'playwright-core'
const out = process.env.ROOKIE_EQUIPMENT_EVIDENCE
if (!out) throw Error('Set ROOKIE_EQUIPMENT_EVIDENCE to the evidence directory')
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-webgpu'] })
const report = {
  device: cpus()[0].model,
  os: release(),
  browser: browser.version(),
  viewport: '1920 × 1080, DPR 1',
  samples: [],
}
try {
  for (const backend of ['webgpu', 'webgl2']) {
    const page = await browser.newPage({
      viewport: { width: 1920, height: 1080 },
      reducedMotion: 'reduce',
    })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto('http://127.0.0.1:5194/packages/renderer/probe/?sport=snooker&backend=' + backend)
    await page.waitForFunction(() => !!window.rookieProbe, null, { timeout: 90000 })
    const geometry = await page.evaluate(async () => {
      const t = window.rookieProbe,
        ball = { id: 0, x: 0, y: 0.25, pocketed: false },
        aim = { angle: 0, top: 0, side: 0, power: 0.5, visible: true, guide: false }
      t.setBalls([ball])
      t.setAim(aim)
      t.presentFrame()
      const open = window.rookieInspectRest()
      t.setBalls([ball, { ...ball, id: 1, y: -0.25 }])
      t.presentFrame()
      const obstructed = window.rookieInspectRest().deployed
      t.setBalls([{ ...ball, y: -1.4 }])
      t.presentFrame()
      const nearRail = window.rookieInspectRest().deployed
      t.setBalls([ball])
      t.setAim({ ...aim, lift: 0.02 })
      t.presentFrame()
      return { open, obstructed, nearRail, lifted: window.rookieInspectRest().deployed }
    })
    assert.equal(geometry.open.deployed, true)
    assert.equal(geometry.obstructed, false)
    assert.equal(geometry.nearRail, false)
    assert.equal(geometry.lifted, false)
    assert.ok(
      Math.abs(geometry.open.anchors.foot_left[1]) < 1e-6 &&
        Math.abs(geometry.open.anchors.foot_right[1]) < 1e-6,
    )
    assert.equal(geometry.open.cueAnchors.tip_contact, 0)
    assert.equal(geometry.open.cueAnchors.extension_anchor, 1.473)
    if (backend === 'webgpu') {
      for (const detail of ['rest', 'pocket']) {
        await page.evaluate(async (part) => {
          const view = window.rookieProbe
          await view.setCamera('cue')
          view.setBalls(
            part === 'rest'
              ? [{ id: 0, x: 0, y: 0.25, pocketed: false }]
              : [{ id: 21, x: 0.787, y: 1.605, pocketed: false }],
          )
          view.setAim({ angle: 0, top: 0, side: 0, power: 0.5, visible: part === 'rest', guide: false })
          await view.whenPresented()
          window.rookieEquipmentInsert(part)
        }, detail)
        await page.screenshot({
          path: out + '/' + (detail === 'rest' ? 'Rest-in-play' : 'Snooker-pocket') + '.jpg',
          quality: 92,
        })
      }
    }
    await page.evaluate(() => window.rookieProbe.setCamera('broadcast'))
    const list = []
    for (const quality of ['performance', 'balanced', 'high']) {
      const diagnostics = await page.evaluate(async (quality) => {
        const { setPictureMode } = await import('/packages/renderer/src/quality.ts')
        setPictureMode(quality)
        await new Promise((r) => setTimeout(r, 550))
        window.rookieProbe.presentFrame()
        return window.rookieProbe.diagnostics()
      }, quality)
      assert.equal(diagnostics.quality, quality)
      assert.equal(diagnostics.backend, backend === 'webgpu' ? 'WebGPU' : 'WebGL 2')
      const trace = await page.evaluate(() => window.rookieDenseBreak())
      await page.waitForTimeout(420)
      const start = await page.evaluate(() => window.rookieProbe.diagnostics().frames)
      await page.waitForTimeout(1000)
      const idle = (await page.evaluate(() => window.rookieProbe.diagnostics().frames)) - start
      assert.equal(idle, 0)
      list.push({ quality, diagnostics, trace, idleFramesInOneSecond: idle })
      console.log(
        backend,
        quality,
        diagnostics.width,
        diagnostics.height,
        trace.framesSampled,
        trace.frameIntervalMs,
        trace.mainRenderMs,
      )
    }
    assert.equal(new Set(list.map((d) => d.trace.hash)).size, 1)
    assert.deepEqual(errors, [])
    report.samples.push({ backend, geometry, list })
    await page.close()
  }
  assert.equal(report.samples[0].list[0].trace.hash, report.samples[1].list[0].trace.hash)
  await writeFile(out + '/renderer-measurements.json', JSON.stringify(report, null, 2) + '\n')
} finally {
  await browser.close()
}
