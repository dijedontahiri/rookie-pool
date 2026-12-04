import {openPrivateSetup,setOnlinePower,trainingTable} from './entry.mjs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { startServer } from '../../apps/server/main.mjs'
import {
  client,
  command,
  origin,
  headers,
  result,
  snapshot,
} from '../../apps/server/tests/clients.mjs'
import { explainRule } from '../../packages/practice/sport-text.ts'
import { releaseFixture } from './release-fixture.mjs'

const pg = createRequire(new URL('../../apps/server/package.json', import.meta.url))('pg')
const root =
  process.env.ROOKIE_TEST_DIST || fileURLToPath(new URL('../../apps/web/dist', import.meta.url))
const site = await releaseFixture(root)
const profile = await mkdtemp(join(process.env.ROOKIE_TEST_TMP || tmpdir(), 'rookie-live-cache-'))
const adminURL = new URL(process.env.ROOKIE_TEST_ADMIN_URL ?? 'postgresql://127.0.0.1/postgres')
assert(['localhost', '127.0.0.1', '[::1]'].includes(adminURL.hostname))
const admin = new pg.Client({ connectionString: adminURL.href }),
  dbName = 'rookie_cache_match_qa_' + randomUUID().replaceAll('-', '')
const db = new URL(adminURL)
db.pathname = '/' + dbName
let chrome,
  browser,
  authority,
  peer,
  created = false
const report = { build: site.original.id, observations: [] }
const b = (p, n) => p.getByRole('button', { name: n, exact: true })
const menu = async (p, n) => {
  await b(p, 'Pause menu').click()
  await b(p, n).click()
}
const poll = async (fn, title) => {
  for (let i = 0; i < 300; i++) {
    if (await fn()) return
    await wait(60)
  }
  throw Error(title)
}
const status = (p, action) =>
  p.evaluate(async (action) => {
    const sw = (await navigator.serviceWorker.ready).active,
      version = document.querySelector('meta[name="rookie-build"]').content
    return new Promise((resolve, reject) => {
      const ch = new MessageChannel(),
        timer = setTimeout(() => reject(Error('offline worker timeout')), 25000)
      ch.port1.onmessage = ({ data }) => {
        if ('done' in data || data.error) {
          clearTimeout(timer)
          ch.port1.close()
          resolve(data)
        }
      }
      sw.postMessage({ action, version }, [ch.port2])
    })
  }, action)
const asset = (p) => p.evaluate(() => fetch('./club.svg').then((r) => r.text()))
const layout = (p) =>
  p.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open('rookie-practice-v1', 1)
        req.onsuccess = () => {
          const db = req.result,
            r = db.transaction('practice').objectStore('practice').getAll()
          r.onsuccess = () => {
            db.close()
            resolve(JSON.stringify(r.result))
          }
          r.onerror = () => reject(r.error)
        }
      }),
  )
