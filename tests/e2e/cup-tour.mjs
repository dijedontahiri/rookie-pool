import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const root = process.env.ROOKIE_URL || 'http://127.0.0.1:4176/'
const evidence =
  process.env.ROOKIE_TOUR_EVIDENCE ||
  fileURLToPath(new URL('../../docs/evidence/circuit/', import.meta.url))
const shots = process.env.ROOKIE_TOUR_SNAPSHOTS || evidence
await Promise.all([mkdir(evidence, { recursive: true }), mkdir(shots, { recursive: true })])
const browser = await chromium.launch({
  channel: process.env.ROOKIE_CHROME_CHANNEL || 'chrome',
  args: ['--enable-unsafe-webgpu'],
})
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
})
const p = await context.newPage(),
  errors = [],
  remote = []
p.setDefaultTimeout(20000)
p.on('pageerror', (e) => errors.push(e.message))
p.on('request', (req) => {
  if (/^https?:/.test(req.url()) && new URL(req.url()).origin !== new URL(root).origin)
    remote.push(req.url())
})
const report = { browser: browser.version(), release: '', checks: [], strokes: [] }
const check = (name, detail = true) => {
  report.checks.push({ name, detail })
  console.log(name, detail)
}
const snap = async (name) => {
  await p
    .locator('.trophy-shelf img')
    .evaluateAll((images) => Promise.all(images.map((i) => i.decode())))
  await p.screenshot({ type: 'jpeg', quality: 81, path: path.join(shots, name + '.jpg') })
}
const button = (name, scope = p) => scope.getByRole('button', { name, exact: true })
const home = () => p.locator('.title-screen:not([hidden])').waitFor()
const back = async () => {
  await button('Back to clubhouse').click()
}
const titleReady = async () => {
  await home()
  await button('Cup Tour', p.locator('.title-actions')).waitFor()
}
const go = async (name) => {
  await button(name, p.locator('.title-actions')).click()
  await p.locator('.circuit-ui[open]').waitFor()
}
const profile = () =>
  p.evaluate(
    async () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('rookie-practice-v1', 1)
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result,
            read = db.transaction('practice').objectStore('practice').get('club-career-v1')
          read.onsuccess = () => {
            resolve(read.result)
            db.close()
          }
          read.onerror = () => reject(read.error)
        }
      }),
  )
