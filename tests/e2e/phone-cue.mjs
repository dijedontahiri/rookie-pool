import assert from 'node:assert/strict'
import { guidedAim } from '../../packages/domain/index.ts'
import { fineAimStep } from '../../packages/ui/cue-keys.ts'
import { chromium } from 'playwright-core'
import https from 'node:https'
import { createHash, X509Certificate } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import path from 'node:path'
const base = process.env.ROOKIE_URL ?? 'http://127.0.0.1:4176',
  out = process.env.ROOKIE_PHONE_EVIDENCE ?? 'docs/evidence/phone'
await mkdir(out, { recursive: true })
const temp = await mkdtemp(
  path.join(process.env.ROOKIE_TEST_TMP ?? tmpdir(), 'rookie-qr-'),
)
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--enable-unsafe-webgpu'],
})
let handset
const errors = [],
  report = {
    camera:
      'Browser camera device plus controlled camera pixels. No physical handset optics in this run.',
  }
const game = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  reducedMotion: 'reduce',
})
game.on('pageerror', (e) => errors.push(e.message))
game.setDefaultTimeout(15000)
const screenshot = (p, name) =>
  p.screenshot({
    type: 'jpeg',
    quality: 84,
    path: path.join(out, name + '.jpg'),
  })
const button = (p, n) => p.getByRole('button', { name: n, exact: true })
const pixels = await readFile('apps/web/public/handset/sight.svg', 'utf8'),
  rects = [
    ...pixels.matchAll(
      /x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)" fill="(white|black)"/g,
    ),
  ].map((x) => [...x.slice(1, 5).map(Number), x[5]])
