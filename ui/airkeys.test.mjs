import assert from 'node:assert/strict'
import { createAirKeys, createCurlDetector, createGuide, drawAirKeys } from './airkeys.js'

function hand(side, x, size = 40, angle = 0) {
  const point = (u, v) => [x + size * (u * Math.cos(angle) - v * Math.sin(angle)),
    400 + size * (u * Math.sin(angle) + v * Math.cos(angle))]
  const p = Array.from({ length: 21 }, () => point(0, 0))
  for (let i = 0; i < 4; i++) {
    const u = (1 - i) * (side === 'L' ? 1 : -1)
    p[5 + 4 * i] = point(u, -3)
    p[8 + 4 * i] = point(u, [-5.8, -6, -5.7, -5.1][i])
  }
  return { side, p }
}
const left = hand('L', 300), right = hand('R', 700, 50, Math.PI / 6)
const hands = [left, right], original = structuredClone(hands)
const project = createAirKeys(), keys = project(0, hands)
const key = (keys, char) => keys.find(k => k.char === char)
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`)
function position(keys, char, [x, y]) {
  const k = key(keys, char)
  near(k.x, x)
  near(k.y, y)
}
for (const [i, tip] of [8, 12, 16, 20].entries()) {
  position(keys, 'fdsa'[i], left.p[tip])
  position(keys, 'jkl;'[i], right.p[tip])
}
const [fx, fy] = left.p[8], [jx, jy] = right.p[8]
position(keys, 'g', [fx + 40, fy])
position(keys, 'r', [fx - 10, fy - 40])
position(keys, 'v', [fx + 20, fy + 40])
const dx = 50 * Math.cos(Math.PI / 6)
position(keys, 'h', [jx - dx, jy - 25])
position(keys, 'u', [jx + 25 - .25 * dx, jy - dx - .25 * 25])
assert.equal(keys.filter(k => /[a-z]/.test(k.char)).length, 26)

const moved = hand('R', 800, 70, 0)
let next = project(33, [moved, left])
for (const char of 'qwertasdfgzxcvb') assert.deepEqual(key(next, char), key(keys, char))
near(key(next, 'j').x, jx + .3 * (moved.p[8][0] - jx))
near(key(next, 'j').pitch, 56)
near(key(next, 'j').angle, .7 * Math.PI / 6)
for (let i = 2; i <= 60; i++) next = project(i * 33, [left, moved])
position(next, 'j', moved.p[8])
near(key(next, 'j').pitch, 70)
near(key(next, 'j').angle, 0)
assert.deepEqual(key(project(1980 + 599, [left]), 'j'), key(next, 'j'))
const lost = project(1980 + 601, [left])
assert.equal(key(lost, 'j'), undefined)
position(lost, 'f', left.p[8])
position(project(2600, hands), 'j', right.p[8])
assert.deepEqual(project(3300, []), [])

// Track the canvas transform at fillText, including calls inside save/restore.
const stack = [], labels = [], rings = [], highlights = []
const c = {
  transformed: false,
  save() { stack.push(this.transformed) },
  restore() { this.transformed = stack.pop() },
  translate() { this.transformed = true },
  rotate() { this.transformed = true },
  beginPath() {}, roundRect() {}, stroke() {},
  fill() { if (this.fillStyle === '#ffdf58') highlights.push(labels.length) },
  arc(x, y) { rings.push([x, y]) },
  fillText(char, x, y) {
    assert.equal(this.transformed, false)
    position(keys, char.toLowerCase(), [x, y])
    labels.push(char)
  }
}
drawAirKeys(c, keys, hands, 'u')
assert.deepEqual(highlights.map(i => labels[i]), ['U'])
assert.deepEqual(rings, [right.p[8]])
assert.equal(labels.length, keys.length)
assert.equal(stack.length, 0)

// The right index cannot advance F. A sustained bend counts only on release.
function bend(q) {
  const bent = structuredClone(q)
  bent.p[8] = bent.p[5]
  return bent
}
const guide = createGuide(' F, J!')
assert.equal(guide(0, hands), 'f')
assert.equal(guide(33, [left, bend(right)]), 'f')
assert.equal(guide(66, hands), 'f')
assert.equal(guide(99, [bend(left), right]), 'f')
assert.equal(guide(132, [bend(left), right]), 'f')
assert.equal(guide(165, hands), 'j')
assert.equal(guide(198, [left, bend(right)]), 'j')
assert.equal(guide(231, hands), undefined)
assert.equal(createGuide(' F, J!')(264, hands), 'f')
const detect = createCurlDetector()
assert.deepEqual(detect(0, hands), [])
assert.deepEqual(detect(33, hands.map(bend)), [])
assert.deepEqual(detect(66, hands), [{ hand: 'L', finger: 1 }, { hand: 'R', finger: 1 }])
assert.deepEqual(detect(99, hands), [])
assert.deepEqual(detect(132, hands.map(bend)), [])
assert.deepEqual(detect(400, hands), [])
// A slow bend of the same depth and a change of viewing distance are quiet.
for (let i = 1; i <= 40; i++) {
  const q = structuredClone(left)
  q.p[8][1] += 5 * Math.min(i, 40 - i)
  assert.deepEqual(detect(400 + i * 50, [q]), [])
}
assert.deepEqual(detect(2433, [hand('L', 300, 20)]), [])
assert.deepEqual(detect(2466, [left]), [])
assert.deepEqual(hands, original)
console.log('air keys ok')
