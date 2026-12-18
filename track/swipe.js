// A quick wipe to the left with one hand: delete. The whole hand travels, fast, nearly level, was calm before
// and stops inside the picture, so reaching for something else is not a wipe. The other hand has to stay
// on the desk and keep still, and the wipe starts next to it: a hand that comes back from the mouse also moves left and stops.
// Hands in, true on the frame where the wipe is certain. No DOM.
export const wipe = { far: 1.3, within: 420, level: .6, calm: .45, before: 200, pause: 700, keep: 900, stop: 260, after: 15000, other: .5, near: 4 }   // palm widths and ms
export function createSwipe(f = wipe) {
  const tracks = { L: [], R: [] }; let last = -Infinity, open = null
  return { push({ t, hands }, typedAt = t) {
    let hit = null
    if (open) {                                                                                             // the way is done: does the hand stop here?
      const h = hands.find(q => q.side === open.side), a = tracks[open.side]
      if (!h || hands.length < 2 || t - open.t > f.stop + 240) open = null
      else if (t - open.t >= f.stop / 2 && a.length > 3) {
        const b = a.findLast(q => q.t <= t - 90), e = a.at(-1)
        if (b && Math.hypot(e.c[0] - b.c[0], e.c[1] - b.c[1]) < .35 * e.size) { const o = open; open = null; last = t; tracks.L.length = tracks.R.length = 0; return o }
      }
    }
    for (const { side, p } of hands) {
      const a = tracks[side], c = [0, 1].map(i => (p[0][i] + p[5][i] + p[9][i] + p[17][i]) / 4), size = Math.hypot(p[5][0] - p[17][0], p[5][1] - p[17][1])
      if (a.length && t - a.at(-1).t > 150) a.length = 0                                                  // the hand was away: a new one is not a wipe
      a.push({ t, c, size }); while (a[0].t < t - f.keep) a.shift()
      if (open || t - last < f.pause || t - typedAt > f.after) continue
      const unit = a.map(q => q.size).sort((x, y) => x - y)[a.length >> 1]
      for (let i = a.length - 2; i > 0 && t - a[i].t <= f.within; i--) {
        const dx = (c[0] - a[i].c[0]) / unit, dy = (c[1] - a[i].c[1]) / unit
        if (dx > -f.far || Math.abs(dy) > f.level * -dx) continue
        const calm = a.filter(q => q.t <= a[i].t && q.t >= a[i].t - f.before)                             // it rested where the wipe began
        if (calm.length > 1 && t - a[0].t > f.before && calm.every(q => Math.hypot(q.c[0] - a[i].c[0], q.c[1] - a[i].c[1]) < f.calm * unit)) { hit = { side, from: a[i].t }; break }
      }
      if (hit) break
    }
    if (hit) {
      const b = tracks[hit.side === 'L' ? 'R' : 'L'], w = b.filter(q => q.t >= hit.from), e = w.at(-1), a = tracks[hit.side].find(q => q.t >= hit.from)
      if (hands.length === 2 && w.length > 2 && b[0].t <= hit.from && Math.hypot(a.c[0] - e.c[0], a.c[1] - e.c[1]) < f.near * e.size && a.size > .6 * e.size && w.every(q => Math.hypot(q.c[0] - e.c[0], q.c[1] - e.c[1]) < f.other * e.size)) open = { ...hit, t }
    }
    return null
  } }
}
