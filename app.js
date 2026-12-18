import { FilesetResolver, HandLandmarker } from './vendor/mp/package/vision_bundle.mjs'
import { createDetector, guessKeyboard, project, swapYZ, align, reached } from './track/learn.js'
import { createDecoder } from './decoder/index.js'
import { byChar } from './decoder/layout.js'
import { createRenderer } from './ui/renderer.js'
import { judge } from './read/doubt.js'
import { createDoubt } from './ui/doubt.js'
import { createPad } from './ui/pad.js'
import { createPointer, feel } from './track/point.js'
import { createRound } from './track/targets.js'
import { createSwipe } from './track/swipe.js'
import { addRounds, allRounds, fits, forget } from './train/store.js'

const $ = id => document.getElementById(id), rest = ms => new Promise(r => setTimeout(r, ms))
const STORE = 'noboard-model-4', PER_ROUND = 4, STILL_EVERY = 8, STILL_MS = 8000
const STILL = ['Do not type. Rest your fingers on the keys.', 'Do not type. Lift your hands and hover.', 'Do not type. Wiggle your fingers in the air.', 'Do not type. Slide your hands around, then come back.']

const video = document.createElement('video'); video.muted = true; video.playsInline = true
const frame = document.createElement('canvas'), fc = frame.getContext('2d')
const renderer = createRenderer($('view'))
const say = text => { $('status').textContent = text }

let landmarker, decoder, model, detector, mode = 'off', view = 'keys'
let camera = '', spare                                  // name of the running camera, and the copy of its track that pump() reads
let now_ = 0, guess, practice, round, keysLearned = 0
let lastTap, parts = [], taps = [], result = { text: '', words: [] }, lastSides = {}, swapped = false

// A quick wipe to the left deletes: the last word while typing, the whole try in a desk lesson.
const swipe = createSwipe(); let wiped = -Infinity    // taps up to here belong to the wiping hand
let deskPractised = false
function markStep() {
  const id = mode === 'off' ? 'start' : mode === 'train' ? (practice.desk ? 'lessons' : 'train')
    : mode === 'type' || deskPractised && model ? 'type' : model ? 'lessons' : 'train'
  document.querySelector('.steps [aria-current]')?.removeAttribute('aria-current')
  $(id).parentElement.setAttribute('aria-current', 'step')
}

// Autofocus follows the hands and blurs them. With the Mac helper the lens is tried at a few distances once, then held
// in the middle of the sharp ones. The place is kept per camera; the Focus button looks again.
const focusAt = at => fetch('focus', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ at }) }).then(r => r.json()).then(r => r.ok, () => false)
function sharpness() {
  const c = sharpness.c ??= Object.assign(document.createElement('canvas'), { width: 640, height: 360 }), x = c.getContext('2d', { willReadFrequently: true })
  x.drawImage(video, video.videoWidth / 4, video.videoHeight / 4, 640, 360, 0, 0, 640, 360)       // the middle at full size
  const a = x.getImageData(0, 0, 640, 360).data; let sum = 0
  for (let y = 1; y < 359; y++) for (let i = 1; i < 639; i++) { const p = (y * 640 + i) * 4 + 1, l = 4 * a[p] - a[p - 4] - a[p + 4] - a[p - 2560] - a[p + 2560]; if (Math.abs(l) > 24) sum += l * l }
  return sum
}
async function holdFocus(again) {
  const can = lens && /C920/.test(camera); $('focus').hidden = !can
  if (!can) return
  const key = `noboard-focus ${camera}`, kept = localStorage.getItem(key)
  if (kept !== null && !again) return focusAt(+kept)
  $('focus').disabled = true
  const found = []
  for (let at = 0; at <= 100; at += 10) { if (!await focusAt(at)) break; await rest(600); found.push([at, sharpness()]) }
  const best = Math.max(0, ...found.map(f => f[1])), good = found.filter(f => f[1] > .85 * best)
  if (best > 0) { const at = good[good.length >> 1][0]; await focusAt(at); localStorage.setItem(key, at); say('Focus is set and held.') }
  else { await focusAt('auto'); say('Could not find a sharp picture, the camera focuses by itself.') }
  $('focus').disabled = false
}

