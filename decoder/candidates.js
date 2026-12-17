// Cost of observing a candidate relative to discarding it. The detector
// supplies odds, the key model adds evidence from position and finger.
function observe(tap, table, {bias,conf,space,sharp}) {
  const p = Math.min(.98, Math.max(.005, tap.conf ?? .8))
  const odds = Math.log(p/(1-p))
  const thumb = tap.finger === 0 || (tap.finger == null && tap.y > 2.5)
  const finger = tap.finger + (tap.hand === 'R' ? 5 : 0)
  const costs = table.map(row => {
    const d = (tap.x-row[0])**2 + (tap.y-row[1])**2
    const f = tap.hand && tap.finger != null ? row[3+finger] : 1
    // A broad component allows occasional reaches with another finger.
    const density = Math.exp(-sharp*d)*(.2+.8*f) + .04*Math.exp(-d)
    return -Math.log((1-row[2])*density) - bias - conf*Math.min(odds,1.5)
  })
  return { thumb, costs, best:Math.min(...costs), space: -space-conf*odds, t:tap.t }
}

// Inter-key time depends on where a space falls. The long tail represents
// pauses. A short gap gives much less room for unobserved keystrokes.
function interval(dt, mean, width, missed) {
  const z = (dt-mean-155*missed)/Math.sqrt(width*width+4600*missed)
  return Math.min(z < 0 ? 14 : 4.5, .5*z*z) + .32*missed
}

function language(model, node, prev, before) {
  const { vocab, root, pairs, triples } = model
  const id = node.word
  const uni = vocab[id][1]/root.mass
  const count = vocab[prev]?.[1] || 0
  const pair = pairs.get(prev*65536 + id) || 0
  let prob = .07*uni + (pair+25*uni)/(count+25)
  if (pair && before >= 0) {
    const prefix = before*65536+prev
    const tri = triples.get(prefix*65536+id)
    if (tri) prob += .65*tri/(60+(pairs.get(prefix) || 0))
  }
  // The trie has already paid for the prefix. Chunks can start mid-sentence,
  // so use less context at the beginning. Downweight proper names, which
  // are unusually frequent in the training corpus.
  return Math.log(node.mass / vocab[id][1]) - (prev === 0 ? .4 : 1)*Math.log(prob / uni)
    + (model.proper[id] ? 2 : 0)
}

export function search(model, taps, initial, calibration, options) {
  const {root, letters} = model
  const {lm, timing} = options
  const table = letters.map(k => calibration[k.char])
  const miss = table.map(row => -Math.log(row[2]))
  const obs = taps.map(t => observe(t,table,options))
  let active = [{ node:root, prev:initial, cost:0, history:null, start:0, last:-1 }]
  const finals = []
  for (let i=0; i<=obs.length; i++) {
    const o = obs[i]
    const states = new Map()
    const starts = o && !o.thumb ? root.children.filter(a=>o.costs[a.letter]<1) : []
    let limit = Infinity
    function add(node, prev, cost, history, start, last) {
      if (cost > limit) return
      limit = Math.min(limit,cost+7)
      const id = node.id*65536+prev
      // Sum probability for competing alignments of the same words.
      // Keep the better alignment as the representative for timing.
      const old = states.get(id)
      if (!old || old.cost > cost) {
        if (old && old.history === history) cost -= Math.log1p(Math.exp(cost-old.cost))
        states.set(id,{node,prev,cost,history,start,last})
      } else if (old.history === history) old.cost -= Math.log1p(Math.exp(old.cost-cost))
    }
    // Bound the fan-out when the next character could start any word.
    let roots = 0
    for (const s of active) {
      const {node, prev, cost, history, start, last} = s
      const gap = last < 0 || !o ? 0 : (o.t-obs[last].t || 155)
      const fresh = node === root
      if (fresh && ++roots>3) continue
      // Skipping costs zero because observe() scored use relative to skip.
      if (o) add(node,prev,cost,history,fresh ? i+1 : start,last)
      else if (fresh && history) finals.push({...history,cost})
      // Terminate on a thumb, at EOF, or infer a lost space in a long gap.
      if (!fresh && (!o || o.thumb || gap >= 180)) {
        const close = (n, score, lost) => {
          if (!n.word) return
          score += lm*language(model,n,prev,history?.last?.id ?? (history ? initial : -1))
          if (score > limit+7) return
          const item = {id:n.word, from:start, to:i, cost:score, last:history, mark:''}
          if (!o) finals.push(item)
          else if (o.thumb) {
            add(root,n.word,score+o.space+timing*interval(gap,110,52,lost),item,i+1,i)
          } else {
            const split = score+3+timing*interval(gap,340,110,lost)
            for (const a of starts) add(a,n.word,split+lm*a.cost+o.costs[a.letter],item,i,i)
          }
        }
        close(node,cost,0)
        if (!o || gap>120) for (const a of node.children) {
          const ca = cost+lm*a.cost+miss[a.letter]
          close(a,ca,1)
          if (gap>260 && o.thumb) for (const b of a.children)
            close(b,ca+lm*b.cost+miss[b.letter],2)
        }
      }
      if (!o || o.thumb || o.best > 2) continue
      const sameHand = last >= 0 && taps[last].hand === taps[i].hand
      const sameFinger = sameHand && taps[last].finger === taps[i].finger
      const mean = fresh ? 235 : sameFinger ? 219 : sameHand ? (taps[i].hand === 'R' ? 195 : 150) : 122
      const width = fresh ? 108 : sameHand ? 71 : 63
      const direct = last < 0 ? 0 : timing*interval(gap,mean,width,0)
      const one = last < 0 ? 0 : timing*interval(gap,fresh?235:145,width,1)
      const two = gap < 275 ? Infinity : timing*interval(gap,fresh?235:145,width,2)
      for (const a of node.children) {
        const ca = cost+lm*a.cost
        const d = o.costs[a.letter]
        if (d < 2) add(a,prev,ca+d+direct,history,start,i)
        if (ca+one+o.best+miss[a.letter] > limit) continue
        const lost = ca+miss[a.letter]
        for (const b of a.children) {
          const cb = lost+lm*b.cost
          const e = o.costs[b.letter]
          if (e < 2) add(b,prev,cb+e+one,history,start,i)
          if (cb+two+o.best+miss[b.letter] > limit) continue
          for (const c of b.children) {
            const f = o.costs[c.letter]
            if (f < 1) add(c,prev,cb+miss[b.letter]+lm*c.cost+f+two,history,start,i)
          }
        }
      }
    }
    active = []
    for (const s of states.values()) if (s.cost<=limit) active.push(s)
    active.sort((a,b)=>a.cost-b.cost)
    if (active.length > 48) active.length = 48
  }
  return finals
}