try {
  await game.addInitScript(() => {
    window.inputs = []
    const post = Worker.prototype.postMessage
    Worker.prototype.postMessage = function (v, ...r) {
      if (v?.balls && v?.shot) window.inputs.push(v.shot)
      return post.call(this, v, ...r)
    }
  })
  await game.goto(base)
  const entry=game.getByRole('button',{name:/Enter ROOKIE/i})
  if(await entry.count())await entry.click()
  await button(game, 'Phone cue').click()
  const qr = game.locator('.pair-code')
  await qr.waitFor()
  await qr.screenshot({ path: path.join(temp, 'pair.png') })
  const invitation = execFileSync(
    'swift',
    ['tests/phone/read-qr.swift', path.join(temp, 'pair.png')],
    { encoding: 'utf8' },
  ).trim()
  assert.equal(
    invitation,
    await game
      .getByRole('link', { name: 'Open phone controller link' })
      .getAttribute('href'),
  )
  report.decodedWithAppleVision = true
  const prev = new URL(invitation),
    cfg = await (await fetch(prev.origin + '/connection.json')).json(),
    root = new X509Certificate(
      Buffer.from(
        await (await fetch(prev.origin + '/camera.cer')).arrayBuffer(),
      ),
    )
  assert.equal(root.fingerprint256, cfg.fingerprint)
  const leaf = await new Promise((resolve, reject) =>
    https
      .get(cfg.secureOrigin + '/', { ca: root.toString() }, (res) => {
        const x = new X509Certificate(res.socket.getPeerCertificate().raw)
        res.resume()
        resolve(x)
      })
      .on('error', reject),
  )
  assert.equal(
    createHash('sha256').update(leaf.raw).digest('base64url'),
    prev.hash.split('~')[2],
  )
  const pin = createHash('sha256')
    .update(leaf.publicKey.export({ format: 'der', type: 'spki' }))
    .digest('base64')
  handset = await chromium.launch({
    channel: 'chrome',
    args: [
      '--ignore-certificate-errors-spki-list=' + pin,
      '--use-fake-device-for-media-stream',
      '--autoplay-policy=no-user-gesture-required',
    ],
  })
  const ctx = await handset.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 1,
  })
  const phone = await ctx.newPage()
  phone.setDefaultTimeout(14000)
  phone.on('pageerror', (e) => errors.push(e.message))
  const origins = new Set()
  phone.on('request', (req) => origins.add(new URL(req.url()).origin))
  await ctx.addInitScript((rects) => {
    if (!navigator.mediaDevices) return
    const real = navigator.mediaDevices.getUserMedia.bind(
      navigator.mediaDevices,
    )
    window.source = { synthetic: false, x: 0.5, size: 110, visible: true }
    window.generatedTracks = []
    window.cameraWork = []
    let began
    const pixels = CanvasRenderingContext2D.prototype.getImageData,
      later = window.setTimeout
    CanvasRenderingContext2D.prototype.getImageData = function (...args) {
      began = performance.now()
      return pixels.apply(this, args)
    }
    window.setTimeout = function (fn, ms, ...args) {
      if (began !== undefined && (ms === 50 || ms === 135)) {
        window.cameraWork.push(performance.now() - began)
        began = undefined
      }
      return later(fn, ms, ...args)
    }
    window.actualDeviceCalls = 0
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      if (!window.source.synthetic) {
        window.actualDeviceCalls++
        return real(constraints)
      }
      const f = document.createElement('canvas')
      f.width = 640
      f.height = 480
      const c = f.getContext('2d')
      function draw() {
        let s = window.source
        c.fillStyle = '#657567'
        c.fillRect(0, 0, 640, 480)
        if (!s.visible) return
        const left = s.x * 640 - s.size / 2,
          top = 240 - s.size / 2
        for (let [x, y, w, h, color] of rects) {
          c.fillStyle = color
          c.fillRect(
            left + (x * s.size) / 10,
            top + (y * s.size) / 10,
            (w * s.size) / 10 + 0.01,
            (h * s.size) / 10 + 0.01,
          )
        }
      }
      draw()
      const stream = f.captureStream(24),
        timer = setInterval(() => {
          if (stream.getTracks()[0].readyState === 'ended') clearInterval(timer)
          else draw()
        }, 35)
      window.generatedTracks.push(...stream.getTracks())
      return stream
    }
  }, rects)
  await phone.goto(invitation)
  await phone.waitForFunction(
    () => document.querySelector('#link').textContent === 'Connected',
  )
  async function action(id){
    const choice=phone.locator('[data-cue='+id+']')
    await choice.waitFor({state:'attached'})
    if(!await choice.isVisible()&&await phone.locator('#actions-toggle').isVisible())await phone.locator('#actions-toggle').click()
    await choice.click()
  }
  await phone.locator('[data-cue=return-table]').click()
  await phone.locator('[data-cue=training]').click()
  await phone.locator('[data-cue=train-pool]').click()
  await phone.locator('[data-cue=drill-opening]').click()
  report.enteredFromPhone = true
  await phone.waitForFunction(() => !document.querySelector('#shoot').disabled)
  await screenshot(phone, 'touch-controller')
  report.portraitOverflow = await phone.evaluate(
    () => document.documentElement.scrollWidth > innerWidth,
  )
  assert.equal(report.portraitOverflow, false)
  const aim = phone.locator('#aim'),
    box = await aim.boundingBox(),
    sx = box.x + box.width * 0.5,
    sy = box.y + box.height * 0.45
  const drag = async (x, delta) => {
    await phone.mouse.move(x, sy)
    await phone.mouse.down()
    await phone.mouse.move(x + delta, sy, { steps: 4 })
    await phone.mouse.up()
    await phone.waitForTimeout(100)
  }
  const bearing = async () => Number(await aim.getAttribute('aria-valuenow'))
  const initialBearing = await bearing()
  assert.ok(Math.abs(initialBearing - guidedAim('pool') * 180 / Math.PI) < .006)
  // Two real CDP touch swipes move the separate wheel without changing coarse sensitivity.
  const wheel = phone.locator('#wheel'), track = await wheel.boundingBox()
  const touch = await ctx.newCDPSession(phone)
  const slide = async delta => {
    const x = track.x + track.width / 2, y = track.y + track.height / 2
    for (const [type, touchPoints] of [
      ['touchStart',[{x,y}]],['touchMove',[{x:x+delta,y}]],['touchEnd',[]]
    ]) await touch.send('Input.dispatchTouchEvent',{type,touchPoints})
  }
  await slide(48)
  const adjusted = await bearing()
  assert.ok(Math.abs(adjusted - initialBearing + 48 / track.width * .085 * 180 / Math.PI) < .04)
  await slide(-48)
  await button(phone,'Nudge aim left').tap()
  const nudged = await bearing()
  assert.ok(Math.abs(nudged - initialBearing - fineAimStep * 180 / Math.PI) < .011)
  await game.locator('canvas').focus()
  await game.keyboard.press('Shift+ArrowRight')
  await phone.waitForFunction(deg => Math.abs(Number(document.querySelector('#bearing').textContent.slice(0,-1)) - deg) < .011,initialBearing)
  report.precisionWheel = {initialBearingDegrees:initialBearing, swipePixels:48, swipeDegrees:adjusted-initialBearing,
    nudgeDegrees:nudged-initialBearing, keyboardAtTableEchoed:true}
  await button(phone, 'Fine aim').click()
  await drag(sx, 40)
  const fineDegrees = await bearing() - initialBearing
  assert.ok(fineDegrees < 0)
  await drag(sx + 40, -40)
  await button(phone, 'Fine aim').click()
  await drag(sx, 40)
  assert.ok(
    Math.abs(await bearing() - initialBearing) >
      Math.abs(fineDegrees) * 3,
  )
  await drag(sx + 40, -40)
  report.touchAimAndFine = true
  await phone.locator('#spin-open').tap()
  await phone.locator('#spin').tap({ position: { x: 48, y: 18 } })
  await phone.waitForFunction(
    () => parseFloat(document.querySelector('#spin i').style.top) < 45,
  )
  await button(phone, 'Centre').click()
  await phone.waitForFunction(
    () => document.querySelector('#spin i').style.top === '50%',
  )
  await phone.locator('#spin-done').tap()
  report.spinAndCentre = true
  await phone.locator('#power').focus()
  await phone.keyboard.press('ArrowRight')
  await game.waitForFunction(
    () => document.querySelector('[aria-label="Shot power"]').value === '43',
  )
  await phone.keyboard.press('ArrowLeft')
  await game.waitForFunction(
    () => document.querySelector('[aria-label="Shot power"]').value === '42',
  )
  await phone.locator('#shoot').click()
  await game.waitForFunction(
    () => document.querySelector('.pot-count')?.textContent === '01',
  )
  const preciseShot = await game.evaluate(() => window.inputs[0])
  assert.ok(Math.abs(preciseShot.aimRadians - guidedAim('pool')) < .0001)
  report.touchPotted = true
  if(!await phone.locator('[data-cue=retry]').isVisible())await phone.locator('#actions-toggle').click()
  await phone.locator('[data-cue=retry]').click()
  await phone.waitForFunction(() => !document.querySelector('#shoot').disabled)
  const baseline = await game.evaluate(() => window.inputs[0])
  console.log('QR, touch pot and remote retry passed')
  await button(phone, 'Camera').click()
  const cameraLink = phone.getByRole('link', { name: 'Open camera connection' })
  await cameraLink.waitFor()
  await ctx.grantPermissions(['camera'], { origin: cfg.secureOrigin })
  await cameraLink.click()
  await phone.waitForFunction(
    () =>
      document.querySelector('#link').textContent === 'Connected' &&
      isSecureContext,
  )
  await button(phone, 'Camera').click()
  await phone.waitForFunction(
    () =>
      !document.querySelector('video').hidden &&
      document.querySelector('video').readyState >= 2,
  )
  assert.equal(await phone.evaluate(() => actualDeviceCalls), 1)
  report.browserCameraOpened = true
  await button(phone, 'Touch').click()
  await phone.evaluate(() => {
    source.synthetic = true
  })
  await button(phone, 'Camera').click()
  await phone.waitForFunction(
    () => document.querySelector('#aim-hint').textContent === 'Camera locked',
  )
  await game
    .getByRole('button', { name: 'Resize camera tracking marker' })
    .waitFor()
  report.realPixelDetectorLocked = true
  await button(phone, 'Larger target').click()
  await game.locator('.cue-beacon.enlarged').waitFor()
  await button(phone, 'Smaller target').click()
  await game.locator('.cue-beacon:not(.enlarged)').waitFor()
  report.remoteTargetResize = true
  await screenshot(game, 'optical-target')
  await screenshot(phone, 'camera-controller')
  const pointer = await phone.locator('#stroke').boundingBox()
  await phone.mouse.move(
    pointer.x + pointer.width * 0.5,
    pointer.y + pointer.height * 0.5,
  )
  const shape = async (v) => {
    await phone.evaluate((v) => Object.assign(source, v), v)
    await phone.waitForTimeout(360)
  }
  const count = () => game.evaluate(() => window.inputs.length)
  await phone.mouse.down()
  await shape({ size: 84 })
  await phone.waitForFunction(
    () => Number(document.querySelector('#power').value) > 55,
  )
  await shape({ visible: false })
  await phone.waitForFunction(() => document.querySelector('#stroke').disabled)
  await shape({ size: 120, visible: true })
  await phone.mouse.up()
  assert.equal(await count(), 1)
  report.lossCancelledWhileDrawn = true
  await shape({ x: 0.56 })
  await phone.getByRole('button', { name: 'Re-centre camera' }).click()
  await shape({ size: 110 })
  await phone.mouse.move(
    pointer.x + pointer.width * 0.5,
    pointer.y + pointer.height * 0.5,
  )
  await phone.mouse.down()
  await shape({ size: 84 })
  await shape({ size: 114 })
  await phone.mouse.up()
  await game.waitForFunction(() => window.inputs.length === 2)
  const shot = await game.evaluate(() => window.inputs[1])
  assert.ok(Math.abs(shot.aimRadians - baseline.aimRadians) > 0.045)
  assert.ok(shot.cueSpeedMps > baseline.cueSpeedMps)
  await shape({ size: 84 })
  await shape({ size: 114 })
  assert.equal(await count(), 2)
  report.motionStroke = {
    angleChangeRadians: shot.aimRadians - baseline.aimRadians,
    initialCueSpeedMps: baseline.cueSpeedMps,
    gestureCueSpeedMps: shot.cueSpeedMps,
    oneShot: true,
  }
  console.log(
    'Camera changed aim, cancelled on loss and committed exactly once',
  )
  report.cameraProcessing = await phone.evaluate(() => {
    const s = [...cameraWork].sort((a, b) => a - b)
    return {
      samples: s.length,
      medianMs: s[Math.floor(s.length * 0.5)],
      p95Ms: s[Math.floor(s.length * 0.95)],
      scope:
        'Desktop Chromium, controlled 600 × 450 camera input; pixel read, detection, gesture, and overlay updates.',
    }
  })
  assert.ok(report.cameraProcessing.samples > 15)
  await button(phone, 'Touch').click()
  assert.equal(
    await phone.evaluate(() =>
      generatedTracks.every((t) => t.readyState === 'ended'),
    ),
    true,
  )
  await phone.setViewportSize({ width: 844, height: 390 })
  report.landscapeOverflow = await phone.evaluate(
    () => document.documentElement.scrollWidth > innerWidth,
  )
  assert.equal(report.landscapeOverflow, false)
  await button(game, 'Pause menu').click()
  await phone.waitForFunction(() => document.querySelector('#shoot').disabled)
  await button(game, 'Multiplayer').click();await button(game, 'Pass and play').click()
  await game.getByLabel('Tournament pool calls').check()
  await game
    .locator('.discipline-select')
    .filter({ has: game.getByRole('heading', { name: 'American 8-ball' }) })
    .getByRole('button', { name: /Two players/ })
    .click()
  await action('take-turn')
  await phone.waitForFunction(() => !document.querySelector('#shoot').disabled)
  await phone.locator('#shoot').click()
  const handover=phone.locator('[data-cue=take-turn]')
  await phone.waitForFunction(()=>document.querySelector('[data-cue=call],[data-cue=take-turn]'))
  if(await handover.isVisible())await handover.click()
  await phone.locator('[data-cue=call]:visible').waitFor()
  await action('call')
  await game.getByRole('dialog', { name: 'Call a ball' }).waitFor()
  await phone.locator('[data-cue=next]').click()
  await phone.locator('[data-cue=confirm]').click()
  await game.getByRole('dialog', { name: 'Call a pocket' }).waitFor()
  await phone.locator('[data-cue=confirm]').click()
  await phone.waitForFunction(() => !document.querySelector('#shoot').disabled)
  report.remotePoolCall = true
  await button(game, 'Pause menu').click()
  await button(game, 'Multiplayer').click();await button(game, 'Pass and play').click()
  await game
    .locator('.discipline-select')
    .filter({
      has: game.getByRole('heading', { name: 'Snooker', exact: true }),
    })
    .getByRole('button', { name: /Two players/ })
    .click()
  await action('take-turn');await action('place')
  await phone.locator('[data-cue=place-right]').click()
  await phone.locator('[data-cue=place-confirm]').click()
  await phone.waitForFunction(() => !document.querySelector('#shoot').disabled)
  report.remotePlacement = true
  await ctx.clearPermissions()
  const cdp = await ctx.newCDPSession(phone)
  await cdp.send('Browser.setPermission', {
    permission: { name: 'camera' },
    setting: 'denied',
    origin: cfg.secureOrigin,
    browserContextId: (await cdp.send('Target.getTargetInfo')).targetInfo
      .browserContextId,
  })
  await phone.evaluate(() => (source.synthetic = false))
  await button(phone, 'Camera').click()
  await phone.waitForFunction(() =>
    document.querySelector('#hint').textContent.includes('denied'),
  )
  assert.equal(await phone.locator('#shoot').isEnabled(), true)
  report.permissionDeniedTouchRetained = true
  await button(game,'Pause menu').click()
  await phone.locator('[data-cue=cup-tour]').click()
  await phone.locator('[data-cue=cup-vardar]').click()
  await phone.locator('[data-cue=enter-solo-cup]').click()
  for(let station=0;station<3;station++){
    await phone.waitForFunction(()=>!document.querySelector('#shoot').disabled)
    await phone.locator('#shoot').click()
    const result=game.locator('dialog.cup-result[open]')
    await result.waitFor()
    const advance=result.locator('[data-cue-command=cup-advance]')
    const decision=(await advance.textContent()).trim()
    assert.equal(decision,station===2?'View trophy cabinet':'Next station',await result.innerText())
    await phone.getByRole('button',{name:decision,exact:true}).click()
    await game.locator('dialog.cup-result[open]').waitFor({state:'detached'})
  }
  await game.getByText('1 of 3 cups collected').waitFor()
  report.phoneCupStrokes=3
  await phone.locator('#options').click()
  await button(phone, 'Disconnect').click()
  await game.waitForFunction(() => !document.querySelector('.cue-beacon'))
  await assert.rejects(fetch(prev.origin + '/connection.json'))
  assert.deepEqual(errors, [])
  assert.deepEqual([...origins].sort(), [prev.origin, cfg.secureOrigin].sort())
  report.externalRequests = 0
  report.release = await game
    .locator('meta[name=rookie-build]')
    .getAttribute('content')
  report.browser = browser.version()
  report.errors = errors
  await writeFile(
    path.join(out, 'phone-play.json'),
    JSON.stringify(report, null, 2) + '\n',
  )
  console.log('Private LAN phone controls completed', report.release)
} finally {
  await handset?.close()
  await browser.close()
  await rm(temp, { recursive: true, force: true })
}