async function start() {
  $('start').disabled = true
  try {
    say('Loading hand tracking…')
    decoder ??= await createDecoder()
    if (!landmarker) {
      const files = await FilesetResolver.forVisionTasks('vendor/mp/package/wasm')
      landmarker = await HandLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: 'vendor/hand_landmarker.task', delegate: 'GPU' },
        runningMode: 'VIDEO', numHands: 2, minHandDetectionConfidence: .2, minTrackingConfidence: .4 })
    }
    video.srcObject?.getTracks().forEach(t => t.stop()); spare?.stop()
    const id = $('camera').value
    video.srcObject = await navigator.mediaDevices.getUserMedia({ video: {
      ...(id && { deviceId: { exact: id } }), width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60 } } })
    await video.play()
    const track = video.srcObject.getVideoTracks()[0]; spare = track.clone(); pump(spare)
    track.onended = async () => { await halt(); say(`The camera went away. Connect it again, then press Start camera.`) }
    await listCameras(track.getSettings?.().deviceId)
    await useCamera(track.label, [video.videoWidth, video.videoHeight])
    if (mode === 'off') { mode = 'idle'; video.requestVideoFrameCallback(onFrame) }
    $('train').disabled = $('record').disabled = $('mouse').disabled = false
    holdFocus()
    $('type').disabled = $('lessons').disabled = !model
    markStep()
    const s = track.getSettings?.() ?? {}
    say(`${track.label || 'Camera'}: ${s.width}×${s.height}, set to ${Math.round(s.frameRate || 0)} pictures a second. ` +
      (model ? 'Ready. Press Train to practise, or Type on desk.' : learning ? 'Learning from your saved practice.' : 'New camera: put your keyboard in view and press Train.'))
  } catch (e) {
    say(e.name === 'NotAllowedError' ? 'Camera access was refused. Allow it in the address bar, then start again.'
      : e.name === 'OverconstrainedError' ? 'That camera is not there any more. Pick another one.' : `Camera or tracking failed: ${e.message}`)
  }
  $('start').disabled = false
}

async function listCameras(active = $('camera').value) {
  const cams = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput' && d.label)
  const last = localStorage.getItem('noboard-camera')
  if (active) localStorage.setItem('noboard-camera', active)
  if (cams.length) $('camera').replaceChildren(...cams.map(d => new Option(d.label, d.deviceId, false, d.deviceId === (active || last))))
}
const shelf = name => name ? `${STORE}|${name}` : STORE
function stored(name) {
  try { const m = JSON.parse(localStorage.getItem(shelf(name))); return m?.version === 4 ? m : undefined } catch { }
}
async function useCamera(name, size) {
  if (name === camera && model?.size.join() === size.join()) return
  camera = name; detector = undefined; pendingModel = false; model = stored(name)
  if (model?.size.join() !== size.join()) model = undefined
  const rounds = await allRounds().catch(() => []), swap = !!(model ?? rounds.at(-1))?.swapped
  deskPractised = rounds.some(r => r.desk && fits(r, camera, size))
  if (swap !== swapped) { swapYZ(); swapped = swap }
  keysLearned = model?.presses ?? 0; $('progress').textContent = ''
  if (model) { $('turn').checked = model.turned; showProgress() }
  else if (rounds.some(r => fits(r, camera, size))) learn(size)
}

// What the camera gives and what the hand tracking really reaches, over the last two seconds.
let beats = [], shownAt = 0
function showRate(t, meta, ms) {
  beats.push({ t, n: meta.presentedFrames, ms }); while (beats[0].t < t - 2000 || beats[0].t > t) beats.shift()
  if (Math.abs(t - shownAt) < 500 || beats.length < 10) return
  shownAt = t
  const s = (t - beats[0].t) / 1000, per = n => Math.round(n / s)
  $('rate').textContent = `Camera gives ${per(meta.presentedFrames - beats[0].n)} pictures a second, hand tracking reads ${per(beats.length - 1)} (${Math.round(beats.reduce((a, b) => a + b.ms, 0) / beats.length)} ms each)`
}

function readHands(w, h) {
  const seen = landmarker.detectForVideo(frame, performance.now()), short = v => Math.round(v * 1e4) / 1e4
  // Depth is saved next to the flat points, so practice from above can later be turned into another camera angle.
  const both = seen.landmarks.map((l, i) => ({ p: l.map(q => [q.x * w, q.y * h]), z: l.map(q => short(q.z)), m: seen.worldLandmarks?.[i]?.map(q => [short(q.x), short(q.y), short(q.z)]) }))
    .sort((a, b) => a.p[9][0] - b.p[9][0]), found = both.map(b => b.p)
  let sides = ['L', 'R']
  if (found.length === 1) {                             // one hand visible: it is the one last seen nearest to here
    const d = s => lastSides[s] === undefined ? Infinity : Math.abs(lastSides[s] - found[0][9][0])
    sides = [d('L') === d('R') ? (found[0][9][0] < w / 2 ? 'L' : 'R') : d('L') < d('R') ? 'L' : 'R']
  }
  return found.map((p, i) => { lastSides[sides[i]] = p[9][0]; return { side: sides[i], p, z: both[i].z, m: both[i].m } })
}

