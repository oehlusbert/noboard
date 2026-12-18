// The detector follows each palm. Match the shape of the hands, not the space between them.
import { byChar } from '../decoder/layout.js'

const sides = ['L', 'R'], palm = [0, 5, 9, 13, 17], points = [...palm, 8, 12, 16, 20]
const median = a => Float64Array.from(a).sort()[a.length >> 1]
const mean = a => a.reduce((s, v) => s + v, 0) / a.length

function shape(samples, reduce) {
  if (!samples.L.length || !samples.R.length) return null
  return Object.fromEntries(sides.map(s => [s, samples[s][0].map((_, i) =>
    [0, 1].map(k => reduce(samples[s].map(p => p[i][k]))))]))
}

export function homeShape(rounds) {
  const samples = { L: [], R: [] }
  for (const { presses, frames } of rounds) {
    if (!frames.length) continue
    let i = 0
    for (const { t, char } of presses) {
      if (!/^[asdfjkl]$/.test(char)) continue
      // The stop follows the key by about 50 to 80 ms. The other hand may be reaching.
      const at = t + 60, side = byChar[char].hand
      while (i + 1 < frames.length && Math.abs(frames[i + 1].t - at) < Math.abs(frames[i].t - at)) i++
      const hand = frames[i].hands.find(h => h.side === side)
      if (hand && Math.abs(frames[i].t - at) < 60) samples[side].push(hand.p)
    }
  }
  return shape(samples, median)
}

export function restShape(frames) {
  const samples = { L: [], R: [] }
  for (const { hands } of frames) {
    const pair = sides.map(s => hands.find(h => h.side === s))
    if (pair.every(Boolean)) pair.forEach(h => samples[h.side].push(h.p))
  }
  return shape(samples, mean)
}

// Compare with the first picture so a slow slide also restarts the count.
export function stillTogether(hands, first = hands) {
  return sides.every(s => {
    const p = hands.find(h => h.side === s)?.p, q = first.find(h => h.side === s)?.p
    if (!p || !q) return false
    const limit = .25 * Math.hypot(q[5][0] - q[17][0], q[5][1] - q[17][1])
    return points.every(i => Math.hypot(p[i][0] - q[i][0], p[i][1] - q[i][1]) < limit)
  })
}

// Each hand can turn independently on the desk. Give the palm more weight since fingers spread.
function fit(p, q) {
  const weight = i => palm.includes(i) ? 4 : 1
  const total = points.reduce((v, i) => v + weight(i), 0)
  const centre = a => [0, 1].map(k => points.reduce((v, i) => v + weight(i) * a[i][k], 0) / total)
  const [x, y] = centre(p), [u, v] = centre(q)
  let dot = 0, cross = 0, norm = 0
  for (const i of points) {
    const dx = p[i][0] - x, dy = p[i][1] - y, du = q[i][0] - u, dv = q[i][1] - v
    dot += weight(i) * (dx * du + dy * dv)
    cross += weight(i) * (dx * dv - dy * du)
    norm += weight(i) * (dx * dx + dy * dy)
  }
  const a = dot / norm, b = cross / norm
  if (!Number.isFinite(a + b) || !Math.hypot(a, b)) return null
  return { a, b, x: u - a * x + b * y, y: v - b * x - a * y }
}

export function fitSimilarity(src, dst) {
  if (!src || !dst) return null
  const L = fit(src.L, dst.L), R = fit(src.R, dst.R)
  return L && R ? { L, R } : null
}

export function mapRound(round, T, { size, camera } = round) {
  const frames = round.frames.map(({ t, hands }) => ({ t, hands: hands.map(({ side, p }) => {
    const { a, b, x, y } = T[side]
    return { side, p: p.map(([u, v]) => [a * u - b * v + x, b * u + a * v + y]) }
  }) }))
  return { frames, presses: round.presses, size, desk: round.desk, camera }
}
