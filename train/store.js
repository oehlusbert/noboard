// Practice rounds live in this browser (IndexedDB). Finger positions and key presses, never video.
import { byChar } from '../decoder/layout.js'

export const HELD_OUT = [
  'admit that you just threw away a lot of money',
  'androids like leon are equipped with that',
  'exoskeletons can help disabled people',
  'flavio tried his best to just hide',
  'flavio was just playing funny',
  'gabor hopped out of the truck as soon as we arrived',
  'gustavo spends saturdays exploring local markets',
  'i am tossing around the idea of having a party this weekend',
  'i know you are hiding yourself behind the curtain',
  'i literally ate a dozen eggs on easter sunday',
  'jiro finds it difficult to make friends with ken',
  'lorenzo got in his car and drove off',
  'lorenzo increased the volume on his headset',
  'mark stayed away from jessica, too',
  'most japanese eat rice every day',
  'no one who works forty hours a week should live in poverty',
  'now you must answer some big questions',
  'ostriches are not known for having a good sense of humor',
  'pull the foreskin back before putting on the condom',
  'put this back where you found it',
  'rick was over the moon about passing the exam',
  'rodrigo was unable to unlock any of the doors',
  'silver filigree curled around the edges of the antique mirror',
  'that young actor is a james dean',
  'the bus rattled as it drove along the bumpy road',
  'the problem of radioactive waste remains unresolved',
  'the sedimentary beds contain pebbles of the subjacent granite',
  'this clear liquid is poisonous',
  'this homework will require much time',
  'those who want to join the club should sign here',
  'treatment queues are getting longer and longer',
  'we are waiting for the novel to be published',
  'we give foreign tourists the privilege of tax exemption',
  'we must do this very quickly',
  'you are still keeping secrets, right',
  'your youngest son is planning to become a doctor, correct',
]

const handSize = ({ p }) => Math.hypot(p[9][0] - p[0][0], p[9][1] - p[0][1])
export const twoLargest = hands => hands.slice().sort((a, b) => handSize(b) - handSize(a))
  .slice(0, 2).sort((a, b) => a.p[9][0] - b.p[9][0])

export const isRound = r => Array.isArray(r?.frames) && Array.isArray(r.presses) && Array.isArray(r.size)
export const airRound = ({ frames, t0, t1, text, size, camera, swapped }) => ({
  desk: true, air: true, frames: frames.filter(f => t0 <= f.t && f.t <= t1), presses: [],
  lines: [{ text, from: t0, to: t1, ok: true }], sentences: 1, text, start: t0, end: t1,
  size, camera, swapped, turned: false, mirrored: true
})

const open = () => new Promise((ok, no) => {
  const r = indexedDB.open('noboard', 1)
  r.onupgradeneeded = () => r.result.createObjectStore('rounds', { autoIncrement: true })
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error)
})
async function run(mode, fn) {
  const db = await open()
  try {
    return await new Promise((ok, no) => { const t = db.transaction('rounds', mode), q = fn(t.objectStore('rounds')); t.oncomplete = () => ok(q?.result); t.onerror = t.onabort = () => no(t.error) })
  } finally { db.close() }
}
export const addRounds = rounds => run('readwrite', s => { for (const r of rounds) s.add(r) })
export const addRound = round => run('readwrite', s => s.add(round))
export const removeRound = key => run('readwrite', s => s.delete(key))
// The same recording imported twice is one recording: same camera, frames, first and last frame time, presses.
export const sameKey = r => JSON.stringify([r.camera ?? '', r.frames.length, r.frames[0]?.t, r.frames.at(-1)?.t, r.presses.length, r.presses[0]?.t, r.start, r.end, r.text, r.lines?.length])
// One round at a time from the cursor, so nothing ever needs every round in memory at once.
export function eachRound(fn) {
  return run('readonly', s => {
    const q = s.openCursor()
    q.onsuccess = () => { const c = q.result; if (c) { fn(c.value); c.continue() } }
  })
}
export async function uniqueRounds(keep = () => true) {
  const seen = new Set(), out = []
  await eachRound(r => { const k = sameKey(r); if (!seen.has(k) && keep(r)) out.push(r); seen.add(k) })
  return out
}
// Same bytes as JSON.stringify({ rounds }) minus repeats, built as a Blob from one string per round:
// one giant string passes V8's string limit (about 512 MB) and the tab dies near 300 MB.
export function practiceBlob(rounds) {
  const seen = new Set()
  let blob = new Blob([]), parts = ['{"rounds":['], size = 0, n = 0
  const add = r => {
    const k = sameKey(r)
    if (seen.has(k)) return
    seen.add(k)
    const json = (n++ ? ',' : '') + JSON.stringify(r)
    parts.push(json); size += json.length
    if (size > 32e6) { blob = new Blob([blob, ...parts]); parts = []; size = 0 }
  }
  const done = () => { parts.push(']}'); return { blob: new Blob([blob, ...parts], { type: 'application/json' }), count: n } }
  if (rounds) { for (const r of rounds) add(r); return done() }
  return eachRound(add).then(done)
}
// Import adds only recordings that are not stored yet. Returns the rounds that were new.
export async function addNewRounds(rounds) {
  const seen = new Set()
  await eachRound(r => seen.add(sameKey(r)))
  const fresh = rounds.filter(r => { const k = sameKey(r); if (seen.has(k)) return false; seen.add(k); return true })
  if (fresh.length) await addRounds(fresh)
  return fresh
}
// Every camera sees the hands differently, so each learns from its own rounds.
export const fits = (r, camera, size) => r.size.join() === size.join() && (r.camera ?? '') === camera
export const forget = () => run('readwrite', s => s.clear())

// Camera setup needs counts, not a second copy of every hand in memory.
export const summary = r => ({ camera: r.camera ?? '', size: r.size, desk: r.desk, swapped: r.swapped,
  labels: labelled(r), air: r.air, ms: r.air ? r.end - r.start : 0 })
export async function practiceInfo() {
  const info = [], seen = new Set()
  await eachRound(r => { const k = sameKey(r); if (!seen.has(k)) info.push(summary(r)); seen.add(k) })   // repeats count once, as in training
  return info
}
export const labelled = r => r.presses.reduce((n, p) => n + (byChar[p.char] ? 1 : 0), 0)
export function sources(rounds, camera) {
  const groups = new Map()
  for (const r of rounds) {
    const name = r.camera ?? ''
    if (r.air || name === camera) continue
    const id = JSON.stringify([name, r.size])
    if (!groups.has(id)) groups.set(id, { camera: name, size: r.size, labels: 0 })
    groups.get(id).labels += r.labels ?? labelled(r)
  }
  return [...groups.values()].filter(g => g.labels >= 300)
}