// Chrome stops drawing a page that is covered by another app, and with it the usual frame callback.
// Then the frames are read straight from the camera track, so typing into other apps keeps working.
// Only when that is switched on: otherwise a hidden page must not read what the hands do.
let delay = 60                                          // ms from capture to arrival, learned while the page is visible
function onFrame(now, meta) {
  video.requestVideoFrameCallback(onFrame)
  if (meta.captureTime) delay += (performance.now() - meta.captureTime - delay) * .05
  if (document.hidden) return
  const t = meta.captureTime ?? now, from = performance.now()
  frameIn(video, t); showRate(t, meta, performance.now() - from)
}
async function pump(track) {
  if (!globalThis.MediaStreamTrackProcessor) return
  const reader = new MediaStreamTrackProcessor({ track }).readable.getReader()
  for (;;) {
    const { value, done } = await reader.read()
    if (done) return
    try { if (document.hidden && mode === 'type' && $('into').checked) frameIn(value, performance.now() - delay) } catch (e) { console.error(e) }
    value.close()
  }
}
function frameIn(source, t) {
  const w = source.videoWidth ?? source.displayWidth, h = source.videoHeight ?? source.displayHeight
  if (!w) return
  if (frame.width !== w || frame.height !== h) { frame.width = w; frame.height = h }
  fc.save()
  if ($('turn').checked) { fc.translate(w, h); fc.rotate(Math.PI) }
  fc.drawImage(source, 0, 0); fc.restore()
  const hands = readHands(w, h)
  now_ = t
  if (mode === 'train') trainFrame(t, hands)
  if (mode === 'mouse') return mouseFrame(t, hands)
  if (mode === 'type') {
    const fresh = detector.push({ t, hands }).filter(x => x.t > wiped)
    const gone = swipe.push({ t, hands }, (fresh.at(-1) ?? taps.at(-1) ?? lastTap)?.t)
    if (fresh.length) lastTap = fresh.at(-1)
    if (gone) { wiped = t; taps = taps.filter(x => x.t < gone.from - 60); fresh.length = 0; deleteWord() }
    const o = detector.quad(0, 0), x = detector.quad(1, 0), y = detector.quad(0, 1)
    const desk = { ox: o.x, oy: o.y, ux: x.x - o.x, uy: x.y - o.y, vx: y.x - o.x, vy: y.y - o.y }
    session ??= { size: [w, h], video: null, videoStart: t, frames: [], taps: [], steps: [], desk }
    session.frames.push({ t, hands, desk })           // the keyboard follows the hands, so it is stored per frame
    if (fresh.length) {
      taps.push(...fresh); result = decoder.decode(taps, { context: done() })
      $('caption').textContent = text()
      session.taps.push(...fresh)
      step(t)
    }
    // A pause ends the sentence: the local text stays until the big model has read the same taps.
    const solid = taps.filter(x => x.conf > .15)
    if (solid.length && t - solid.at(-1).t > 1600 || taps.length > 200) closeSentence()
  }
  if (document.hidden) return                             // nobody is looking: no drawing
  const fitted = mode === 'type' ? null : guessKeyboard(hands)
  if (fitted) guess = guess ? Object.fromEntries(Object.entries(fitted).map(([k, v]) => [k, guess[k] + (v - guess[k]) * .25])) : fitted
  const tracking = mode !== 'off'
  renderer.draw({ t, source: frame, width: w, height: h, view, tracking, taps, words: result.words,
    text: mode === 'type' || mode === 'idle' ? text() : '',
    quad: mode === 'type' ? detector.quad : guess && hands.length ? (x, y) => project(guess, x, y) : null,
    tips: hands.flatMap(q => [4, 8, 12, 16, 20].map((k, finger) => ({ x: q.p[k][0], y: q.p[k][1], hand: q.side, finger }))) })
  showHands(hands, w)
}

