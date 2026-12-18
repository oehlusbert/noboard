import assert from 'node:assert/strict'
import { homeShape, restShape, fitSimilarity, mapRound, stillTogether } from './borrow.js'
import { sources, summary } from '../train/store.js'

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`)
const hands = ['L', 'R'].map((side, j) => ({ side, z: [], m: [],
  p: Array.from({ length: 21 }, (_, i) => [300 + j * 500 + i * 7, 450 - i % 4 * 30]) }))
const move = (hands, dx) => hands.map(h => ({ side: h.side, p: h.p.map(([x, y]) => [x + dx, y]) }))
const frames = [{ t: 0, hands: move(hands, 80) }, { t: 60, hands }, { t: 160, hands }]
const round = { frames, size: [1280, 720], presses: [{ t: 0, char: 'f' }, { t: 100, char: 'j' }] }
const src = homeShape([round])
assert.deepEqual(src, restShape([{ hands: move(hands, -1) }, { hands: [hands[0]] }, { hands: move(hands, 1) }]))
assert.deepEqual(src, { L: hands[0].p, R: hands[1].p })
assert.equal(restShape([{ hands: [hands[0]] }]), null)
assert.ok(stillTogether(move(hands, 2), hands))
assert.ok(!stillTogether([hands[1]], hands))
assert.ok(!stillTogether(move(hands, 40), hands))

const expected = { L: { a: .65, b: .11, x: 90, y: -3 }, R: { a: 1.2, b: -.08, x: -40, y: 115 } }
const dst = {}
for (const [s, { a, b, x, y }] of Object.entries(expected)) {
  dst[s] = src[s].map(([u, v]) => [a * u - b * v + x, b * u + a * v + y])
}
const T = fitSimilarity(src, dst)
for (const s of ['L', 'R']) for (const k in expected[s]) near(T[s][k], expected[s][k])
const mapped = mapRound(round, T, { camera: 'desk', size: [1280, 960] })
assert.deepEqual(mapped.size, [1280, 960])
assert.equal(mapped.presses, round.presses)
assert.deepEqual(Object.keys(mapped.frames[1].hands[0]), ['side', 'p'])
assert.ok(hands[0].z)
const back = mapRound(mapped, fitSimilarity(dst, src))
frames.forEach((f, i) => f.hands.forEach((h, j) => h.p.flat().forEach((v, k) => near(back.frames[i].hands[j].p.flat()[k], v))))

const group = { ...round, presses: Array(150).fill(round.presses[0]).concat({ char: 'unknown' }) }
const all = [group, { ...group, camera: 'desk' }, { ...group, size: [640, 480] }]
assert.deepEqual(sources(all, 'desk'), [])
all.push({ ...group, camera: '' })
assert.deepEqual(sources(all.map(summary), 'desk'), [{ camera: '', size: round.size, labels: 300 }])
console.log('borrow ok')
