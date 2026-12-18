import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {loadWeights,forward} from './net.js'
import {loadEnglish,beam} from './decode.js'
import {existsSync} from 'node:fs'

// The frozen test needs trained weights and held-out sentences that are not in the repository.
if (!existsSync(new URL('./c920.bin',import.meta.url)) || !existsSync(new URL('../private/local-reader-rl/split.json',import.meta.url))) {
  console.log('neural test skipped (weights or private test files absent)')
  process.exit(0)
}
const {score} = await import('../private/local-llm-2026-12-18/score.mjs')

const read = file => JSON.parse(readFileSync(new URL('../private/'+file,import.meta.url)))
const split = read('local-reader-rl/split.json')
const expected = read('local-reader-rl/out-test.json')
const questions = read('max/q-new.json')
const rounds = read('max/practice1.json').rounds
const ids = split.exports['max/practice1.json'].ids
const samples = split.windows.test.map(({record,first,stop,target},i) => {
  assert.equal(questions[i].target,target)
  return rounds[ids.indexOf(record)].frames.slice(first,stop)
})
assert.equal(samples.reduce((n,f) => n+f.length,0),9164)
const [model,lm] = await Promise.all([loadWeights(),loadEnglish()])
const predict = frames => beam(lm,forward(model,frames,false),false)[0].text
samples.slice(0,4).forEach(predict)
const start = performance.now()
const guesses = samples.map(predict)
const ms = (performance.now()-start)/samples.length
const {pct,n,full} = score(questions,(_,i) => guesses[i])
const reference = expected.map(x => x.guess)
const same = guesses.filter((g,i) => g === reference[i]).length
console.log(`${Math.round(pct*n/100)}/${n} words right (${pct.toFixed(2)}%), ${full}/36 perfect, ${same}/36 identical to Python, ${ms.toFixed(2)} ms/sentence warm`)
assert.deepEqual(guesses,reference)

// Exercise the page-facing adapter separately. Presentation adds capitalization.
const {createNeuralReader,forCamera,readSession} = await import('./index.js')
const reader = await createNeuralReader({desk:false})
const results = samples.map(frames => reader.read(frames,''))
assert.deepEqual(results.map(r => r.text.toLowerCase()),reference)
for (const r of results) {
  assert.equal(r.text,r.words.map(w => w.text).join(' '))
  assert(r.words.every(w => w.confidence > 0 && w.confidence <= 1 && Number.isFinite(w.score)))
  assert(r.words.every(w => w.tapFrom >= 0 && w.tapFrom <= w.tapTo && w.tapTo <= r.raw.length))
  assert(r.alternatives.length <= 3 && !r.alternatives.includes(r.text))
}
assert.equal(reader.read([]).text,'')
assert.equal(reader.read([{t:1,hands:[]}]).text,'')
const url = new URL('./c920.bin',import.meta.url)
assert.equal(await forCamera(url,'MacBook desk camera',[1280,960]),null)
const fallback = { decode: (taps,{context}) => ({taps,context}) }
assert.deepEqual(readSession(null,fallback,[],[],'old'),{taps:[],context:'old'})
const taps = samples[0].filter((_,i) => i%5 === 0).map(f => ({t:f.t,conf:.9}))
const live = readSession(reader,null,samples[0],taps,'')
assert(live.words.length && live.words.every(w=>w.tapFrom <= w.tapTo && w.tapTo <= taps.length))
console.log('Reader API 36/36 after case folding, word ranges, confidence, empty input and fallback PASS')
