import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { startServer } from '../../apps/server/main.mjs'

const out = process.env.ROOKIE_TV_EVIDENCE
assert.ok(out, 'Set ROOKIE_TV_EVIDENCE to the output directory')
const before = process.env.ROOKIE_TV_BASELINE === '1',
  tag = before ? 'before' : 'after'
const windowCheck = process.env.ROOKIE_TV_WINDOW_CHECK === '1'
const pg = createRequire(new URL('../../apps/server/package.json', import.meta.url))('pg')
const adminUrl = new URL(process.env.ROOKIE_TEST_ADMIN_URL ?? 'postgresql://127.0.0.1/postgres')
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(adminUrl.hostname))
const admin = new pg.Client({ connectionString: adminUrl.href }),
  database = 'rookie_tv_recovery_' + randomUUID().replaceAll('-', '')
await mkdir(out, { recursive: true })
await admin.connect()
await admin.query('CREATE DATABASE ' + database)
adminUrl.pathname = '/' + database
const report = {
  setup:
    'Separate Chrome processes for the game and receiver. A third independent mobile browser context used the actual phone relay. The normal Chrome current-tab capture picker was pre-authorized for this test. All media was real captured game video and audio over local WebRTC.',
  completed: false,
  errors: [],
}
const button = (page, name) => page.getByRole('button', { name, exact: true })
const choices = (p, id) => p.locator('[data-cue="' + id + '"]')
const image = (page, name) =>
  page.screenshot({ path: join(out, tag + '-' + name + '.jpg'), quality: 86 })
let app,
  desktop,
  receivers,
  handsetBrowser,
  host,
  phone,
  tv,
  receiverContext,
  chrome,
  chromeExit,
  profile
