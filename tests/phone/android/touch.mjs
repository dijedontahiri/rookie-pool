import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { chromium } from 'playwright-core'
import { preview } from 'vite'
import { fileAssets, phoneBridge } from '../../../apps/server/phone/bridge.mjs'
import { cameraIdentity } from '../../../apps/server/phone/identity.mjs'

const run = promisify(execFile)
const sdk = process.env.ANDROID_SDK_ROOT
const serial = process.env.ROOKIE_ANDROID_SERIAL
const scratch = process.env.ROOKIE_ANDROID_SCRATCH
const evidence = process.env.ROOKIE_ANDROID_EVIDENCE
assert(sdk && scratch && evidence && /^emulator-\d+$/.test(serial),
  'Supply the SDK, disposable emulator serial, scratch and evidence paths')
const activityPackage = 'org.rookie.qa.controller'
const staticRoot = resolve(process.env.ROOKIE_STATIC_ROOT ?? 'apps/web/dist')

async function adb(args, encoding = 'utf8') {
  const result = await run(join(sdk, 'platform-tools/adb'), ['-s', serial, ...args], {
    encoding, maxBuffer: 6 * 1024 * 1024, timeout: 18000,
  })
  return result.stdout
}
const shell = (...args) => adb(['shell', ...args.map(String)])
const screen = async name => writeFile(join(evidence, name + '.png'), await adb(['exec-out', 'screencap', '-p'], 'buffer'))

async function until(check, failure, limitMs = 16000) {
  const start = performance.now()
  do {
    const value = await check()
    if (value) return value
    await delay(90)
  } while (performance.now() - start < limitMs)
  throw Error(failure)
}

async function accessibilityTree() {
  const file = '/data/local/tmp/rookie-webview.xml'
  await shell('uiautomator', 'dump', '--compressed', file)
  return adb(['exec-out', 'cat', file])
}

// Browser inspection observes WebView state. All controller input goes through Android's OS.
async function inspectWebView(url) {
  const socket = new WebSocket(url)
  const pending = new Map()
  let sequence = 0
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject })
  socket.addEventListener('message', event => {
    const message = JSON.parse(String(event.data))
    if (pending.has(message.id)) {
      pending.get(message.id)(message)
      pending.delete(message.id)
    }
  })
  return {
    async read(fn, arg) {
      const id = ++sequence
      const reply = new Promise(resolve => pending.set(id, resolve))
      socket.send(JSON.stringify({
        id, method: 'Runtime.evaluate',
        params: { expression: '(' + fn.toString() + ')(' + JSON.stringify(arg) + ')', returnByValue: true, awaitPromise: true },
      }))
      const message = await reply
      assert(!message.error && !message.result.exceptionDetails, 'WebView inspection failed')
      return message.result.result.value
    },
    close() { socket.close() },
  }
}

