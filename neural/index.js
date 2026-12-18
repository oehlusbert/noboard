import {loadWeights,forward} from './net.js'
import {beam,greedy,loadEnglish} from './decode.js'
import {segment} from './segment.js'

const empty = () => ({text:'',raw:'',words:[],alternatives:[]})

// Map each boundary of the winning sequence to the other sequence along
// an edit-distance alignment. Insertions shouldn't lower every later word.
function align(a,b) {
  const d = Array.from({length:a.length+1},() => new Uint32Array(b.length+1))
  for (let j = 0; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++) {
    d[i][0] = i
    for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i-1][j]+1,d[i][j-1]+1,d[i-1][j-1]+(a[i-1] !== b[j-1]))
  }
  const ends = new Uint32Array(a.length+1), matches = new Uint8Array(a.length)
  let i = a.length, j = b.length
  while (i) {
    ends[i] = j
    if (j && d[i][j] === d[i-1][j-1]+(a[i-1] !== b[j-1])) {
      matches[i-1] = Number(a[i-1] === b[j-1])
      i--; j--
    } else if (d[i][j] === d[i-1][j]+1) i--
    else j--
  }
  return {ends,matches}
}

function render(finals,raw,context,times,taps) {
  const best = finals[0].text
  if (!best) return empty()
  const tokens = best.split(' '), support = new Float64Array(tokens.length)
  let sum = 0
  for (const f of finals) {
    const mass = Math.exp(f.score-finals[0].score)
    const {matches} = align(tokens,f.text.split(' '))
    for (let i = 0; i < support.length; i++) support[i] += matches[i]*mass
    sum += mass
  }
  const beginning = !context.trim() || /[.!?]\s*$/.test(context)
  function display(text) {
    const s = text.replace(/\bi\b/g,'I')
    return beginning ? s.charAt(0).toUpperCase()+s.slice(1) : s
  }
  const text = display(best), alternatives = finals.slice(1,4).map(f => display(f.text))
  const {ends} = align(best,raw)
  let offset = 0
  // Without detector taps, ranges index raw CTC characters. With taps,
  // use the closest detection to each greedy onset for the correction chip.
  function tapIndex(j) {
    if (!taps?.length) return j
    if (j >= raw.length) return taps.length
    const t = times[j]
    let k = 0
    while (k+1 < taps.length && Math.abs(taps[k+1].t-t) <= Math.abs(taps[k].t-t)) k++
    return k
  }
  const words = text.split(' ').map((word,i) => {
    const a = ends[offset], b = ends[offset+word.length]
    offset += word.length+1
    const original = raw.slice(a,b).trim(), confidence = support[i]/sum
    const tapFrom = tapIndex(a), tapTo = a < b ? tapIndex(b-1)+1 : tapFrom
    return {text:word,raw:original,tapFrom,tapTo,corrected:original !== tokens[i],
      score:Math.log(confidence),confidence}
  })
  return {text,raw,words,alternatives}
}

export async function createNeuralReader({weightsUrl,desk=true} = {}) {
  const model = await loadWeights(weightsUrl)
  const lm = await loadEnglish()
  function read(frames,options = '') {
    if (!frames?.length || !frames.some(f => f.hands.length)) return empty()
    const {context='',taps} = typeof options === 'string' ? {context:options} : options
    const p = forward(model,frames,desk)
    const times = [], raw = greedy(p,times,frames)
    if (!raw) return empty()
    return render(beam(lm,p,desk,context),raw,context,times,taps)
  }
  return {read,desk,metadata:model.metadata}
}

// Safe to call at camera changes. Never use another camera's learned geometry.
export async function forCamera(weightsUrl,camera,size) {
  if (!weightsUrl) return null
  try {
    const reader = await createNeuralReader({weightsUrl})
    const meta = reader.metadata
    if ((meta.camera ?? 'HD Pro Webcam C920 (046d:0892)') !== camera) return null
    if ((meta.size ?? [1280,720]).join() !== size.join()) return null
    return reader
  } catch (e) {
    console.warn('Using tap decoder',e)
    return null
  }
}

export function readSession(neural,decoder,frames,taps,context = '') {
  if (!neural) return decoder.decode(taps,{context})
  return neural.read(segment(frames,taps,neural.desk),{context,taps})
}
