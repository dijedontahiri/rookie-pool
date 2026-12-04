import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

const url = new URL(process.env.ROOKIE_URL ?? 'http://127.0.0.1:4176/')
const out = process.env.ROOKIE_TOUR_EVIDENCE ?? 'docs/evidence/circuit'
await mkdir(out, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-webgpu'] })
const errors = []
const b = (p, name) => p.getByRole('button', { name, exact: true })
async function seat(name, country) {
  const c = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    reducedMotion: 'reduce',
  })
  const page = await c.newPage()
  page.setDefaultTimeout(22000)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(url.href)
  await b(page, 'My player').click()
  await page.getByLabel('Display name').fill(name)
  await page.locator('.country-current').click()
  await page.getByRole('textbox', { name: 'Search countries' }).fill(country)
  await page.locator('.countries button').filter({ hasText: country }).click()
  await b(page, 'Save player').click()
  await b(page, 'Player saved').waitFor()
  await b(page, 'Back to clubhouse').click()
  return page
}
try {
  const host = await seat('Vale', 'North Macedonia'),
    guest = await seat('Ito', 'Japan')
  const release = await host.locator('meta[name=rookie-build]').getAttribute('content')
  await b(guest,'Settings').click()
  await b(guest,'Previous HUD layout').click()
  await guest.getByRole('tab',{name:'Audio'}).click()
  await guest.getByRole('slider',{name:'Master volume'}).fill('0.44')
  await b(guest,'Sound on').click()
  await b(guest,'Close dialog').click()
  await b(host, 'Multiplayer').click();await b(host, 'Invite a friend').click()
  const profile = host.getByLabel('Show Vale at this table')
  assert.equal(await profile.isChecked(), false)
  await profile.check()
  await b(host, 'Create table').click()
  await host.locator('summary[aria-label="Show player invitation"]').click()
  await host.locator('.invite-link').waitFor()
  const invite = await host.locator('.invite-link').inputValue()
  await guest.goto(invite)
  await guest.getByLabel('Show Ito at this table').check()
  await b(guest, 'Join table').click()
  for (const p of [host, guest]) {
    await p.locator('.room-seat-name').filter({ hasText: 'Vale' }).waitFor()
    await p.locator('.room-seat-name').filter({ hasText: 'Ito' }).waitFor()
    assert.equal(await p.locator('.seat-sheet [aria-label="Japan"]').count(), 1)
  }
  await b(host, 'Ready').click()
  await b(guest, 'Ready').click()
  await host.locator('.active-network-table .online-court[data-phase=AIMING]').waitFor()
  await host.locator('.active-network-table .striker-marker[data-pointer-only]').waitFor()
  const opener=await host.locator('.online-court').getAttribute('data-active')
  assert(['A1','B1'].includes(opener))
  await guest.locator('.active-network-table .striker-marker b',{hasText:opener==='A1'?'Vale':'Ito'}).waitFor()
  assert.match(await guest.locator('.striker-marker').innerText(),/Open table/)
  await host.waitForFunction(()=>performance.getEntriesByName('rookie:commentary').some(m=>m.detail.line==='opening_pool'))
  for (const p of [host, guest]) {
    await b(p,'Score and table controls').click()
    await p.locator('.active-network-table .board-player').filter({ hasText: 'Vale' }).waitFor()
    await p.locator('.active-network-table .board-player').filter({ hasText: 'Ito' }).waitFor()
  }
  await b(guest,'Enable effects').click()
  assert.deepEqual(await guest.evaluate(()=>JSON.parse(localStorage.getItem('rookie-controls-v1'))),{muted:false,volume:.44,guide:false})
  await guest.reload()
  await b(guest, 'Resume my seat').click()
  await guest.locator('.active-network-table .board-player').filter({ hasText: 'Vale' }).waitFor()
  await guest.context().close()
  await host.context().close()
  const offlineURL = new URL(url)
  offlineURL.searchParams.set('backend', 'webgl2')
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    reducedMotion: 'reduce',
  })
  const p = await ctx.newPage()
  p.setDefaultTimeout(22000)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(offlineURL.href)
  await b(p, 'Settings').click()
  await p.getByRole('tab',{name:'System',exact:true}).click()
  await p.getByRole('button', { name: /Save for offline/i }).click()
  await p.getByRole('button', { name: /Saved for offline/i }).waitFor({ timeout: 120000 })
  await b(p, 'Close dialog').click()
  await ctx.setOffline(true)
  await p.reload()
  await b(p, 'Cup Tour').click()
  const film = p.locator('.club-tour .trophy-film video')
  assert.equal(await film.getAttribute('data-motion'), 'reduced')
  await p.emulateMedia({ reducedMotion: 'no-preference' })
  await p.locator('.club-tour .trophy-film video[data-motion=complete]').waitFor()
  assert.equal(await film.evaluate((v) => v.ended), true)
  await p.emulateMedia({ reducedMotion: 'reduce' })
  await b(p, 'Inspect trophy').click()
  const view = p.locator('.trophy-view canvas[data-ready=ready]')
  await view.waitFor()
  assert.equal(await view.getAttribute('data-backend'), 'WebGL 2')
  await b(p, 'Back to clubhouse').click()
  await b(p, 'Enter solo cup').click()
  // The title opens Sheffield. Its follow and stop stations require different white-ball finishes.
  const sheffield=[[47,0],[33,3],[47,-10]]
  for (const [i,[power,spin]] of sheffield.entries()) {
    await p.locator('button.strike:enabled').waitFor()
    await p.getByRole('slider',{name:'Shot power',exact:true}).fill(String(power))
    const tip=p.getByRole('button',{name:/Cue ball spin/})
    for(let n=0;n<Math.abs(spin);n++)await tip.press(spin>0?'ArrowUp':'ArrowDown')
    await p.locator('button.strike:not(:disabled)').click()
    await p.locator('.cup-result[open]').waitFor()
    assert.equal(
      await p.locator('.result-copy h1').innerText(),
      i === 2 ? 'Player One' : 'Station cleared',
    )
    await p.locator('[data-cue-command="cup-advance"]').click()
  }
  await p.getByText('1 of 3 cups collected').waitFor()
  assert.deepEqual(errors, [])
  const detail = {
    release,
    realPrivateSeats: 2,
    optInByDefault: false,
    hostAndGuestSawBothNamesAndFlags: true,
    reconnectRestoredScoreboard: true,
    guestIndicatorNamedAuthorityStriker: true,
    hostHeardSpokenOpening: true,
    guestAudioPreferencesSurvivedPrivateEntry: true,
    networkDisabledAfterDownload: true,
    studioBackend: 'WebGL 2',
    offlineCupStrokes: 3,
    reducedMotionHonoured: true,
    offlineCameraFilmEnded: true,
    errors,
  }
  await writeFile(path.join(out, 'private-offline.json'), JSON.stringify(detail, null, 2) + '\n')
  console.log(detail)
} finally {
  await browser.close()
}
