// Small gradient-boosted trees for yes/no questions. Enough for a few ten thousand rows, trains in seconds.
const BINS = 32
export function trainBoost(X, y, weight, { trees = 160, rate = .1, depth = 5, l2 = 5, minHess = 2, columns = .4, seed = 1 } = {}) {
  const n = X.length, d = X[0].length
  let s = seed; const random = () => ((s = Math.imul(s ^ s >>> 15, 2246822519) + 0x9e3779b9 | 0) >>> 0) / 2 ** 32
  const cuts = [], binned = []
  const sample = Array.from({ length: Math.min(n, 4000) }, (_, i) => Math.floor(i * n / Math.min(n, 4000)))
  for (let j = 0; j < d; j++) {
    const v = Float64Array.from(sample, i => X[i][j]).sort(), c = []
    for (let b = 1; b < BINS; b++) { const q = v[Math.floor(b * v.length / BINS)]; if (q !== c.at(-1)) c.push(q) }
    cuts.push(c)
    const col = new Uint8Array(n)
    for (let i = 0; i < n; i++) { let lo = 0, hi = c.length; while (lo < hi) { const m = (lo + hi) >> 1; if (X[i][j] >= c[m]) lo = m + 1; else hi = m } col[i] = lo }
    binned.push(col)
  }
  let pos = 0, all = 0
  for (let i = 0; i < n; i++) { pos += weight[i] * y[i]; all += weight[i] }
  const base = Math.log(pos / (all - pos)), F = new Float64Array(n).fill(base), g = new Float64Array(n), h = new Float64Array(n), forest = []
  const G = new Float64Array(BINS), H = new Float64Array(BINS)
  for (let t = 0; t < trees; t++) {
    for (let i = 0; i < n; i++) { const p = 1 / (1 + Math.exp(-F[i])); g[i] = weight[i] * (p - y[i]); h[i] = weight[i] * p * (1 - p) }
    const cols = []; for (let j = 0; j < d; j++) if (random() < columns) cols.push(j)
    const grow = (rows, level) => {
      let sg = 0, sh = 0
      for (const i of rows) { sg += g[i]; sh += h[i] }
      let best = 1e-3, bj = -1, bb = 0
      if (level < depth && sh > 2 * minHess) for (const j of cols) {
        G.fill(0); H.fill(0); const col = binned[j]
        for (const i of rows) { G[col[i]] += g[i]; H[col[i]] += h[i] }
        let lg = 0, lh = 0
        for (let b = 0; b < cuts[j].length; b++) {
          lg += G[b]; lh += H[b]; const rh = sh - lh
          if (lh < minHess || rh < minHess) continue
          const gain = lg * lg / (lh + l2) + (sg - lg) ** 2 / (rh + l2) - sg * sg / (sh + l2)
          if (gain > best) { best = gain; bj = j; bb = b }
        }
      }
      if (bj < 0) { const v = -rate * sg / (sh + l2); for (const i of rows) F[i] += v; return +v.toFixed(5) }
      const L = [], R = [], col = binned[bj]
      for (const i of rows) (col[i] <= bb ? L : R).push(i)
      return [bj, +cuts[bj][bb].toPrecision(6), grow(L, level + 1), grow(R, level + 1)]
    }
    forest.push(grow(Array.from({ length: n }, (_, i) => i), 0))
  }
  return { base, forest }
}
export function boostScore(m, x) {
  let z = m.base
  for (let n of m.forest) { while (typeof n !== 'number') n = x[n[0]] < n[1] ? n[2] : n[3]; z += n }
  return 1 / (1 + Math.exp(-z))
}
