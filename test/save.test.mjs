// Save data: the Blob writer gives the same bytes as JSON.stringify({ rounds }) without repeated recordings.
import assert from 'node:assert/strict'
globalThis.indexedDB ??= {}
const { practiceBlob, sameKey } = await import('../train/store.js')
const round = (i, n = 50) => ({ desk: true, camera: i % 2 ? 'C920' : '', size: [640, 480], sentences: 4,
  frames: Array.from({ length: n }, (_, k) => ({ t: i * 1e5 + k * 33.3, hands: [{ p: [[k, 1.5, -0.25]], s: 'Left' }] })),
  presses: [{ t: i * 1e5 + 5, char: 'a' }], lines: [{ text: 'é "q"\n', ok: true }], swapped: false, turned: false, air: undefined })
const unique = [round(1), round(2), round(3, 200000), round(4)]   // round 3 is about 10 MB of JSON, past the 32 MB flush with the rest
const stored = [unique[0], unique[1], structuredClone(unique[0]), unique[2], unique[3], structuredClone(unique[2]), structuredClone(unique[1])]
const { blob, count } = practiceBlob(stored)
const text = await blob.text()
assert.equal(count, 4)
assert.equal(text, JSON.stringify({ rounds: unique }))
assert.deepEqual(JSON.parse(text).rounds.map(sameKey), unique.map(sameKey))
const big = Array.from({ length: 5 }, (_, i) => round(10 + i, 200000))   // about 50 MB: crosses the flush
assert.equal(await practiceBlob([...big, ...big]).blob.text(), JSON.stringify({ rounds: big }))
assert.equal(new Set(stored.map(sameKey)).size, 4)
console.log('save.test ok')
const air = (text, end) => ({ desk: true, air: true, frames: [], presses: [], lines: [{ text, from: 0, to: end, ok: true }], sentences: 1, text, start: 0, end, size: [640, 480], camera: 'c (air)' })
assert.equal(practiceBlob([air('a', 80), air('b', 90), air('a', 80)]).count, 2)   // empty takes of different sentences are kept
console.log('save.test air ok')
