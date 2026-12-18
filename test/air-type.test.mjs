import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { readTake } from '../ui/air-type.js'

const proxy = new URL('../private/air-train/proxy/', import.meta.url)
const files = await readdir(proxy).catch(error => {
  if (error.code === 'ENOENT') return []
  throw error
})
const bin = files.find(f => /^10-.*-fit\.bin$/.test(f)) ?? files.find(f => /-(fit|transfer|pose)\.bin$/.test(f))
if (!bin || !files.includes('standin-10.json')) {
  console.log('air typing skipped (private stand-in files absent)')
} else {
  const { createNeuralReader } = await import('../neural/index.js')
  const reader = await createNeuralReader({ weightsUrl: new URL(bin, proxy) })
  const { rounds } = JSON.parse(await readFile(new URL('standin-10.json', proxy), 'utf8'))
  const { text, words, ms } = readTake(reader, rounds[0].frames)
  console.log(`Air stand-in: "${text}" (Read in ${ms} ms)`)
  assert.equal(typeof text, 'string')
  assert.equal(words.map(w => w.text).join(' '), text)
  assert.ok(Number.isFinite(ms) && ms >= 0)
}
