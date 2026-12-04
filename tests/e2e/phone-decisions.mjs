import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { chromium } from 'playwright-core'
import { startServer } from '../../apps/server/main.mjs'
import { canPlace, clearWitnessInD } from '../../packages/rules/geometry.ts'
import { createLayout, TABLES } from '../../packages/domain/index.ts'

const pg = createRequire(new URL('../../apps/server/package.json', import.meta.url))('pg')
const folder = process.env.ROOKIE_DECISION_EVIDENCE
assert.ok(folder, 'Set the evidence directory')
const before = process.env.ROOKIE_DECISION_BASELINE === '1'
const native = process.env.ROOKIE_NATIVE_DECISIONS === '1'
const url = new URL(process.env.ROOKIE_TEST_ADMIN_URL ?? 'postgresql://127.0.0.1/postgres')
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
const admin = new pg.Client({ connectionString: url.href }),
  database = 'rookie_handset_decisions_' + randomUUID().replaceAll('-', '')
await mkdir(folder, { recursive: true })
await admin.connect()
await admin.query('CREATE DATABASE ' + database)
url.pathname = '/' + database
const report = {
  seed: 'Only the starting geometry and referee state were staged in an isolated PostgreSQL database before seats became ready. Decisions, placements and strokes use regular live authority.',
  scenarios: [],
  errors: [],
  completed: false,
}
let app, browser, base, handset
const button = (page, n) => page.getByRole('button', { name: n, exact: true })
const command = (page, id) => page.locator('[data-cue-command="' + id + '"]')
const choice = (page, id) => page.locator('[data-cue="' + id + '"]')
async function waitUntil(check) {
  const until = Date.now() + 18000
  while (Date.now() < until) {
    if (await check()) return
    await new Promise((resolve) => setTimeout(resolve, 60))
  }
  throw Error('Timed out awaiting the same authority state on each seat')
}
async function clients(sport, format, seed, portraitStriker=false) {
  const post = async (path, body) => {
    const response = await fetch(base + path, {
      method: 'POST',
      headers: { origin: base, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    assert.ok(response.ok, 'Room enrolment ' + response.status)
    return response.json()
  }
  const owner = await post('/api/rooms', { sport, format }),
    credentials = [owner]
  for (const seat of format === 'singles' ? ['B1'] : ['B1', 'A2', 'B2'])
    credentials.push(
      await post('/api/rooms/' + owner.matchId + '/join', { inviteToken: owner.inviteToken, seat })
    )
  const pool = app.authority.db.pool,
    room = (await pool.query('SELECT state FROM rookie_private.rooms WHERE id=$1', [owner.matchId]))
      .rows[0].state
  seed(room)
  await pool.query('UPDATE rookie_private.rooms SET state=$2 WHERE id=$1', [owner.matchId, room])
  const seats = await Promise.all(
    credentials.map(async (access) => {
      const page = await browser.newPage({
        viewport: portraitStriker&&access.seat===room.rulesState.active ? {width:390,height:844} : {width:1180,height:740},
        reducedMotion: 'reduce',
        serviceWorkers: 'block',
      })
      page.setDefaultTimeout(12000)
      page.on('pageerror', (e) => report.errors.push(e.message))
      const client = { page, seat: access.seat, state: null, messages: [] }
      page.on('websocket', (ws) => {
        if (!ws.url().endsWith('/ws')) return
        ws.on('framereceived', (e) => {
          const m = JSON.parse(e.payload)
          if (m.type === 'snapshot') client.state = m
        })
        ws.on('framesent', (e) => {
          const m = JSON.parse(e.payload)
          if (m.commandId) client.messages.push(m)
        })
      })
      await page.addInitScript(
        ({ access, base, format }) => {
          if (!sessionStorage.getItem('rookie-private-room-v1'))
            sessionStorage.setItem(
              'rookie-private-room-v1',
              JSON.stringify({
                access: { ...access, server: base, format, role: 'player' },
                pending: null,
              })
            )
        },
        { access, base, format }
      )
      await page.goto(base + '/#table=' + owner.matchId)
      await button(page, 'Resume my seat').click()
      await button(page, 'Ready').click()
      return client
    })
  )
  await Promise.all(seats.map((c) => c.page.locator('.active-network-table').waitFor()))
  await waitUntil(() => seats.every((c) => c.state?.authoritativePhase === 'AIMING'))
  return { seats, actor: seats.find((c) => c.seat === room.rulesState.active) }
}
async function invitation(c) {
  await button(c.page, 'Match menu').click()
  await button(c.page, 'Phone cue').click()
  return c.page.getByRole('link', { name: 'Open phone controller link' }).getAttribute('href')
}
async function pair(c) {
  const href = await invitation(c)
  handset = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    reducedMotion: 'reduce',
  })
  handset.setDefaultTimeout(9000)
  handset.on('pageerror', (e) => report.errors.push(e.message))
  await handset.goto(href)
  await button(c.page, 'Return to game').click()
  await handset.getByText('Connected', { exact: true }).waitFor()
  return handset
}
async function reveal(phone, id) {
  const item = choice(phone, id)
  await item.waitFor({ state: 'attached' })
  if (!(await item.isVisible())) await phone.locator('#actions-toggle').click()
  await item.click()
}
async function leave(players) {
  if (handset) {
    await handset.locator('#options').click()
    await handset.locator('#exit').click()
    await handset.getByText('Disconnected', { exact: true }).waitFor()
    await handset.close()
    handset = null
  }
  await Promise.all(players.map((p) => p.page.close()))
}
function colourTurn(r) {
  Object.assign(r.rulesState, {
    ballOn: 'colour',
    isBreak: false,
    inHand: null,
    reds: 14,
    removed: [1],
  })
  // A room saved by the earlier placement implementation can contain a live white below the cloth.
  r.balls = createLayout('snooker', 'rack').map((b) =>
    b.id === 0 ? { ...b, x: -0.62, y: -0.62, z: -0.09 } : b.id === 1 ? { ...b, pocketed: true } : b
  )
}
function ballInHand(sport, region) {
  return (r) => {
    Object.assign(r.rulesState, { isBreak: false, inHand: region, freeBall: sport === 'snooker' })
    r.balls = createLayout(sport, 'rack').map((b) =>
      b.id === 0 ? { ...b, z: -0.09, q: [0, .6, 0, .8], pocketed: true } : b
    )
    if (sport === 'snooker') {
      // The black masks the last red from the D after the scratch.
      const removed = Array.from({ length: 14 }, (_, i) => i + 2)
      Object.assign(r.rulesState, { reds: 1, removed })
      r.balls = r.balls.map((b) =>
        b.id === 1
          ? { ...b, x: 0, y: 1.15 }
          : b.id === 21
            ? { ...b, x: 0, y: 1.09 }
            : removed.includes(b.id)
              ? { ...b, pocketed: true }
              : b
      )
      assert.equal(clearWitnessInD(r.balls, [1]), null)
    }
  }
}
async function settleShot(seats) {
  await waitUntil(() =>
    seats.every(
      (c) =>
        c.state?.lastShotId &&
        c.state.lastShotId === seats[0].state.lastShotId &&
        c.state.authoritativePhase !== 'PLAYBACK'
    )
  )
  for (const seat of seats.slice(1)) assert.deepEqual(seats[0].state.rulesState, seat.state.rulesState)
}
async function chooseNamed(p, name) {
  const dial = choice(p, 'confirm')
  await dial.and(p.locator(':enabled')).waitFor()
  for (let i = 0; i < 16 && (await dial.innerText()) !== name; i++) {
    const prev = await dial.innerText()
    await choice(p, 'next').click()
    await p.waitForFunction((prev) => {
      const next = document.querySelector('[data-cue=confirm]')
      return next && !next.disabled && next.textContent !== prev
    }, prev)
  }
  assert.equal(await dial.innerText(), name)
  await dial.and(button(p, name)).tap()
}
async function snooker() {
  const { seats, actor } = await clients('snooker', 'singles', colourTurn, true)
  const p = await pair(actor)
  await choice(p, 'colour').waitFor({ state: 'attached' })
  const shown = await choice(p, 'colour').isVisible()
  assert.equal(await p.locator('#shoot').isEnabled(), false)
  const observation = { sport: 'snooker', seats: 2, nominationImmediatelyVisible: shown }
  report.scenarios.push(observation)
  observation.resumedWhiteHeight=actor.state.balls.find(b=>b.id===0).z
  if(!before)assert.ok(seats.every(c=>c.state.balls.find(b=>b.id===0).z===TABLES.snooker.radius))
  await p.screenshot({
    path: join(folder, (before ? 'before' : 'after') + '-nomination.jpg'),
    quality: 85,
  })
  if(!before){
    const table=actor.page,dial=table.getByRole('dialog',{name:'Nominate a colour'})
    await command(table,'colour').click()
    assert.equal(await dial.locator('[data-target]').count(),6)
    await dial.locator('[data-target="ball-20"]').click()
    await command(table,'colour').click()
    await table.keyboard.press('Escape')
    await table.waitForFunction(()=>{
      const lens=document.querySelector('.world canvas');return lens?.dataset.camera==='stance'&&!lens.dataset.travelling
    })
    await table.screenshot({path:join(folder,'portrait-colour.jpg'),type:'jpeg',quality:85})
    assert.match(await command(table,'colour').innerText(),/Pink/)
    observation.portraitNominationOnCancel='Pink'
  }
  await reveal(p, 'colour')
  await chooseNamed(p, 'Blue')
  await p.locator('#shoot:enabled').waitFor()
  observation.targetAfterNomination = await p.locator('#discipline').textContent()
  assert.match(await command(actor.page, 'colour').textContent(), /Blue/)
  if (!before) {
    assert.equal(shown, true)
    assert.match(observation.targetAfterNomination, /Blue/i)
    await reveal(p, 'target')
    await actor.page.getByRole('dialog', { name: 'Select target ball' }).waitFor()
    const lens = actor.page.locator('.world canvas')
    await lens.and(actor.page.locator('[data-camera="selection"]')).waitFor()
    await chooseNamed(p, 'Blue')
    await actor.page.getByRole('dialog', { name: 'Select target ball' }).waitFor({ state: 'hidden' })
    await actor.page.waitForFunction(() => {
      const c = document.querySelector('.world canvas')
      return c?.dataset.camera === 'stance' && !c.dataset.travelling
    })
    observation.targetPickerReturnedTo = await lens.getAttribute('data-camera')
  }
  const white = actor.state.balls.find((b) => b.id === 0),
    blue = actor.state.balls.find((b) => b.id === 19)
  await p.locator('#shoot').tap()
  await waitUntil(() => actor.messages.some((m) => m.type === 'shot.commit'))
  const { shot } = actor.messages.find((m) => m.type === 'shot.commit')
  observation.authoritativeDeclaration = shot.declaration
  assert.deepEqual(observation.authoritativeDeclaration, { kind: 'snooker-colour', ballId: 19 })
  if (!before) {
    observation.targetBearingErrorRadians = Math.abs(
      shot.aimRadians - Math.atan2(white.x - blue.x, blue.y - white.y)
    )
    assert.ok(observation.targetBearingErrorRadians < 0.00001)
  }
  await settleShot(seats)
  if (!before) {
    assert.notEqual(actor.seat, actor.state.rulesState.active)
    await p
      .locator('#status')
      .filter({ hasText: /Opponent’s turn/i })
      .waitFor()
    assert.equal(await p.locator('#shoot').isEnabled(), false)
    const waitingChoices=await p.locator('#choices [data-cue]').evaluateAll(items=>items.map(b=>b.dataset.cue))
    assert.ok(waitingChoices.every(id=>id==='watch-angle'||id==='replay'),'A waiting player may control only their view or replay')
    observation.waitingChoices=waitingChoices
    observation.waitingControlsGuarded = true
  }
  await leave(seats)
}
async function placement(sport, format, region) {
  const { seats, actor } = await clients(sport, format, ballInHand(sport, region))
  const p = await pair(actor)
  const initialAction=before?'place':'place-up'
  await choice(p, initialAction).waitFor({ state: 'attached' })
  const result = {
    sport,
    region,
    seats: seats.length,
    placementImmediatelyVisible: await choice(p, initialAction).isVisible(),
  }
  report.scenarios.push(result)
  await p.screenshot({
    path: join(folder, (before ? 'before' : 'after') + '-' + region + '-in-hand.jpg'),
    quality: 85,
  })
  if(before)await reveal(p, 'place')
  await choice(p, 'place-up').waitFor({ state: 'visible' })
  result.status = await p.locator('#status').innerText()
  result.details = await p.locator('#discipline').innerText()
  result.cancelOnHandset = await choice(p, 'place-cancel').isVisible()
  if (!before) {
    assert.equal(result.placementImmediatelyVisible, true)
    assert.match(
      result.status + ' ' + result.details,
      region === 'D' ? /\bD\b/ : region === 'kitchen' ? /head string/i : /cloth|table/i
    )
    assert.equal(result.cancelOnHandset, true)
    await choice(p, 'place-cancel').click()
    await choice(p, 'place').and(p.locator('[data-required]')).waitFor({ state: 'visible' })
    assert.equal(await p.locator('#shoot').isEnabled(),false)
    await choice(p, 'place').press('Enter')
    await choice(p, 'place-up').waitFor()
    result.keyboardReopenedPlacement = true
  }
  await actor.page.waitForFunction(() => !document.querySelector('.world canvas')?.dataset.travelling)
  if (!before) {
    const fit = actor.page.locator('.placement')
    await actor.page.locator('.placement[data-fit="clear"]').waitFor()
    for (let i = 0; i < 22 && (await fit.getAttribute('data-fit')) === 'clear'; i++) {
      await choice(p, 'place-right').click()
      await choice(p, 'place-right').and(p.locator(':enabled')).waitFor()
    }
    await actor.page.locator('.placement[data-fit="blocked"]').waitFor()
    await choice(p, 'place-confirm').waitFor({ state: 'detached' })
    assert.match(await p.locator('#status').innerText(), /clear spot/i)
    assert.equal(actor.messages.filter((m) => m.type === 'cue.place').length, 0)
    if (region === 'D')
      await p.screenshot({ path: join(folder, 'after-D-blocked-spot.jpg'), quality: 85 })
    result.invalidPreviewWithheld = true
    for (let i = 0; i < 22 && (await fit.getAttribute('data-fit')) !== 'clear'; i++) {
      await choice(p, 'place-left').click()
      await choice(p, 'place-left').and(p.locator(':enabled')).waitFor()
    }
    await choice(p, 'place-confirm').waitFor()
  } else await choice(p, 'place-right').click()
  await choice(p, 'place-confirm').click()
  await waitUntil(() => seats.every((c) => !c.state.balls.find((b) => b.id === 0).pocketed))
  const white = seats[0].state.balls.find((b) => b.id === 0)
  result.placedHeight=white.z
  if(!before){
    assert.equal(white.z,TABLES[sport].radius)
    assert.deepEqual(white.q,[0,.6,0,.8])
  }
  assert.ok(canPlace(sport, seats[0].state.balls, white, region))
  assert.ok(
    seats.every((c) => JSON.stringify(c.state.balls.find((b) => b.id === 0)) === JSON.stringify(white))
  )
  result.acceptedPlacements = actor.messages.filter((m) => m.type === 'cue.place').length
  assert.equal(result.acceptedPlacements, 1)
  result.onlyActingSeatMayPlace = seats.every(
    (c) => c.state.allowedActions.includes('cue.place') === (c === actor)
  )
  assert.ok(result.onlyActingSeatMayPlace)
  if (sport === 'snooker') {
    await reveal(p, 'free')
    await choice(p, 'confirm').waitFor()
    const name = await choice(p, 'confirm').innerText()
    await choice(p, 'confirm').click()
    await p.locator('#shoot:enabled').waitFor()
    result.freeBall = name
    result.targetAfterFreeBall = await p.locator('#discipline').innerText()
    if (!before) assert.match(result.targetAfterFreeBall, new RegExp(name, 'i'))
  } else if (!before) {
    await reveal(p, 'call')
    await p.locator('#status').filter({ hasText: 'Call a ball' }).waitFor()
    await chooseNamed(p, 'Ball 1')
    await p.locator('#status').filter({ hasText: 'Call a pocket' }).waitFor()
    // A second input device may highlight a different pocket before the thumb releases.
    const dial = choice(p, 'confirm')
    await dial.and(p.locator(':enabled')).waitFor()
    const prior = await dial.innerText()
    const rect = await dial.boundingBox()
    const touch = await p.context().newCDPSession(p)
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }],
    })
    await button(actor.page, 'Next target').click()
    await p.waitForFunction(
      (prior) => document.querySelector('[data-cue=confirm]')?.textContent !== prior,
      prior
    )
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await touch.detach()
    await p.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    )
    assert.ok(await actor.page.getByRole('dialog', { name: 'Call a pocket' }).isVisible())
    result.changedSelectionCanceledTouch = true
    await chooseNamed(p, 'Head left')
    await p.locator('#shoot:enabled').waitFor()
    result.called = await p.locator('#discipline').innerText()
    assert.match(result.called, /Ball 1.*Head left/i)
    await p.locator('#shoot').tap()
    await waitUntil(() => actor.messages.some((m) => m.type === 'shot.commit'))
    result.authoritativeDeclaration = actor.messages.find(
      (m) => m.type === 'shot.commit'
    ).shot.declaration
    assert.equal(result.authoritativeDeclaration.ballId, 1)
    assert.equal(result.authoritativeDeclaration.pocketId, 'head-left')
    await settleShot(seats)
    result.allSeatsSettled = true
  }
  await leave(seats)
}
async function nativeDecision(duty) {
  const { seats, actor } = await clients(
    'snooker',
    'singles',
    duty === 'colour' ? colourTurn : ballInHand('snooker', 'D')
  )
  const href = await invitation(actor)
  const { stdout } = await promisify(execFile)('python3', ['tests/phone/native-decision.py'], {
    env: { ...process.env, ROOKIE_TEST_INVITE: href, ROOKIE_TEST_DUTY: duty },
    timeout: 280000,
  }).catch((e) => {
    throw Error(e.stdout?.trim() || e.stderr?.trim() || 'Native decision test failed')
  })
  const observation = { seats: seats.length, duty, xctest: stdout.trim() }
  report.scenarios.push(observation)
  if (duty === 'colour') {
    const action = actor.messages.find((m) => m.type === 'shot.commit')
    assert.ok(action)
    observation.authoritativeDeclaration = action.shot.declaration
    assert.deepEqual(action.shot.declaration, { kind: 'snooker-colour', ballId: 19 })
    await settleShot(seats)
  } else {
    const placements = actor.messages.filter((m) => m.type === 'cue.place')
    assert.equal(placements.length, 1)
    const white = seats[0].state.balls.find((b) => b.id === 0)
    assert.equal(white.pocketed, false)
    assert.ok(canPlace('snooker', seats[0].state.balls, white, 'D'))
    assert.deepEqual(
      white,
      seats[1].state.balls.find((b) => b.id === 0)
    )
    observation.validPlacements = 1
  }
  observation.bothSeatsAgree = true
  await leave(seats)
}
try {
  app = await startServer({
    databaseUrl: url.href,
    port: 0,
    staticRoot: resolve(process.env.ROOKIE_STATIC_ROOT ?? 'apps/web/dist'),
  })
  base = 'http://127.0.0.1:' + app.port
  browser = await chromium.launch({
    channel: 'chrome',
    args: [
      '--enable-unsafe-webgpu',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
    ],
  })
  report.browser = browser.version()
  report.release = (await (await fetch(base + '/offline.json')).json()).id
  if (native) {
    await nativeDecision('colour')
    await nativeDecision('D')
  } else {
    await snooker()
    await placement('snooker', 'singles', 'D')
    await placement('pool', 'doubles', 'kitchen')
    if (!before) await placement('pool', 'singles', 'playing_surface')
  }
  assert.deepEqual(report.errors, [])
  report.completed = true
} catch (e) {
  report.failure = e.message.replace(/https?:\/\/[^\s"']+/g, '[local endpoint]')
  console.error(report.failure)
  if (handset)
    console.error(
      'Phone',
      await handset
        .locator('#status')
        .innerText()
        .catch(() => ''),
      await handset
        .locator('#choices button')
        .allTextContents()
        .catch(() => [])
    )
  throw e
} finally {
  await writeFile(
    join(folder, (native ? 'native' : before ? 'before' : 'after') + '-decisions.json'),
    JSON.stringify(report, null, 2) + '\n'
  )
  await browser?.close()
  await app?.close()
  await admin.query('DROP DATABASE ' + database)
  await admin.end()
}
console.log(report.scenarios)
