// Learns what a tap looks like for one person and one camera, from typing on a real keyboard.
// Pure: frames and key presses in, model out. No DOM, so it also runs in node.
// Frame: { t: ms, hands: [{ side: "L"|"R", p: [[x, y] * 21] }] }, pixels, typist's view (fingers point up).
import { byChar } from '../decoder/layout.js'
import { calibration } from '../decoder/calibration.js'
import { trainBoost, boostScore } from './boost.js'

const TIP = [4, 8, 12, 16, 20], PALM = [5, 9, 13, 17]
const STEP = 1000 / 30, PAST = 6, FUTURE = 5, W = PAST + FUTURE + 1   // looks 167 ms ahead: that is the delay
const END = FUTURE * STEP
const median = a => Float64Array.from(a).sort()[a.length >> 1]

function solve(A, b) {                                  // Gaussian elimination, b may have several columns
  const n = A.length, M = A.map((r, i) => [...r, ...b[i]])
  for (let i = 0; i < n; i++) {
    let p = i
    for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r
    ;[M[i], M[p]] = [M[p], M[i]]
    for (let r = i + 1; r < n; r++) {
      const f = M[r][i] / M[i][i]
      if (f) for (let c = i; c < M[i].length; c++) M[r][c] -= f * M[i][c]
    }
  }
  const X = M.map(r => r.slice(n))
  for (let i = n - 1; i >= 0; i--) for (let c = 0; c < X[i].length; c++) {
    for (let k = i + 1; k < n; k++) X[i][c] -= M[i][k] * X[k][c]
    X[i][c] /= M[i][i]
  }
  return X
}
function ridge(X, Y, penalty) {
  const n = X[0].length, A = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => i === j ? penalty[i] : 0))
  const B = Array.from({ length: n }, () => Y[0].map(() => 0))
  X.forEach((x, r) => { for (let i = 0; i < n; i++) { for (let j = 0; j < n; j++) A[i][j] += x[i] * x[j]; Y[r].forEach((y, c) => { B[i][c] += x[i] * y }) } })
  return solve(A, B)
}

// The keyboard follows the palm. Slowly while typing, or every reach would read as the home row;
// quickly once the hand has clearly moved somewhere else. Same code for teaching and typing.
const palmOf = p => [0, 1].map(ax => (p[0][ax] + p[5][ax] + p[9][ax] + p[13][ax] + p[17][ax]) / 5)
function follower({ unit, follow }) {
  let at, last, away = 0
  return (p, t) => {
    const to = palmOf(p), dt = Math.min(100, t - (last ?? t)); last = t; at ??= to
    away = Math.hypot(to[0] - at[0], to[1] - at[1]) > 1.5 * unit ? away + dt : 0
    const k = 1 - Math.exp(-dt / (away > 200 ? 120 : follow))
    return at = at.map((v, i) => v + (to[i] - v) * k)
  }
}

