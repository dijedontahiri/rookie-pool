import {trainingTable} from './entry.mjs'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { TABLES, POOL_RACK_CURRENT } from '../../packages/domain/index.ts'
const origin = process.env.ROOKIE_URL ?? 'http://127.0.0.1:4175'
const evidence = process.env.ROOKIE_STROKE_EVIDENCE
if (!evidence) throw Error('Set ROOKIE_STROKE_EVIDENCE to the QA image and metrics directory')
await mkdir(evidence, { recursive: true })
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
})
const report = { origin, results: [] }
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    reducedMotion: 'no-preference',
  })
  const page = await context.newPage(),
    errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(origin)
  const manifest = await page.request.get(origin + '/offline.json')
  if (manifest.headers()['content-type']?.includes('application/json'))
    report.release = (await manifest.json()).id
  await trainingTable(page)
  await page.waitForFunction(
    () =>
      !document.querySelector('.venue-intro') && document.querySelector('.strike:not(:disabled)'),
  )
  const button = (name) => page.getByRole('button', { name, exact: true })
  await page.locator('.strike').click()
  await page.waitForFunction(() => performance.getEntriesByName('rookie:cue-follow').length > 0)
  const continuation = button('Break a full rack')
  await continuation.waitFor()
  const marks = await page.evaluate(() =>
    Object.fromEntries(
      ['impact', 'first-motion', 'cue-follow', 'cue-withdraw', 'cue-clear'].map((n) => {
        const m = performance.getEntriesByName('rookie:' + n).at(-1)
        return [n, m ? { time: m.startTime, detail: m.detail } : null]
      }),
    ),
  )
  for (const key of Object.keys(marks)) assert(marks[key], key)
  assert(
    marks['cue-follow'].detail.travelMm > 1 &&
      marks['cue-withdraw'].time > marks['cue-follow'].time,
  )
  assert(marks['cue-clear'].time > marks['cue-withdraw'].time)
  await page.screenshot({
    path: path.join(evidence, 'completed-opening.jpg'),
    type: 'jpeg',
    quality: 85,
  })
  await button('Watch replay').click()
  await page.locator('.replay-bar').getByRole('button', { name: 'Pause', exact: true }).click()
  await page.getByLabel('Replay timeline').fill('.016')
  await page.screenshot({
    path: path.join(evidence, 'opening-stroke.jpg'),
    type: 'jpeg',
    quality: 83,
  })
  await button('Exit replay').click()
  await continuation.click()
  await page.waitForFunction(
    () =>
      document.querySelector('.game.free-table') &&
      document.querySelector('.shot-count')?.textContent === '00',
  )
  async function sideBreakArchive(count) {
    const deadline = Date.now() + 30000
    await button('Retry shot').waitFor()
    while (Date.now() < deadline) {
      const entry = await page.evaluate(async (minimum) => {
        const db = await new Promise((ok, fail) => {
          const r = indexedDB.open('rookie-replays-v1', 2)
          r.onsuccess = () => ok(r.result)
          r.onerror = () => fail(r.error)
        })
        try {
          const rows = await new Promise((ok, fail) => {
            const r = db.transaction('replays').objectStore('replays').getAll()
            r.onsuccess = () => ok(r.result)
            r.onerror = () => fail(r.error)
          })
          const entries = rows.filter((e) => e.run.before.customName === 'Side break')
          if (entries.length < minimum) return null
          const { trace, before } = entries.sort(
            (a, b) => b.summary.createdAt - a.summary.createdAt,
          )[0].run
          return {
            initial: trace.initial,
            settled: trace.settled,
            draft: before.draft,
            hash: trace.resultHash,
            first: trace.events.find((e) => e.type === 'ball'),
            cushions: trace.events
              .filter((e) => e.type === 'cushion' && e.ball)
              .map(({ ball, other }) => ({ ball, other })),
            potted: trace.events.filter((e) => e.type === 'pocket').map((e) => e.ball),
          }
        } finally {
          db.close()
        }
      }, count)
      if (entry) return entry
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
    throw Error('Committed side break was not found in the replay archive')
  }
  assert.equal(await page.locator('#power').inputValue(), '86')
  assert(await page.locator('.strike').isEnabled())
  await page.locator('.strike').click()
  const firstBreak = await sideBreakArchive(1)
  const white = firstBreak.initial.find((b) => !b.id)
  assert(Math.abs(white.x - 0.455) < 1e-9 && white.y < -2.54 / 4)
  assert.equal(firstBreak.first.other, 2)
  const spread = firstBreak.initial.filter(
    (b) =>
      b.id && Math.hypot(firstBreak.settled[b.id].x - b.x, firstBreak.settled[b.id].y - b.y) > 0.1,
  ).length
  const rails = new Set(
    firstBreak.cushions
      .filter((e) => TABLES.pool.cushions[e.other].kind === 'rail')
      .map((e) => e.ball),
  )
  assert(spread >= 10 && rails.size >= 4 && !firstBreak.potted.includes(0))
  const diameter = 2 * TABLES.pool.radius
  let tangentPairs = 0
  const objects = firstBreak.initial.filter((b) => b.id !== 0)
  for (const [i, a] of objects.entries())
    for (const b of objects.slice(i + 1)) {
      if (Math.abs(Math.hypot(a.x - b.x, a.y - b.y) - diameter) < 1e-12) tangentPairs++
    }
  assert.equal(tangentPairs, 30)
  await button('Retry shot').click()
  assert.equal(await page.locator('#power').inputValue(), '86')
  const dial = await page.locator('[title="Drag around the ring to set power"]').boundingBox()
  await page.mouse.click(dial.x + dial.width * 0.9, dial.y + dial.height * 0.5)
  const editedPower = Number(await page.locator('#power').inputValue())
  assert.notEqual(editedPower, 86)
  await page.keyboard.down('Shift')
  await page.mouse.move(730, 430)
  await page.mouse.down()
  await page.mouse.move(765, 430, { steps: 7 })
  await page.mouse.up()
  await page.keyboard.up('Shift')
  await page.locator('.strike').click()
  const adjusted = await sideBreakArchive(2)
  assert.deepEqual(adjusted.initial, firstBreak.initial)
  assert.equal(adjusted.draft.power, editedPower)
  assert.notEqual(adjusted.draft.angle, firstBreak.draft.angle)
  assert.notEqual(adjusted.hash, firstBreak.hash)
  report.results.push({
    flow: 'Guided pot → side break → retry identical starting layout → mouse-adjusted second attempt',
    movedOver10cm: spread,
    objectRailCount: rails.size,
    firstBall: firstBreak.first.other,
    potted: firstBreak.potted,
    setupProfile: POOL_RACK_CURRENT,
    tangentPairs,
    initialCue: [white.x, white.y],
    startingPower: 86,
    editedPower,
    startingAngle: firstBreak.draft.angle,
    editedAngle: adjusted.draft.angle,
    firstTraceHash: firstBreak.hash,
    adjustedTraceHash: adjusted.hash,
    marks,
  })
  await button('Pause menu').click()
  await page.getByRole('button', { name: /Practice & drills/i }).click()
  await page.getByRole('button', { name: /Long pot/i }).click()
  await page.waitForFunction(
    () =>
      !document.querySelector('.venue-intro') && document.querySelector('.strike:not(:disabled)'),
  )
  await page.locator('.strike').click()
  const next = button('Next drill · Half-ball cut')
  await next.waitFor()
  await next.click()
  await page.getByRole('button',{name:'Score and table controls'}).click()
  await page.getByRole('heading', { name: 'Half-ball cut', exact: true }).waitFor()
  assert.equal(await page.locator('.shot-count').textContent(), '00')
  report.results.push({ flow: 'Long pot completed → next Half-ball cut drill' })
  const snooker = await browser.newPage({
    reducedMotion: 'reduce',
    viewport: { width: 1440, height: 900 },
  })
  snooker.on('pageerror', (e) => errors.push(e.message))
  await snooker.goto(origin)
  await trainingTable(snooker,'snooker','guided')
  await snooker.locator('.strike:enabled').click()
  await snooker.getByRole('button', { name: 'Open a full frame', exact: true }).click()
  await snooker.waitForFunction(
    () =>
      document.querySelector('.game.free-table') &&
      document.querySelector('.shot-count')?.textContent === '00',
  )
  assert.equal(await snooker.locator('#power').inputValue(), '42')
  report.results.push({ flow: 'Guided snooker pot → Open a full frame → normal snooker opening' })
  await snooker.close()
  assert.deepEqual(errors, [])
  await writeFile(
    path.join(evidence, 'follow-through.json'),
    JSON.stringify({ ...report, pageErrors: errors }, null, 2) + '\n',
  )
  console.log(JSON.stringify(report))
} finally {
  await browser.close()
}