async function phoneChoice(id) {
  const c = choices(phone, id)
  await c.waitFor({ state: 'attached' })
  if (!(await c.isVisible())) await phone.locator('#actions-toggle').tap()
  await c.tap()
}
async function strokes() {
  return host.evaluate(() => window.acceptedStrokes)
}
async function speaker() {
  return host.evaluate(() => window.gameSpeakerNodes.size)
}
async function stats(page) {
  return page.evaluate(async () => {
    const video = document.querySelector('video'),
      pc = window.activeRTC
    const out = {
      playing: !video.paused,
      videoWidth: video.videoWidth,
      videoHeight: video.videoHeight,
      frames: video.getVideoPlaybackQuality().totalVideoFrames,
      time: video.currentTime,
      state: pc?.connectionState,
      audioEnergy: 0,
      audioBytes: 0,
      videoBytes: 0,
    }
    if (pc)
      for (const item of (await pc.getStats()).values())
        if (item.type === 'inbound-rtp') {
          if (item.kind === 'audio') {
            out.audioEnergy = item.totalAudioEnergy
            out.audioBytes = item.bytesReceived
          }
          if (item.kind === 'video') out.videoBytes = item.bytesReceived
        }
    return out
  })
}
async function receiver(url, pin) {
  const p = receiverContext
    ? await receiverContext.newPage()
    : await receivers.newPage({ viewport: { width: 1280, height: 800 } })
  if (receiverContext) await p.bringToFront()
  p.setDefaultTimeout(18000)
  p.on('pageerror', (e) => report.errors.push(e.message))
  await p.addInitScript(() => {
    window.tvPlaybackReports = []
    const send = WebSocket.prototype.send
    WebSocket.prototype.send = function (data) {
      const packet = JSON.parse(data)
      if (packet.t === 'playback') window.tvPlaybackReports.push(packet)
      return send.call(this, data)
    }
    const Native = window.RTCPeerConnection
    window.RTCPeerConnection = class extends Native {
      constructor(...v) {
        super(...v)
        window.activeRTC = this
      }
    }
  })
  await p.goto(url)
  await p.getByLabel('TV code').fill(pin)
  await button(p, 'Connect TV').click()
  await p.locator('#waiting').waitFor()
  return p
}
async function visibleVideo() {
  await tv.waitForFunction(
    () => {
      const v = document.querySelector('video')
      return (
        !v.paused &&
        v.videoWidth > 300 &&
        v.getVideoPlaybackQuality().totalVideoFrames > 0 &&
        v.currentTime > 0.12
      )
    },
    null,
    { timeout: 25000 }
  )
}
async function startShare() {
  await button(host, 'Share game').click()
  await visibleVideo()
  await host
    .locator('.tv-options [role=status]')
    .filter({ hasText: 'Picture and sound on TV' })
    .waitFor()
}
async function televisionMenu() {
  await button(host, 'Pause menu').click()
  await button(host, 'TV mode').click()
}
async function returnGame() {
  await button(host, 'Return to game').click()
  await phone.locator('#shoot:enabled').waitFor()
}
async function until(check, message) {
  const end = Date.now() + 15000
  while (Date.now() < end) {
    if (await check()) return
    await new Promise((r) => setTimeout(r, 65))
  }
  throw Error(message)
}
try {
  app = await startServer({
    databaseUrl: adminUrl.href,
    port: 0,
    staticRoot: resolve(process.env.ROOKIE_STATIC_ROOT ?? 'apps/web/dist'),
  })
  const base = 'http://127.0.0.1:' + app.port
  const args = [
    '--window-size=1280,800',
    '--force-device-scale-factor=1',
    '--enable-unsafe-webgpu',
    '--autoplay-policy=no-user-gesture-required',
  ]
  desktop = await chromium.launch({
    channel: 'chrome',
    args: [
      ...args,
      '--enable-usermedia-screen-capturing',
      '--auto-select-tab-capture-source-by-title=ROOKIE',
      '--auto-accept-this-tab-capture',
      '--allow-http-screen-capture',
    ],
  })
  if (windowCheck) {
    // Normal foreground/background behavior requires Chrome's default context without Playwright focus emulation.
    profile = await mkdtemp(join(tmpdir(), 'rookie-tv-window-'))
    chrome = spawn(
      process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      [
        '--user-data-dir=' + profile,
        '--remote-debugging-port=0',
        '--no-first-run',
        '--no-default-browser-check',
        '--window-size=1280,800',
        '--autoplay-policy=no-user-gesture-required',
        'about:blank',
      ],
      { stdio: 'ignore' }
    )
    chromeExit = once(chrome, 'exit')
    let port
    await until(async () => {
      try {
        port = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]
        return true
      } catch {
        return false
      }
    }, 'A real receiver window could not start')
    receivers = await chromium.connectOverCDP('http://127.0.0.1:' + port, { noDefaults: true })
    receiverContext = receivers.contexts()[0]
    handsetBrowser = await chromium.launch({ channel: 'chrome', args })
  } else {
    receivers = await chromium.launch({ channel: 'chrome', args })
    handsetBrowser = receivers
  }
  host = await desktop.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' })
  host.setDefaultTimeout(18000)
  host.on('pageerror', (e) => report.errors.push(e.message))
  await host.addInitScript(() => {
    window.tvPlaybackReports = []
    const WS = window.WebSocket
    window.WebSocket = class extends WS {
      constructor(...args) {
        super(...args)
        this.addEventListener('message', (event) => {
          try {
            const m = JSON.parse(event.data)
            if (m.t === 'display-playback') window.tvPlaybackReports.push(m)
          } catch {}
        })
      }
    }
    window.acceptedStrokes = 0
    new PerformanceObserver((list) => {
      for (const mark of list.getEntries())
        if (mark.name === 'rookie:stroke-input') window.acceptedStrokes++
    }).observe({ type: 'mark', buffered: true })
    const capture = MediaDevices.prototype.getDisplayMedia
    MediaDevices.prototype.getDisplayMedia = async function (options) {
      const stream = await capture.call(this, options)
      window.actualTabStream = stream
      return stream
    }
    // Observe the real game limiter's link to its speakers. Keep native calls and their return values.
    window.gameSpeakerNodes = new Set()
    const connect = AudioNode.prototype.connect,
      disconnect = AudioNode.prototype.disconnect
    AudioNode.prototype.connect = function (...v) {
      const result = connect.apply(this, v)
      if (this instanceof DynamicsCompressorNode && v[0] === this.context.destination)
        window.gameSpeakerNodes.add(this)
      return result
    }
    AudioNode.prototype.disconnect = function (...v) {
      const result = disconnect.apply(this, v)
      if (this instanceof DynamicsCompressorNode && (!v.length || v[0] === this.context.destination))
        window.gameSpeakerNodes.delete(this)
      return result
    }
  })
  await host.goto(base)
  await host.locator('#enter-rookie').click()
  report.release = await host.locator('meta[name=rookie-build]').getAttribute('content')
  report.browser = desktop.version()
  await button(host, 'TV mode').click()
  const displayUrl = await host.getByRole('link', { name: 'Open TV display' }).getAttribute('href'),
    pin = await host.locator('.cast-pin').innerText()
  tv = await receiver(displayUrl, pin)
  const started = performance.now()
  await startShare()
  report.startToFirstConfirmedPictureMs = Math.round(performance.now() - started)
  report.initial = await stats(tv)
  await tv.evaluate(() => document.querySelector('video').pause())
  await tv.waitForFunction(() => document.querySelector('video').paused)
  if (!before) {
    await tv.locator('#listen').waitFor()
    await until(
      async () => (await speaker()) > 0,
      'Main game audio did not return while the TV was paused'
    )
  }
  await tv.waitForTimeout(220)
  report.receiverPause = {
    receiverPaused: (await stats(tv)).playing === false,
    offeredResume: await tv.locator('#listen').isVisible(),
    hostStatus: await host.locator('.tv-options [role=status]').innerText(),
    mainGameAudibleRoute: (await speaker()) > 0,
  }
  await image(tv, 'receiver-paused')
  await image(host, 'host-during-TV-pause')
  if (before) await tv.evaluate(() => document.querySelector('video').play())
  else {
    assert.match(report.receiverPause.hostStatus, /paused|resume|play on (the )?TV/i)
    await tv.locator('#listen').click()
  }
  await visibleVideo()
  await until(
    async () => (await speaker()) === 0,
    'The host did not send the resumed game audio back to the TV'
  )
  if (!before) {
    await tv.locator('video').evaluate((v) => {
      v.muted = true
    })
    await host.locator('.tv-options [role=status]').filter({ hasText: 'TV muted' }).waitFor()
    assert.equal(await speaker(), 0)
    await tv.locator('video').evaluate((v) => {
      v.muted = false
    })
    await host
      .locator('.tv-options [role=status]')
      .filter({ hasText: 'Picture and sound on TV' })
      .waitFor()
    report.receiverMuteReflected = true
  }
  await host.locator('.casting-tabs').getByRole('button', { name: 'Phone cue' }).click()
  const phoneUrl = await host
    .getByRole('link', { name: 'Open phone controller link' })
    .getAttribute('href')
  phone = await handsetBrowser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    reducedMotion: 'reduce',
  })
  phone.setDefaultTimeout(18000)
  phone.on('pageerror', (e) => report.errors.push(e.message))
  await phone.goto(phoneUrl)
  await phoneChoice('return-table')
  await phoneChoice('training')
  await phoneChoice('train-pool')
  await phoneChoice('drill-opening')
  await phone.locator('#shoot:enabled').waitFor()
  await tv.waitForFunction(
    () => {
      const v = document.querySelector('video'),
        c = document.createElement('canvas')
      c.width = 64
      c.height = 40
      const ctx = c.getContext('2d')
      ctx.drawImage(v, 0, 0, 64, 40)
      const a = ctx.getImageData(0, 0, 64, 40).data
      let cloth = 0
      for (let i = 0; i < a.length; i += 4)
        if (a[i + 2] > 80 && a[i + 1] > 65 && a[i + 2] > a[i + 1] && a[i + 1] > a[i] * 1.35) cloth++
      return cloth > 450
    },
    null,
    { timeout: 16000 }
  )
  await image(tv, 'receiver-table')
  await image(host, 'host-table')
  const cdp = await phone.context().newCDPSession(phone)
  const rect = await phone.locator('#shoot').boundingBox()
  assert.ok(rect)
  const point = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
  async function pull() {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: point.x, y: point.y - 75 }],
    })
    await phone.waitForFunction(() => document.querySelector('#shoot').dataset.draw)
  }
  const release = () => cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  if (windowCheck && !before) {
    await tv.evaluate(async () => {
      if (document.fullscreenElement) await document.exitFullscreen()
    })
    await pull()
    const startCount = await strokes()
    const otherTab = await receiverContext.newPage()
    await otherTab.goto('about:blank')
    await otherTab.bringToFront()
    await tv.waitForFunction(() => document.hidden && document.querySelector('video').paused, null, {
      polling: 120,
      timeout: 15000,
    })
    try {
      await until(async () => (await speaker()) > 0, 'Backgrounded TV did not restore computer audio')
    } catch (error) {
      report.windowDiagnostic = {
        receiver: await tv.evaluate(() => ({
          state: document.visibilityState,
          paused: document.querySelector('video').paused,
          ready: document.querySelector('video').readyState,
          messages: window.tvPlaybackReports,
        })),
        host: await host.evaluate(() => window.tvPlaybackReports),
        phoneStillHolding: await phone.locator('#shoot').getAttribute('data-draw'),
      }
      throw error
    }
    await phone.waitForFunction(() => !document.querySelector('#shoot').hasAttribute('data-draw'))
    await release()
    await phone.waitForTimeout(250)
    const unintended = (await strokes()) - startCount
    assert.equal(unintended, 0)
    report.receiverWindow = {
      action: 'Activated a separate tab in a visible Chrome window with normal focus behavior.',
      visibility: await tv.evaluate(() => document.visibilityState),
      playbackPaused: (await stats(tv)).playing === false,
      hostSpeakerRestored: (await speaker()) > 0,
      phoneConnected: await phone.locator('#link').innerText(),
      unintendedShots: unintended,
    }
    assert.equal(report.receiverWindow.visibility, 'hidden')
    await tv.bringToFront()
    await otherTab.close()
    await visibleVideo()
    await until(async () => (await speaker()) === 0, 'Restored receiver did not resume program sound')
    report.receiverWindow.restoredVisibility = await tv.evaluate(() => document.visibilityState)
    assert.equal(report.receiverWindow.restoredVisibility, 'visible')
    report.receiverWindow.restoredPlayback = (await stats(tv)).playing
  }
  await pull()
  const count = await strokes()
  await tv.close()
  tv = null
  await until(
    async () => (await speaker()) > 0,
    'The host did not restore game audio after losing the real receiver socket'
  )
  if (!before)
    await phone.waitForFunction(() => !document.querySelector('#shoot').hasAttribute('data-draw'))
  await release()
  await cdp.detach()
  await phone.waitForTimeout(400)
  report.receiverExit = {
    unintendedShots: (await strokes()) - count,
    phoneConnected: await phone.locator('#link').innerText(),
    localSoundRestored: (await speaker()) > 0,
    captureTracksReleased: await host.evaluate(() =>
      window.actualTabStream.getTracks().every((t) => t.readyState === 'ended')
    ),
  }
  assert.ok(report.receiverExit.captureTracksReleased)
  if (!before) assert.equal(report.receiverExit.unintendedShots, 0)
  await until(async () => !!(await button(host, 'Pause menu').count()), 'Pause menu unavailable')
  await televisionMenu()
  const nextPin = await host.locator('.cast-pin').innerText()
  assert.notEqual(nextPin, pin)
  tv = await receiver(displayUrl, nextPin)
  const rejoined = performance.now()
  await startShare()
  report.rejoinToPictureMs = Math.round(performance.now() - rejoined)
  if (before && report.receiverExit.unintendedShots) {
    await button(host, 'Return to game').click()
    await phoneChoice('retry')
  } else await returnGame()
  await phone.locator('#shoot:enabled').waitFor()
  const fresh = await strokes(),
    initial = await stats(tv)
  await tv.evaluate(async () => {
    const v = document.querySelector('video'),
      ctx = new AudioContext()
    await ctx.resume()
    const n = ctx.createMediaStreamSource(new MediaStream(v.srcObject.getAudioTracks())),
      meter = ctx.createAnalyser(),
      b = new Float32Array(2048)
    n.connect(meter)
    let peak = 0
    const sample = setInterval(() => {
      meter.getFloatTimeDomainData(b)
      for (const x of b) peak = Math.max(peak, Math.abs(x))
    }, 10)
    window.finishSample = () => {
      clearInterval(sample)
      n.disconnect()
      void ctx.close()
      return peak
    }
  })
  await phone.locator('#shoot').tap()
  await until(async () => (await strokes()) > fresh, 'The newly released shot did not reach the host')
  await host.waitForFunction(() => performance.getEntriesByName('rookie:impact').length)
  await tv.waitForTimeout(1800)
  const final = await stats(tv),
    peak = await tv.evaluate(() => window.finishSample())
  report.freshShot = {
    count: (await strokes()) - fresh,
    receiverAudioPeak: peak,
    audioEnergyDelta: final.audioEnergy - initial.audioEnergy,
    decodedFrames: final.frames - initial.frames,
  }
  assert.equal(report.freshShot.count, 1)
  assert.ok(peak > 0.01)
  assert.ok(report.freshShot.audioEnergyDelta > 0)
  assert.ok(report.freshShot.decodedFrames > 3)
  await televisionMenu()
  await button(host, 'Stop sharing').click()
  await tv.waitForFunction(() => !document.querySelector('video').srcObject)
  await until(async () => (await speaker()) > 0, 'Computer audio did not return after Stop sharing')
  await button(host, 'Share game').waitFor()
  await startShare()
  await button(host, 'Disconnect TV').click()
  await tv.getByLabel('TV code').waitFor()
  const finalPin = await host.locator('.cast-pin').innerText()
  await tv.getByLabel('TV code').fill(finalPin)
  await button(tv, 'Connect TV').click()
  await startShare()
  report.endedShareRestarted = true
  report.sameReceiverPageRepaired = true
  assert.deepEqual(report.errors, [])
  report.completed = true
} catch (e) {
  report.failure = e.message.replace(/https?:\/\/[^\s"']+/g, '[local endpoint]')
  console.error(report.failure)
  if (phone && !phone.isClosed())
    console.error(
      'Phone',
      await phone
        .locator('#status')
        .textContent()
        .catch(() => ''),
      await phone
        .locator('#choices button')
        .allTextContents()
        .catch(() => [])
    )
  throw e
} finally {
  await writeFile(join(out, tag + '-recovery.json'), JSON.stringify(report, null, 2) + '\n')
  if (handsetBrowser && handsetBrowser !== receivers) await handsetBrowser.close()
  await receivers?.close()
  if (chrome) {
    chrome.kill('SIGTERM')
    await chromeExit
  }
  if (profile) await rm(profile, { recursive: true, force: true })
  await desktop?.close()
  await app?.close()
  await admin.query('DROP DATABASE ' + database)
  await admin.end()
}
console.log(report)
