import {installArchivedPosition} from './archive-position.mjs'
import {trainingTable} from './entry.mjs'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { initialMatch, settleMatch, respotBalls } from '../../packages/rules/index.ts'
import { loadBilliards } from '../../packages/physics/solve.ts'
import { createLayout, guidedAim, powerToSpeed } from '../../packages/domain/index.ts'
import { randomUUID } from 'node:crypto'
// Inject a documented archived position into this disposable profile to reach a colour-on
// stroke. All play, scoring, retry, archive writes and undo below use the shipping game.
const sport = 'snooker',
  angle = guidedAim(sport),
  balls = createLayout(sport, 'guided').map((b) => ({ ...b, id: b.id === 1 ? 21 : b.id }))
balls.push({ id: 1, x: -0.52, y: 0.09, pocketed: false })
balls.push(...createLayout(sport, 'rack').filter((b) => b.id >= 16 && b.id < 21))
const m = initialMatch(sport)
Object.assign(m, {
  revision: 12,
  isBreak: false,
  ballOn: 'colour',
  reds: 1,
  removed: Array.from({ length: 14 }, (_, i) => i + 2),
  breakPoints: 1,
  score: { A: 12, B: 3 },
  inHand: null,
  freeBall: true,
})
const draft = { angle, side: 0.04, top: 0.15, power: 43 },
  declaration = { nomination: 21 }
const before = {
  balls,
  draft,
  shots: 3,
  pots: 1,
  completed: false,
  camera: 'broadcast',
  result: 'Nominated black.',
  match: m,
  declaration,
  layout: 'rack',
  customName: '',
  zone: null,
}
const solve = await loadBilliards(
  Uint8Array.from(
    await readFile(new URL('../../packages/physics/rookie-billiards.wasm', import.meta.url)),
  ).buffer,
)
const trace = await solve({
  sport,
  balls,
  shot: {
    aimRadians: angle,
    cueSpeedMps: powerToSpeed(draft.power),
    tipSide: draft.side,
    tipTop: draft.top,
  },
})
const after = settleMatch(m, trace, declaration),
  settled = respotBalls(sport, trace.settled, after.respots)
assert.deepEqual(after.respots, [21])
assert.equal(after.score.A, 19)
assert.ok(!settled.find((b) => b.id === 21).pocketed)
const id = randomUUID(),
  name = 'QA colour-on position'