// You need to see whether your fingers are found, also while no keyboard can be drawn.
function showHands(hands, w) {
  const c = $('view').getContext('2d'), u = w / 1280
  c.lineWidth = 3 * u; c.strokeStyle = '#121a30'; c.fillStyle = '#fbfcff'
  for (const { p } of hands) for (const k of [4, 8, 12, 16, 20]) { c.beginPath(); c.arc(p[k][0], p[k][1], 8 * u, 0, Math.PI * 2); c.fill(); c.stroke() }
  const seen = `${hands.length} of 2 hands seen`
  if ($('hands').textContent !== seen) $('hands').textContent = seen
}
function deleteWord() {
  const count = s => s.split(/\s+/).filter(Boolean).length
  result = taps.length ? decoder.decode(taps, { context: done() }) : { text: '', words: [] }
  const n = count(result.text), word = result.text.trim().split(/\s+/).at(-1)
  if (n) { while (taps.length && count(result.text) >= n) { taps.pop(); result = taps.length ? decoder.decode(taps, { context: done() }) : { text: '', words: [] } }; say(`Deleted "${word}".`) }
  else {
    const part = parts.findLast(p => p.text); if (!part) return
    const last = part.text.trim().split(/\s+/).at(-1); cutWord(part)
    if (part.reading) part.cut = (part.cut ?? 0) + 1            // the big model is still reading it: cut its answer too
    const open = queue.find(q => q.part === part)
    if (open) { open.judged.words.pop(); if (!open.judged.words.length) queue.splice(queue.indexOf(open), 1); showDoubt() }
    say(`Deleted "${last}".`)
  }
  $('caption').textContent = text()
}
const cutWord = part => { part.text = part.text.trim().split(/\s+/).slice(0, -1).join(' ') }
const done = () => parts.map(p => p.text).filter(Boolean).join(' ')
const text = () => [done(), result.text].filter(Boolean).join(' ')
const step = t => session?.steps.push({ t, raw: result.raw ?? '', text: text(), words: result.words })

// Accepted text goes into the app that was in front before this page was clicked, never into this browser.
let own, goal
async function helper(body) {
  try {
    const r = await (await fetch('type', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json()
    if (!r.ok) say(r.why)
    return r.ok ? r : null
  } catch { say('Typing into other apps needs the page to be started with "node server.mjs".'); return null }
}
async function sendText(text) {
  if (goal && await helper({ text, pid: goal.pid })) return true
  if (!goal) say('Click into the app where the text should go, then come back and press Accept.')
  return false
}
addEventListener('blur', () => setTimeout(async () => {
  if (!$('into').checked || document.hasFocus()) return
  const front = await helper({ text: '' })
  if (front && front.pid !== own) { goal = front; $('goal').textContent = `Goes into ${front.name}` }
}, 400))

// A sentence stays open until it is accepted. With another app as the goal they wait in line;
// otherwise the newest one takes the place of the last.
let queue = []
const doubt = createDoubt($('doubt'), {
  onChange: t => { queue[0].part.text = t; $('caption').textContent = text() },
  async onAccept(t) {
    const x = queue[0]; if (!x || x.busy) return
    x.busy = true
    if (!$('into').checked || await sendText(t + ' ')) { x.part.text = t; queue.shift(); showDoubt() }
    x.busy = false
  } })
function showDoubt() { queue[0] ? doubt.show(queue[0].judged) : doubt.clear() }
function review(part, judged) {
  if (!judged.words.length) return
  if (!$('into').checked) queue = []
  queue.push({ part, judged }); if (queue.length === 1) showDoubt()
}
const plain = t => ({ words: t.split(/\s+/).filter(Boolean).map(text => ({ text, sure: true, choices: [] })), gaps: [] })
// Opened from server.mjs, the page can also ask the Codex CLI and type into other apps. From any other web server it does neither.
let reader = false, lens = false
fetch('can').then(r => r.ok ? r.json() : {}).catch(() => ({})).then(can => {
  reader = !!can.read; lens = !!can.focus; $('astra').closest('label').hidden = !can.read; $('into').closest('label').hidden = !can.type
})
let era = 0, inTurn = Promise.resolve()                 // answers from before "Clear text" are dropped, the others keep the order of typing
async function closeSentence() {
  const part = { text: result.text }, local = result, sent = taps, context = done(), mine = era, before = inTurn
  let finished; inTurn = new Promise(r => { finished = r })
  taps = []; result = { text: '', words: [] }; parts.push(part)
  let judged = plain(part.text)
  if (reader && $('astra').checked && sent.filter(x => x.conf > .15).length > 3) {
    part.reading = true; say('Reading the sentence…')
    try {
      const r = await fetch('read', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ taps: sent, before: context, vocabulary: $('vocabulary').value, swapped }) })
      const d = await r.json(); if (!r.ok) throw Error(d.error)
      if (mine === era) { part.text = d.text; for (let i = part.cut ?? 0; i > 0; i--) cutWord(part); judged = part.cut ? plain(part.text) : judge(d.text, local, sent); $('caption').textContent = text(); step(now_); say(`Read by ${d.model}. Keep typing.`) }
    } catch (e) { say(`Better reading failed, showing the local text. ${e.message}`) }
    part.reading = false
    if (part.cut) judged = plain(part.text)
  }
  await before
  if (mine === era) review(part, judged)
  finished()
}

// Training: endless sentences on the real keyboard. Every sentence is read first and learned from afterwards,
// so the score is always about typing the model has not seen.
const sentences = fetch('train/sentences.txt').then(r => r.text()).then(t => t.trim().split('\n'))
const worker = new Worker('train/worker.js', { type: 'module' })
let learning = false, waiting = false, pendingModel

