import { ABC } from './features.js'
import { bytes } from './net.js'

// Same Tatoeba counts as decoder/index.js. Its loader is private. This trie
// uses CTC character indices and the frozen beam.cpp smoothing and penalties.
let language
export function loadEnglish() {
  return language ??= build().catch(e => { language = undefined; throw e })
}
async function build() {
  const b = await bytes(new URL('../decoder/english.bin',import.meta.url))
  const end = b.indexOf(10)
  const [vocab,n] = JSON.parse(new TextDecoder().decode(b.subarray(0,end)))
  const pairs = new Map(), triples = new Map(), view = new DataView(b.buffer)
  const offset = end+1+6*n
  for (let i = end+1; i < offset; i+=6)
    pairs.set(view.getUint16(i,true)*65536+view.getUint16(i+2,true),Math.exp(view.getUint16(i+4,true)/2048))
  for (let i = offset; i < b.length; i+=8)
    triples.set(view.getUint16(i+4,true)*4294967296+view.getUint32(i,true),Math.exp(view.getUint16(i+6,true)/2048))

  let nodes = 0
  const node = (prefix = '') => ({ id:nodes++,prefix,child:[], word:0, mass:0, logp:0 })
  const root = node(), ids = new Map()
  for (let i = 1; i < vocab.length; i++) {
    const token = fold(vocab[i][0])
    let q = root
    for (const letter of token) q = q.child[ABC.indexOf(letter)] ??= node(q.prefix+letter)
    q.word = i
    ids.set(token,i)
  }
  function visit(q) {
    if (q.word) q.mass = vocab[q.word][1]
    q.child.forEach(child => { visit(child); q.mass += child.mass })
    q.child.forEach(child => { child.logp = Math.log(child.mass/q.mass) })
  }
  visit(root)
  const proper = vocab.map(([word]) => /^[A-HJ-Z]|^I[a-z]/.test(word))
  function close(s) {
    const w = s.node.word, uni = vocab[w][1]/root.mass
    const pair = pairs.get(s.prev*65536+w) || 0
    let p = .07*uni+(pair+25*uni)/(vocab[s.prev][1]+25)
    if (pair && s.before >= 0) {
      const pairKey = s.before*65536+s.prev
      p += .65*(triples.get(pairKey*65536+w) || 0)/(60+(pairs.get(pairKey) || 0))
    }
    return Math.log(p*root.mass/s.node.mass)-1.5*proper[w]
  }
  return { root, close, ids, nodes }
}
const fold = s => s.toLowerCase().replace(/[^a-z]/g,'')
const finger = [0,0,4,1,2,2,2,1,1,6,7,6,7,8,6,6,8,9,4,1,3,1,6,1,3,3,6,4]
function gap(a,b,dt,desk) {
  let mu, sd
  if (!a) { mu = desk ? 8 : 3; sd = desk ? 3 : 1.55 }
  else if (b === 1) { mu = desk ? 4 : 3.3; sd = 1.95 }
  else if (a === 1) { mu = desk ? 8 : 7; sd = 3 }
  else if (a === b) { mu = 5.5; sd = 1.85 }
  else if (finger[a] === finger[b]) { mu = 7; sd = 2.15 }
  else if ((finger[a] < 5) !== (finger[b] < 5)) { mu = desk ? 4.3 : 3.6; sd = 2.1 }
  else { mu = desk || finger[a] >= 5 ? 6 : 4.6; sd = 2.25 }
  const z = (dt-mu)/sd
  return Math.min(z > 0 ? 3.5 : 6,.5*z*z)
}

export function greedy(p,times,frames) {
  let text = '', last = 0
  for (let i = 0; i < p.length; i+=28) {
    let c = 0
    for (let j = 1; j < 28; j++) if (p[i+j] > p[i+c]) c = j
    if (c && c !== last && (c !== 1 || text)) {
      text += ABC[c]
      times?.push(frames[i/28].t)
    }
    last = c
  }
  return text.trim()
}