// track: [{ t, p, home }] of one hand, home = where the follower has the palm.
function covered(track, i) {                            // no long hole where the hand was lost
  const t = track[i].t
  if (track[0].t > t - PAST * STEP - 20 || track.at(-1).t < t + END - 20) return false
  for (let j = i; j > 0 && track[j].t > t - PAST * STEP; j--) if (track[j].t - track[j - 1].t > 110) return false
  for (let j = i; j < track.length - 1 && track[j].t < t + END; j++) if (track[j + 1].t - track[j].t > 110) return false
  return true
}
// Window around frame i, evenly spaced in time: five tips, the palm, then the middle joint of each finger.
function windowOf(track, i, unit) {
  const t0 = track[i].t, X = [], Y = []
  let j = i; while (j > 0 && track[j].t > t0 - PAST * STEP) j--
  const idx = []
  for (let w = 0; w < W; w++) {
    const t = t0 + (w - PAST) * STEP
    while (j < track.length - 2 && track[j + 1].t < t) j++
    idx.push([track[j], track[j + 1] ?? track[j], track[j + 1] ? Math.max(0, Math.min(1, (t - track[j].t) / (track[j + 1].t - track[j].t))) : 0])
  }
  for (let k = 0; k < 11; k++) {
    const get = (p, ax) => k > 5 ? p[TIP[k - 6] - 2][ax] : k < 5 ? p[TIP[k]][ax] : (p[5][ax] + p[9][ax] + p[13][ax] + p[17][ax]) / 4
    X.push(idx.map(([a, b, f]) => (get(a.p, 0) * (1 - f) + get(b.p, 0) * f) / unit)); Y.push(idx.map(([a, b, f]) => (get(a.p, 1) * (1 - f) + get(b.p, 1) * f) / unit))
  }
  const speed = X.map((x, k) => x.slice(1).map((v, w) => Math.hypot(v - x[w], Y[k][w + 1] - Y[k][w])))
  return { X, Y, speed, home: track[i].home.map(v => v / unit) }
}
function features({ X, Y, speed, home }, f, side) {
  const out = [f, side === 'L' ? 0 : 1], c = PAST, others = [1, 2, 3, 4].filter(k => k !== f)
  for (let w = 0; w < W; w++) if (w !== c) {
    out.push(X[f][w] - X[f][c], Y[f][w] - Y[f][c], X[f][w] - X[5][w] - X[f][c] + X[5][c], Y[f][w] - Y[5][w] - Y[f][c] + Y[5][c])
  }
  for (let w = 0; w < W - 1; w++) {
    const o = others.map(k => speed[k][w])
    out.push(speed[f][w], (o[0] + o[1] + o[2] + (o[3] ?? 0)) / o.length, Math.max(...o), Math.min(...o), speed[5][w])
  }
  for (let w = 1; w < W; w++) { const j = f + 6; out.push(X[f][w] - X[j][w] - X[f][c] + X[j][c], Y[f][w] - Y[j][w] - Y[f][c] + Y[j][c]) }
  out.push(X[f][c] - X[f + 6][c], Y[f][c] - Y[f + 6][c], ...[f - 1, f + 1].flatMap(n => n >= 0 && n < 5 ? [X[f][c] - X[n][c], Y[f][c] - Y[n][c]] : [0, 0]))
  out.push(X[f][c] - home[0], Y[f][c] - home[1], X[f][c] - X[5][c], Y[f][c] - Y[5][c])
  return out
}

// Fingertip relative to the followed palm, to key units: smooth map plus an offset per finger.
const basis = (x, y, s, f) => {
  const L = s === 'L' ? 1 : 0, u = x / 4, v = y / 4
  const hand = [1, u, v, u * v, u * u, v * v]
  return [...hand.map(q => q * L), ...hand.map(q => q * (1 - L)), ...['L', 'R'].flatMap(h => [1, 2, 3, 4].map(k => h === s && k === f ? 1 : 0))]
}
const PENALTY = [...[1e-3, 1e-2, 1e-2, .5, .5, .5], ...[1e-3, 1e-2, 1e-2, .5, .5, .5], ...Array(8).fill(1)]
const place = (M, b) => [0, 1].map(c => b.reduce((s, v, i) => s + v * M[i][c], 0))
const relative = (fr, f, unit) => [(fr.p[TIP[f]][0] - fr.home[0]) / unit, (fr.p[TIP[f]][1] - fr.home[1]) / unit]

export const project = (d, x, y) => ({ x: d.ox + x * d.ux + y * d.vx, y: d.oy + x * d.uy + y * d.vy })
// Before teaching: a keyboard laid under the eight fingertips as if they rested on the home row. For show only.
export function guessKeyboard(hands) {
  const l = hands.find(h => h.side === 'L'), r = hands.find(h => h.side === 'R')
  if (!l || !r) return null
  const pts = [[l, 3.25, -1], [r, 6.25, 1]].flatMap(([h, x, d]) => [1, 2, 3, 4].map(f => [x + d * (f - 1), ...h.p[TIP[f]]]))
  const [mk, mx, my] = [0, 1, 2].map(i => pts.reduce((q, p) => q + p[i], 0) / 8)
  const slope = i => pts.reduce((q, p) => q + (p[0] - mk) * p[i], 0) / pts.reduce((q, p) => q + (p[0] - mk) ** 2, 0)
  const ux = slope(1), uy = slope(2), vx = -uy * .8, vy = ux * .8
  return { ux, uy, vx, vy, ox: mx - mk * ux - vx, oy: my - mk * uy - vy }
}