function learn(size) {
  if (learning) { waiting = size; return }
  learning = true; $('progress').textContent = 'Learning…'
  worker.postMessage({ size, swapped, camera })
}
worker.onmessage = ({ data }) => {
  learning = false
  const live = mode !== 'off' && frame.width ? [frame.width, frame.height].join() : null
  if (data.camera !== camera || data.model && live && data.model.size.join() !== live) { /* the camera was changed meanwhile */ }
  else if (data.error) $('progress').textContent = `Not learned yet: ${data.error}`
  else {
    model = { ...data.model, turned: $('turn').checked }; pendingModel = true; keysLearned = model.presses
    try { localStorage.setItem(shelf(camera), JSON.stringify(model)) } catch { /* storage full or private window: works until the page closes */ }
    $('type').disabled = $('lessons').disabled = mode === 'off'
    markStep()
    showProgress()
    if (mode !== 'train') say(`Learned from ${keysLearned} keys. Train more, or take the keyboard away and press Type on desk.`)
  }
  if (waiting) { const s = waiting; waiting = false; learn(s) }
}
worker.onerror = e => { learning = false; $('progress').textContent = `Learning failed: ${e.message}` }

const words = s => s.toLowerCase().replace(/[^a-z ]/g, ' ').split(/\s+/).filter(Boolean)
function wordsRight(truth, read) {
  const a = words(truth), b = words(read); let p = [...Array(b.length + 1).keys()]
  for (const x of a) { const q = [p[0] + 1]; b.forEach((y, j) => q.push(Math.min(p[j + 1] + 1, q[j] + 1, p[j] + (x !== y)))); p = q }
  return Math.max(0, 1 - p.at(-1) / Math.max(1, a.length))
}
function showProgress() {
  const s = practice?.scores ?? [], last = s.slice(-10), mean = a => Math.round(100 * a.reduce((x, y) => x + y, 0) / a.length)
  $('progress').textContent = [`${keysLearned.toLocaleString('en')} keys learned`,
    last.length && `reads ${mean(last)}% of your words (last ${last.length} sentences)`,
    s.length > 20 && `first 10: ${mean(s.slice(0, 10))}%`,
    practice?.still && `${practice.phantoms} phantom taps in ${practice.still} s without typing`].filter(Boolean).join(' · ')
}

