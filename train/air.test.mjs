import assert from 'node:assert/strict'
import { airRound, fits, isRound, sources, summary, twoLargest } from './store.js'

const hand = (x, dx, dy) => {
  const p = []
  p[0] = [x + dx, 350 + dy]
  p[9] = [x, 350]
  return { p }
}
const left = hand(450, 90, 120), right = hand(530, -160, 0)
const hands = [hand(200, 0, 130), right, hand(700, 50, 20), left, hand(900, 0, 140)]
assert.deepEqual(twoLargest(hands), [left, right])
assert.deepEqual(twoLargest([right]), [right])
assert.deepEqual(twoLargest([right, left]), [left, right])

const camera = 'MacBook Pro Camera (air)', size = [1280, 720], text = 'the sky is blue'
const frames = [99, 100, 150, 200, 201].map(t => ({ t, hands: [left, right] }))
const r = airRound({ frames, t0: 100, t1: 200, text, size, camera, swapped: true })
assert.ok(isRound(r))
assert.ok(!isRound({ ...r, presses: undefined }))
assert.deepEqual(r, {
  desk: true, air: true, frames: frames.slice(1, 4), presses: [],
  lines: [{ text, from: 100, to: 200, ok: true }], sentences: 1, text, start: 100, end: 200,
  size, camera, swapped: true, turned: false, mirrored: true
})
assert.ok(fits(r, camera, size))
assert.ok(!fits(r, 'MacBook Pro Camera', size))
assert.equal(summary(r).air, true)
assert.equal(summary(r).ms, 100)
assert.deepEqual(sources([{ ...summary(r), labels: 300 }], 'MacBook Pro Camera'), [])
console.log('air ok')
