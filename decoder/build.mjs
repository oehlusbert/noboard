// Tatoeba contributors, https://tatoeba.org, CC BY 2.0 FR.
// Derived vocabulary, casing and adjacent token counts only.
import { writeFileSync } from 'node:fs'
import { corpus, fold } from './corpus.mjs'

const vocab = new Map()
const pairs = new Map()
const stride = 2 ** 21
let rows = 0
const sentences = []
for (const { text, bucket } of corpus()) {
  const tokens = text.match(/[A-Za-z]+(?:'[A-Za-z]+)*/g) || []
  if (bucket < 5) continue // 0..3 test, 4 development
  rows++
  let prev = 0
  const sentence = [0]
  for (const token of tokens) {
    const key = fold(token)
    if (key.length > 24) { prev = -1; sentence.push(-1); continue }
    let entry = vocab.get(key)
    if (!entry) {
      entry = { id: vocab.size + 1, key, count: 0, upper: 0, inside: 0, forms: new Map() }
      vocab.set(key, entry)
    }
    const form = token.toLowerCase()
    entry.forms.set(form, (entry.forms.get(form) || 0) + 1)
    entry.count++
    if (prev > 0) {
      entry.inside++
      if (token[0] !== form[0]) entry.upper++
    }
    if (prev >= 0) {
      const pair = prev * stride + entry.id
      pairs.set(pair, (pairs.get(pair) || 0) + 1)
    }
    prev = entry.id
    sentence.push(prev)
  }
  sentences.push(sentence)
}

// Slurs occur in the sentences, but a reader that guesses must never offer one.
const NEVER = /^(nigg|negro|fagg|kike|chink|retard|whore|slut|tranny|cunt)/
const words = [['', rows]]
const ids = new Uint16Array(vocab.size + 1)
for (const entry of [...vocab.values()].sort((a,b) => b.count - a.count)) {
  if (words.length >= 48000 || entry.count < 4) break
  if (NEVER.test(entry.key)) continue
  if (entry.key.length === 1 && !['i','a'].includes(entry.key)) continue
  ids[entry.id] = words.length
  const forms = [...entry.forms].sort((a,b) => b[1] - a[1])
  let form = forms[0][0]
  if (entry.upper > Math.max(2, entry.inside * .75) || /^i('|$)/.test(form))
    form = form[0].toUpperCase() + form.slice(1)
  const variant = !form.includes("'") && forms.find(([s,n]) => s.includes("'") && n >= 4)
  words.push(variant ? [form, entry.count, variant[0]] : [form, entry.count])
}

// Each record is (previous ID, next ID, log count), little endian.
const records = []
for (const [pair, count] of pairs) {
  if (count < 2) continue
  const from = Math.floor(pair / stride), to = pair % stride
  if ((from === 0 || ids[from]) && ids[to]) records.push([ids[from], ids[to], count])
}
records.sort((a,b) => b[2] - a[2])
const n = Math.min(850000, records.length)
const triples = new Map()
for (const sentence of sentences) {
  let a = -1, b = -1
  for (const original of sentence) {
    const c = original === 0 ? 0 : ids[original] || -1
    if (a >= 0 && b > 0 && c > 0) {
      const key = (a * 65536 + b) * 65536 + c
      triples.set(key, (triples.get(key) || 0) + 1)
    }
    a = b
    b = c
  }
}
const common = [...triples].filter(([,count]) => count >= 3).sort((a,b) => b[1]-a[1])
const head = Buffer.from(JSON.stringify([words,n]) + '\n')
const buf = Buffer.alloc(n * 6)
for (let i = 0; i < n; i++) {
  const [a,b,count] = records[i]
  buf.writeUInt16LE(a, i*6)
  buf.writeUInt16LE(b, i*6+2)
  buf.writeUInt16LE(Math.round(2048 * Math.log(count)), i*6+4)
}
const num = Math.min(common.length, Math.floor((7550000-head.length-buf.length)/8))
const tri = Buffer.alloc(num*8)
for (let i = 0; i < num; i++) {
  const [key,count] = common[i]
  tri.writeUIntLE(key, i*8, 6)
  tri.writeUInt16LE(Math.round(2048 * Math.log(count)), i*8+6)
}
const model = Buffer.concat([head, buf, tri])
if (model.length > 7600000) throw Error('model over budget')
writeFileSync(new URL('english.bin', import.meta.url), model)
console.log({ rows, trigrams: num, words: words.length - 1, bigrams: n, bytes: model.length })
