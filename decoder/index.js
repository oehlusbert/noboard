import { keys, space, distance2, nearest } from './layout.js'
import { search } from './candidates.js'
import { calibration } from './calibration.js'

const letters = keys.filter(k => /[a-z]/.test(k.char))
const alphabet = Object.fromEntries(letters.map((k,i) => [k.char, i]))
const fold = s => s.toLowerCase().replace(/[^a-z]/g, '')
const capital = s => s.charAt(0).toUpperCase() + s.slice(1)

async function load(fetchData) {
  const url = new URL('./english.bin', import.meta.url)
  const data = fetchData ? await fetchData(url) : url.protocol === 'file:' && globalThis.process?.versions?.node
    ? await (await import('node:fs/promises')).readFile(url) : await fetch(url)
  if (data.ok === false) throw Error(`English model: ${data.status}`)
  const buf = new Uint8Array(data.arrayBuffer ? await data.arrayBuffer() : data)
  const end = buf.indexOf(10)
  const [vocab, n] = JSON.parse(new TextDecoder().decode(buf.subarray(0, end)))
  const pairs = new Map(), triples = new Map(), view = new DataView(buf.buffer)
  const offset = end + 1 + 6*n
  for (let i = end+1; i < offset; i += 6)
    pairs.set(view.getUint16(i,true)*65536 + view.getUint16(i+2,true), Math.exp(view.getUint16(i+4,true)/2048))

  for (let i = offset; i < buf.length; i += 8)
    triples.set(view.getUint16(i+4,true)*4294967296 + view.getUint32(i,true), Math.exp(view.getUint16(i+6,true)/2048))

  // Charge the unigram incrementally so common prefixes survive beam pruning.
  const node = (id, letter) => ({ id, letter, children: [], word: 0, mass: 0, cost: 0 })
  const root = node(0,-1), ids = new Map()
  let serial = 1
  for (let i = 1; i < vocab.length; i++) {
    const [form, count] = vocab[i], token = fold(form)
    ids.set(token, i)
    let parent = root
    root.mass += count
    for (const char of token) {
      const letter = alphabet[char]
      let next = parent.children.find(n => n.letter === letter)
      if (!next) parent.children.push(next = node(serial++, letter))
      next.mass += count
      parent = next
    }
    parent.word = i
  }
  function visit(parent) {
    for (const n of parent.children) {
      n.cost = Math.log(parent.mass / n.mass)
      visit(n)
    }
  }
  visit(root)
  const proper = vocab.map(([form]) => /^[A-HJ-Z]|^I[a-z]/.test(form))
  return { root, ids, vocab, pairs, triples, letters, proper }
}

// Fit local per-hand residuals. Use plausible keys only, and shrink estimates
// toward zero for short samples. A sliding window follows slow translation.
function observations(taps) {
  // Broaden the likelihood for entire sequences with poor spatial fit.
  let spread = 0
  const residuals = taps.map(tap => {
    const {x,y,hand,finger} = tap
    if (finger === 0 || !hand) return null
    let best, min = 1.15
    for (const k of keys) {
      if (hand !== k.hand) continue
      const d = distance2(x,y,k) + (finger == null || k.finger === finger ? 0 : .46)
      if (d < min) { min = d; best = k }
    }
    spread += Math.min(min,.8)
    return best && { hand, x:x-best.x, y:y-best.y, weight:tap.conf ?? .8 }
  })
  const sharpness = Math.max(2.35,Math.min(7, 1.36/(spread/taps.length+.065)))
  return taps.map((tap,i) => {
    let dx = 0, dy = 0, total = 2
    for (let j = Math.max(0,i-24); j <= Math.min(i+24,taps.length-1); j++) {
      const r = residuals[j]
      if (!r || r.hand !== tap.hand) continue
      const w = r.weight * (1 - Math.abs(i-j)/25)
      dx += r.x*w
      dy += r.y*w
      total += w
    }
    const x = tap.x - dx/total, y = tap.y - dy/total
    const conf = tap.conf ?? .8
    function cost(k) {
      const d = distance2(x,y,k)
      const hand = tap.hand && k.hand && tap.hand !== k.hand ? 2.2 : 0
      const finger = tap.finger == null || tap.finger === k.finger ? 0 :
        tap.finger === 0 || k === space ? 2.5 : 1.65
      return (d * sharpness + hand + finger) * (.6 + .4*conf)
    }
    const mark = nearest({x,y})
    return { costs: letters.map(cost), space:cost(space), skip:3+5*conf, mark:mark.char, markCost:cost(mark) }
  })
}