const shoot = async (power = 42) => {
  const shot = p.locator('button.strike:not(.continuation-button):not(:disabled)')
  await shot.waitFor()
  if (power !== 42)
    await p.getByRole('slider', { name: 'Shot power', exact: true }).fill(String(power))
  const player = await p.locator('.cup-striker b').innerText(),
    station = await p.locator('.cup-striker small').innerText()
  await shot.click()
  await p.locator('dialog.cup-result[open]').waitFor()
  const heading = await p.locator('.result-copy h1').innerText()
  report.strokes.push({ player, station, power, heading })
  return heading
}
const advance = async () => {
  await p.locator('[data-cue-command="cup-advance"]').click()
  await p.locator('dialog.cup-result[open]').waitFor({ state: 'detached' })
}
const idle = async (canvas) => {
  await p.waitForFunction(
    () => Number(document.querySelector('.trophy-view canvas')?.dataset.frames) > 0,
  )
  await p.waitForTimeout(1250)
  const frames = await canvas.getAttribute('data-frames')
  await p.waitForTimeout(430)
  assert.equal(await canvas.getAttribute('data-frames'), frames)
  return Number(frames)
}
try {
  await p.goto(root)
  await titleReady()
  report.release = await p.locator('meta[name=rookie-build]').getAttribute('content')
  await p.waitForTimeout(1450)
  await snap('clubhouse')
  await go('My player')
  await p.getByLabel('Display name').fill('Alex Vale')
  await p.locator('.country-current').click()
  await p.getByRole('textbox', { name: 'Search countries' }).fill('macedonia')
  await p.locator('.countries button').filter({ hasText: 'North Macedonia' }).click()
  await button('Save player').click()
  await button('Player saved').waitFor()
  await snap('player')
  assert.deepEqual((await profile()).player, { name: 'Alex Vale', country: 'mk' })
  await back()
  await go('Cue shop')
  await p.locator('.cue-strip button').filter({ hasText: 'Meridian' }).click()
  await button('Buy & equip · 90 CR').click()
  await button('Equipped').waitFor()
  await p.waitForFunction(
    () => document.querySelector('.world canvas')?.dataset.cueFinish === 'meridian',
  )
  assert.equal((await profile()).credits, 10)
  await snap('cue-shop')
  await p.locator('.cue-strip button').filter({ hasText: 'Nocturne' }).click()
  assert.equal(await button('Buy & equip · 280 CR').isDisabled(), true)
  await back()
  check('Saved country identity, bought and equipped the live cue, rejected an unaffordable finish')
  await go('Cup Tour')
  for (const [name, id] of [
    ['Sheffield Invitational', 'sheffield'],
    ['Osaka Masters', 'osaka'],
    ['Skopje 8-Ball Open', 'vardar'],
  ]) {
    await p.locator('.event-strip button').filter({ hasText: name }).click()
    await p.getByRole('heading', { name, exact: true }).waitFor()
    await p.locator('.club-tour .trophy-film video[data-motion=complete]').waitFor()
    assert.ok(
      await p
        .locator('.club-tour .trophy-film video')
        .evaluate((v) => v.ended && v.duration > 1.3 && v.duration < 1.7),
    )
    if (id === 'vardar') await snap('cup-tour')
    await button('Inspect trophy').click()
    const canvas = p.locator('.trophy-view canvas[data-ready=ready]')
    await canvas.waitFor({ timeout: 30000 })
    const before = await idle(canvas)
    const box = await canvas.boundingBox()
    await p.mouse.move(box.x + box.width * 0.52, box.y + box.height * 0.46)
    await p.mouse.down()
    await p.mouse.move(box.x + box.width * 0.64, box.y + box.height * 0.49, { steps: 9 })
    await p.mouse.up()
    await p.waitForFunction(
      (frames) => Number(document.querySelector('.trophy-view canvas')?.dataset.frames) > frames,
      before,
    )
    if (id === 'vardar') await snap('trophy-inspection')
    check('3D inspection and idle stop · ' + name, {
      backend: await canvas.getAttribute('data-backend'),
      idleFrames: before,
    })
    await back()
  }
  await button('Enter solo cup').click()
  await p.locator('.venue-intro').waitFor({ state: 'detached' })
  const details=button('Score and table controls')
  await details.waitFor()
  if(await details.getAttribute('aria-pressed')==='false')await details.click()
  await p.locator('.cup-score').waitFor()
  await snap('cup-table')
  assert.equal(await shoot(1), 'Station missed')
  await advance()
  assert.equal(await shoot(), 'Station cleared')
  let career = await profile()
  assert.equal(career.runs['vardar/solo'].cleared, 1)
  await p.reload()
  await titleReady()
  await go('Cup Tour')
  await button('Resume solo cup').click()
  assert.match(await p.locator('.cup-striker').innerText(), /Station 2\/3/)
  assert.equal(await shoot(), 'Station cleared')
  await advance()
  assert.equal(await shoot(), 'Alex Vale')
  await p.locator('.award-film video[data-motion=complete]').waitFor()
  await snap('champion')
  await button('Inspect trophy').click()
  await p.locator('.trophy-view canvas[data-ready=ready]').waitFor()
  await back()
  career = await profile()
  assert.equal(career.credits, 170)
  assert.equal(career.honours.vardar.bestSolo, 4)
  await advance()
  await p.getByText('1 of 3 cups collected').waitFor()
  await snap('trophy-cabinet')
  check('Missed, retried, resumed after page reload and won the solo cup', {
    strokes: career.shots,
    credits: career.credits,
    best: career.honours.vardar.bestSolo,
  })
  await button('Enter Cup Tour').click()
  await button('Local knockout').click()
  for (const [i, name] of ['Sam North', 'Jun Ito', 'Lee Pike'].entries())
    await p.getByRole('textbox', { name: 'Player ' + (i + 2) + ' name' }).fill(name)
  await button('Start knockout').click()
  const win = new Map([
    ['First semifinal', 'Sam North'],
    ['Second semifinal', 'Jun Ito'],
    ['Final', 'Jun Ito'],
  ])
  for (let i = 0; i < 18; i++) {
    await p.locator('.cup-score').waitFor()
    await p.locator('.venue-intro').waitFor({ state: 'detached' })
    const fixture = await p.locator('.cup-score-title span').innerText(),
      player = await p.locator('.cup-striker b').innerText()
    assert.ok(win.has(fixture), fixture)
    if (i === 5) await snap('knockout-score')
    await shoot(win.get(fixture) === player ? 42 : 1)
    if (i === 5) {
      await back()
      await button('Knockout draw').click()
      await p.locator('.bracket-winner').waitFor()
      await snap('knockout-draw')
      await button('Resume knockout').click()
    } else if (i < 17) await advance()
  }
  assert.equal(await p.locator('.result-copy h1').innerText(), 'Jun Ito')
  career = await profile()
  assert.deepEqual(career.runs['vardar/knockout'].fixtures, [1, 2, 2])
  assert.equal(career.honours.vardar.wins, 1)
  assert.equal(career.credits, 170)
  check(
    'Four named players completed both semifinals and the final in 18 real strokes',
    career.runs['vardar/knockout'].fixtures,
  )
  await advance()
  await button('Results').click()
  await p.getByRole('heading', { name: 'Roll of honour' }).waitFor()
  assert.match(await p.locator('.cup-history').innerText(), /Jun Ito/)
  assert.match(await p.locator('.cup-history').innerText(), /3 – 0/)
  await back()
  await back()
  await titleReady()
  await p.setViewportSize({ width: 390, height: 844 })
  await snap('phone-home')
  await go('Cup Tour')
  await p.waitForTimeout(1150)
  await snap('phone-tour')
  const overflow = await p.locator('.circuit-ui').evaluate((e) => e.scrollWidth > e.clientWidth)
  assert.equal(overflow, false)
  await button('Local knockout').click()
  await button('New knockout').click()
  await button('2 players').click()
  await p.locator('.roster .country-current').first().click()
  await p.getByRole('textbox', { name: 'Search countries' }).fill('japan')
  await p.locator('.countries button').filter({ hasText: 'Japan' }).click()
  await p.getByRole('textbox', { name: 'Player 2 name' }).fill('Aki')
  await button('Start knockout').click()
  // Six matched pots tie regulation. Both players then get one real sudden-death attempt.
  for (let i = 0; i < 8; i++) {
    if (i === 6) assert.equal(await p.locator('.cup-striker small').innerText(), 'Sudden death')
    await shoot(i === 6 ? 1 : 42)
    if (i < 7) await advance()
  }
  assert.equal(await p.locator('.result-copy h1').innerText(), 'Alex Vale')
  career = await profile()
  assert.equal(career.honours.vardar.wins, 2)
  assert.equal(career.credits, 170)
  check('Phone-sized two-player final, tied regulation and paired sudden death', {
    wins: career.honours.vardar.wins,
    credits: career.credits,
  })
  await advance()
  await back()
  await titleReady()
  await p.setViewportSize({ width: 1440, height: 900 })
  for (const [name, id, solutions] of [
    [
      'Sheffield Invitational',
      'sheffield',
      [
        [47, 0, 0],
        [33, 3, 0],
        [47, -10, 0],
      ],
    ],
    [
      'Osaka Masters',
      'osaka',
      [
        [52, 0, 0],
        [36, 0, 43],
        [49, -10, 0],
      ],
    ],
  ]) {
    await go('Cup Tour')
    await p.locator('.event-strip button').filter({ hasText: name }).click()
    await button('Enter solo cup').click()
    for (const [index, [power, spin, right]] of solutions.entries()) {
      await p.locator('button.strike:not(:disabled)').waitFor()
      await p.locator('.venue-intro').waitFor({ state: 'detached' })
      if (spin) {
        const ball = p.getByRole('button', { name: /Cue ball spin/ })
        for (let i = 0; i < Math.abs(spin); i++)
          await ball.press(spin > 0 ? 'ArrowUp' : 'ArrowDown')
      }
      if (right) {
        const table = p.locator('.world canvas')
        await table.focus()
        for (let i = 0; i < Math.floor(right / 10); i++) await table.press('ArrowRight')
        for (let i = 0; i < right % 10; i++) await table.press('Shift+ArrowRight')
      }
      assert.equal(
        await shoot(power),
        index === 2 ? 'Alex Vale' : 'Station cleared',
        id + ' station ' + (index + 1),
      )
      await advance()
    }
    await back()
    await titleReady()
  }
  career = await profile()
  assert.equal(Object.keys(career.honours).length, 3)
  assert.equal(career.credits, 690)
  check('All three solo championships won with real power, spin and fine aim', {
    cups: Object.keys(career.honours),
    credits: career.credits,
  })
  await go('Cup Tour')
  await p.locator('.event-strip button').filter({ hasText: 'Skopje 8-Ball Open' }).click()
  await button('Play solo cup again').click()
  await p.locator('.venue-intro').waitFor({ state: 'detached' })
  await button('Pause menu').click()
  await button('Return to Cup Tour').click()
  await button('Withdraw solo entry').click()
  await button('Keep entry').click()
  await button('Withdraw solo entry').click()
  await button('Withdraw entry').click()
  await button('Play solo cup again').waitFor()
  assert.equal((await profile()).runs['vardar/solo'], undefined)
  check('Withdrew a fresh entry while preserving the cabinet and results')
  assert.deepEqual(errors, [])
  assert.deepEqual(remote, [])
  check('Browser exceptions and external runtime requests', { errors, remote })
  await writeFile(
    path.join(evidence, 'cup-playthrough.json'),
    JSON.stringify(report, null, 2) + '\n',
  )
} catch (error) {
  await snap('failure').catch(() => {})
  console.error(
    'Screen',
    await p
      .locator('body')
      .innerText()
      .catch(() => ''),
    'JS',
    errors,
  )
  throw error
} finally {
  await browser.close()
}