async function startTraining(desk) {
  clear()
  const all = await sentences, at = Math.floor(Math.random() * all.length)
  practice = { all, at, done: 0, scores: [], phantoms: 0, still: 0, taps: [], finished: [], saveAt: Infinity, desk }
  round = null; mode = 'train'; label(desk ? 'lessons' : 'train', true)
  markStep()
  say(desk ? 'Type each sentence on the bare desk, then keep your hands still until the next one shows. The marker walks along. Typed it badly? Wipe to the left with one hand and start the sentence again.'
    : 'Type each sentence on your real keyboard. Typos are fine. It learns while you type and saves by itself.')
  nextSentence()
}
const NAMES = { train: 'Train', lessons: 'Desk lessons' }
function label(id, on) { $(id).textContent = on ? 'Stop' : NAMES[id]; $(id).setAttribute('aria-pressed', on) }
function stopTraining() {
  saveRound(); mode = 'idle'; $('prompt').hidden = $('read').hidden = true
  label('train', false); label('lessons', false)
  markStep()
  say('Training stopped. Everything is saved in this browser.')
}
const newRound = () => ({ desk: !!practice?.desk, frames: [], presses: [], lines: [], size: [frame.width, frame.height], sentences: 0 })
function nextSentence() {
  const p = practice, still = p.done > 0 && p.done % STILL_EVERY === 0 && !p.rested
  p.rested = p.isStill = still; p.told = false; p.place = 0; p.typed = ''; p.from = now_; p.firstKey = p.lastKey = 0
  p.text = still ? STILL[p.done / STILL_EVERY % STILL.length | 0] : p.all[p.at++ % p.all.length]
  p.endsAt = still ? now_ + STILL_MS : Infinity
  showPrompt()
}
// The next sentence shows at once, so fluent typing loses no key. Reading the finished one happens a moment later.
function finishSentence() {
  const p = practice
  p.finished.push({ typed: p.typed, from: p.firstKey - 60, to: p.lastKey + 60 })
  round.lines.push({ text: p.text, typed: p.typed, from: p.from, to: p.lastKey, ok: true })           // what was asked for, to measure against later
  p.done++
  if (++round.sentences >= PER_ROUND) p.saveAt = now_ + 700
  nextSentence()
}
// A lesson always moves on: a sentence that could not be followed is dropped, never asked for again.
function deskSentence(t) {
  const p = practice, solid = p.taps.filter(x => x.conf > .15 && x.t > p.from), note = text => { $('read').hidden = false; $('read').textContent = text }
  if (!solid.length) { if (t - p.from > 6000) note(`No taps seen yet, ${$('hands').textContent}. Click the sentence to skip it.`); return }
  const quiet = t - solid.at(-1).t, enough = solid.length > p.text.length * .5
  if (quiet < 400 && solid.length > 4) note(`${solid.length} taps seen`)
  if (!(enough && quiet > 1200 || quiet > 4000 || t - solid[0].t > 8000 + 500 * p.text.length)) return
  const all = p.taps.filter(x => x.t > solid[0].t - 100), q = align(all.filter(x => x.conf >= .03), p.text, detector.lag)
  if (enough && q.share > .6) {
    round.presses.push(...q.presses); say(`Followed ${Math.round(100 * q.share)}% of the letters.`)
    p.typed = p.text; p.firstKey = solid[0].t - detector.lag; p.lastKey = solid.at(-1).t - detector.lag
    finishSentence()
  } else skipSentence('Could not follow that one, so it does not count. Here is the next.')
}
function skipSentence(why) {
  const p = practice                                      // these moments may be keys, so they must not count as "no key" either
  round?.presses.push(...p.taps.filter(x => x.conf > .15 && x.t > p.from).map(x => ({ t: x.t - detector.lag, char: 'unknown' })))
  round?.lines.push({ text: p.text, from: p.from, to: now_, ok: false })
  p.taps = []; p.done++; nextSentence(); $('read').hidden = false; $('read').textContent = why
}
function startAgain() {
  const p = practice
  round?.presses.push(...p.taps.filter(x => x.conf > .15 && x.t > p.from).map(x => ({ t: x.t - detector.lag, char: 'unknown' })))
  round?.lines.push({ text: p.text, from: p.from, to: now_, ok: false })
  p.taps = []; p.from = now_; p.place = 0; showPrompt(); $('read').hidden = false; $('read').textContent = 'Wiped. Type this sentence again.'
}
function trainFrame(t, hands) {
  const p = practice
  round ??= newRound(); round.frames.push({ t, hands })
  if (detector) p.taps.push(...detector.push({ t, hands }).filter(x => x.t > wiped))
  if (p.desk && !p.isStill) {
    if (swipe.push({ t, hands }, p.taps.findLast(x => x.conf > .15)?.t)) { wiped = t; return startAgain() }
    const at = reached(p.taps.filter(x => x.conf >= .05 && x.t > p.from), p.text)
    if (at !== p.place) { p.place = at; showPrompt() }        // the marker walks along, as on the real keyboard
  }
  while (p.finished[0] && t > p.finished[0].to + 600) {
    const f = p.finished.shift(), lag = detector?.lag ?? 0
    if (detector && decoder) {
      const read = decoder.decode(p.taps.filter(x => x.t - lag >= f.from && x.t - lag <= f.to)).text
      p.scores.push(wordsRight(f.typed, read)); $('read').hidden = false; $('read').textContent = `It read: ${read || '(nothing)'}`
    }
    p.taps = p.taps.filter(x => x.t - lag > f.to); showProgress()
  }
  if (p.isStill && t >= p.endsAt) {
    if (detector) { p.phantoms += p.taps.filter(x => x.t > p.from + 600).length; p.still += Math.round((STILL_MS - 600) / 1000) }
    p.taps = []; showProgress(); nextSentence()
  } else if (p.desk && !p.isStill) deskSentence(t)
  else if (!p.isStill && p.typed.length > p.text.length * .75 && t - p.lastKey > 1500) finishSentence()   // a skipped letter must not block
  else if (!p.isStill && !p.told && t - Math.max(p.from, p.lastKey) > 7000) {                              // never wait in silence
    p.told = true; $('read').hidden = false
    $('read').textContent = p.typed ? 'Stuck? Press Enter for the next sentence.'
      : 'No key has arrived yet. Click this sentence, then type it on your real keyboard. The bare desk comes in step 3.'
  }
  if (t > p.saveAt) { p.saveAt = Infinity; saveRound() }
  if ((pendingModel || !detector && model) && !p.finished.length && !p.typed && !p.isStill && !p.taps.some(x => x.conf > .15 && x.t > p.from)) {   // never in the middle of a sentence
    detector = createDetector(model, { threshold: .01 }); p.taps = []; pendingModel = false
  }
}
function saveRound() {
  const r = round; round = null
  if (!r || r.presses.length < 20) return
  if (r.desk) deskPractised = true
  addRounds([{ ...r, camera, swapped, turned: $('turn').checked }]).then(() => learn(r.size), e => say(`Could not save this round: ${e.message}`))
}