async function runRoute(route, desktop) {
  const loopback = route === 'loopback'
  assert(loopback || route === 'wifi')
  const packets = []
  const errors = []
  let page, relay, forward, reverse, phone, service
  try {
    service = await preview({
      configFile: false, logLevel: 'error', root: staticRoot, build: { outDir: staticRoot },
      preview: { host: '127.0.0.1', port: 0, strictPort: true },
    })
    const port = service.httpServer.address().port
    const desktopHost = '127.0.0.1:' + port
    const origin = 'http://' + desktopHost
    relay = phoneBridge({
      assets: fileAssets(staticRoot),
      allowedHost: req => req.headers.host === desktopHost && req.headers.origin === origin,
      identity: ip => cameraIdentity(ip, join(scratch, 'identity')),
      ...(loopback ? { address: () => '127.0.0.1' } : {}),
    })
    service.httpServer.on('upgrade', (request, socket, head) => {
      if (!relay.upgrade(request, socket, head)) socket.destroy()
    })
    page = await desktop.newPage({ viewport: { width: 1280, height: 800 } })
    page.on('pageerror', error => errors.push(error.message))
    page.on('websocket', socket => {
      if (new URL(socket.url()).pathname !== '/cue/host') return
      socket.on('framereceived', ({ payload }) => {
        const message = JSON.parse(String(payload))
        if (message.t === 'phone') packets.push({ up: message.up })
        if (message.t === 'input') packets.push({ kind: message.input.kind })
      })
    })
    const button = name => page.getByRole('button', { name, exact: true })
    const command = id => page.locator('[data-cue-command="' + id + '"]').filter({ visible: true }).first().click()
    const marks = name => page.evaluate(n => performance.getEntriesByName(n).length, name)
    const shootReady = () => page.waitForFunction(() => document.querySelector('button.strike:enabled'))

    await page.goto(origin)
    const enter = page.getByRole('button', { name: /Enter ROOKIE/i })
    if (await enter.count()) await enter.click()
    await button('Phone cue').first().click()
    const link = page.getByRole('link', { name: 'Open phone controller link' })
    await link.waitFor()
    const invitation = new URL(await link.getAttribute('href'))
    assert.equal(invitation.protocol, 'http:')
    assert(invitation.hash.length > 20)
    if (loopback) {
      assert.equal(invitation.hostname, '127.0.0.1')
      reverse = 'tcp:' + invitation.port
      await adb(['reverse', reverse, reverse])
    } else {
      assert(/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(invitation.hostname),
        'The game did not select a private LAN interface')
    }
    await button('Continue on this screen').click()
    await command('training')
    await command('train-pool')
    await command('drill-opening')
    await shootReady()
    await shell('am', 'force-stop', activityPackage)
    try {
      await shell('am', 'start', '-W', '-n', activityPackage + '/.ControllerBrowser', '-d', invitation.href)
    } catch {
      throw Error('Android could not open the game-issued controller invitation')
    }
    const pid = await until(async () => (await shell('pidof', activityPackage)).trim(), 'Android activity failed to open')
    const socketName = 'webview_devtools_remote_' + pid
    await until(async () => (await shell('cat', '/proc/net/unix')).includes(socketName), 'WebView debugging socket missing')
    forward = (await adb(['forward', 'tcp:0', 'localabstract:' + socketName])).trim()
    const target = await until(async () => {
      const list = await (await fetch('http://127.0.0.1:' + forward + '/json/list')).json()
      return list.find(target => target.type === 'page' && target.url.startsWith(invitation.origin + '/'))
    }, 'WebView did not navigate to the game-issued invitation')
    phone = await inspectWebView(target.webSocketDebuggerUrl)
    await until(() => phone.read(() => document.querySelector('#shoot')?.disabled === false),
      'The paired phone did not receive an actionable shot')
    const platform = await phone.read(() => ({
      secureContext: window.isSecureContext, title: document.title, userAgent: navigator.userAgent,
      brand: document.querySelector('header .brand')?.getAttribute('aria-label'),
      maxTouchPoints: navigator.maxTouchPoints, mediaDevices: !!navigator.mediaDevices?.getUserMedia,
      visualWidth: innerWidth, visualHeight: innerHeight, dpr: devicePixelRatio,
    }))
    assert.equal(platform.secureContext, loopback)
    assert.equal(platform.brand, 'ROOKIE27')
    assert(platform.maxTouchPoints > 0)
    await phone.read(() => {
      window.nativeInputLog = []
      for (const type of ['pointerdown', 'pointerup', 'pointercancel']) {
        document.addEventListener(type, event => {
          const id = event.target.closest('button,[role=slider]')?.id
          if (id) window.nativeInputLog.push({ type, id, pointerType: event.pointerType, trusted: event.isTrusted })
        }, true)
      }
    })
    const tree = await accessibilityTree()
    const webNode = tree.match(/<node\b[^>]*class="android\.webkit\.WebView"[^>]*>/)?.[0]
    assert(webNode, 'Native accessibility tree has no Android WebView')
    const bounds = webNode.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/).slice(1).map(Number)
    const scale = (bounds[2] - bounds[0]) / platform.visualWidth
    async function point(id) {
      const position = await phone.read(id => {
        const element = document.getElementById(id)
        const box = element.getBoundingClientRect()
        const x = box.x + box.width / 2
        const y = box.y + box.height / 2
        return { x, y, visible: box.width > 0 && box.height > 0 && element.contains(document.elementFromPoint(x, y)) }
      }, id)
      assert(position.visible, 'Control is off screen or covered: ' + id)
      return [Math.round(bounds[0] + position.x * scale), Math.round(bounds[1] + position.y * scale)]
    }
    const tap = async id => shell('input', 'tap', ...await point(id))
    const initialStrokes = await marks('rookie:stroke-input')
    const initialImpacts = await marks('rookie:impact')
    await screen(route + '-controller')
    let cameraAssistance
    if (!loopback) {
      await tap('camera')
      cameraAssistance = await until(() => phone.read(() => {
        const dialog = document.getElementById('setup')
        const message = document.getElementById('camera-check').innerText
        if (dialog.open && message.startsWith('Touch is ready to play.')) return message
      }), 'The untrusted HTTP camera route did not present its touch fallback')
      // SurfaceFlinger can still have the preceding frame when the DOM first reports open.
      await until(async () => (await accessibilityTree()).includes('Play with touch'),
        'Android accessibility did not expose the visible assistance dialog')
      await screen('wifi-camera-assistance')
      await tap('close-setup')
      await until(() => phone.read(() => !document.getElementById('setup').open),
        'Unable to resume touch from camera assistance')
    }
    await tap('fine')
    await until(() => phone.read(() => document.getElementById('fine').getAttribute('aria-pressed') === 'true'),
      'Fine aim did not follow the native tap')
    await tap('nudge-left')
    // Opposite adjustments within a single handset flush intentionally cancel.
    await until(() => packets.some(packet => packet.kind === 'aim'), 'Desktop did not receive the first aim adjustment')
    await tap('nudge-right')
    await until(() => packets.filter(packet => packet.kind === 'aim').length >= 2, 'Desktop did not receive both aim inputs')
    await tap('spin-open')
    await until(() => phone.read(() => document.getElementById('spin-sheet').open), 'Spin sheet did not open')
    await tap('centre')
    await tap('spin-done')
    const [x, y] = await point('shoot')
    await shell('input', 'swipe', x, y, bounds[0] + 12, y, 270)
    await delay(450)
    assert.equal(await marks('rookie:stroke-input'), initialStrokes, 'Releasing outside the control fired a shot')
    assert(!packets.some(packet => packet.kind === 'shoot'))
    await tap('shoot')
    await until(async () => await marks('rookie:impact') > initialImpacts, 'Desktop received no impact after Shoot')
    await shootReady()
    assert.equal(await marks('rookie:stroke-input') - initialStrokes, 1)
    assert.equal(await marks('rookie:impact') - initialImpacts, 1)
    assert.equal(packets.filter(packet => packet.kind === 'shoot').length, 1)
    assert(packets.some(packet => packet.up))
    const input = await phone.read(() => window.nativeInputLog)
    assert(input.every(event => event.trusted && event.pointerType === 'touch'))
    assert(input.some(event => event.id === 'shoot' && event.type === 'pointerup'))
    const counters = await page.locator('body').innerText()
    assert(/Shots\s*0?1\b/i.test(counters), 'Desktop practice shot counter did not reach one')
    assert(/Pots\s*0?1\b/i.test(counters), 'The normal opening shot did not pot its ball')
    assert.deepEqual(errors, [])
    await page.screenshot({ path: join(evidence, route + '-shot.jpg'), quality: 85 })
    console.log(route, 'paired, secure context', platform.secureContext, 'and one potted stroke')
    return {
      platform, androidWebViewBounds: bounds, scheme: invitation.protocol, usedAdbReverse: loopback,
      inputKinds: packets.flatMap(packet => packet.kind ? [packet.kind] : []), cameraAssistance,
      trustedNativeTouchEvents: input.length, abortAcceptedStrokes: 0, acceptedStrokes: 1, impacts: 1, pots: 1, desktopErrors: errors,
    }
  } finally {
    phone?.close()
    await shell('am', 'force-stop', activityPackage).catch(() => {})
    if (forward) await adb(['forward', '--remove', 'tcp:' + forward]).catch(() => {})
    if (reverse) await adb(['reverse', '--remove', reverse]).catch(() => {})
    await page?.close()
    relay?.close()
    await service?.close()
  }
}

await mkdir(evidence, { recursive: true })
await mkdir(scratch, { recursive: true })
assert.equal((await shell('getprop', 'ro.kernel.qemu')).trim(), '1')
const desktop = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-webgpu'] })
const report = {
  desktopChrome: desktop.version(), build: JSON.parse(await readFile(join(staticRoot, 'offline.json'), 'utf8')).id,
  android: (await shell('getprop', 'ro.build.fingerprint')).trim(),
  systemWebView: (await shell('dumpsys', 'webviewupdate')).match(/Current WebView package[^\n]+/)?.[0].trim(),
}
try {
  for (const route of process.env.ROOKIE_ANDROID_ROUTES?.split(',') ?? ['loopback', 'wifi']) {
    report[route] = await runRoute(route, desktop)
  }
} finally {
  await desktop.close()
  await writeFile(join(evidence, 'result.json'), JSON.stringify(report, null, 2) + '\n')
}