try {
  await admin.connect()
  await admin.query('CREATE DATABASE ' + dbName)
  created = true
  authority = await startServer({ databaseUrl: db.href, port: 0, origins: [site.base, origin] })
  chrome = spawn(
    process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    [
      '--headless=new',
      '--user-data-dir=' + profile,
      '--remote-debugging-port=0',
      '--no-first-run',
      '--no-default-browser-check',
      '--mute-audio',
      'about:blank',
    ],
    { stdio: 'ignore' },
  )
  let devPort
  await poll(async () => {
    try {
      devPort = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]
      return true
    } catch {
      return false
    }
  }, 'Chrome startup')
  browser = await chromium.connectOverCDP('http://127.0.0.1:' + devPort, { noDefaults: true })
  report.browser = browser.version()
  const ctx = browser.contexts()[0],
    host = ctx.pages()[0]
  const workshop = await ctx.newPage()
  host.setDefaultTimeout(18000)
  workshop.setDefaultTimeout(18000)
  const records = [],
    errors = []
  host.on('pageerror', (e) => errors.push(e.message))
  host.on('websocket', (ws) =>
    ws.on('framereceived', ({ payload }) => {
      records.push(JSON.parse(payload))
    }),
  )
  const latest = () => records.filter((m) => m.type === 'snapshot').at(-1)
  await workshop.goto(site.base)
  await trainingTable(workshop)
  await menu(workshop, 'Session tools')
  await workshop.getByRole('button', { name: /Layout workshop/ }).click()
  await workshop.getByLabel('Layout name').fill('Live cache check')
  await b(workshop, 'Save layout').click()
  await b(workshop, 'Live cache check').waitFor()
  const savedLayout = await layout(workshop)
  assert(savedLayout.includes('Live cache check'))
  await b(workshop, 'Close dialog').click()
  await menu(workshop, 'Settings')
  await workshop.getByRole('tab',{name:'System',exact:true}).click()
  await workshop.evaluate(() => navigator.serviceWorker.ready.then(() => true))
  await host.bringToFront()
  await host.goto(site.base)
  await openPrivateSetup(host)
  await b(host, 'Match service').click()
  await host.getByLabel('Service address').fill('http://127.0.0.1:' + authority.port)
  await b(host, 'Snooker').click()
  await b(host, 'Create table').click()
  await host.locator('summary[aria-label="Show player invitation"]').click()
  const invite = new URL(await host.locator('.invite-link').inputValue()),
    fragment = new URLSearchParams(invite.hash.slice(1)),
    rid = fragment.get('room')
  const guest = await (
    await headers(authority.port, 'POST', '/api/rooms/' + rid + '/join', {
      inviteToken: fragment.get('invite'),
    })
  ).json()
  peer = await client(authority.port, guest)
  await poll(() => latest()?.seats.every((s) => s.connected), 'seats present')
  const pre = snapshot(peer)
  await Promise.all([b(host, 'Ready').click(), result(peer, command(peer, 'room.ready', {}, pre))])
  await poll(() => latest()?.authoritativePhase === 'AIMING', 'match ready')
  await host.locator('.online-court .recovery').waitFor({ state: 'hidden' })
  const cdp = await ctx.newCDPSession(workshop)
  const used = (await cdp.send('Storage.getUsageAndQuota', { origin: site.base })).usage
  await cdp.send('Storage.overrideQuotaForOrigin', { origin: site.base, quotaSize: used + 1024 })
  const quota = await status(workshop, 'save')
  assert.match(quota.error, /storage|quota/i)
  assert.equal((await status(workshop, 'status')).done, false)
  async function strike() {
    await host.bringToFront()
    let s = latest()
    if (s.authoritativePhase === 'DECISION') {
      const choice = s.rulesState.pending.includes('TAKE_TABLE')
        ? 'TAKE_TABLE'
        : s.rulesState.pending[0]
      if (s.rulesState.active === 'A1') await b(host, explainRule(choice)).click()
      else await result(peer, command(peer, 'decision.choose', { choice }, s))
      await poll(() => latest().authoritativePhase === 'AIMING', 'resolve decision')
      s = latest()
    }
    const from = records.length
    const colour = s.rulesState.ballOn === 'colour'
    if (s.rulesState.active === 'A1') {
      if (colour) { await b(host,'Nominate colour').click(); await b(host,'Yellow').click() }
      await setOnlinePower(host,20)
      await b(host, 'Shoot online').click()
    } else
      await result(
        peer,
        command(
          peer,
          'shot.commit',
          {
            shot: {
              aimRadians: 0,
              cueSpeedMps: 1.05,
              tipSide: 0,
              tipTop: 0,
              elevationRadians: 0,
              declaration: colour ? { kind: 'snooker-colour', ballId: 16 } : { kind: 'none' },
            },
          },
          s,
        ),
      )
    await poll(
      () => records.slice(from).some((m) => m.type === 'shot.ready'),
      'authoritative shot ready',
    )
    return records.slice(from).find((m) => m.type === 'shot.ready')
  }
  const one = await strike()
  await host.bringToFront()
  await b(host, 'Match menu').click()
  await host.getByRole('heading', { name: 'Match menu' }).waitFor()
  await workshop.bringToFront()
  await poll(() => host.evaluate(() => document.hidden), 'browser genuinely hidden')
  const hiddenSince = Date.now()
  assert(hiddenSince < one.settleNotBefore)
  await poll(() => latest().lastShotId === one.shotId, 'settlement while hidden')
  const end = latest()
  assert(end.serverTime >= one.settleNotBefore)
  assert(await host.evaluate(() => document.hidden))
  assert.deepEqual(await layout(workshop), savedLayout)
  report.observations.push({
    id: 'ACC-018',
    quotaBytes: used + 1024,
    message: quota.error,
    offlineReady: false,
    existingLayoutIdentical: true,
    onlineShotSettled: true,
  })
  report.observations.push({
    id: 'ACC-042',
    actualVisibility: 'hidden',
    matchMenuOpen: true,
    hiddenBeforeSettlementMs: one.settleNotBefore - hiddenSince,
    settlementFromDeadlineMs: end.serverTime - one.settleNotBefore,
    privateAimClock: 'unlimited',
  })
  await host.bringToFront()
  await host.getByRole('heading', { name: 'Match menu' }).waitFor()
  await b(host, 'Return to play').click()
  await cdp.send('Storage.overrideQuotaForOrigin', { origin: site.base })
  assert.equal((await status(workshop, 'save')).done, true)
  await status(host, 'status')
  const oldLogo = await asset(host)
  const newBuild = site.edition('live network cache')
  site.release = newBuild.files
  await workshop.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready
    const changed = new Promise((ok) =>
      navigator.serviceWorker.addEventListener('controllerchange', ok, { once: true }),
    )
    await reg.update()
    await changed
  })
  await workshop.reload()
  assert.equal(
    await workshop.locator('meta[name="rookie-build"]').getAttribute('content'),
    newBuild.manifest.id,
  )
  assert.equal((await status(workshop, 'save')).done, true)
  assert.match(await asset(workshop), /live network cache edition/)
  assert.equal(await asset(host), oldLogo)
  assert.equal(
    await host.locator('meta[name="rookie-build"]').getAttribute('content'),
    site.original.id,
  )
  assert((await host.evaluate(() => caches.keys())).some((k) => k.endsWith(site.original.id)))
  const two = await strike()
  await poll(() => latest()?.lastShotId === two.shotId, 'post-update match settlement')
  const count = await authority.authority.db.pool.query(
    "SELECT count(*)::int n FROM rookie_private.events WHERE room_id=$1 AND kind='shot.settled'",
    [rid],
  )
  assert.equal(count.rows[0].n, 2)
  assert.deepEqual(errors, [])
  report.observations.push({
    id: 'ACC-044',
    freshRelease: newBuild.manifest.id,
    oldTabVersion: site.original.id,
    oldStableAssetIntact: true,
    newTabSawUpdatedAsset: true,
    oldPackRetained: true,
    sameMatch: true,
    settlements: count.rows[0].n,
  })
  report.errors = errors
  await writeFile(
    new URL('../../docs/evidence/browser/live-cache.json', import.meta.url),
    JSON.stringify(report, null, 2) + '\n',
  )
  console.log(report)
} finally {
  peer?.ws.terminate()
  await authority?.close()
  await browser?.close()
  if (chrome && chrome.exitCode === null && chrome.signalCode === null) {
    const stopped = once(chrome, 'exit')
    chrome.kill()
    await stopped
  }
  if (created) await admin.query('DROP DATABASE ' + dbName)
  await admin.end()
  await site.close()
  await rm(profile, { recursive: true, force: true, maxRetries: 3 })
}
