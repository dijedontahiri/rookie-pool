import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { POOL_RACK_CURRENT, POOL_RACK_LEGACY } from '../../../packages/domain/index.ts'
import { decideMatch, initialMatch, nextFrame } from '../../../packages/rules/index.ts'
import { loadBilliards } from '../../../packages/physics/solve.ts'
import {LEGACY_GROUNDED_HASH} from '../../../packages/physics/pins.ts'
import { reviewCase } from '../../../tools/review-case.mjs'
import {
  configFor,
  expectedFingerprint,
  fingerprints,
  layout,
  packageShot,
  projectBoard,
  sha,
  stable,
} from '../match.mjs'
import { reviewedConfig } from '../competition/preset.mjs'

// Golden values come from the actual domain and authority code at 35b3a11,
// against the shipped Rust Wasm artifact, with seed 1701 and the command below.
const old = {
  fingerprint: 'cd3298ebcb456bc02b5bf5848360671f91ecaba5a3ecf498eb05d8c8036610f4',
  reviewedFingerprint: 'd2f0735a8853ac2f23f8e1370fb1d45d418dc93af5806aaef1d219a1fcf8d316',
  frames: [
    'c258dac42cb7baed047ba568cfe056c18afa5dbb6fd274848e92387ae2800474',
    '13b9835a39ac7349c6ebbd24ec97e43135af53015acaf145c6cb7dcb2ad7a6ec',
  ],
  gzip: 'f120109582722affd6aa28d94bf9e6357e91d3ec43b565db36e8017c339821fc',
  physical: 'cfd5aadf3ba55e591be25b6a6b691804837af851cb116fcdb0e7ae73b92d147b',
}
const seed = 1701
const oldConfig = {...configFor('pool', seed, 'doubles', 'delayed', {}),physicsModuleHash:LEGACY_GROUNDED_HASH}
const newConfig = configFor('pool', seed, 'doubles', 'delayed')
const canonical = (cfg) =>
  [1, 2].map((frame) => sha(stable(layout('pool', seed, frame, cfg.poolRackProfile))))
const roomFor = (cfg) => ({
  sport: 'pool',
  matchId: 'ef487dd7-b682-4bb8-a0ab-13fe8fc153b0',
  currentShotId: '01f8e352-dcb7-4f83-bae5-f7f10250971b',
  matchConfig: cfg,
  rulesState: initialMatch('pool', true),
})
const proof = { preChangeSource: '35b3a11', preChangeGolden: old, seed }
test('both pool placements preserve seeded numbering, valid reviews, re-racks and rematches with unchanged historical fingerprints', async () => {
  const a = canonical(oldConfig),
    b = canonical(newConfig)
  assert.deepEqual(a, old.frames)
  assert(!Object.hasOwn(oldConfig, 'poolRackProfile'))
  assert.equal(newConfig.poolRackProfile, POOL_RACK_CURRENT)
  assert.equal(fingerprints(oldConfig), old.fingerprint)
  assert.equal(fingerprints(reviewedConfig(oldConfig, 'ab'.repeat(32))), old.reviewedFingerprint)
  assert.equal(
    fingerprints({...configFor('snooker', seed, 'doubles', 'delayed', {}),physicsModuleHash:LEGACY_GROUNDED_HASH}),
    'bbeb69a7732acb0173bc3842dc8b1d3b64c85e9d408ee6790eca043458b94484',
  )
  assert.equal(
    sha(stable(layout('snooker', seed, 1))),
    'aeaaf347f4364fbfe23b29e5e964b0ee719c34988c26474a59f5db71e0434aaf',
  )
  assert.notDeepEqual(a, b)
  const ordered = (cfg) =>
    layout('pool', seed, 1, cfg.poolRackProfile)
      .sort((a, b) => a.y - b.y || a.x - b.x)
      .map((x) => x.id)
  assert.deepEqual(ordered(oldConfig), ordered(newConfig))
  assert.deepEqual(
    canonical(configFor('pool', seed, 'doubles', 'delayed', { poolRackProfile: POOL_RACK_LEGACY })),
    a,
  )
  assert.equal(
    expectedFingerprint(roomFor({ ...newConfig, poolRackProfile: 'future-profile' })),
    null,
  )
  assert.equal(expectedFingerprint(roomFor({ ...oldConfig, ranked: true })), null)
  const solve = await loadBilliards(
    Uint8Array.from(
      await readFile(new URL('../../../packages/physics/rookie-billiards.wasm', import.meta.url)),
    ).buffer,
  )
  const records = []
  const historic=await loadBilliards(Uint8Array.from(await readFile(new URL('../../../packages/physics/legacy-grounded.wasm',import.meta.url))).buffer,LEGACY_GROUNDED_HASH)
  for (const cfg of [oldConfig, newConfig]) {
    const r = roomFor(cfg),
      fp = fingerprints(cfg),
      expectedFrames = canonical(cfg)
    assert.equal(expectedFingerprint(r), fp)
    const official = reviewedConfig(cfg, 'ab'.repeat(32))
    assert.equal(
      expectedFingerprint({ ...r, competition: {}, matchConfig: official }),
      fingerprints(official),
    )
    const initial = layout('pool', seed, 1, cfg.poolRackProfile)
    const choice = decideMatch(
      { ...r.rulesState, pending: ['RERACK_SELF_BREAK'] },
      'RERACK_SELF_BREAK',
    )
    assert.equal(sha(stable(projectBoard(r, choice, []).balls)), expectedFrames[0])
    const next = nextFrame({ ...r.rulesState, winner: 'A' })
    assert.equal(sha(stable(projectBoard(r, next, []).balls)), expectedFrames[1])
    const input = {
      sport: 'pool',
      balls: initial,
      rules: r.rulesState,
      declaration: {},
      shot: { aimRadians: 0, cueSpeedMps: 3.5, tipSide: 0, tipTop: 0, elevationRadians: 0 },
    }
    const trace = await (cfg===oldConfig?historic:solve)(input),
      pack = await packageShot(r, input, trace)
    if (cfg === oldConfig) {
      assert.equal(pack.hash, old.gzip)
      assert.equal(trace.resultHash, old.physical)
      assert.equal(trace.events.length, 160)
    }
    const receipt = JSON.parse(
      JSON.stringify({
        version: 1,
        shotId: r.currentShotId,
        roomId: r.matchId,
        config: cfg,
        configFingerprint: fp,
        input,
        traceHash: pack.hash,
        startAt: 0,
        endAt: Math.ceil(trace.duration * 1000),
        settlement: pack.next,
      }),
    )
    const check = await reviewCase(pack.bytes, { receipt, expectedHash: pack.hash })
    assert.equal(check.traceStatus, 'EXACT_MATCH')
    assert.equal(check.ruleStatus, 'MATCHED')
    records.push({
      profile: cfg.poolRackProfile ?? 'historical absent field',
      fingerprint: fp,
      orderedBalls: expectedFrames,
      physical: trace.resultHash,
      traceGzip: pack.hash,
      eventCount: trace.events.length,
      ruling: check.ruleStatus,
      acceptedTrace: check.traceStatus,
    })
  }
  assert.notEqual(records[0].physical, records[1].physical)
  await writeFile(
    new URL('../evidence/rack-compatibility.json', import.meta.url),
    JSON.stringify({ ...proof, records }, null, 2) + '\n',
  )
})
