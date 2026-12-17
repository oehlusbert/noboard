// Nomouse: one hand as a mouse. Fist with the index finger out = the cursor follows, like a finger on a trackpad:
// the movement counts, not the place. Thumb to middle finger = press. Hands in, movement and press out. No DOM.
export const feel = {
  on: .45, off: .3,            // how far the index sticks out beyond middle and ring, in palm widths. Typing stays under .22 (99.9 % of 36,000 pictures)
  hold: 130, rest: 150,        // ms: pose must last this long to start; no press this soon after
  close: .32, open: .45,       // thumb to middle finger, in palm widths
  slow: 160, fast: 1000,       // screen pixels per palm width of hand movement, for a slow and a fast hand
  calm: .5, quick: 6,          // palm widths a second that count as slow and fast
  back: 100, drag: .18, lost: 200,
}
const dist = (p, a, b) => Math.hypot(p[a][0] - p[b][0], p[a][1] - p[b][1])
const clamp = x => Math.max(0, Math.min(1, x))

export function createPointer(f = feel) {
  let palm, pose = 0, on = false, since = 0, seen = -Infinity, armed = false, down = false, held = 0, last, v = [0, 0], at, trail = [], hand
  const stop = () => { on = down = armed = false; pose = 0; at = undefined; trail = [] }
  const reach = p => (dist(p, 8, 5) - Math.max(dist(p, 12, 9), dist(p, 16, 13))) / dist(p, 5, 17)
  return { push({ t, hands }) {
    const out = (mode, more) => ({ mode, dx: 0, dy: 0, pinch: 0, pressed: false, released: false, down, hand, ...more })
    const was = down, dt = Math.min(.1, (t - (last ?? t)) / 1000); last = t
    // The hand that points, else the one used before.
    const h = hands.length > 1 ? hands.slice().sort((a, b) => reach(b.p) - reach(a.p))[0] : hands[0]
    if (!h) {
      if (t - seen > f.lost) stop()
      at = undefined; hand = null
      return out(on ? 'point' : 'away', { released: was && !down })
    }
    if (hand && hand.side !== h.side) at = undefined
    hand = h; seen = t
    const p = h.p, size = dist(p, 5, 17); palm = palm ? palm + (size - palm) * .1 : size
    const r = reach(p)
    if (r > (on ? f.off : f.on)) { pose ||= t; if (!on && t - pose >= f.hold) { on = true; since = t; at = undefined; trail = []; armed = false } }
    else { pose = 0; if (on) stop() }
    if (!on) return out('rest', { released: was })

    const gap = Math.min(dist(p, 4, 10), dist(p, 4, 11), dist(p, 4, 12)) / palm
    const pinch = clamp((f.open + .2 - gap) / (f.open + .2 - f.close))
    const raw = [0, 1].map(a => (.5 * p[8][a] + .25 * p[7][a] + .25 * p[6][a]) / palm)
    let dx = 0, dy = 0
    if (at && dt) {                                       // One Euro filter: steady when slow, quick when fast
      const k = hz => 1 - Math.exp(-2 * Math.PI * hz * dt)
      v = v.map((q, a) => q + ((raw[a] - at[a]) / dt - q) * k(3))
      const speed = Math.hypot(...v), next = at.map((q, a) => q + (raw[a] - q) * k(1.6 + 2.5 * speed))
      const gain = f.slow + (f.fast - f.slow) * clamp((speed - f.calm) / (f.quick - f.calm))
      dx = (next[0] - at[0]) * gain; dy = (next[1] - at[1]) * gain; at = next
    } else { at = raw; v = [0, 0] }

    if (gap > f.open) armed = true                        // a thumb that already rests there is not a click
    let pressed = false
    if (!down && armed && gap < f.close && t - since > f.rest) {
      down = pressed = true; held = 0
      // Closing the hand nudges the finger: go back to where the cursor was just before.
      dx = dy = 0; for (const q of trail) if (q.t > t - f.back) { dx -= q.dx; dy -= q.dy }
      trail = []
    } else if (down && gap > f.open) { down = false; dx = dy = 0 }
    else if (down && held < f.drag) { held += Math.hypot(dx, dy) / f.slow; if (held < f.drag) dx = dy = 0 }   // a click stays put, a clear pull drags
    if (!pressed) trail.push({ t, dx, dy }); while (trail[0]?.t < t - 300) trail.shift()
    return out(down ? 'press' : 'point', { dx, dy, pinch, pressed, released: was && !down, gap, reach: r })
  } }
}