// QWERTZ: the two keys trade places, everything else stays.
export function swapYZ() {
  const { y, z } = byChar, p = calibration.profile
  ;[p.y, p.z] = [p.z, p.y]
  for (const k of ['x', 'y', 'hand', 'finger']) [y[k], z[k]] = [z[k], y[k]]
}

function tracksOf(frames, opts) {
  return Object.fromEntries(['L', 'R'].map(s => {
    const go = follower(opts)
    return [s, frames.flatMap(f => f.hands.filter(h => h.side === s).map(h => ({ t: f.t, p: h.p, home: go(h.p, f.t) })))]
  }))
}
function nearestFrame(track, t) {
  let lo = 0, hi = track.length - 1
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (track[m].t <= t) lo = m; else hi = m }
  return t - track[lo].t < track[hi].t - t ? lo : hi
}

// rounds: [{ frames, presses: [{ t, char }] }]
export function train(rounds, size, { follow = 1500, trees = 500 } = {}) {
  const spans = []
  for (const { frames } of rounds) for (const f of frames) for (const h of f.hands) spans.push(Math.hypot(h.p[5][0] - h.p[17][0], h.p[5][1] - h.p[17][1]))
  if (!spans.length) throw Error('No hands were visible while teaching.')
  const unit = median(spans) / 2.6, R = rounds.map(r => ({ ...r, tracks: tracksOf(r.frames, { unit, follow }) })).filter(r => r.tracks.L.length > 50 && r.tracks.R.length > 50)
  if (!R.length) throw Error('Both hands must be visible while teaching.')
  const speedAt = (tr, t, f) => { const i = nearestFrame(tr, t); return i ? Math.hypot(tr[i].p[TIP[f]][0] - tr[i - 1].p[TIP[f]][0], tr[i].p[TIP[f]][1] - tr[i - 1].p[TIP[f]][1]) / unit : 0 }
  const each = fn => R.forEach(r => r.presses.forEach(p => { const key = byChar[p.char]; if (key) fn(r, p, key) }))
  // Camera delay: a finger flies to the key and stops. Take the shift with the sharpest stop.
  let lag = 0, best = -Infinity
  for (let l = -20; l <= 250; l += 10) {
    let m = 0; each((r, p, k) => { if (k.finger) m += Math.min(1, speedAt(r.tracks[k.hand], p.t + l - 70, k.finger)) - Math.min(1, speedAt(r.tracks[k.hand], p.t + l + 15, k.finger)) })
    if (m > best) { best = m; lag = l }
  }
  // Space: the thumb that moves before the press.
  const move = { L: 0, R: 0 }
  each((r, p, k) => { if (!k.finger) for (const s of ['L', 'R']) move[s] += Math.min(1, speedAt(r.tracks[s], p.t + lag - 60, 0)) })
  const thumb = move.L > move.R ? 'L' : 'R'
  const taps = []
  each((r, p, key) => {
    const t = p.t + lag, s = key.finger ? key.hand : thumb, i = nearestFrame(r.tracks[s], t)
    if (Math.abs(r.tracks[s][i].t - t) < 40) taps.push({ r, t, key, s, f: key.finger })
  })
  const letters = taps.filter(p => p.f)
  if (letters.length < 60) throw Error('Too few key presses with the hands in view.')
  // Nobody types by the book: alternate between the map and which finger was really on the key.
  const tipAt = (p, s, f) => { const tr = p.r.tracks[s]; return relative(tr[nearestFrame(tr, p.t)], f, unit) }
  let map
  for (let round = 0; round < 4; round++) {
    map = ridge(letters.map(p => basis(...tipAt(p, p.s, p.f), p.s, p.f)), letters.map(p => [p.key.x, p.key.y]), PENALTY)
    if (round < 3) for (const p of letters) {
      let low = Infinity
      for (const s of ['L', 'R']) for (let f = 1; f < 5; f++) {
        const [x, y] = place(map, basis(...tipAt(p, s, f), s, f)), c = Math.hypot(x - p.key.x, y - p.key.y) + (s === p.key.hand && f === p.key.finger ? 0 : .6)
        if (c < low) { low = c; [p.s, p.f] = [s, f] }
      }
    }
  }
  const X = { finger: [], thumb: [] }, y = { finger: [], thumb: [] }, w = { finger: [], thumb: [] }
  R.forEach(r => {
    const other = r.presses.filter(p => !byChar[p.char]).map(p => p.t + lag)  // backspace, shift: finger unknown
    for (const s of ['L', 'R']) {
      const tr = r.tracks[s], mine = [0, 1, 2, 3, 4].map(f => taps.filter(p => p.r === r && p.s === s && p.f === f).map(p => p.t))
      for (let i = 0; i < tr.length; i++) {
        if (!covered(tr, i) || other.some(t => Math.abs(t - tr[i].t) < 90)) continue
        let win
        for (let f = 0; f < 5; f++) {
          if (!f && s !== thumb) continue
          let near = Infinity; for (const t of mine[f]) near = Math.min(near, Math.abs(t - tr[i].t))
          const yes = near <= 17
          if (!yes && near <= 50) continue              // the edge of a tap is neither yes nor no
          const keep = f ? 4 : 2
          if (!yes && (i + f) % keep) continue          // plenty of "no": keep a share and weigh it up
          win ??= windowOf(tr, i, unit)
          const g = f ? 'finger' : 'thumb'
          X[g].push(features(win, f, s)); y[g].push(yes ? 1 : 0); w[g].push(yes ? 1 : keep)
        }
      }
    }
  })
  const err = letters.map(p => { const [a, b] = place(map, basis(...tipAt(p, p.s, p.f), p.s, p.f)); return Math.hypot(a - p.key.x, b - p.key.y) })
  // For drawing: where the keys lie relative to each followed palm.
  const draw = Object.fromEntries(['L', 'R'].map(s => {
    const q = letters.filter(p => p.s === s), m = ridge(q.map(p => [p.key.x - 4.5, p.key.y - 1, 1]), q.map(p => tipAt(p, p.s, p.f).map(v => v * unit)), [.1, .1, 1e-6])
    return [s, m]
  }))
  const borrowed = taps.filter(p => p.r.borrowed).length
  return { version: 4, borrowed, size, unit, lag, follow, thumb, map, draw, presses: taps.length, error: median(err),
    finger: trainBoost(X.finger, y.finger, w.finger, { trees, rate: .07, columns: .25 }), tap: y.thumb.some(Boolean) ? trainBoost(X.thumb, y.thumb, w.thumb, { trees, rate: .07, columns: .25 }) : null }
}

