import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  assignKey,
  defaultKeys,
  readKeymap,
  keyDelta,
  moveDraft,
  keyName,
  fineAimStep,
} from '../../packages/ui/cue-keys.ts'

const close = (actual, expected) =>
  assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} differs from ${expected}`)
const initial = { angle: 0.1, power: 42, side: 0, top: 0 }

test('aim nudges and tip offsets are fixed before a sustained hold starts', () => {
  close(keyDelta('left', false, 0, 0, true).angle, 0.006)
  close(keyDelta('right', true, 0, 0, true).angle, -fineAimStep)
  close(keyDelta('left', false, 0, 0.155).angle, 0)
  close(keyDelta('stronger', false, 0, 0, true).power, 1)
  close(keyDelta('draw', true, 0, 0, true).top, -0.08)
})

test('elapsed-time aim, power and spin give the same travel at each sample rate', () => {
  for (const [key, axis] of [
    ['left', 'angle'],
    ['stronger', 'power'],
    ['rightSpin', 'side'],
  ]) {
    for (const fine of [false, true]) {
      const once = keyDelta(key, fine, 0, 1)[axis]
      assert.ok(once > 0)
      for (const rate of [24, 30, 60, 120, 144]) {
        let accumulated = 0
        for (let i = 0; i < rate; i++)
          accumulated += keyDelta(key, fine, i / rate, (i + 1) / rate)[axis]
        close(accumulated, once)
      }
    }
  }
  close(keyDelta('left', true, 0.25, 0.75).angle, -keyDelta('right', true, 0.25, 0.75).angle)
})

test('power, tip disc and full-circle aim stay inside the shot profile', () => {
  const altered = moveDraft(initial, { angle: 2 * Math.PI, power: 120, side: 1, top: 1 })
  close(altered.angle, initial.angle)
  assert.equal(altered.power, 100)
  close(Math.hypot(altered.side, altered.top), 0.82)
  close(altered.side, altered.top)
  assert.equal(moveDraft(initial, { angle: 0, power: -120, side: 0, top: 0 }).power, 1)
  assert.equal(moveDraft(initial, { angle: 0, power: 1, side: 0, top: 0 }).angle, initial.angle)
})

test('rebinding swaps occupied keys, persists every binding and recovers invalid storage', () => {
  const swapped = assignKey(defaultKeys, 'shoot', 'Q')
  assert.equal(swapped.call, 'Space')
  assert.equal(swapped.shoot, 'Q')
  assert.deepEqual(readKeymap(JSON.stringify(swapped)), swapped)
  assert.deepEqual(assignKey(swapped, 'shoot', 'Escape'), swapped)
  assert.deepEqual(readKeymap('invalid'), defaultKeys)
  assert.deepEqual(readKeymap('{"shoot":"Q"}'), defaultKeys)
  assert.equal(readKeymap('{"shoot":"J"}').shoot, 'J')
  const legacy={...defaultKeys,shoot:'Z'}
  delete legacy.sight
  const upgraded=readKeymap(JSON.stringify(legacy))
  assert.equal(upgraded.shoot,'Z')
  assert.notEqual(upgraded.sight,'Z')
  assert.deepEqual(Object.fromEntries(Object.entries(upgraded).filter(([action])=>action!=='sight')),legacy)
  assert.equal(keyName(' '), 'Space')
  assert.equal(keyName('j'), 'J')
})