const replay = {
  id,
  name,
  sport,
  before,
  trace: { ...trace, frames: trace.frames.map((f) => ({ id: f.id, data: Array.from(f.data) })) },
  createdAt: Date.now() - 1000,
}
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const p = await browser.newPage({ reducedMotion: 'reduce' })
p.setDefaultTimeout(18000)
const base = new URL(process.env.ROOKIE_URL || 'http://127.0.0.1:4176/')
const evidence=process.env.ROOKIE_NOMINATION_EVIDENCE
base.searchParams.set('backend', 'webgl2')
const btn = (name) => p.getByRole('button', { name, exact: true })
const menu = async (name) => {
  await btn('Pause menu').click()
  await btn(name).click()
}
async function readLatest() {
  return p.evaluate(
    (seedId) =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open('rookie-replays-v1', 2)
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result,
            q = db.transaction('replays').objectStore('replays').getAll()
          q.onsuccess = () => {
            db.close()
            resolve(
              q.result
                .filter((e) => e.summary.id !== seedId)
                .sort((a, b) => b.summary.createdAt - a.summary.createdAt)
                .map((e) => ({ before: e.run.before, hash: e.run.trace.resultHash })),
            )
          }
        }
      }),
    id,
  )
}
try {
  await p.addInitScript(() => {
    const post = Worker.prototype.postMessage
    Worker.prototype.postMessage = function (message, ...rest) {
      if (message?.shot && window.holdNextShot) {
        window.holdNextShot = false
        window.releaseShot = () => {
          post.call(this, message, ...rest)
          window.releaseShot = null
        }
        return
      }
      return post.call(this, message, ...rest)
    }
  })
  await p.goto(base.href)
  await trainingTable(p)
  await menu('Replay room')
  await installArchivedPosition(p,replay)
  await btn('Close dialog').click()
  await menu('Replay room')
  await p
    .locator('.archives .setting')
    .filter({ hasText: name })
    .getByRole('button', { name: 'Retry', exact: true })
    .click()
  await btn('Nominate colour').click()
  const colour=p.getByRole('dialog',{name:'Nominate a colour'})
  assert.equal(await colour.locator('.table-target').count(),6)
  await colour.locator('[data-target="ball-20"]').hover()
  await p.screenshot({path:evidence?join(evidence,'snooker-nomination.jpg'):new URL('../../docs/evidence/gameplay/snooker-nomination.jpg',import.meta.url).pathname,type:'jpeg',quality:86})
  await p.keyboard.press('Escape')
  assert.equal(await btn('Nominate colour').innerText(),'Black')
  await btn('Nominate free ball').click()
  const free=p.getByRole('dialog',{name:'Nominate a free ball'})
  assert.equal(await free.locator('[data-target="ball-21"]').count(),0)
  await free.locator('[data-target="ball-20"]').click()
  assert.match(await btn('Nominate free ball').innerText(),/Pink/)
  await btn('Nominate colour').click();await colour.locator('[data-target="ball-21"]').click()
  assert.match(await btn('Nominate free ball').innerText(),/Pink/)
  await btn('Nominate colour').click();await colour.locator('[data-target="ball-20"]').click()
  assert.equal(await btn('Nominate free ball').innerText(),'Nominate free ball')
  await btn('Nominate colour').click();await colour.locator('[data-target="ball-21"]').click()
  const settle = async (cut = false) => {
    if (cut) await p.evaluate(() => (window.holdNextShot = true))
    await p.locator('.strike').click()
    if (cut) {
      await p.waitForFunction(
        () =>
          typeof window.releaseShot === 'function' &&
          document.querySelector('.strike')?.disabled &&
          document.querySelector('.strike b')?.textContent === 'Set',
      )
      await p.keyboard.press('c')
      await p.waitForFunction(()=>document.querySelector('.world canvas')?.dataset.camera==='overhead')
      await p.evaluate(() => window.releaseShot())
    }
    await p.waitForFunction(
      () =>
        /19/.test(document.querySelector('.hotseat')?.innerText || '') &&
        !document.querySelector('.game.in-motion') &&
        document.querySelector('.strike:not(:disabled)'),
    )
  }
  await settle(true)
  const afterHud = await p.locator('.hotseat').innerText()
  await menu('Session tools')
  await p.getByRole('button', { name: /Undo last shot/i }).click()
  const restoredHud = await p.locator('.hotseat').innerText()
  assert.match(restoredHud, /12/)
  assert.ok(!/19/.test(restoredHud))
  await settle()
  await menu('Replay room')
  await p.waitForFunction(() => document.querySelectorAll('.archives .setting').length === 3)
  const entries = await readLatest()
  assert.equal(entries.length, 2)
  assert.deepEqual(entries[0], entries[1])
  assert.deepEqual(entries[0].before.balls, balls)
  assert.deepEqual(entries[0].before.match, m)
  assert.deepEqual(entries[0].before.draft, draft)
  assert.deepEqual(entries[0].before.declaration, declaration)
  assert.equal(entries[0].hash, trace.resultHash)
  const report = {
    build: await p.locator('meta[name="rookie-build"]').getAttribute('content'),
    browser: browser.version(),
    fixture: 'Synthetic archived legal nominated black',
    originalScore: m.score,
    settledScore: after.score,
    respottedBlack: settled.find((b) => b.id === 21),
    afterHud,
    restoredHud,
    repeatedPhysicalResult: trace.resultHash,
    fullBeforeSnapshotsIdentical: true,
    nominations:{sixPhysicalColours:true,ballOnExcludedFromFreeBall:true,cancelPreserved:true,reselectPreservedFreeBall:true,changedColourClearedFreeBall:true},
    realCommittedStrokes: 2,
    switchedCameraDuringPendingCommit: {
      from: 'broadcast',
      to: 'overhead',
      draft,
      nomination: declaration.nomination,
      score: after.score.A,
    },
  }
  await writeFile(
    evidence?join(evidence,'undo-respot.json'):new URL('../../docs/evidence/review/undo-respot.json', import.meta.url),
    JSON.stringify(report, null, 2) + '\n',
  )
  console.log(
    'PASS exact physical, rule, turn and nomination restore; repeat black pot',
    trace.resultHash,
  )
} catch (e) {
  if(evidence)console.error(await p.evaluate(()=>({
    camera:document.querySelector('.world canvas')?.dataset.camera,
    namedCamera:document.querySelector('.camera-cycle')?.getAttribute('aria-label'),
    held:typeof window.releaseShot==='function',
    focused:document.activeElement?.getAttribute('aria-label'),
  })))
  console.error(
    await p
      .locator('body')
      .innerText()
      .catch(() => ''),
  )
  throw e
} finally {
  await browser.close()
}