const beamWidth = 48
// Keep one alignment per (trie prefix, preceding word). Cheaply discard
// implausible paths before allocating the next beam.
function frontier() {
  const states = new Map()
  let limit = Infinity
  return {
    add(node, prev, cost, history, start) {
      if (cost > limit) return
      limit = Math.min(limit, cost + 11)
      const id = node.id * 65536 + prev
      const old = states.get(id)
      if (!old || old.cost > cost) states.set(id, { node, prev, cost, history, start })
    },
    best() {
      const list = []
      for (const s of states.values()) if (s.cost <= limit) list.push(s)
      return list.sort((a,b) => a.cost-b.cost).slice(0,beamWidth)
    }
  }
}

function decode(model, taps, context, profile, options) {
  if (!taps.length) return { text:'', raw:'', words:[], alternatives:[] }
  const {root, ids, vocab, pairs} = model
  const raw = taps.map(t => nearest(t).char).join('')
  const beginning = !context.trim() || /[.!?]\s*$/.test(context)
  const initial = beginning ? 0 : ids.get(fold(context.trim().split(/\s+/).pop())) ?? -1
  // Distinguish a stream of detector candidates from prefiltered strokes.
  // Keep the wider spatial model for high-confidence and unscored input.
  if (taps.some(t => t.conf < .2)) {
    const confidence = taps.reduce((s,t)=>s+(t.conf ?? .8),0)
    const duration = (taps.at(-1).t-taps[0].t)/1000
    // Sparse isolated peaks can be quite confident during a long silence.
    if (confidence < .2*taps.length || (confidence < .4*taps.length && confidence < duration))
      return { text:'', raw, words:[], alternatives:[] }
    const finals = search(model, taps, initial, profile, options)
    return renderResults(finals, raw, vocab, beginning)
  }
  const obs = observations(taps)
  const beams = Array.from({length:taps.length+2}, frontier)
  beams[0].add(root, initial, 0, null, 0)
  const finals = []
  // Give an unfinished or unknown word a path of its own. Without this,
  // even a single tap is forced into a complete dictionary word.
  function literal(s, i) {
    let node = root, cost = s.cost
    for (let j=i; j<raw.length; j++) {
      const char = raw[j]
      if (!/[a-z']/.test(char)) break
      if (char !== "'") {
        node = node?.children.find(n => n.letter === alphabet[char])
        cost += obs[j].costs[alphabet[char]]
      }
      const end = j+1
      const sep = raw[end]
      if (sep && !/[ ,.?!]/.test(sep)) continue
      const value = raw.slice(i,end)
      const prefix = !sep && node && (!node.word || node.children.length)
      if (!prefix && (node?.word || cost-s.cost > value.length*.42)) break
      const penalty = prefix ? Math.log(root.mass/node.mass)+.8 : 13 + value.length*1.1
      const item = { value, from:i, to:end, cost:cost+penalty,
        last:s.history, mark:sep && sep!==' ' ? sep : '' }
      if (!sep) finals.push(item)
      else beams[end+1].add(root, /[.!?]/.test(sep) ? 0 : -1,
        item.cost+obs[end].markCost,item,end+1)
      break
    }
  }
  function finish(node, prev) {
    const id = node.word
    const prior = vocab[id][1] / root.mass
    const pair = pairs.get(prev*65536 + id) || 0
    const count = vocab[prev]?.[1] || 0
    const prob = pair / (count + 80) + prior * (.14 + 80/(count+80))
    return -Math.log(prob * root.mass / node.mass)
  }

  for (let i = 0; i <= taps.length; i++) {
    const o = obs[i], after = obs[i+1], next = beams[i+1], later = beams[i+2]
    const active = beams[i].best()
    beams[i] = null
    const fresh = active.find(s => s.node === root)
    if (fresh && o && (!i || fresh.history)) literal(fresh,i)
    // A word can end at an observed separator, an inferred one, or EOF.
    function close(s, n, cost) {
      const id = n.word
      if (!id) return
      cost += finish(n, s.prev)
      const item = { id, from:s.start, to:i, cost, last:s.history, mark:'' }
      if (!o) { finals.push(item); return }
      if (o.space < 10) next.add(root,id,cost+o.space,item,i+1)
      if (/[,.?!]/.test(o.mark)) {
        const punct = { ...item, mark:o.mark }
        next.add(root,o.mark === ',' ? id : 0,cost+o.markCost,punct,i+1)
      }
      if (o.space > 1) {
        const gap = taps[i].t - taps[i-1]?.t
        const split = gap > 220 ? 1.6 : 3.1
        for (const child of root.children) {
          const d = o.costs[child.letter]
          if (d < 9) next.add(child,id,cost+split+child.cost+d,item,i)
        }
      }
    }
    for (const s of active) {
      const {node,prev,cost,history,start} = s
      if (node !== root) {
        close(s, node, cost)
        if (o && (o.space < 6 || /[,.?!]/.test(o.mark)))
          for (const a of node.children) if (a.word) close(s, a, cost+a.cost+5)
      } else if (!o && history) finals.push({ ...history, cost })
      if (!o) continue
      const skip = o.mark === "'" ? .4 : node === root && history && o.space < 2 ? .6 : o.skip
      next.add(node,prev,cost+skip,history,node === root ? i+1 : start)
      for (const a of node.children) {
        const ac = cost+a.cost, d = o.costs[a.letter]
        if (d < 13) next.add(a,prev,ac+d,history,start)
        const swap = after ? after.costs[a.letter] : Infinity
        for (const b of a.children) {
          const e = o.costs[b.letter]
          if (e > 9) continue
          // Missing first letter of this pair, or reversed observations.
          next.add(b,prev,ac+b.cost+5+e,history,start)
          if (swap < 9 && swap < d)
            later.add(b,prev,ac+b.cost+3.4+e+swap,history,start)
        }
      }
    }
  }

  return renderResults(finals, raw, vocab, beginning)
}

function renderResults(finals, raw, vocab, beginning) {
  function render(tail) {
    const items = []
    for (let w = tail; w; w = w.last) items.push(w)
    items.reverse()
    let cap = beginning
    const words = items.map(w => {
      const original = raw.slice(w.from,w.to)
      let text = w.value ?? vocab[w.id][0]
      if (!w.value && original.includes("'") && vocab[w.id][2]) text = vocab[w.id][2]
      if (cap) text = capital(text)
      cap = /[.!?]/.test(w.mark)
      return { raw:original, text, tapFrom:w.from, tapTo:w.to,
        corrected: original.toLowerCase() !== text.toLowerCase(),
        score: (w.last?.cost || 0) - w.cost }
    })
    return { words, text:words.map((w,i) => w.text + items[i].mark).join(' ') }
  }
  finals.sort((a,b) => a.cost-b.cost)
  const result = render(finals[0])
  const alternatives = []
  for (const f of finals.slice(1,20)) {
    const {text} = render(f)
    if (text !== result.text && !alternatives.includes(text)) alternatives.push(text)
    if (alternatives.length === 3) break
  }
  return { ...result, raw, alternatives }
}

export async function createDecoder({ fetchData, settings = calibration } = {}) {
  const model = await load(fetchData)
  return { decode: (taps, { context = '' } = {}) => decode(model, taps, context, settings.profile, settings.options) }
}
