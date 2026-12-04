import {trainingTable} from './entry.mjs'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { cpus, release } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

const base = process.env.ROOKIE_URL ?? 'http://127.0.0.1:4176/'
const out = process.env.ROOKIE_VENUE_EVIDENCE
if (!out) throw Error('Set ROOKIE_VENUE_EVIDENCE to the capture directory.')
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-webgpu'] })
const report = { os: release(), device: cpus()[0].model, chrome: browser.version(), runs: [] }
try {
  for (const backend of ['webgpu', 'webgl2']) {
    const ctx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
      reducedMotion: 'reduce',
    })
    const p = await ctx.newPage(),
      errors = [],
      outside = new Set()
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('request', (req) => {
      if (/^https?:/.test(req.url()) && new URL(req.url()).origin !== new URL(base).origin)
        outside.add(req.url())
    })
    await p.addInitScript(() => {
      window.venueCounters = { frames: 0, jobs: 0 }
      window.shotFrames = []
      const raf = window.requestAnimationFrame.bind(window),
        send = Worker.prototype.postMessage
      window.requestAnimationFrame = (fn) =>
        raf((t) => {
          window.venueCounters.frames++
          if (document.querySelector('main.in-motion') && window.shotFrames.at(-1) !== t)
            window.shotFrames.push(t)
          fn(t)
        })
      Worker.prototype.postMessage = function (...args) {
        window.venueCounters.jobs++
        return send.apply(this, args)
      }
    })
    const btn = (name) => p.getByRole('button', { name, exact: true })
    const shoot = btn('Shoot'),
      board = p.getByRole('region', { name: 'Match scoreboard' })
    const ready = () =>
      p.waitForFunction(
        () =>
          !!document.querySelector('.strike:enabled') &&
          !document.querySelector('.venue-intro,.boot-screen,.recovery'),
      )
    const venue = () => p.locator('canvas[data-venue]').getAttribute('data-venue')
    const frame = (name) =>
      p.screenshot({ path: join(out, backend + '-' + name + '.jpg'), quality: 92 })
    const counter = () => p.evaluate(() => ({ ...window.venueCounters }))
    const beginSample = () =>
      p.evaluate(() => {
        window.shotFrames = []
      })
    const cadence = () =>
      p.evaluate(() => {
        const frames = window.shotFrames
        const intervals = frames
          .slice(1)
          .map((t, i) => t - frames[i])
          .sort((a, b) => a - b)
        const quantile = (fraction) =>
          Math.round(100 * intervals[Math.floor((intervals.length - 1) * fraction)]) / 100
        return { samples: intervals.length, medianMs: quantile(0.5), p95Ms: quantile(0.95) }
      })
    async function openTour(live) {
      if (live) await btn('Pause menu').click()
      await btn('Venues').click()
      await btn('Use venue').waitFor()
    }
    async function preview(name) {
      await btn('Preview ' + name).click()
      await p.waitForFunction(() => !!document.querySelector('.pick-venue:enabled'))
    }
    async function match(name, live) {
      if (live) await btn('Pause menu').click()
      await btn('Multiplayer').click();await btn('Pass and play').click()
      await p
        .locator('.discipline-select')
        .filter({ has: p.getByRole('heading', { name }) })
        .getByRole('button', { name: /Two players/ })
        .click()
      await ready()
      const details=btn('Score and table controls')
      if(await details.getAttribute('aria-pressed')==='false')await details.click()
      await board.waitFor()
    }
    await p.goto(base + '?backend=' + backend)
    await btn('My player').click()
    await p.getByLabel('Display name').fill('Morgan Vale')
    await p.locator('.country-current').click()
    await p.getByLabel('Search countries').fill('North Macedonia')
    await p.locator('.countries button').filter({ hasText: 'North Macedonia' }).click()
    await btn('Save player').click()
    await btn('Player saved').waitFor()
    await btn('Back to clubhouse').click()
    await openTour(false)
    const entryVenue=await venue()
    await preview('Velvet Club')
    assert.equal(await venue(), 'club')
    await frame('velvet-club')
    await p.keyboard.press('ArrowRight')
    await p.waitForFunction(
      () =>
        document.querySelector('canvas[data-venue=foundry]') &&
        document.querySelector('.pick-venue:enabled'),
    )
    await p.keyboard.press('Escape')
    await p.waitForFunction(
      original => document.querySelector('canvas[data-venue]')?.getAttribute('data-venue') === original && !document.querySelector('.venue-tour'),
      entryVenue,
    )
    await openTour(false)
    await preview('Foundry Hall')
    await frame('foundry-hall')
    await btn('Use venue').click()
    assert.equal(await p.evaluate(() => localStorage.getItem('rookie-venue')), 'foundry')
    await match('American 8-ball', false)
    assert.equal(await venue(), 'foundry')
    assert.match(await board.innerText(), /Racks/i)
    assert(await board.getByText('Morgan Vale', { exact: true }).isVisible())
    assert(await board.getByRole('img', { name: 'North Macedonia' }).isVisible())
    assert.equal(await board.locator('.rack-marble').count(), 15)
    const graphics = await p.locator('canvas[data-graphics]').getAttribute('data-graphics')
    assert.equal(graphics, backend === 'webgpu' ? 'WebGPU' : 'WebGL 2')
    await frame('pool-score')
    await p.waitForTimeout(850)
    const atRest = await counter()
    await p.waitForTimeout(1000)
    assert.deepEqual(await counter(), atRest, 'A still Foundry table continues to draw or submit jobs')
    await beginSample()
    await shoot.click()
    await p.locator('main.in-motion').waitFor()
    if (process.env.ROOKIE_PROFILE !== '1') await frame('pool-break')
    await p.locator('main.in-motion').waitFor({ state: 'detached' })
    await btn('Watch replay').waitFor()
    const foundryBreak = await cadence()
    const workerAfterBreak = (await counter()).jobs
    await openTour(true)
    await preview('Meridian Arena')
    await frame('meridian-arena')
    await btn('Use venue').click()
    assert.equal(await venue(), 'arena')
    assert.equal((await counter()).jobs, workerAfterBreak, 'Switching rooms resimulated a shot')
    await btn('Watch replay').click()
    await btn('Exit replay').waitFor()
    assert.equal(await venue(), 'foundry', 'Recorded room missing on review')
    assert(await board.getByText('Morgan Vale', { exact: true }).isVisible())
    assert(await board.getByRole('img', { name: 'North Macedonia' }).isVisible())
    await btn('Exit replay').click()
    assert.equal(await venue(), 'arena', 'Review changed the live venue')
    await match('Snooker', true)
    assert.match(await board.innerText(), /147 remaining/i)
    assert.match(await board.innerText(), /15 reds/i)
    await frame('snooker-score')
    const arenaWall = async (label) => {
      await openTour(true)
      await p.waitForTimeout(260)
      await frame(label)
      const crop = await p.screenshot({ clip: { x: 174, y: 83, width: 464, height: 204 } })
      await btn('Use venue').click()
      return crop.toString('base64')
    }
    const beforeWall = await arenaWall('arena-frame-opening')
    await p.locator('#power').focus()
    await p.keyboard.press('Home')
    await beginSample()
    await shoot.click()
    await p.locator('main.in-motion').waitFor()
    await p.locator('main.in-motion').waitFor({ state: 'detached' })
    const arenaFoul = await cadence()
    assert.match(await board.innerText(), /Foul \+4/i)
    const scores = await board.locator('.hud-side > b').allTextContents()
    assert.equal(scores.map(Number).sort().join(','), '0,4')
    await frame('snooker-foul')
    const afterWall = await arenaWall('arena-frame-penalty')
    const changedDigits = await p.evaluate(
      async ([a, b]) => {
        const read = async (encoded) => {
          const image = new Image()
          image.src = 'data:image/png;base64,' + encoded
          await image.decode()
          const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d')
          ctx.drawImage(image, 0, 0)
          return ctx.getImageData(0, 0, image.width, image.height).data
        }
        const [left, right] = await Promise.all([read(a), read(b)])
        const ink = (rgba, i) => rgba[i] > 135 && rgba[i + 1] > 120 && rgba[i + 1] - rgba[i + 2] > 19
        let change = 0
        for (let i = 0; i < left.length; i += 4) if (ink(left, i) !== ink(right, i)) change++
        return change
      },
      [beforeWall, afterWall],
    )
    assert(
      changedDigits > 25,
      'The amber digits on the arena wall must show the actual penalty in the 3D scene',
    )
    await btn('Play as left').click()
    await ready()
    for (const size of [
      { width: 844, height: 390 },
      { width: 390, height: 844 },
    ]) {
      await p.setViewportSize(size)
      await p.waitForTimeout(180)
      const bounds = await board.boundingBox(),
        instrument = await p.locator('.hud-instrument').boundingBox()
      assert(bounds && instrument && bounds.x >= 0 && bounds.x + bounds.width <= size.width)
      assert(
        bounds.x + bounds.width < instrument.x || bounds.y + bounds.height < instrument.y,
        'Score overlaps the cue controls',
      )
      assert((await board.locator('.board-player>span').last().boundingBox()).width >= 35)
      await frame(size.width === 390 ? 'portrait' : 'landscape')
    }
    await p.waitForTimeout(650)
    const arena = await counter()
    await p.waitForTimeout(1000)
    assert.deepEqual(await counter(), arena, 'A settled Arena frame continues to draw or submit jobs')
    await btn('Pause menu').click()
    await btn('Settings').click()
    await p.getByRole('tab',{name:'System',exact:true}).click()
    await p.getByRole('button', { name: /Save for offline/i }).click()
    await p
      .getByRole('dialog')
      .getByRole('button', { name: /Saved for offline/i })
      .waitFor({ timeout: 120000 })
    await btn('Close dialog').click()
    await p.waitForFunction(() => Boolean(navigator.serviceWorker.controller))
    await ctx.setOffline(true)
    await p.reload()
    await p.locator('[data-cue-command=enter-snooker]').waitFor()
    assert.equal(await venue(), 'arena')
    await openTour(false)
    await preview('Foundry Hall')
    await btn('Use venue').click()
    await trainingTable(p,'snooker','guided')
    await ready()
    await shoot.click()
    await p.waitForFunction(() => document.querySelector('.pot-count')?.textContent === '01')
    assert.equal(await venue(), 'foundry')
    assert.deepEqual(errors, [])
    assert.deepEqual([...outside], [])
    report.runs.push({
      backend: graphics,
      release: await p.locator('meta[name="rookie-build"]').getAttribute('content'),
      scores: scores.map(Number),
      arenaWallChangedDigitPixels: changedDigits,
      foundryPoolBreakIntervals: foundryBreak,
      arenaShortFoulIntervals: arenaFoul,
      recordedPlayerAndFlagOnReplay: true,
      previousRoomOnReplay: true,
      sameLiveRoomAfterReplay: true,
      selectionRetainedAfterReload: true,
      offlineArenaReload: true,
      offlineFoundrySnookerPot: true,
      idleWindowsMs: 1000,
      foundryIdleFrameDelta: 0,
      arenaIdleFrameDelta: 0,
      idleWorkerSubmissions: 0,
      externalRequests: [...outside],
      pageErrors: errors,
    })
    await ctx.close()
  }
  await writeFile(join(out, 'venues.json'), JSON.stringify(report, null, 2) + '\n')
  console.log(JSON.stringify(report))
} finally {
  await browser.close()
}