export function createDetector(model, { threshold = .05, sameFinger = 85, other = 45 } = {}) {
  const { unit } = model, tracks = { L: [], R: [] }, go = { L: follower(model), R: follower(model) }
  const seen = { L: -Infinity, R: -Infinity }
  let pool = [], done = -Infinity, drawn
  return {
    lag: model.lag,
    quad: (kx, ky) => drawn ? project(drawn, kx, ky) : { x: NaN, y: NaN },
    push(frame) {
      for (const h of frame.hands) seen[h.side] = frame.t
      const typing = frame.t - Math.min(seen.L, seen.R) < 400   // one hand away at the mouse: nobody is typing
      for (const h of frame.hands) {
        const a = tracks[h.side]
        a.push({ t: frame.t, p: h.p, home: go[h.side](h.p, frame.t) })
        while (a[0].t < frame.t - 900) a.shift()
        const i = a.findLastIndex(f => f.t <= frame.t - END + 5)
        if (i < 0 || a[i].scored || !covered(a, i)) continue
        a[i].scored = true
        if (!typing) continue
        const win = windowOf(a, i, unit)
        for (let f = 0; f < 5; f++) {
          const m = f ? model.finger : h.side === model.thumb ? model.tap : null
          if (!m) continue
          const conf = boostScore(m, features(win, f, h.side))
          if (conf < threshold) continue
          const [x, y] = f ? place(model.map, basis(...relative(a[i], f, unit), h.side, f)) : [4.5, 3]
          pool.push({ t: a[i].t, x, y, finger: f, hand: h.side, conf })
        }
      }
      const L = tracks.L.at(-1)?.home, Rr = tracks.R.at(-1)?.home
      if (L && Rr) {                                    // one straight keyboard through what both hands say
        const P = [['L', 0, 1, L], ['L', 4, 1, L], ['L', 2, 0, L], ['R', 5, 1, Rr], ['R', 9, 1, Rr], ['R', 7, 0, Rr]].map(([s, kx, ky, home]) => {
          const b = [kx - 4.5, ky - 1, 1], m = model.draw[s]; return { kx, ky, x: home[0] + b.reduce((q, v, i) => q + v * m[i][0], 0), y: home[1] + b.reduce((q, v, i) => q + v * m[i][1], 0) } })
        const m = ridge(P.map(p => [p.kx, p.ky, 1]), P.map(p => [p.x, p.y]), [1e-6, 1e-6, 1e-6])
        drawn = { ux: m[0][0], uy: m[0][1], vx: m[1][0], vy: m[1][1], ox: m[2][0], oy: m[2][1] }
      }
      // A tap is final once nothing stronger can still arrive next to it.
      const settled = frame.t - END - sameFinger, out = []
      const clash = (a, b) => Math.abs(a.t - b.t) < (a.hand === b.hand && a.finger === b.finger ? sameFinger : other)
      for (const p of pool) if (p.t <= settled && p.t > done && !pool.some(q => q !== p && q.conf > p.conf && clash(p, q))) out.push(p)
      pool = pool.filter(p => p.t > settled - 2 * sameFinger); done = settled
      return out.sort((a, b) => a.t - b.t)
    },
  }
}

