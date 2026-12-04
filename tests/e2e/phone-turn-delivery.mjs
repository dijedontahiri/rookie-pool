import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { startServer } from '../../apps/server/main.mjs'
import { TABLES, createLayout } from '../../packages/domain/index.ts'
import { setOnlinePower, trainingTable } from './entry.mjs'
import { presentedShot } from '../phone/presented-shot.mjs'

const out = process.env.ROOKIE_TURN_EVIDENCE
assert.ok(out, 'Set ROOKIE_TURN_EVIDENCE to an external evidence folder')
const before = process.env.ROOKIE_TURN_BASELINE === '1'
const roleOnly = process.env.ROOKIE_TURN_ROLES_ONLY === '1'
const replayOnly = process.env.ROOKIE_TURN_REPLAY_ONLY === '1'
const pg = createRequire(new URL('../../apps/server/package.json', import.meta.url))('pg')
const dbUrl = new URL(process.env.ROOKIE_TEST_ADMIN_URL ?? 'postgresql://127.0.0.1/postgres')
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(dbUrl.hostname))
const dbName = 'rookie_phone_turn_' + randomUUID().replaceAll('-', ''),
  admin = new pg.Client({ connectionString: dbUrl.href })
const folder = join(out, before ? 'before' : 'after')
await mkdir(folder, { recursive: true })
await admin.connect()
await admin.query('CREATE DATABASE ' + dbName)
dbUrl.pathname = '/' + dbName
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  btn = (p, name) => p.getByRole('button', { name, exact: true })
const report = {
  release: null,
  browser: null,
  graphics: null,
  errors: [],
  local: [],
  singles: [],
  doubles: [],
  completed: false,
}
const names = { A1: 'Alex', A2: 'Finn', B1: 'Rowan', B2: 'Sam' }
let app, base, desktops, phones
async function until(fn, label, timeout = 30000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    if (await fn()) return
    await sleep(45)
  }
  throw Error(label)
}
async function pageFor(access, measured = true) {
  const p = await desktops.newPage({
    viewport: measured ? { width: 1152, height: 720 } : { width: 760, height: 500 },
    reducedMotion: 'no-preference',
  })
  p.setDefaultTimeout(16000)
  p.on('pageerror', (e) => report.errors.push(e.message))
  await p.addInitScript(
    ({ access, base }) => {
      localStorage.setItem('rookie-picture-quality', 'performance')
      if (access)
        sessionStorage.setItem(
          'rookie-private-room-v1',
          JSON.stringify({
            access: { ...access, server: base, role: access.seat ? 'player' : 'spectator' },
            pending: null,
          })
        )
      window.turnHistory = []
      window.turnSnapshot = null
      window.turnMeasuredFrom = 0
      const now = () => performance.timeOrigin + performance.now(),
        record = (type, v = {}) => window.turnHistory.push({ type, t0: now(), ...v })
      new PerformanceObserver((items) => {
        for (const m of items.getEntries())
          if (m.name.startsWith('rookie:'))
            window.turnHistory.push({ type: m.name, t0: performance.timeOrigin + m.startTime })
      }).observe({ type: 'mark', buffered: true })
      const WS = WebSocket
      window.WebSocket = class extends WS {
        constructor(...args) {
          super(...args)
          this.addEventListener('message', (e) => {
            try {
              const m = JSON.parse(e.data)
              if (m.t === 'input' && m.input?.kind === 'shoot') record('phone-input')
              else if (m.type === 'snapshot') {
                window.turnSnapshot = m
                record('snapshot', {
                  phase: m.authoritativePhase,
                  active: m.rulesState?.active,
                  revision: m.revision,
                })
              } else if (m.type === 'shot.ready') record(m.type, { start: m.playbackStartAt, id: m.shotId })
              else if (m.type === 'command.accepted') record(m.type, { id: m.commandId })
              else if (m.type === 'session.bound') record(m.type, { seat: m.seat ?? null })
            } catch {}
          })
        }
        send(data) {
          try {
            const m = JSON.parse(data)
            if (m.type === 'shot.commit') record(m.type, { id: m.commandId })
          } catch {}
          return super.send(data)
        }
      }
    },
    { access, base }
  )
  return p
}
async function pair(page) {
  const online = await page.locator('.active-network-table').count()
  await btn(page, online ? 'Match menu' : 'Pause menu').click()
  await btn(page, 'Phone cue').click()
  const href = await page.getByRole('link', { name: 'Open phone controller link' }).getAttribute('href')
  const ph = await phones.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: 'reduce',
  })
  ph.setDefaultTimeout(16000)
  ph.on('pageerror', (e) => report.errors.push(e.message))
  await ph.addInitScript(() => {
    const now = () => performance.timeOrigin + performance.now()
    window.turnTouch = {}
    window.turnStatus = []
    window.lastHandsetState = null
    const WS = WebSocket
    window.WebSocket = class extends WS {
      constructor(...a) {
        super(...a)
        window.turnPhoneSocket = this
        this.addEventListener('message', (e) => {
          try {
            const m = JSON.parse(e.data)
            if (m.t === 'state') window.lastHandsetState = m.state
          } catch {}
        })
      }
      send(data) {
        const m = JSON.parse(data)
        if (m.t === 'input' && m.input.kind === 'shoot') window.turnTouch.command = now()
        return super.send(data)
      }
    }
    document.addEventListener(
      'pointerup',
      (e) => {
        if (e.target.closest('#shoot')) window.turnTouch.release = now()
      },
      true
    )
    addEventListener('DOMContentLoaded', () => {
      const take = () => {
        const s = document.querySelector('#status')?.textContent,
          shoot = !document.querySelector('#shoot')?.disabled,
          link = document.querySelector('#link')?.textContent
        const prev = window.turnStatus.at(-1)
        if (s !== prev?.s || shoot !== prev?.shoot || link !== prev?.link)
          window.turnStatus.push({ s, shoot, link, t0: now() })
      }
      new MutationObserver(take).observe(document.querySelector('main'), {
        childList: true,
        subtree: true,
        attributes: true,
      })
      take()
    })
  })
  await ph.goto(href)
  await page.getByText('Phone connected', { exact: true }).waitFor()
  await btn(page, 'Return to game').click()
  if (await btn(ph, 'Resume play').isVisible()) await btn(ph, 'Resume play').tap()
  return ph
}
async function press(ph) {
  const c = await ph.context().newCDPSession(ph),
    b = await ph.locator('#shoot').boundingBox()
  assert.ok(b)
  await c.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: b.x + b.width / 2, y: b.y + b.height / 2 }],
  })
  return async () => {
    await c.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await c.detach()
  }
}
const readPhone = (ph) =>
  ph.evaluate(() => ({
    heading: document.querySelector('#status').textContent,
    detail: document.querySelector('#discipline').textContent,
    shoot: !document.querySelector('#shoot').disabled,
    aim: document.querySelector('#aim').getAttribute('aria-disabled') !== 'true',
    power: !document.querySelector('#power').disabled,
    link: document.querySelector('#link').textContent,
  }))
