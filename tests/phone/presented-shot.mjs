import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { writeFile } from 'node:fs/promises'
const require = createRequire(import.meta.url)
const { PNG } = require(join(dirname(require.resolve('playwright-core/package.json')), 'lib/utilsBundle.js'))
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const isWhite = (a, i) =>
  a[i] > 163 &&
  a[i + 1] > 155 &&
  a[i + 2] > 138 &&
  Math.max(a[i], a[i + 1], a[i + 2]) - Math.min(a[i], a[i + 1], a[i + 2]) < 63
// Find the white in the centre-lower region of the player's actual stance picture.
function whiteMask(frame) {
  const { width: w, height: h, data } = frame,
    seen = new Uint8Array(w * h),
    shapes = []
  for (let y = Math.floor(0.42 * h); y < 0.89 * h; y++)
    for (let x = Math.floor(0.35 * w); x < 0.65 * w; x++) {
      const p = y * w + x
      if (seen[p] || !isWhite(data, 4 * p)) continue
      const list = [p]
      seen[p] = 1
      let x0 = x,
        x1 = x,
        y0 = y,
        y1 = y
      for (let j = 0; j < list.length; j++) {
        const current = list[j],
          xx = current % w,
          yy = Math.floor(current / w)
        x0 = Math.min(x0, xx)
        x1 = Math.max(x1, xx)
        y0 = Math.min(y0, yy)
        y1 = Math.max(y1, yy)
        for (const next of [current - 1, current + 1, current - w, current + w]) {
          if (next < 0 || next >= seen.length || seen[next] || !isWhite(data, 4 * next)) continue
          seen[next] = 1
          list.push(next)
        }
      }
      const width = x1 - x0 + 1,
        height = y1 - y0 + 1
      if (
        width >= 5 &&
        height >= 4 &&
        width < 0.13 * w &&
        height < 0.16 * h &&
        width / height > 0.68 &&
        width / height < 1.8 &&
        list.length > 0.44 * width * height
      )
        shapes.push({ x0, x1, y0, y1, list })
    }
  shapes.sort((a, b) => b.list.length - a.list.length)
  return shapes[0]
}
function different(a, b, i) {
  return Math.max(...[0, 1, 2].map((c) => Math.abs(a[4 * i + c] - b[4 * i + c]))) >= 20
}
function classify(reference, mask, frame) {
  const { width: w, height: h, data } = reference,
    newData = frame.data
  const centre = (mask.x0 + mask.x1) / 2,
    half = Math.max(3, (mask.x1 - mask.x0) * 0.43)
  let changedShaft = 0,
    changedWhite = 0
  for (let y = mask.y1 + 2; y < Math.min(h * 0.9, mask.y1 + h * 0.15); y++)
    for (let x = Math.round(centre - half); x <= centre + half; x++) {
      const i = y * w + x
      if (different(data, newData, i)) changedShaft++
    }
  for (const i of mask.list) if (!isWhite(newData, 4 * i) && different(data, newData, i)) changedWhite++
  // Require a patch of changed shaft pixels and a displaced area of the original white silhouette.
  return { cue: changedShaft >= 8, ball: changedWhite >= Math.max(5, mask.list.length * 0.13) }
}
export async function presentedShot(page, phone, directory, name, trigger) {
  const cdp = await page.context().newCDPSession(page)
  const frames = []
  cdp.on('Page.screencastFrame', (e) => {
    void cdp.send('Page.screencastFrameAck', { sessionId: e.sessionId }).catch(() => {})
    if (e.metadata.timestamp && frames.length < 240)
      frames.push({ time: e.metadata.timestamp * 1000, data: Buffer.from(e.data, 'base64') })
  })
  try {
    await cdp.send('Page.startScreencast', { format: 'png', maxWidth: 512, maxHeight: 320, everyNthFrame: 1 })
    const limit = Date.now() + 5000
    while (!frames.length && Date.now() < limit) await delay(30)
    assert.ok(frames.length, 'No desktop compositor frame before the shot')
    await delay(120)
    await trigger()
    const { release, command } = await phone.evaluate(() => window.turnTouch)
    assert.ok(release > 0 && command >= release - 0.2)
    await delay(1350)
    const base = frames.filter((f) => f.time < release).at(-1)
    assert.ok(base, 'Desktop and phone time origins disagreed')
    const reference = PNG.sync.read(base.data),
      mask = whiteMask(reference)
    assert.ok(mask, 'Could not find the white in the addressed shot')
    let cue, ball
    for (const frame of frames.filter((f) => f.time >= release)) {
      const movement = classify(reference, mask, PNG.sync.read(frame.data))
      if (!cue && movement.cue) cue = frame
      if (!ball && movement.ball) ball = frame
      if (cue && ball) break
    }
    await writeFile(join(directory, name + '-address.png'), base.data)
    if (cue) await writeFile(join(directory, name + '-first-cue.png'), cue.data)
    if (ball) await writeFile(join(directory, name + '-first-white.png'), ball.data)
    assert.ok(cue && ball, 'The captured pixels never showed both shaft and white movement')
    const marks = await page.evaluate(() => window.turnHistory.filter((m) => m.t0 >= window.turnMeasuredFrom))
    const stamped = (t) => (t ? Math.round((t - release) * 10) / 10 : null)
    return {
      touchToWireMs: stamped(command),
      touchToDesktopCommandMs: stamped(marks.find((m) => m.type === 'phone-input')?.t0),
      touchToCuePixelsMs: stamped(cue.time),
      touchToWhitePixelsMs: stamped(ball.time),
      measuredFrames: frames.filter((f) => f.time >= release && f.time <= ball.time).length,
      whiteBounds: [mask.x0, mask.y0, mask.x1, mask.y1],
      whitePixels: mask.list.length,
      gameMotionMarkMs: stamped(
        marks.find((m) => m.type === 'rookie:first-motion' || m.type === 'rookie:network-first-motion')?.t0
      ),
      authoritativePlaybackMs: stamped(marks.find((m) => m.type === 'shot.ready')?.start),
    }
  } finally {
    await cdp.send('Page.stopScreencast').catch(() => {})
    await cdp.detach()
  }
}
