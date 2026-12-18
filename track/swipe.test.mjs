// A drawn hand that types, wipes, reaches away and drifts.
import assert from 'node:assert/strict'
import { createSwipe } from './swipe.js'
const hand = (x, y, side = 'R') => { const p = Array.from({ length: 21 }, () => [x, y]); p[5] = [x - 50, y]; p[17] = [x + 50, y]; return { side, p } }
const run = (path, typed, other = [hand(400, 300, 'L')]) => { const s = createSwipe(); let t = 0, n = 0; for (const q of path) { t += 33; if (s.push({ t, hands: [...(typeof other === 'function' ? other(n, t) : other), ...(q ? [hand(...q)] : [])] }, typed ?? t)) n++ } return n }
const rep = (n, f) => Array.from({ length: n }, (_, i) => f(i)), rest = (x, n = 15, y = 300) => rep(n, i => [x + (i % 2) * 3, y])
const go = (from, by, n, dy = 0) => rep(n, i => [from + by * (i + 1) / n, 300 + dy * (i + 1) / n])
assert.equal(run([...rest(700), ...go(700, -220, 7), ...rest(480)]), 1, 'a wipe')
assert.equal(run([...rest(700), ...go(700, -220, 7), ...rest(480, 40), ...go(480, 220, 7), ...rest(700, 30), ...go(700, -220, 7), ...rest(480)]), 2, 'two wipes, the way back is none')
assert.equal(run([...rest(700), ...go(700, 220, 7), ...rest(920)]), 0, 'to the right')
assert.equal(run([...rest(700), ...go(700, -220, 40), ...rest(480)]), 0, 'slow')
assert.equal(run([...rest(700), ...go(700, -220, 7, 200), ...rest(480, 15, 500)]), 0, 'slanted')
assert.equal(run([...rest(700), ...go(700, -220, 7), ...rep(10, () => null)]), 0, 'left the picture')
assert.equal(run([...rest(700), ...go(700, -220, 7), ...rest(480)], -20000), 0, 'long after typing')
assert.equal(run([...rest(700), ...go(700, -220, 7), ...rest(480)], undefined, []), 0, 'the other hand is away')
assert.equal(run([...rest(700), ...go(700, -220, 7), ...rest(480)], undefined, (n, t) => [hand(400 - Math.max(0, Math.min(1, (t - 520) / 230)) * 220, 300, 'L')]), 0, 'both hands move')
assert.equal(run(rep(200, i => [700 + 40 * Math.sin(i), 300 + 15 * Math.cos(i * 1.7)])), 0, 'typing')
assert.equal(run([...rest(1150), ...go(1150, -430, 10), ...rest(720)]), 0, 'back from the mouse')
console.log('Wipe checks passed')
