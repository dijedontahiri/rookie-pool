import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import {
  MARKER_ID,
  measureMarker,
  OpticalCue,
} from '../../packages/phone/tracking.ts'
import { screenTagReader } from '../../packages/phone/detector.ts'
const { AR } = createRequire(import.meta.url)('js-aruco2')
const grid = new AR.Dictionary('ARUCO_MIP_36h12').generateSVG(MARKER_ID)
const tag = (w, h, cx, cy, size, angle = 0) => {
  const data = new Uint8ClampedArray(w * h * 4),
    paint = Array.from({ length: 10 }, () => Array(10).fill(235))
  for (const rect of grid.matchAll(
    /x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)" fill="(white|black)"/g,
  )) {
    for (let y = +rect[2]; y < +rect[2] + +rect[4]; y++)
      for (let x = +rect[1]; x < +rect[1] + +rect[3]; x++)
        paint[y][x] = rect[5] === 'white' ? 232 : 19
  }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const dx = x - cx,
        dy = y - cy,
        u = Math.floor(
          5 + ((dx * Math.cos(angle) + dy * Math.sin(angle)) * 10) / size,
        ),
        v = Math.floor(
          5 + ((-dx * Math.sin(angle) + dy * Math.cos(angle)) * 10) / size,
        )
      const i = 4 * (y * w + x),
        value = paint[v]?.[u] ?? 84
      data[i] = data[i + 1] = data[i + 2] = value
      data[i + 3] = 255
    }
  return { width: w, height: h, data }
}
test('the shipped screen artwork is the same fiducial the handset reads from pixels', () => {
  assert.equal(
    readFileSync('apps/web/public/handset/sight.svg', 'utf8')
      .replace(' shape-rendering="crispEdges"', '')
      .trim(),
    grid,
  )
  const read = screenTagReader()
  for (const [px, py, width, rot] of [
    [160, 90, 32, 0],
    [200, 120, 75, 0.31],
    [95, 75, 52, -0.24],
  ]) {
    const sight = read(tag(320, 240, px, py, width, rot))
    assert.ok(sight && Math.abs(sight.x - px / 320) < 0.01)
  }
  assert.equal(
    measureMarker(
      [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 1, y: 1 },
        { x: 0, y: 1 },
      ],
      320,
      240,
    ),
    null,
  )
})
function harness() {
  const cue = new OpticalCue()
  let time = 0
  const sample = (size = 0.1, x = 0.5, dt = 50) =>
    cue.sample(size ? { size, x } : null, (time += dt), 2)
  for (let i = 0; i < 5; i++) sample()
  return { cue, sample }
}
test('centering and reacquisition do not jump the cue and small horizontal noise stays still', () => {
  const { cue, sample } = harness()
  assert.ok(cue.locked)
  for (let i = 0; i < 15; i++)
    assert.deepEqual(sample(0.1, 0.5 + (i % 2 ? 0.0003 : -0.0003)), {})
  assert.ok(sample(0.1, 0.57).delta > 0)
  cue.centre()
  sample(0)
  for (let i = 0; i < 3; i++) assert.deepEqual(sample(0.1, 0.28), {})
  assert.ok(cue.locked)
})
test('holding, pulling away and advancing issues one deliberate stroke with increasing power', () => {
  const { cue, sample } = harness()
  assert.ok(cue.arm())
  const moves = [
    0.1, 0.095, 0.089, 0.084, 0.079, 0.074, 0.074, 0.074, 0.085, 0.096, 0.102,
    0.106, 0.106, 0.106, 0.106,
  ].map((s) => sample(s))
  assert.equal(moves.filter((m) => m.fire).length, 1)
  assert.ok(Math.max(...moves.map((m) => m.power ?? 0)) >= 77)
  assert.ok(!cue.armed)
  assert.ok(!moves.some((m) => m.delta))
})
test('tag loss, a delayed frame and releasing the hold all cancel a drawn stroke', () => {
  for (const reason of ['loss', 'gap', 'release']) {
    const { cue, sample } = harness()
    cue.arm()
    for (let i = 0; i < 6; i++) sample(0.074)
    if (reason === 'loss') sample(0)
    else if (reason === 'gap') sample(0.074, 0.5, 280)
    else cue.cancel()
    assert.ok(!cue.armed)
    for (let i = 0; i < 8; i++) assert.ok(!sample(0.105).fire)
  }
})

test('holding re-centre permits a full turn in short sweeps without changing the cue while repositioning', () => {
  const { cue, sample } = harness()
  let angle = 0
  for (let pass = 0; pass < 34; pass++) {
    for (let i = 0; i < 8; i++) angle += sample(0.1, 0.6).delta ?? 0
    cue.regrip(true)
    assert.equal(cue.arm(), false)
    for (let i = 0; i < 8; i++) assert.deepEqual(sample(0.1, 0.5), {})
    cue.regrip(false)
  }
  assert.ok(angle > 2 * Math.PI)
})
