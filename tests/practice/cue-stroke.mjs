import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { TABLES, createLayout, guidedAim } from '../../packages/domain/index.ts'
import { cueStroke } from '../../packages/practice/cue-stroke.ts'
import { loadBilliards } from '../../packages/physics/solve.ts'
import { sampleShot } from '../../packages/physics/sample.ts'
import { backswing,deliveryGap,deliveryMs } from '../../packages/practice/measured-stroke.ts'
import {powerToSpeed} from '../../packages/domain/index.ts'
const sim = await loadBilliards(
  Uint8Array.from(
    await readFile(new URL('../../packages/physics/rookie-billiards.wasm', import.meta.url)),
  ).buffer,
)
test('Both input paths accelerate from rest and reach the commanded tip speed at first motion',()=>{
  for(const power of [1,12,42,74,100]){
    const speed=powerToSpeed(power),draw=backswing(power),ms=deliveryMs(draw,speed),dt=.0001
    assert.equal(deliveryGap(draw,speed,-10),draw)
    assert.equal(deliveryGap(draw,speed,ms+10),0)
    assert.ok((draw-deliveryGap(draw,speed,dt))/(dt/1000)<.001)
    assert.ok(Math.abs(deliveryGap(draw,speed,ms-dt)/(dt/1000)-speed)<.001)
    let last=draw
    for(let t=0;t<=ms;t+=.5){const gap=deliveryGap(draw,speed,t);assert.ok(gap>=0&&gap<=last);last=gap}
  }
})
for (const sport of ['pool', 'snooker'])
  test(
    sport +
      ' cue follows the committed line, yields to the white, then withdraws on the trace clock',
    async () => {
      for (const [speed, side, top] of [
        [0.24, 0, 0],
        [2.1, 0, -0.78],
        [4.8, 0.55, 0.55],
      ]) {
        const balls = createLayout(sport, 'guided'),
          shot = { aimRadians: guidedAim(sport), cueSpeedMps: speed, tipSide: side, tipTop: top }
        const trace = await sim({ sport, balls, shot }),
          hash = trace.resultHash,
          anchor = trace.initial.find((b) => b.id === 0)
        const dx = -Math.sin(shot.aimRadians),
          dy = Math.cos(shot.aimRadians),
          r = TABLES[sport].radius
        for (const reduced of [false, true]) {
          const stroke = cueStroke(trace, reduced),
            zero = stroke.pose(0, balls)
          assert.equal(zero.pullback, 0)
          assert.equal(zero.guide, false)
          let maxForward = 0,
            withdrew = false,
            seenTranslucent = false
          for (let t = 0.004; t < stroke.end; t += 0.004) {
            const pose = sampleShot(trace, t),
              white = pose.find((b) => b.id === 0),
              cue = stroke.pose(t, pose)
            assert.deepEqual(cue.anchor, { x: anchor.x, y: anchor.y })
            assert.equal(cue.angle, shot.aimRadians)
            const forward = -cue.pullback,
              physical = (white.x - anchor.x) * dx + (white.y - anchor.y) * dy
            if (forward > 0) assert(forward <= 0.73 * physical + 1e-10)
            if (t < stroke.retract) maxForward = Math.max(maxForward, forward)
            if (cue.pullback > 0.01) withdrew = true
            if (cue.opacity > 0 && cue.opacity < 1) seenTranslucent = true
            const depth = Math.sqrt(r * r - r * r * side * side - r * r * top * top)
            const tipX = anchor.x + dx * (forward - depth) + dy * side * r,
              tipY = anchor.y + dy * (forward - depth) - dx * side * r
            const z = Math.max(0.0035, r + top * r + 0.072 * cue.pullback + cue.lift)
            assert(z >= 0.0035)
            assert(Math.hypot(tipX - white.x, tipY - white.y, z - r) >= r - 0.0002)
          }
          assert(maxForward > 0.001 && withdrew && seenTranslucent)
          assert.equal(stroke.pose(stroke.end + 0.01, balls).visible, false)
        }
        assert.equal(trace.resultHash, hash)
        assert.deepEqual(trace.shot, shot)
      }
    },
  )
