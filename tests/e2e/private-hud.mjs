import { chromium } from 'playwright-core'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { powerToSpeed } from '../../packages/domain/index.ts'
import { openingDraft } from '../../packages/practice/opening.ts'
import { fineAimStep } from '../../packages/ui/cue-keys.ts'
import { observerPhoneCheck, phoneBreak } from './phone-private.mjs'
import { startLatencyProxy } from './latency-proxy.mjs'
import { startServer } from '../../apps/server/main.mjs'
const pg = createRequire(new URL('../../apps/server/package.json', import.meta.url))('pg')
const ui = process.env.ROOKIE_URL ?? 'http://127.0.0.1:4175',
  out = process.env.ROOKIE_STROKE_EVIDENCE
if (!out) throw Error('Set ROOKIE_STROKE_EVIDENCE')
await mkdir(out, { recursive: true })
const name = 'rookie_hud_test_' + randomUUID().replaceAll('-', '')
const adminURL = new URL(process.env.ROOKIE_TEST_ADMIN_URL ?? 'postgresql://127.0.0.1/postgres')
assert(['localhost', '127.0.0.1', '[::1]'].includes(adminURL.hostname))
const admin = new pg.Client({ connectionString: adminURL.href })
await admin.connect()
await admin.query('CREATE DATABASE ' + name)
const db = new URL(adminURL.href)
db.pathname = '/' + name
let browser, app, proxy
const clients = [],
  errors = []