function showPrompt() {
  const el = $('prompt'), n = practice.desk ? practice.place : practice.typed.length, span = (c, s) => Object.assign(document.createElement('span'), { className: c, textContent: s })
  el.hidden = false
  if (practice.isStill) el.replaceChildren(span('next', practice.text))
  else el.replaceChildren(span('done', practice.text.slice(0, n)), span('next', practice.text[n] ?? ''), practice.text.slice(n + 1))
}

function onKey(e) {
  if (mode !== 'train' || e.metaKey || e.ctrlKey || e.altKey) return
  e.preventDefault()
  if (e.key === 'Escape') return stopTraining()
  if (practice.desk) { if (e.key === ' ') skipSentence('Skipped.'); return }
  const char = e.key.toLowerCase()
  if (e.repeat) return
  if (e.code === 'KeyY' && 'yz'.includes(char) && (char === 'z') !== swapped) { swapYZ(); swapped = !swapped }
  if (practice.isStill) { practice.taps = []; nextSentence() }                // typing through a break simply ends it
  round ??= newRound(); round.presses.push({ t: e.timeStamp, char })
  const p = practice; p.firstKey ||= e.timeStamp; p.lastKey = e.timeStamp
  if (p.told) { p.told = false; $('read').hidden = true }
  if (char === 'backspace') p.typed = p.typed.slice(0, -1)
  else if (char.length === 1) p.typed += char
  if (p.typed.length >= p.text.length || char === 'enter' && p.typed) finishSentence()
  else showPrompt()
}

$('load').onchange = async e => {
  try {
    for (const f of e.target.files) {
      const d = JSON.parse(await f.text())
      if (!Array.isArray(d.rounds) || !d.rounds.every(r => Array.isArray(r.frames) && Array.isArray(r.presses) && Array.isArray(r.size))) throw Error('this is not a Noboard practice file')
      await addRounds(d.rounds)
      if (!!d.rounds.at(-1).swapped !== swapped) { swapYZ(); swapped = !swapped }
      if (mode === 'off') camera = d.rounds.at(-1).camera ?? ''
      learn(d.rounds.at(-1).size)
    }
    say('Loaded. Learning takes a few seconds.')
  } catch (err) { say(`Could not load: ${err.message}`) }
  e.target.value = ''
}

let session

// Nomouse practice: the hand moves a cursor inside this page, see track/point.js. The real mouse is not touched.
let mouse, mouseData
const pad = createPad({ onClose: stopMouse, onAgain: mouseRound })
function startMouse() {
  mode = 'mouse'; mouse = { pointer: createPointer(), rounds: [], cursor: null }
  pad.open(); mouseRound()
}
function mouseRound() {
  const { w, h } = pad.size(), round = createRound({ w, h })
  mouse.cursor ??= { x: w / 2, y: h / 2 }; mouse.round = round
  mouse.rounds.push({ size: [w, h], targets: round.log, frames: [], result: null })
}
function mouseFrame(t, hands) {
  const { w, h } = pad.size(), o = mouse.pointer.push({ t, hands }), rec = mouse.rounds.at(-1), at = mouse.cursor, clamp = (x, b) => Math.max(0, Math.min(b, x))
  at.x = clamp(at.x + o.dx, w); at.y = clamp(at.y + o.dy, h)
  if (rec.result) return
  const active = o.mode === 'point' || o.mode === 'press', s = mouse.round.step(t, at, o.pressed, active)
  rec.result = s.result
  rec.frames.push({ t, late: Math.round(performance.now() - t), mode: o.mode, pressed: o.pressed, gap: o.gap, reach: o.reach, x: Math.round(at.x), y: Math.round(at.y),
    hands: hands.map(h => ({ side: h.side, p: h.p.map(q => q.map(v => Math.round(v * 100) / 100)) })) })
  pad.draw({ t, source: frame, tips: o.hand ? [4, 8, 12, 16, 20].map(k => ({ x: o.hand.p[k][0], y: o.hand.p[k][1] })) : [], cursor: at, mode: o.mode, pinch: o.pinch, ...s })
}
function stopMouse() {
  const m = mouse; mouse = null; mode = 'idle'; if (!m) return
  const rounds = m.rounds.filter(r => r.frames.length > 100), last = rounds.findLast(r => r.result)?.result
  if (rounds.length) mouseData = { camera, size: [frame.width, frame.height], feel, rounds }
  say(last ? `Mouse: ${last.hits} of ${last.of} targets, ${last.reached} reached within 2 seconds. Save data keeps the round as a file.` : 'Mouse practice stopped.')
}

