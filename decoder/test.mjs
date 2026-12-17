import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createDecoder } from './index.js'
import { byChar } from './layout.js'
import { bucket } from './corpus.mjs'

const decoder = await createDecoder({ fetchData: readFile })
function type(text) {
  return [...text].map((c,i) => {
    const {x,y,hand,finger} = byChar[c]
    return {x,y,hand:hand || 'R',finger,t:i*115,conf:.9}
  })
}
const examples = [
  ['', ''], ['c','C'], ['ca','Ca'], ['can','Can'], ['can w','Can w'],
  ['i will meet you tomorow.', 'I will meet you tomorrow.'],
  ['the waterr is cold.', 'The water is cold.'],
  ['we went to teh store.', 'We went to the store.'],
  ['meetme at the station.', 'Meet me at the station.'],
  ["we'll be there", "We'll be there"],
  ['hello, how are you?', 'Hello, how are you?'],
  ['we should go now. i will drive!', 'We should go now. I will drive!'],
  ['for dinner', 'for dinner', 'We went out']
]
for (const [raw,expected,context] of examples) {
  const result = decoder.decode(type(raw),{context})
  assert.equal(result.text,expected)
  assert.equal(result.raw,raw)
  assert(!result.alternatives.includes(expected))
  let end = 0
  for (const w of result.words) {
    assert(w.tapFrom>=end && w.tapFrom<w.tapTo && w.tapTo<=raw.length)
    assert.equal(w.raw,raw.slice(w.tapFrom,w.tapTo))
    assert.equal(w.corrected,w.text.toLowerCase()!==w.raw)
    assert(Number.isFinite(w.score))
    end = w.tapTo
  }
}
assert.equal(bucket('One more thing.'),bucket('ONE MORETHING!'))
console.log(`${examples.length} decoder cases, word spans and split normalization OK`)

const noisy = type('see you later')
noisy.splice(2,0,{...byChar.b,conf:.01,t:160})
assert.equal(decoder.decode(noisy).text,'See you later')
assert.equal(decoder.decode(noisy).raw,'sebe you later')
const idle = noisy.map(t=>({...t,conf:.02}))
assert.deepEqual(decoder.decode(idle),{raw:'sebe you later',text:'',words:[],alternatives:[]})

console.log('Low-confidence distractor and silence OK')
