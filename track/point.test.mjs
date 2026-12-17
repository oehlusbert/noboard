// A drawn hand that points, moves, pinches, types and disappears.
import assert from 'node:assert/strict'
import { createPointer } from './point.js'
import { createRound } from './targets.js'
const hand = (x, y, { point = true, gap = .7 } = {}) => {
  const P = 100, p = Array.from({ length: 21 }, () => [x, y])
  p[5] = [x, y]; p[9] = [x + 33, y]; p[13] = [x + 66, y]; p[17] = [x + 100, y]
  p[6] = [x, y - 50]; p[7] = [x, y - 95]; p[8] = [x, y - 140]
  const m = point ? 40 : 145; p[10] = [x + 33, y - m * .4]; p[11] = [x + 33, y - m * .7]; p[12] = [x + 33, y - m]; p[16] = [x + 66, y - m]; p[20] = [x + 100, y - m]
  p[4] = [p[10][0] - gap * P, p[10][1]]; return [{ side: 'R', p }]
}
const run = (frames, step = 33) => { const q = createPointer(); let t = 0; return frames.map(h => q.push({ t: t += step, hands: h })) }
const rep = (n, f) => Array.from({ length: n }, (_, i) => f(i)), sum = (o, k) => o.reduce((a, b) => a + b[k], 0)
// typing: never points
assert(run(rep(60, i => hand(300 + i, 300, { point: false, gap: .2 }))).every(o => o.mode === 'rest' && !o.dx && !o.pressed))
// moving right moves right; fast covers more ground than slow over the same way
const slow = run([...rep(10, () => hand(300, 300)), ...rep(100, i => hand(300 + i, 300)), ...rep(15, () => hand(400, 300))]), fast = run([...rep(10, () => hand(300, 300)), ...rep(5, i => hand(320 + i * 20, 300)), ...rep(20, () => hand(400, 300))])
assert(sum(slow, 'dx') > 120 && Math.abs(sum(slow, 'dy')) < 1); assert(sum(fast, 'dx') > 2 * sum(slow, 'dx'))
// a click is one press, stays put although the finger slips while closing
const still = rep(20, () => hand(300, 300)), c = run([...still, hand(301, 303, { gap: .5 }), hand(302, 306, { gap: .25 }), ...rep(4, () => hand(302, 306, { gap: .2 })), ...rep(6, () => hand(301, 303))])
assert.equal(c.filter(o => o.pressed).length, 1); assert.equal(c.filter(o => o.released).length, 1)
const until = c.findIndex(o => o.pressed); assert(Math.hypot(sum(c.slice(0, until + 1), 'dx'), sum(c.slice(0, until + 1), 'dy')) < 2)
// a thumb that rests on the finger from the start never clicks; a lost hand lets go
assert(run(rep(40, () => hand(300, 300, { gap: .1 }))).every(o => !o.pressed))
const gone = run([...still, ...rep(5, () => hand(300, 300, { gap: .2 })), ...rep(10, () => [])]); assert.equal(gone.filter(o => o.released).length, 1); assert.equal(gone.at(-1).mode, 'away')
// the round
const r = createRound({ w: 1000, h: 700, of: 3 }); let s, t = 0, cur = { x: 0, y: 0 }, beside = false
do { t += 33; s = r.step(t, cur, false, true); if (s.target) { if (!beside) { beside = true; r.step(t, { x: -50, y: 0 }, true, true) } cur = s.target; s = r.step(t + 10, cur, true, true) } } while (!s.result && t < 1e5)
assert.deepEqual([s.result.hits, s.result.slips, s.result.of], [3, 1, 3])
console.log('Pointer checks passed')