const clear = () => { era++; parts = []; taps = []; result = { text: '', words: [] }; $('caption').textContent = ''; queue = []; showDoubt() }
$('start').onclick = async () => { await halt(); start() }
$('focus').onclick = () => holdFocus(true)
$('camera').onchange = async () => { if (mode === 'off') return; await halt(); start() }
navigator.mediaDevices?.addEventListener?.('devicechange', () => listCameras())
const halt = async () => { if (mode === 'train') stopTraining(); if (mode === 'mouse') { pad.close(); stopMouse() } if (mode === 'type') mode = 'idle' }
$('mouse').onclick = async e => { e.target.blur(); await halt(); startMouse() }
for (const id of ['train', 'lessons']) $(id).onclick = async e => {
  e.target.blur(); const same = mode === 'train' && practice.desk === (id === 'lessons')
  await halt()
  if (!same) startTraining(id === 'lessons')
}
$('type').onclick = async e => {
  e.target.blur(); await halt(); clear()
  if (model.size[0] !== frame.width || model.size[1] !== frame.height) return say('The camera picture changed size. Train again.')
  detector = createDetector(model, { threshold: .01 }); session = null; mode = 'type'; $('reset').disabled = $('save').disabled = false
  markStep()
  say('Type on the desk. The keyboard follows your hands. Wipe to the left with one hand to delete the last word.')
}
$('reset').onclick = clear
$('forget').onclick = async () => {
  if (!confirm('Delete everything this page learned about your typing, for every camera? Press Save data first if you want to keep it.')) return
  await halt(); await forget()
  for (const k of Object.keys(localStorage)) if (k.startsWith(STORE)) localStorage.removeItem(k)
  location.reload()
}
for (const id of ['clean', 'keys']) $(id).onclick = () => { view = id; for (const k of ['clean', 'keys']) $(k).setAttribute('aria-pressed', k === id) }

function download(blob, name) {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name })
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000)
}
const stamp = () => new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')
$('save').onclick = async () => {
  if (mouseData) download(new Blob([JSON.stringify(mouseData)], { type: 'application/json' }), `noboard-mouse-${stamp()}.json`)
  const rounds = await allRounds()
  if (rounds.length) download(new Blob([JSON.stringify({ rounds })], { type: 'application/json' }), `noboard-practice-${stamp()}.json`)
  if (session?.taps.length) download(new Blob([JSON.stringify(session)], { type: 'application/json' }), `noboard-session-${stamp()}.json`)
}

// Two files: the picture with text and keys, and the plain camera picture the film opens with.
let recorders
function recordCanvas(canvas, name) {
  const type = ['video/mp4;codecs=avc1.640028', 'video/mp4', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t)), parts = []
  const r = new MediaRecorder(canvas.captureStream(30), { mimeType: type, videoBitsPerSecond: 12e6 })
  const file = `${name}-${stamp()}.${type.includes('mp4') ? 'mp4' : 'webm'}`
  r.ondataavailable = e => parts.push(e.data)
  r.onstop = () => download(new Blob(parts, { type }), file)
  r.start(1000)
  return { r, file }
}
$('record').onclick = () => {
  const on = !recorders
  if (on) {
    recorders = [recordCanvas($('view'), 'noboard'), recordCanvas(frame, 'noboard-camera')]
    if (session && mode === 'type') { session.video = recorders[1].file; session.videoStart = now_ }
  } else { recorders.forEach(x => x.r.stop()); recorders = null }
  $('record').textContent = on ? 'Stop' : 'Record'; $('record').setAttribute('aria-pressed', on)
}

addEventListener('keydown', onKey)
$('prompt').tabIndex = -1
$('prompt').onclick = () => {
  if (mode !== 'train') return
  if (practice.desk) skipSentence('Skipped.')
  else { window.focus(); $('prompt').focus() }            // brings the keys back when the address bar or a menu had them
}
addEventListener('pagehide', () => mode === 'train' && saveRound())
listCameras().catch(() => {})                           // the model of a camera is loaded when that camera starts
$('vocabulary').value = localStorage.getItem('noboard-words') ?? ''
$('vocabulary').onchange = e => localStorage.setItem('noboard-words', e.target.value)
$('into').onchange = async e => {
  goal = null; $('goal').textContent = ''
  if (!e.target.checked) return
  const front = await helper({ text: '' })                // the page was just clicked, so this is our own browser
  if (!front) { e.target.checked = false; return }
  own = front.pid; say('On. Click into the app where the text should go. Every sentence waits here until you press Accept. Return is never pressed.')
}
for (const id of ['astra']) { $(id).checked = localStorage.getItem('noboard-' + id) === 'on'; $(id).onchange = e => localStorage.setItem('noboard-' + id, e.target.checked ? 'on' : 'off') }
