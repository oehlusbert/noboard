// One practice round: small targets, one after the other. Says how many were hit, how fast, and how many clicks went beside.
export function createRound({ w, h, of = 20, r = 12, limit = 8000, random = Math.random }) {
  const log = []; let n = 0, target, inside = 0, hit = null, slip = null, slips = 0, ticks = 0, first
  const place = t => {
    const old = target; let x, y, tries = 0
    do { x = 60 + random() * (w - 120); y = 90 + random() * (h - 220) } while (old && Math.hypot(x - old.x, y - old.y) < 150 && tries++ < 50)
    target = { x, y, r, since: t }; inside = 0; n++; log.push({ x, y, since: t, reached: null, hit: null, slips: 0 })
  }
  return { log, step(t, cursor, pressed, active) {
    if (first === undefined) { if (!active) return { target: null, hit, slip, n: 0, of, result: null }; first = t; place(t) }   // the clock starts with the hand
    ticks++
    const now = log.at(-1), on = target && Math.hypot(cursor.x - target.x, cursor.y - target.y) <= target.r
    if (target) {
      inside = on ? inside || t : 0
      if (inside && now.reached === null && t - inside >= 150) now.reached = inside - target.since
      if (pressed) {
        if (on) { now.hit = t - target.since; now.reached ??= now.hit; hit = { x: target.x, y: target.y, t } }
        else { slips++; now.slips++; slip = { x: cursor.x, y: cursor.y, t } }
      }
      if (now.hit !== null || t - target.since > limit) { if (n < of) place(t); else target = null }
    }
    const hits = log.filter(q => q.hit !== null), times = hits.map(q => q.hit).sort((a, b) => a - b)
    const result = target ? null : { hits: hits.length, of, medianMs: times[times.length >> 1] ?? null, reached: log.filter(q => q.reached !== null && q.reached < 2000).length, slips, fps: Math.round(ticks / (t - first) * 1000) }
    return { target, hit, slip, n, of, result }
  } }
}