const ready = (ph) => ph.waitForFunction(() => !document.querySelector('#shoot').disabled)
const snap = (page) => page.evaluate(() => window.turnSnapshot)
const photo = (p, name) => p.screenshot({ path: join(folder, name + '.jpg'), quality: 86 })
async function disconnect(ph) {
  await ph.locator('#options').tap()
  await btn(ph, 'Disconnect').tap()
  await ph.locator('#link').getByText('Disconnected').waitFor()
  await ph.close()
}
async function measure(page, ph, name) {
  await ready(ph)
  await page.waitForFunction(() => {
    const c = document.querySelector('main canvas')
    return c && !c.dataset.travelling
  })
  await sleep(300)
  await page.evaluate(() => {
    window.turnMeasuredFrom = performance.timeOrigin + performance.now()
  })
  report.graphics = await page.evaluate(() => {
    const canvas = [...document.querySelectorAll('canvas[data-stage=table]')].find(
      (c) => c.getClientRects().length
    )
    return {
      backend: canvas?.dataset.graphics,
      quality: canvas?.dataset.quality,
      viewport: [innerWidth, innerHeight],
    }
  })
  const m = await presentedShot(page, ph, folder, name, async () => {
    const release = await press(ph)
    await release()
  })
  const data = await ph.evaluate(() => ({
    release: window.turnTouch.release,
    log: window.turnStatus
      .filter((i) => i.t0 >= window.turnTouch.release - 1)
      .map((i) => ({
        label: i.s,
        en: i.shoot,
        afterMs: Math.round((i.t0 - window.turnTouch.release) * 10) / 10,
      })),
  }))
  m.handsetAfterRelease = data.log.slice(0, 10)
  assert.ok(m.touchToWhitePixelsMs > m.touchToCuePixelsMs)
  if (m.authoritativePlaybackMs !== null) assert.ok(m.touchToWhitePixelsMs >= m.authoritativePlaybackMs - 1)
  if (!before) {
    assert.equal(m.handsetAfterRelease[0]?.label, 'Shot sent')
    assert.ok(
      m.handsetAfterRelease.every(
        (state) => state.label !== 'Your turn' && state.label !== 'Waiting for play'
      )
    )
  }
  console.log(name, JSON.stringify(m))
  return m
}
async function local() {
  const page = await pageFor(null)
  await page.goto(base)
  await trainingTable(page)
  const ph = await pair(page)
  try {
    for (let i = 0; i < 4; i++) {
      const result = await measure(page, ph, 'practice-' + (i + 1))
      report.local.push(result)
      await page.waitForFunction(
        () =>
          Number(document.querySelector('.pot-count')?.textContent) === 1 ||
          document.body.innerText.includes('Drill complete.')
      )
      if (i < 3) {
        const retry = ph.locator('[data-cue=retry]')
        await retry.waitFor({ state: 'attached' })
        if (!(await retry.isVisible())) await ph.locator('#actions-toggle').tap()
        await retry.tap()
        await ready(ph)
      }
    }
  } finally {
    await disconnect(ph)
    await page.close()
  }
}
async function post(path, body) {
  const r = await fetch(base + path, {
    method: 'POST',
    headers: { origin: base, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  assert.ok(r.ok, 'room ' + r.status)
  return r.json()
}
async function room(format) {
  const owner = await post('/api/rooms', {
    sport: 'pool',
    format,
    observerPolicy: 'live',
    poolCalls: 'black',
    player: { name: names.A1, country: 'gb-eng' },
  })
  const access = [owner]
  for (const seat of format === 'singles' ? ['B1'] : ['B1', 'A2', 'B2'])
    access.push(
      await post('/api/rooms/' + owner.matchId + '/join', {
        inviteToken: owner.inviteToken,
        seat,
        player: { name: names[seat], country: 'gb-eng' },
      })
    )
  // Stage one repeatable ordinary straight pot before anyone is ready. Every stroke and visit after it goes through the live rules and Wasm worker.
  const pool = app.authority.db.pool,
    r = (await pool.query('select state from rookie_private.rooms where id=$1', [owner.matchId])).rows[0]
      .state
  Object.assign(r.rulesState, {
    isBreak: false,
    inHand: null,
    active: 'A1',
    side: 'A',
    ringIndex: 0,
    nextSeats: { A: 'A1', B: 'B1' },
  })
  const { width: w, length: h } = TABLES.pool
  r.balls = createLayout('pool', 'rack').map((b) =>
    b.id === 0 ? { ...b, x: 0.17 * w, y: 0.17 * h } : b.id === 1 ? { ...b, x: 0.34 * w, y: 0.34 * h } : b
  )
  await pool.query('update rookie_private.rooms set state=$2 where id=$1', [owner.matchId, r])
  const players = await Promise.all(
    access.map(async (a) => {
      const page = await pageFor(a, a.seat === 'A1')
      await page.goto(base + '/#table=' + owner.matchId)
      await btn(page, 'Resume my seat').click()
      await btn(page, 'Ready').click()
      await page.locator('.active-network-table').waitFor()
      return { page, seat: a.seat }
    })
  )
  const white = await Promise.all(
    players.map(async (s) => {
      await s.page.waitForFunction(() => window.turnSnapshot?.authoritativePhase === 'AIMING')
      return (await snap(s.page)).rulesState.active
    })
  )
  assert.deepEqual(
    white,
    players.map(() => 'A1')
  )
  return { owner, players, a: players[0].page }
}
async function shotEnd(players, prior) {
  await until(
    async () => {
      const snapshots = await Promise.all(players.map((x) => snap(x.page)))
      return snapshots.every(
        (s) =>
          s?.lastShotId &&
          s.lastShotId !== prior &&
          s.lastShotId === snapshots[0].lastShotId &&
          !['PLAYBACK', 'SIMULATING'].includes(s.authoritativePhase)
      )
    },
    'Every seat must settle the same private stroke',
    40000
  )
}
async function playing(ph) {
  await ph.waitForFunction(() => document.querySelector('#shoot').disabled)
}
async function labelAt(ph, label) {
  await ph.locator('#status').getByText(label, { exact: true }).waitFor()
}
async function phoneAction(ph, id) {
  const choice = ph.locator('[data-cue="' + id + '"]')
  await choice.waitFor({ state: 'attached' })
  if (!(await choice.isVisible())) await ph.locator('#actions-toggle').tap()
  await choice.tap()
}
async function replayAndReturn(host, ph, peer, privateTable) {
  const before = privateTable ? await snap(host) : null
  await phoneAction(ph, 'replay')
  await host.locator('.replay-bar').waitFor()
  await labelAt(ph, 'Replay')
  const during = await readPhone(ph)
  assert.equal(during.shoot, false)
  assert.equal(during.aim, false)
  if (peer) assert.equal(await peer.locator('.replay-bar').count(), 0)
  await phoneAction(ph, 'back-to-match')
  await host.locator('.replay-bar').waitFor({ state: 'detached' })
  if (before) {
    const after = await snap(host)
    assert.equal(after.lastShotId, before.lastShotId)
    assert.equal(after.revision, before.revision)
  }
}
async function replayHandoff() {
  const summary = report.replay = {}
  if (!before) {
    const practice = await pageFor(null)
    await practice.goto(base)
    await trainingTable(practice)
    const ph = await pair(practice)
    try {
      await ready(ph)
      await ph.locator('#shoot').tap()
      await practice.waitForFunction(() => Number(document.querySelector('.pot-count')?.textContent) === 1)
      await replayAndReturn(practice, ph, null, false)
      assert.equal(Number(await practice.locator('.pot-count').textContent()), 1)
      summary.localPotAndReturn = true
    } finally {
      await disconnect(ph)
      await practice.close()
    }
  }
  const { players, a } = await room('singles')
  const guest = players.find(p => p.seat === 'B1').page
  const ph = await pair(guest)
  try {
    const begin = await snap(a)
    await a.locator('.online-court canvas').focus()
    await a.keyboard.press('Space')
    await shotEnd(players, begin.lastShotId)
    const first = await snap(guest)
    assert.ok(first.rulesState.removed.includes(1))
    assert.equal(first.rulesState.active, 'A1')
    await btn(guest, 'Replay last shot').waitFor()
    if (before) {
      await sleep(350)
      summary.waitingSeatPhoneHadReplay = await ph.locator('[data-cue="replay"]').count() > 0
    } else {
      await replayAndReturn(guest, ph, a, true)
      summary.waitingSeatReplayAndReturn = true
      assert.equal((await readPhone(ph)).shoot, false)
    }
    await btn(a, 'Match menu').click()
    let share
    if (!before) {
      await btn(a, 'Share last replay').click()
      share = await a.locator('.shared-link').inputValue()
    }
    await btn(a, 'Concede rack').click()
    await btn(a, 'Confirm concession').click()
    await guest.locator('.frame-result').waitFor()
    if (before) {
      await sleep(350)
      summary.resultPhoneHadReplay = await ph.locator('[data-cue="replay"]').count() > 0
      summary.resultMainHadReplay = await btn(guest, 'Replay last shot').isVisible()
      await photo(ph, 'completed-card-phone')
      return
    }
    await labelAt(ph, 'Match complete')
    assert.match((await readPhone(ph)).detail, /You won/)
    assert.equal(await ph.locator('#view').isVisible(), false)
    await photo(ph, 'completed-card-phone')
    await replayAndReturn(guest, ph, a, true)
    await labelAt(ph, 'Match complete')
    await guest.locator('.frame-result').waitFor()
    summary.finalCardReplayAndReturn = true
    await phoneAction(ph, 'rematch')
    await guest.getByRole('button', {name:'Rematch votes 1/2'}).waitFor()
    assert.equal((await snap(a)).authoritativePhase, 'FINISHED')
    await btn(a, 'Vote for rematch').click()
    await guest.waitForFunction(() => window.turnSnapshot?.rulesState.frame === 2 &&
      window.turnSnapshot?.authoritativePhase === 'AIMING')
    const rematch = await snap(guest)
    assert.equal(rematch.lastShotId, null)
    await ph.locator('[data-cue="replay"]').waitFor({state:'detached'})
    assert.equal(await btn(guest, 'Replay last shot').count(), 0)
    summary.initialRematchHadOldReplay = false
    const reader = await pageFor(null)
    try {
      await reader.goto(share)
      await reader.getByRole('slider', {name:'Shared replay timeline'}).waitFor()
      await btn(reader, 'Play replay').click()
      await reader.waitForFunction(() => Number(document.querySelector('input[aria-label="Shared replay timeline"]')?.value) > 0.1)
      assert.equal(await btn(reader, 'Shoot online').count(), 0)
      assert.equal((await snap(guest)).revision, rematch.revision)
      summary.issuedReplayPlayedAfterRematch = true
    } finally {
      await reader.close()
    }
    const breaker = players.find(p => p.seat === rematch.rulesState.active).page
    const details = btn(breaker, 'Score and table controls')
    if (await details.getAttribute('aria-pressed') === 'false') await details.click()
    await setOnlinePower(breaker, 1)
    await btn(breaker, 'Shoot online').click()
    await shotEnd(players, rematch.lastShotId)
    const latest = await snap(guest)
    assert.notEqual(latest.lastShotId, first.lastShotId)
    await replayAndReturn(guest, ph, a, true)
    summary.rematchNewStrokeReplayAndReturn = true
    summary.samePairStayedConnected = (await readPhone(ph)).link === 'Connected'
    assert.ok(summary.samePairStayedConnected)
  } finally {
    await disconnect(ph)
    await Promise.all(players.map(p => p.page.close()))
  }
}
async function statusDelay(page, ph, revision, phase, label) {
  const time = await page.evaluate(
    ({ revision, phase }) =>
      window.turnHistory.find((m) => m.type === 'snapshot' && m.revision === revision && m.phase === phase)
        ?.t0,
    { revision, phase }
  )
  const received = await ph.evaluate(
    ({ time, label }) => window.turnStatus.find((m) => m.s === label && m.t0 >= time - 1)?.t0,
    { time, label }
  )
  return Number.isFinite(received) && Number.isFinite(time) ? Math.round((received - time) * 10) / 10 : null
}
async function singlesInterruption(a, ph, players, owner, result) {
  await ready(ph)
  const sent = () => a.evaluate(() => window.turnHistory.filter((m) => m.type === 'shot.commit').length)
  const last = await snap(a),
    count = await sent()
  const held = await press(ph)
  const key = app.authority.key(owner.matchId, 'A1')
  app.authority.connections.get(key).terminate()
  if (!before) await labelAt(ph, 'Reconnecting to table')
  await ready(ph)
  await held()
  await sleep(320)
  assert.equal(await sent(), count, 'A held phone stroke fired across the private seat reconnect')
  const release = await press(ph)
  await release()
  await a.waitForFunction(() => window.turnSnapshot?.authoritativePhase === 'PLAYBACK')
  const shot = (await snap(a)).currentShotId
  app.authority.connections.get(key).terminate()
  if (!before) await labelAt(ph, 'Reconnecting to table')
  await shotEnd(players, last.lastShotId)
  const resolved = await snap(a)
  assert.equal(resolved.lastShotId, shot)
  assert.equal(await sent(), count + 1)
  assert.equal(resolved.rulesState.active, 'B1')
  if (!before) await labelAt(ph, 'Opponent’s turn')
  result.interruption = {
    heldShotCommands: 0,
    freshCommands: 1,
    settledSameShotOnBoth: true,
    opponent: await readPhone(ph),
  }
  if (!before) {
    assert.match(result.interruption.opponent.detail, /Rowan/)
    assert.equal(result.interruption.opponent.aim, false)
  }
  // Keep the same paired controller while the owning desktop leaves its playing seat and joins as a dedicated observer.
  await btn(a, 'Match menu').click()
  const invite = await a.locator('.watch-link').inputValue()
  await btn(a, 'Back to clubhouse').click()
  await btn(a, 'Online').click()
  await btn(a, 'Invite a friend').click()
  await btn(a, 'Join with an invitation').click()
  await a.getByPlaceholder('Paste an invitation').fill(invite)
  await btn(a, 'Watch table').click()
  await a.locator('.active-network-table').waitFor()
  await labelAt(ph, 'Spectating')
  result.observer = await readPhone(ph)
  assert.equal(result.observer.shoot, false)
  assert.equal(result.observer.aim, false)
  assert.equal(result.observer.power, false)
  assert.equal(result.observer.link, 'Connected')
  await photo(ph, 'observer-phone')
  await btn(a, 'Match menu').click()
  assert.equal(await btn(a, 'Phone cue').count(), 0)
  await btn(a, 'Back to clubhouse').click()
  await trainingTable(a)
  await ready(ph)
  assert.equal((await readPhone(ph)).heading, 'Your shot')
  result.localSeatAfterObserver = true
}
async function remote(format, index) {
  const { owner, players, a } = await room(format)
  const ph = await pair(a)
  await ready(ph)
  try {
    const start = await snap(a),
      own = await readPhone(ph)
    const result = roleOnly ? {} : await measure(a, ph, format + '-' + index)
    if (roleOnly) {
      const go = await press(ph)
      await go()
    }
    await playing(ph)
    await shotEnd(players, start.lastShotId)
    const settled = await snap(a)
    result.own = own
    result.afterFirstShot = {
      seat: settled.rulesState.active,
      potted: settled.rulesState.removed.includes(1),
      ...(await readPhone(ph)),
    }
    assert.ok(result.afterFirstShot.potted, 'Straight fixture must pot the one')
    if (format === 'doubles') {
      assert.equal(settled.rulesState.active, 'A2')
      await ph.waitForFunction(() => document.querySelector('#power').disabled)
      if (!before) await labelAt(ph, 'Partner’s turn')
      result.afterFirstShot = { ...result.afterFirstShot, ...(await readPhone(ph)) }
      if (!before) {
        assert.match(result.afterFirstShot.detail, /Finn/)
        result.partnerTurnDeliveryMs = await statusDelay(
          a,
          ph,
          settled.revision,
          settled.authoritativePhase,
          'Partner’s turn'
        )
      }
      await photo(ph, 'partner-at-address')
      const b = players.find((p) => p.seat === 'A2').page
      await b.locator('.online-court canvas').focus()
      await b.keyboard.press('Space')
      await a.waitForFunction(() => window.turnSnapshot?.authoritativePhase === 'PLAYBACK')
      if (!before) await labelAt(ph, 'Partner shooting')
      result.teammateInPlay = await readPhone(ph)
      await photo(ph, 'partner-playing')
      await shotEnd(players, settled.lastShotId)
      const after = await snap(a)
      if (!before) await labelAt(ph, 'Opponent’s turn')
      result.afterTeammateStroke = { seat: after.rulesState.active, ...(await readPhone(ph)) }
      if (!before) {
        assert.match(result.teammateInPlay.detail, /Finn/)
        assert.match(result.afterTeammateStroke.detail, /Rowan/)
        assert.equal(result.teammateInPlay.shoot, false)
        assert.equal(result.afterTeammateStroke.shoot, false)
        result.opponentTurnDeliveryMs = await statusDelay(
          a,
          ph,
          after.revision,
          after.authoritativePhase,
          'Opponent’s turn'
        )
      }
      await photo(ph, 'next-visit')
    }
    if (format === 'singles' && index === 1 && !before)
      await singlesInterruption(a, ph, players, owner, result)
    report[format].push(result)
  } finally {
    await disconnect(ph)
    await Promise.all(players.map((p) => p.page.close()))
  }
}
try {
  app = await startServer({
    port: 0,
    databaseUrl: dbUrl.href,
    staticRoot: resolve(process.env.ROOKIE_STATIC_ROOT ?? 'apps/web/dist'),
  })
  base = 'http://127.0.0.1:' + app.port
  desktops = await chromium.launch({
    channel: 'chrome',
    args: ['--enable-unsafe-webgpu', '--autoplay-policy=no-user-gesture-required'],
  })
  phones = await chromium.launch({ channel: 'chrome' })
  report.browser = desktops.version()
  report.release = (await (await fetch(base + '/offline.json')).json()).id
  if (!replayOnly) {
    if (!roleOnly) {
      await local()
      for (let i = 1; i <= 3; i++) await remote('singles', i)
    }
    await remote('doubles', 1)
  }
  if (!roleOnly) await replayHandoff()
  assert.deepEqual(report.errors, [])
  report.completed = true
} catch (e) {
  report.failure = e.message.replace(/https?:\/\/[^\s"']+/g, '[private endpoint]')
  console.error(report.failure)
  throw e
} finally {
  await writeFile(join(folder, 'turn-delivery.json'), JSON.stringify(report, null, 2) + '\n')
  await phones?.close()
  await desktops?.close()
  await app?.close()
  await admin.query('DROP DATABASE ' + dbName)
  await admin.end()
}
