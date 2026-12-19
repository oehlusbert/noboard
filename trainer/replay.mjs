// The held-out windows contain positions and times only.
import fs from 'node:fs'
import { createDetector, train, swapYZ } from '../track/learn.js'
import { createDecoder } from '../decoder/index.js'
import { labelled } from '../train/store.js'
import { forCamera } from '../neural/index.js'
import { loadWeights, forward } from '../neural/net.js'
import { beam, loadEnglish } from '../neural/decode.js'
import { question } from '../read/prompt.js'

function unpack(r) {
  function view(str, Type) {
    const b = Buffer.from(str, 'base64')
    return new Type(b.buffer, b.byteOffset, b.byteLength / Type.BYTES_PER_ELEMENT)
  }
  const times = view(r.t, Float64Array), xy = view(r.xy, Float32Array)
  const frames = Array.from(times, (t, j) => {
    const hands = []
    for (let i = 0; i < 2; i++) {
      const o = 84 * j + 42 * i
      if (Number.isFinite(xy[o])) hands.push({ side: 'LR'[i],
        p: Array.from({ length: 21 }, (_, k) => [xy[o+2*k], xy[o+2*k+1]]) })
    }
    return { t, hands }
  })
  return { frames, desk: r.desk, presses: r.hints?.map(([t, char]) => ({ t, char })) || [] }
}

const { fit, held, camera, size, swapped, astra } = JSON.parse(fs.readFileSync(0, 'utf8'))
const samples = held.map(unpack)
if (fit) {
  // Follow train/worker.js on the eligible sentence windows.
  if (swapped.at(-1)) swapYZ()
  const mine = fit.reverse().map(unpack), desk = mine.filter(r => r.desk)
  const enough = desk.reduce((n, r) => n + labelled(r), 0) > 2000
  let frames = 0
  const rounds = []
  for (const r of enough ? desk : mine) if (frames < 60000) {
    rounds.push(...Array(r.desk && !enough ? 3 : 1).fill(r))
    frames += r.frames.length
  }
  const model = train(rounds, size), decoder = await createDecoder()
  const taps = samples.map(r => {
    const detector = createDetector(model, { threshold: .01 })
    // Advance the clock so the last peaks leave the suppression queue.
    const end = { t: r.frames.at(-1).t + 350, hands: [] }
    return [...r.frames, end].flatMap(f => detector.push(f))
  })
  const guesses = taps.map(t => decoder.decode(t).text)
  const prompts = astra && taps.map((items, i) => {
    if (items.length > 400 || !items.every(t => [t.t, t.x, t.y, t.finger, t.conf].every(Number.isFinite)))
      throw Error('Invalid tap data')
    return question(items, '', '', swapped[i] === true)
  })
  console.log(JSON.stringify({ guesses, prompts }))
} else {
  const file = process.argv[2]
  const model = await loadWeights(file), lm = await loadEnglish()
  const reader = await forCamera(file, camera, size)
  if (!reader) throw Error('forCamera rejected the weights')
  const guesses = samples.map(r => beam(lm, forward(model, r.frames))[0].text)
  const api = samples.map(r => reader.read(r.frames).text.toLowerCase())
  console.log(JSON.stringify({ guesses, api }))
}
