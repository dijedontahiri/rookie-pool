import assert from 'node:assert/strict'
import path from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const base = process.env.ROOKIE_URL ?? 'http://127.0.0.1:4176/'
const out = process.env.ROOKIE_TOUR_EVIDENCE ?? 'docs/evidence/circuit'
const browser = await chromium.launch({
  channel: 'chrome',
  args: [
    '--enable-unsafe-webgpu',
    '--disable-renderer-backgrounding',
    '--disable-background-timer-throttling',
  ],
})
const ctx = await browser.newContext({
  reducedMotion: 'reduce',
  viewport: { width: 1080, height: 720 },
})
const button = (p, name) => p.getByRole('button', { name, exact: true })
try {
  await mkdir(out, { recursive: true })
  const pair = await Promise.all([ctx.newPage(), ctx.newPage()])
  await Promise.all(
    pair.map(async (p) => {
      await p.goto(base)
      await button(p, 'Cue shop').click()
      await p.locator('.cue-strip button').filter({ hasText: 'Meridian' }).click()
    }),
  )
  // Both clicks originate from the old balance. The IndexedDB write transactions arbitrate them.
  await Promise.all(pair.map((p) => button(p, 'Buy & equip · 90 CR').evaluate((b) => b.click())))
  for (const p of pair) {
    await button(p, 'Equipped').waitFor()
    assert.equal((await p.locator('.credit-balance').innerText()).replace(/\s/g, ''), '10CR')
    await button(p, 'Back to clubhouse').click()
    await button(p, 'Cup Tour').click()
    await button(p, 'Enter solo cup').or(button(p, 'Resume solo cup')).click()
    await p.locator('button.strike:not(:disabled)').waitFor()
  }
  const [first, second] = pair
  await first.bringToFront()
  await first.locator('button.strike').click()
  await first.getByRole('heading', { name: 'Station cleared' }).waitFor()
  await second.bringToFront()
  await second.locator('button.strike').click()
  await second.getByRole('alert').filter({ hasText: 'This turn was already played' }).waitFor()
  await button(second, 'Return to Cup Tour').click()
  await button(second, 'Resume solo cup').click()
  assert.match(await second.locator('.cup-striker').innerText(), /Station 2\/3/)
  const result = {
    release: await second.locator('meta[name=rookie-build]').getAttribute('content'),
    startingCredits: 100,
    afterTwoMeridianRequests: 10,
    twoIndependentShotIdsAtSameCupTurn: true,
    settledCupTurns: 1,
    nextStation: 2,
  }
  await writeFile(path.join(out, 'two-tabs.json'), JSON.stringify(result, null, 2) + '\n')
  console.log(result)
} finally {
  await browser.close()
}
