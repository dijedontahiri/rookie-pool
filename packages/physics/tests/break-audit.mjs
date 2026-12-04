import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import {
  createLayout,
  powerToSpeed,
  TABLES,
  POOL_RACK_CURRENT,
  POOL_RACK_LEGACY,
} from '../../domain/index.ts'
import { makeSideBreak } from '../../practice/drills.ts'
import { loadBilliards } from '../solve.ts'
import { sampleShot } from '../sample.ts'
import { PHYSICS_HASH } from '../pins.ts'
import { hertzBreak } from './hertz-reference.mjs'

const wasm = await readFile(new URL('../rookie-billiards.wasm', import.meta.url))
const solve = await loadBilliards(Uint8Array.from(wasm).buffer)
const table = TABLES.pool
const round = (n) => Number(n.toFixed(6))
const rack = createLayout('pool', 'rack')
const staged = makeSideBreak()

async function measure(balls, aimRadians, power) {
  const cueSpeedMps = powerToSpeed(power)
  const trace = await solve({
    sport: 'pool',
    balls,
    shot: { aimRadians, cueSpeedMps, tipTop: 0, tipSide: 0 },
  })
  const first = trace.events.find((e) => e.type === 'ball' && e.ball === 0)
  const final = trace.initial.slice(1).map((b) => {
    const end = trace.settled.find((a) => a.id === b.id)
    return Math.hypot(end.x - b.x, end.y - b.y)
  })
  const peak = trace.frames
    .filter((t) => t.id)
    .map((t) => {
      const start = trace.initial.find((b) => b.id === t.id)
      let maximum = 0
      for (let i = 0; i < t.data.length; i += 9)
        maximum = Math.max(maximum, Math.hypot(t.data[i + 1] - start.x, t.data[i + 2] - start.y))
      return maximum
    })
  const railIds = [
    ...new Set(
      trace.events
        .filter((e) => e.type === 'cushion' && e.ball && table.cushions[e.other].kind === 'rail')
        .map((e) => e.ball),
    ),
  ].sort((a, b) => a - b)
  const pots = trace.events.filter((e) => e.type === 'pocket').map((e) => e.ball)
  // Finite-difference sampled motion at a fixed early time before any rail contact.
  const posesA = sampleShot(trace, first.time + 0.003),
    posesB = sampleShot(trace, first.time + 0.004)
  const speeds = posesA.map((a, i) => Math.hypot(posesB[i].x - a.x, posesB[i].y - a.y) * 1000)
  const kineticProxy = speeds.filter((v, i) => i !== 0).reduce((sum, v) => sum + v * v, 0)
  return {
    hash: trace.resultHash,
    cuePosition: [balls[0].x, balls[0].y],
    aimRadians: round(aimRadians),
    power,
    cueSpeedMps: round(cueSpeedMps),
    cueBallLaunchMps: round(trace.events[0].speed),
    firstObject: first.other,
    finalOver2cm: final.filter((d) => d > 0.02).length,
    finalOver10cm: final.filter((d) => d > 0.1).length,
    peakOver2cm: peak.filter((d) => d > 0.02).length,
    peakOver10cm: peak.filter((d) => d > 0.1).length,
    objectRailIds: railIds,
    pots,
    finalDisplacementsMetres: final.map(round),
    earlyObjectSpeedsMps: speeds.slice(1).map(round),
    earlyCornerShareOfObjectTranslationalEnergy: round(
      (speeds[6] ** 2 + speeds[15] ** 2) / kineticProxy,
    ),
  }
}
const legacy = createLayout('pool', 'rack', POOL_RACK_LEGACY)
const baseline = await measure(legacy, 0, 82)
const maximum = await measure(rack, 0, 100)
const atSide = await measure(staged.layout.balls, staged.layout.angle, staged.power)
const touching = await measure(rack, 0, 82)
const legacySide = await measure(
  [{ ...legacy[0], x: staged.layout.balls[0].x }, ...legacy.slice(1)],
  staged.layout.angle,
  staged.power,
)
const alternateInputs = []
for (const [angleChange, power] of [
  [0.013, 86],
  [-0.01, 86],
  [0, 55],
  [0, 20],
]) {
  const result = await measure(staged.layout.balls, staged.layout.angle + angleChange, power)
  alternateInputs.push({ angleChange, power, first: result.firstObject, pots: result.pots })
}
assert(alternateInputs.some((r) => r.pots.length === 0))
assert(alternateInputs.some((r) => r.pots.includes(0)))
const swept = []
for (const xOffset of [-0.02, 0, 0.02])
  for (const power of [82, 86, 90])
    for (const errorRad of [-0.001, 0, 0.001]) {
      const balls = staged.layout.balls.map((b) => (!b.id ? { ...b, x: b.x + xOffset } : b))
      const dx = balls[0].x,
        dy = table.length / 4 - balls[0].y
      const aim =
        Math.atan2(dx, dy) - Math.asin((1.13 * 2 * table.radius) / Math.hypot(dx, dy)) + errorRad
      const run = await measure(balls, aim, power)
      swept.push({
        xOffset,
        power,
        errorRad,
        first: run.firstObject,
        over10cm: run.finalOver10cm,
        railBalls: run.objectRailIds.length,
        pots: run.pots,
      })
    }