try {
  app = await startServer({ databaseUrl: db.href, port: 0, origins: [new URL(ui).origin] })
  const latencyMs = Number(process.env.ROOKIE_NET_LATENCY_MS ?? 0)
  const stress = process.env.ROOKIE_STALL_TEST === '1'
  if (latencyMs) proxy = await startLatencyProxy(app.port, latencyMs / 2)
  const origin = 'http://127.0.0.1:' + (proxy?.port ?? app.port)
  browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
  })
  const keyboardCheck = process.env.ROOKIE_KEYBOARD_CHECK === '1'
  async function focusWithKeys(page, target, step = 'Tab') {
    await page.bringToFront()
    await target.and(page.locator(':enabled')).waitFor()
    for (let i = 0; i < 50; i++) {
      if (await target.evaluate(el => el === document.activeElement)) return
      await page.keyboard.press(step)
    }
    throw Error('Could not reach ' + await target.textContent() + ' with ' + step + '. Focus: ' + await page.evaluate(()=>document.activeElement?.outerHTML.slice(0,160)))
  }
  async function select(c, name, step) {
    const target = c.p.getByRole('button', {name,exact:true})
    if (!keyboardCheck) return target.click()
    await focusWithKeys(c.p,target,step)
    await c.p.keyboard.press('Enter')
  }
  async function enterText(c, target, text) {
    if (!keyboardCheck) return target.fill(text)
    await focusWithKeys(c.p,target)
    await c.p.keyboard.press('ControlOrMeta+a')
    await c.p.keyboard.insertText(text)
  }
  async function entry() {
    const ctx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 1,
      reducedMotion: 'reduce',
    })
    const damage=process.env.ROOKIE_TRACE_CORRUPT==='1'&&!clients.length
    if(damage)await ctx.addInitScript(()=>{
      const Socket=window.WebSocket
      window.WebSocket=class extends Socket{
        constructor(...args){super(...args);this.addEventListener('message',event=>{
          if(window.testDamagedTrace||typeof event.data!=='string')return
          const m=JSON.parse(event.data)
          if(m.type==='shot.ready'&&m.traceGzip){
            window.testDamagedTrace=m.shotId
            m.traceGzip=(m.traceGzip[0]==='A'?'B':'A')+m.traceGzip.slice(1)
            Object.defineProperty(event,'data',{value:JSON.stringify(m)})
          }
        })}
      }
    })
    if (stress && !clients.length) await ctx.addInitScript(() => {
      const NativeSocket = window.WebSocket
      class ObservedSocket extends NativeSocket {
        constructor(...args) {
          super(...args)
          this.addEventListener('message',event => {
            let msg
            try { msg=JSON.parse(event.data) } catch { return }
            if (msg.type!=='shot.ready'||window.stallArmed||msg.playbackStartAt<Date.now()+180) return
            window.stallArmed=true
            setTimeout(()=>{
              const begin=performance.now(), start=Date.now()-msg.playbackStartAt
              while (performance.now()-begin<120) { /* deliberate real main-thread stall */ }
              window.impactStall={startMs:start,endMs:Date.now()-msg.playbackStartAt,durationMs:performance.now()-begin}
            },Math.max(0,msg.playbackStartAt-Date.now()-90))
          })
        }
      }
      window.WebSocket=ObservedSocket
    })
    const p = await ctx.newPage(),
      c = { p, seat: null, snap: null, schedule: null, downloads: [], commits: [], damage }
    clients.push(c)
    p.on('websocket', ws => ws.on('framesent', ({payload}) => {
      if (typeof payload !== 'string') return
      const frame = JSON.parse(payload)
      if (frame.type === 'shot.commit') c.commits.push(frame)
    }))
    p.on('response',r=>{if(r.status()===200&&r.url().includes('/replays/'))c.downloads.push(r.url().split('/').at(-1))})
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('websocket', (ws) =>
      ws.on('framereceived', ({ payload }) => {
        try {
          const m = JSON.parse(payload)
          if (m.type === 'session.bound') c.seat = m.seat
          if (m.type === 'snapshot') c.snap = m
          if (m.type === 'shot.ready' && c.schedule?.shotId !== m.shotId) c.schedule = m
        } catch {}
      }),
    )
    await p.goto(ui)
    if(await p.locator('#enter-rookie').count())await select(c,'Enter ROOKIE','Tab')
    await select(c,'Online','ArrowDown')
    await select(c,'Invite a friend','ArrowDown')
    return c
  }
  const btn = (c, n) => c.p.getByRole('button', { name: n, exact: true })
  const phoneCheck = process.env.ROOKIE_PHONE_CHECK === '1'
  const a = await entry()
  if (phoneCheck) await btn(a, 'Private live').click()
  await select(a, 'Match service','ArrowDown')
  await enterText(a, a.p.getByLabel('Service address'), origin)
  await select(a,'Create table')
  const invite = await a.p.locator('.invite-link').inputValue()
  if (phoneCheck) await observerPhoneCheck(browser, ui, await a.p.locator('.watch-link').inputValue())
  const b = await entry()
  await select(b,'Join with an invitation','ArrowDown')
  await enterText(b, b.p.getByPlaceholder('Paste an invitation'), invite)
  await select(b,'Join table')
  const ready = c => select(c,'Ready')
  if (keyboardCheck) { await ready(a); await ready(b) }
  else await Promise.all([ready(a), ready(b)])
  const check = async (c) => {
    const details=btn(c,'Score and table controls')
    await details.waitFor()
    if(await details.getAttribute('aria-pressed')==='false')await select(c,'Score and table controls')
    await c.p.locator('.online-court .hud-score').waitFor()
    await c.p.locator('.online-court .recovery').waitFor({ state: 'hidden' })
    assert.equal(await c.p.locator('.hud-side.active').count(), 1)
  }
  await Promise.all(clients.map(check))
  const current = clients.find((c) => c.seat === c.snap?.rulesState.active)
  await current.p.getByRole('button', { name: 'Shoot online' }).waitFor()
  const waiting=clients.find(c=>c!==current)
  assert.equal(await waiting.p.locator('.choose-line').count(),0)
  const revision=current.snap.rulesState.revision
  await current.p.locator('.online-court canvas').focus()
  await current.p.keyboard.press('e')
  await current.p.waitForFunction(()=>document.querySelector('canvas[data-camera=selection]:not([data-travelling])'))
  assert(await current.p.locator('.table-target').count()>0)
  await current.p.keyboard.press('Escape')
  try{await current.p.waitForFunction(()=>document.querySelector('canvas[data-camera=stance]:not([data-travelling])'),undefined,{timeout:15000})}
  catch(error){throw Error('Online camera after cancelling target: '+await current.p.evaluate(()=>JSON.stringify({
    canvases:Array.from(document.querySelectorAll('canvas')).map(el=>({...el.dataset})),
    dialogs:Array.from(document.querySelectorAll('dialog[open]')).map(el=>el.ariaLabel),
    mode:document.querySelector('.camera-cycle')?.ariaLabel
  })),{cause:error})}
  assert.equal(current.snap.rulesState.revision,revision)
  if (process.env.ROOKIE_REJOIN_TEST === '1')
    await current.p.getByLabel('Online shot power').fill('92')
  if (!latencyMs)
    await current.p.screenshot({
      path: path.join(out, 'private-hud.jpg'),
      quality: 87,
    })
  const handset = phoneCheck ? await phoneBreak(browser, current.p, clients.find(c => c !== current).p) : null
  let keyboardStroke = null
  if (!handset && keyboardCheck) {
    const waiting = clients.find(c => c !== current)
    const keys = async (seat, sequence) => {
      await seat.p.bringToFront()
      // Reach the playing surface using Tab if the ready-up UI still owns focus.
      for (let i = 0; i < 40 && !(await seat.p.evaluate(() => document.activeElement?.tagName === 'CANVAS')); i++)
        await seat.p.keyboard.press('Tab')
      assert.equal(await seat.p.evaluate(() => document.activeElement?.tagName), 'CANVAS')
      for (const key of sequence) await seat.p.keyboard.press(key)
    }
    await keys(current, ['Escape'])
    await current.p.getByRole('button',{name:'Return to play'}).waitFor()
    await current.p.keyboard.press('Escape')
    await current.p.getByRole('button',{name:'Return to play'}).waitFor({state:'hidden'})
    const instrument = c => c.p.getByLabel('Online shot power')
    assert.equal(await instrument(waiting).count(),0)
    await keys(waiting, ['ArrowUp','w','Space'])
    assert.equal(await instrument(waiting).count(),0)
    assert.equal(waiting.commits.length,0)
    const address = openingDraft('pool',current.snap.balls)
    const power = Number(await instrument(current).inputValue()) + 1
    await keys(current, ['Shift+ArrowRight','w','a','ArrowUp'])
    assert.equal(Number(await instrument(current).inputValue()),power)
    await current.p.keyboard.down('Space')
    await current.p.keyboard.down('Space')
    const held=process.env.ROOKIE_DRAW_CHECK==='1'
    if(held){
      await current.p.waitForFunction(()=>Number(document.querySelector('.draw-meter:not([hidden])')?.getAttribute('aria-valuenow'))>=75)
      assert.equal(current.commits.length,0)
      assert.equal(await current.p.evaluate(()=>performance.getEntriesByName('rookie:network-first-motion').length),0)
    }
    await current.p.keyboard.up('Space')
    await current.p.waitForFunction(()=>document.querySelector('.strike')?.disabled)
    assert.equal(current.commits.length,1)
    const shot = current.commits[0].shot
    assert.ok(Math.abs(shot.aimRadians - (address.angle - fineAimStep)) < 1e-8)
    if(held)assert.ok(shot.cueSpeedMps>=powerToSpeed(75)&&shot.cueSpeedMps<=powerToSpeed(90))
    else assert.ok(Math.abs(shot.cueSpeedMps - powerToSpeed(power)) < 1e-8)
    assert.equal(shot.tipTop,.08)
    assert.equal(shot.tipSide,-.08)
    keyboardStroke = {keyboardOnlyCreateJoinAndReady:true,matchMenuReturned:true,heldUntilRelease:held,actingSeat:current.seat,accepted:shot, actingSeatCommands:1, waitingSeatCommands:0}
  } else if (!handset) await btn(current, 'Shoot online').click()
  await Promise.all(
    clients.map((c) =>
      c.p.waitForFunction(
        () => performance.getEntriesByName('rookie:network-first-motion').length > 0,
      ),
    ),
  )
  const metrics = await Promise.all(
    clients.map(async (c) => {
      const m = await c.p.evaluate(() => {
        const sound = performance.getEntriesByName('rookie:sound-scheduled').at(-1)
        return {
          motion: performance.getEntriesByName('rookie:network-first-motion').at(-1).detail,
          stall: window.impactStall??null,
          clock: performance.getEntriesByName('rookie:clock-sync').at(-1)?.detail??null,
          segment: performance.getEntriesByName('rookie:playback-segment').at(-1)?.detail??null,
          enqueuedAt: sound ? performance.timeOrigin+sound.startTime : null,
          cueEpoch: sound
            ? performance.timeOrigin +
              sound.startTime +
              (sound.detail.audioTime - sound.detail.contextTime) * 1000
            : null,
        }
      })
      assert(m.cueEpoch !== null, 'The first shot on this seat must schedule the cue sample: '+JSON.stringify({
        seat:c.seat,leadMs:c.schedule.playbackStartAt-c.schedule.serverTime,motion:m.motion,stall:m.stall,
        clock:m.clock,traceReadyLeadMs:m.segment?.traceReadyLeadMs,
      }))
      if(c.damage){
        assert.equal(await c.p.evaluate(()=>window.testDamagedTrace),c.schedule.shotId)
        assert(c.downloads.includes(c.schedule.shotId),'Damaged frame recovered through the authenticated trace endpoint')
      }else if(c.schedule.traceGzip){
        assert(!c.downloads.includes(c.schedule.shotId),'A verified attached trace needs no second transfer')
      }
      return {
        seat: c.seat,
        firstMotionMs: m.motion.wallMs - c.schedule.playbackStartAt,
        playedSampleMs: m.motion.sampleMs,
        cueAudioMs: m.cueEpoch - c.schedule.playbackStartAt,
        cueEnqueuedLeadMs:c.schedule.playbackStartAt-m.enqueuedAt,
        traceDelivery:c.damage?'authenticated retry after hash mismatch':c.schedule.traceGzip?'verified socket attachment':'authenticated HTTP',
        stall:m.stall,
        clock:m.clock,
        traceReadyLeadMs:m.segment?.traceReadyLeadMs??null,
        renderSubmitMs:m.motion.renderSubmitMs??null,
      }
    }),
  )
  assert.equal(a.schedule.shotId, b.schedule.shotId)
  for (const m of metrics) {
    assert(m.firstMotionMs >= -12 && m.firstMotionMs < 350)
    assert(Math.abs(m.cueAudioMs) < 40,'Cue onset exceeded the software timing tolerance: '+JSON.stringify({metrics,scheduledLeadMs:a.schedule.playbackStartAt-a.schedule.serverTime}))
  }
  if (stress) {
    const blocked=metrics.find(m=>m.stall)
    assert.ok(blocked&&blocked.stall.startMs<0&&blocked.stall.endMs>0,'The injected stall must span the authoritative impact')
    assert.ok(blocked.cueEnqueuedLeadMs>90,'Audio must already be enqueued before the rendering thread blocks: '+JSON.stringify(blocked))
  }
  const other = clients.find((c) => c !== current)
  let inFlightResume = null
  if (process.env.ROOKIE_REJOIN_TEST === '1') {
    const oldId = current.schedule.shotId,
      oldSeat = other.seat
    await other.p.reload({ waitUntil: 'domcontentloaded' })
    await other.p.getByRole('heading',{name:'Return to your table'}).waitFor()
    await btn(other, 'Resume my seat').click()
    await other.p.waitForFunction(
      () => performance.getEntriesByName('rookie:network-first-motion').length > 0,
      undefined,
      { timeout: 12000 },
    )
    const observed = await other.p.evaluate(() => {
      const mark = performance.getEntriesByName('rookie:network-first-motion').at(-1)
      return {
        sampleMs: mark.detail.sampleMs,
        wallMs: mark.detail.wallMs,
        elapsedCueSounds: performance.getEntriesByName('rookie:sound-scheduled').length,
      }
    })
    assert.equal(other.seat, oldSeat)
    assert.equal(other.schedule.shotId, oldId)
    assert(observed.sampleMs > 100)
    assert.equal(observed.elapsedCueSounds, 0)
    assert(Math.abs(observed.sampleMs - (observed.wallMs - other.schedule.playbackStartAt)) < 100)
    inFlightResume = { verifiedSeat: oldSeat, reusedSchedule: true, ...observed }
  }
  const settled = btn(current, 'Replay last shot')
  await settled.waitFor({ timeout: 45000 })
  await settled.click()
  const review = current.p.locator('.replay-bar')
  await review.getByRole('button', { name: 'Pause', exact: true }).click()
  const timeline = review.getByLabel('Private replay timeline')
  const duration = Number(await timeline.getAttribute('max'))
  await timeline.fill(String(Math.round(duration * 500) / 1000))
  const lens=review.getByRole('button',{name:/^Replay camera:/})
  const labels=['Player','Broadcast','Overhead','Cue view'].map(n=>'Replay camera: '+n)
  const initial=labels.indexOf(await lens.getAttribute('aria-label'))
  assert(initial!==-1)
  for(let step=1;step<=2;step++){
    await lens.click()
    await review.getByRole('button',{name:labels[(initial+step)%labels.length],exact:true}).waitFor()
  }
  await timeline.fill('0')
  await review.getByRole('button', { name: 'Back to match', exact: true }).click()
  await settled.waitFor()
  await review.waitFor({ state: 'hidden' })
  const opponent = clients.find((c) => c !== current)
  assert.equal(await opponent.p.locator('.replay-bar').count(), 0)
  assert.deepEqual(errors, [])
  if (handset) {
    assert(clients.every(c => c.snap.lastShotId === current.schedule.shotId))
    await writeFile(path.join(out, 'private-phone.json'), JSON.stringify({
      release: await current.p.locator('meta[name="rookie-build"]').getAttribute('content'),
      separatePlayerContexts: 2, waitingPlayerReadOnly: true, spectatorPairingUnavailable: true,
      handsetShotSettledOnBothSeats: true, opponentUnchangedDuringReplay: true, errors
    }, null, 2) + '\n')
    await handset.close()
  }
  await writeFile(
    path.join(out, stress ? 'private-stall.json' : latencyMs ? 'private-latency.json' : 'private-hud.json'),
    JSON.stringify(
      {
        build: await current.p.locator('meta[name="rookie-build"]').getAttribute('content'),
        loopbackTransportDelayRoundTripMs: latencyMs,
        authoritativeLeadMs: current.schedule.playbackStartAt - current.schedule.serverTime,
        shotDurationMs: current.schedule.settleNotBefore - current.schedule.playbackStartAt,
        inFlightResume,
        ...(keyboardStroke ? {keyboardStroke} : {}),
        format: 'pool singles',
        metrics,
        replay: [
          'released shot',
          'local pause and scrub',
          'manual camera override',
          'return to current match',
          'other player remains at match',
        ],
        errors,
      },
      null,
      2,
    ) + '\n',
  )
  console.log(metrics)
} catch (e) {
  for (const c of clients)
    console.log(
      'Private HUD diagnostic',
      JSON.stringify({
        seat: c.seat,
        phase: c.snap?.authoritativePhase,
        allowed: c.snap?.allowedActions,
        buttons: (await c.p.getByRole('button').allTextContents()).slice(-15),
      }),
    )
  throw e
} finally {
  await browser?.close()
  await proxy?.close()
  await app?.close()
  await admin.query('DROP DATABASE ' + name)
  await admin.end()
}