// Only the top 128 survive. Partition in place, avoiding a full sort per frame.
function prune(a) {
  let l = 0, r = a.length-1
  while (l < r && r >= 128) {
    const pivot = a[(l+r)>>1].mass
    let i = l, j = r
    while (i <= j) {
      while (a[i].mass > pivot) i++
      while (a[j].mass < pivot) j--
      if (i <= j) {
        const tmp = a[i]
        a[i++] = a[j]
        a[j--] = tmp
      }
    }
    if (j >= 128) r = j
    else if (i < 128) l = i
    else break
  }
  if (a.length > 128) a.length = 128
}

// Each prefix carries two masses. Repeated labels can extend only the blank
// branch. Merging paths also averages the last onset for the timing prior.
export function beam({root,close,ids,nodes}, p, desk = true, context = '') {
  const prev = /[.!?]\s*$/.test(context) ? 0 : ids.get(fold(context.trim().split(/\s+/).pop())) || 0
  // Intern histories at spaces. A history ID and a trie node uniquely
  // identify the full prefix, so no string copying in the frame loop.
  const history = [''], words = new Map(), held = new Map()
  let active = [{id:0,node:root,prev,before:-1,last:0,blank:1,letter:0,when:0}]
  const T = p.length/28, odds = new Float64Array(28), cs = new Int32Array(28)
  let total = 0
  for (let t = 0; t < T; t++) {
    let k = 0
    for (let c = 1; c < 28; c++) {
      odds[c] = Math.fround(p[28*t+c]/p[28*t])
      if (odds[c] > .00003) cs[k++] = c
    }
    const next = []
    held.clear()
    let high = 1
    for (const s of active) {
      const sum = s.blank+s.letter, repeat = s.letter*odds[s.last]
      held.set(s.id*nodes+s.node.id,next.length)
      next.push({id:s.id,node:s.node,prev:s.prev,before:s.before,last:s.last,
        blank:sum,letter:repeat,when:s.when,mass:sum+repeat})
    }
    for (const s of active) {
      for (let j = 0; j < k; j++) {
        const c = cs[j], space = c === 1, child = s.node.child[c]
        if (space ? !s.node.word : !child) continue
        const prob = (c === s.last ? s.blank : s.blank+s.letter)*odds[c]
        if (prob < high*1e-8) continue
        const l = space ? close(s)-.5 : child.logp+3.125
        const a = prob*Math.exp(l-.65*gap(s.last,c,t-s.when,desk))
        high = Math.max(a,high)
        if (a <= high*1e-7) continue
        let id = s.id
        const node = space ? root : child
        if (space) {
          const key = id*65536+s.node.word
          let i = words.get(key)
          if (i === undefined) {
            i = history.push(history[id]+s.node.prefix+' ')-1
            words.set(key,i)
          }
          id = i
        }
        // Two extensions of different prefixes cannot coincide. Only
        // a hold can have produced this exact prefix earlier in this step.
        const index = held.get(id*nodes+node.id)
        if (index !== undefined) {
          const old = next[index]
          old.when = (old.when*old.mass+t*a)/(old.mass+a)
          old.letter += a
          old.mass += a
        } else next.push({id,node,prev:space ? s.node.word : s.prev,
          before:space ? s.prev : s.before,last:c,blank:0,letter:a,when:t,mass:a})
      }
    }
    prune(next)
    active = next
    let norm = 0
    for (const s of active) norm = Math.max(norm,s.mass)
    total += Math.log(norm)
    for (const s of active) { s.blank /= norm; s.letter /= norm }
  }
  const finals = active.map(s => {
    let score = total+Math.log(s.blank+s.letter)
    if (!desk) score -= .65*Math.min(5,.35*(T-1-s.when)**2)
    if (s.node !== root) score += s.node.word ? close(s) : -12
    return {text:(history[s.id]+s.node.prefix).trimEnd(),score}
  }).sort((a,b) => b.score-a.score || (a.text < b.text ? 1 : -1))
  const results = []
  for (const f of finals) {
    if (f.text && !results.some(r => r.text === f.text)) results.push(f)
    if (results.length === 12) break
  }
  return results.length ? results : [{text:greedy(p),score:0}]
}