assert.equal(baseline.finalOver10cm, 2)
assert(touching.finalOver10cm >= 10 && touching.objectRailIds.length >= 4)
assert.equal(atSide.firstObject, 2)
assert(atSide.finalOver10cm >= 10)
assert(atSide.objectRailIds.length >= 4)
assert(atSide.cuePosition[1] < -table.length / 4 && !atSide.pots.includes(0))
assert.deepEqual(rack.slice(1), staged.layout.balls.slice(1))
const reference = hertzBreak(1e-7)
const coarse = hertzBreak(2e-7)
const maxStepDifference = Math.max(
  ...reference.dimensionlessSpeeds.map((v, i) => Math.abs(v - coarse.dimensionlessSpeeds[i])),
)
assert(
  maxStepDifference < 0.001 &&
    reference.relativeEnergyError < 0.00001 &&
    reference.momentumError < 1e-8,
)
assert(
  Math.abs(reference.dimensionlessSpeeds[11] - 5.6) < 0.01 &&
    Math.abs(reference.dimensionlessSpeeds[5] - 0.12) < 0.01,
)
const report = {
  elasticHertzReference: {
    ...reference,
    maxStepDifference,
    ballOrder: 'Cue followed by each triangular row, left to right',
  },
  wasmSHA256: PHYSICS_HASH,
  objectIdsInDistanceAndSpeedArrays: rack.slice(1).map((b) => b.id),
  setupProfiles: { current: POOL_RACK_CURRENT, legacy: POOL_RACK_LEGACY },
  legacyCentre82: baseline,
  currentCentre100: maximum,
  currentCentre82: touching,
  legacySide86: legacySide,
  currentGuidedPracticeContinuation: atSide,
  sensitivity: swept,
  alternateInputs,
  range: {
    over10cm: [
      Math.min(...swept.map((r) => r.over10cm)),
      Math.max(...swept.map((r) => r.over10cm)),
    ],
    railBalls: [
      Math.min(...swept.map((r) => r.railBalls)),
      Math.max(...swept.map((r) => r.railBalls)),
    ],
    cases: swept.length,
    scratches: swept.filter((r) => r.pots.includes(0)).length,
  },
}
if (process.env.ROOKIE_BREAK_AUDIT)
  await writeFile(process.env.ROOKIE_BREAK_AUDIT, JSON.stringify(report, null, 2) + '\n')
for (const [label, r] of Object.entries({ baseline, maximum, touching, atSide }))
  console.log(
    label,
    r.finalOver2cm,
    r.finalOver10cm,
    r.peakOver2cm,
    r.peakOver10cm,
    r.earlyCornerShareOfObjectTranslationalEnergy,
    r.firstObject,
    r.objectRailIds.length,
    r.pots,
    r.cueSpeedMps,
    r.cueBallLaunchMps,
  )
console.log('Perturbations', report.range)
console.log(
  'Hertz comparison',
  reference.cornerShareOfObjectTranslationalEnergy,
  maxStepDifference,
  reference.relativeEnergyError,
  reference.momentumError,
)