// On the bare desk no key says what was pressed, but the sentence is known. Lays the taps along the sentence.
// Returns a press per matched letter, and how much of the sentence was matched.
export function align(taps, text, lag) {
  const chars = [...text.toLowerCase()].filter(c => byChar[c]), n = taps.length, m = chars.length
  const cost = (a, c) => {
    const k = byChar[c]
    if (!a.finger !== !k.finger) return 9
    return a.finger ? Math.min(7, ((a.x - k.x) ** 2 + (a.y - k.y) ** 2) / .35) - a.conf : -a.conf
  }
  const D = Array.from({ length: n + 1 }, () => new Float64Array(m + 1)), from = Array.from({ length: n + 1 }, () => new Uint8Array(m + 1))
  for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) if (i || j) {
    const skip = i ? D[i - 1][j] + .3 + 2.5 * taps[i - 1].conf : Infinity, miss = j ? D[i][j - 1] + 2.5 : Infinity
    const hit = i && j ? D[i - 1][j - 1] + cost(taps[i - 1], chars[j - 1]) : Infinity
    D[i][j] = Math.min(skip, miss, hit); from[i][j] = D[i][j] === hit ? 0 : D[i][j] === skip ? 1 : 2
  }
  const presses = [], missed = []
  for (let i = n, j = m; i || j;) {
    if (from[i][j] === 0 && i && j) { presses.unshift({ t: taps[i - 1].t - lag, char: chars[j - 1] }); i--; j-- }
    else if (from[i][j] === 1 && i) i--
    else { missed.unshift(i ? taps[i - 1].t - lag + 90 : taps[0]?.t - lag ?? 0); j-- }
  }
  // A letter nobody saw was still typed around here: mark the moment as unknown rather than as "no tap".
  return { share: m ? presses.length / m : 0, presses: [...presses, ...missed.map(t => ({ t, char: 'unknown' }))].sort((a, b) => a.t - b.t) }
}

// While the sentence is still being typed: how many of its characters are done. Same costs as align, but the end is open,
// so letters that nobody saw are passed over as soon as later ones fit.
export function reached(taps, text) {
  const at = [...text.toLowerCase()].flatMap((c, i) => byChar[c] ? [[c, i]] : []), m = at.length
  if (!taps.length || !m) return 0
  let row = Float64Array.from({ length: m + 1 }, (_, j) => j * 2.5)
  for (const a of taps) {
    const next = new Float64Array(m + 1); next[0] = row[0] + .3 + 2.5 * a.conf
    for (let j = 1; j <= m; j++) {
      const k = byChar[at[j - 1][0]], cost = !a.finger !== !k.finger ? 9 : a.finger ? Math.min(7, ((a.x - k.x) ** 2 + (a.y - k.y) ** 2) / .35) - a.conf : -a.conf
      next[j] = Math.min(row[j] + .3 + 2.5 * a.conf, next[j - 1] + 2.5, row[j - 1] + cost)
    }
    row = next
  }
  let best = 0; for (let j = 1; j <= m; j++) if (row[j] < row[best]) best = j
  return best ? at[best - 1][1] + 1 : 0
}
