import { keys } from '../decoder/layout.js'

const ink = '#121a30', light = '#fbfcff', signal = '#ffdf58'
const fingers = [1, 2, 3, 4]
const tip = finger => 4 + 4 * finger
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])

// Snapshot QWERTY before desk calibration can swap Y and Z. The decoder uses
// apostrophe for the physical semicolon key, and has no hand for space.
const layout = keys.filter(k => k.hand).map(k => ({ ...k, char: k.char === "'" ? ';' : k.char }))
for (const k of layout) {
  // The inner index columns (G and H) extend from F and J respectively.
  const home = layout.find(h => h.y === 1 && h.hand === k.hand && h.finger === k.finger && !'gh'.includes(h.char))
  k.dx = k.x - home.x
  k.dy = k.y - home.y
}

const smooth = (a, b) => a + .3 * (b - a)
function pose(p, t, prev) {
  // Splaying the little finger should not push G and H across each other.
  const pitch = (distance(p[5], p[17]) || distance(p[8], p[20])) / 3
  const angle = Math.atan2(p[9][0] - p[0][0], p[0][1] - p[9][1])
  if (!(pitch > 0 && distance(p[0], p[9]) > 0)) return prev
  const home = fingers.map(f => {
    const [x, y] = p[tip(f)]
    const last = prev?.home[f - 1]
    return last ? [smooth(last[0], x), smooth(last[1], y)] : [x, y]
  })
  if (!prev) return { t, home, pitch, angle }
  const delta = angle - prev.angle
  return { t, home, pitch: smooth(prev.pitch, pitch),
    angle: prev.angle + .3 * Math.atan2(Math.sin(delta), Math.cos(delta)) }
}

export function createAirKeys() {
  const poses = {}
  return function project(t, hands) {
    const result = []
    for (const side of ['L', 'R']) {
      const hand = hands.find(q => q.side === side)
      if (poses[side] && t - poses[side].t > 600) delete poses[side]
      if (hand) poses[side] = pose(hand.p, t, poses[side])
      if (!poses[side]) continue
      const { home, pitch, angle } = poses[side]
      const dx = pitch * Math.cos(angle), dy = pitch * Math.sin(angle)
      for (const k of layout) if (k.hand === side) {
        const [x, y] = home[k.finger - 1]
        result.push({ char: k.char, pitch, angle,
          x: x + k.dx * dx - k.dy * dy, y: y + k.dx * dy + k.dy * dx })
      }
    }
    return result
  }
}

// Distances in wrist-to-middle-knuckle units, times in camera milliseconds.
// Arm on a fast fall, count once on release. A held bend or a tracking gap
// must not generate a delayed keystroke.
export function createCurlDetector() {
  const states = {}
  return function detect(t, hands) {
    const curls = []
    for (const { side, p } of hands) {
      const size = distance(p[0], p[9])
      if (!(size > 0)) continue
      const palm = [0, 1].map(axis => (p[0][axis] + p[5][axis] + p[9][axis] + p[13][axis] + p[17][axis]) / 5)
      const state = states[side] ??= []
      for (const finger of fingers) {
        const ratio = distance(p[tip(finger)], palm) / size
        const s = state[finger]
        if (!s || t <= s.t || t - s.t > 120 || !Number.isFinite(s.ratio)) {
          state[finger] = { t, ratio }
          continue
        }
        const drop = s.ratio - ratio
        if (!s.bend && drop > 2 * (t - s.t) / 1000) s.bend = { start: s.t, high: s.ratio, low: ratio }
        const b = s.bend
        if (b) {
          b.low = Math.min(b.low, ratio)
          const depth = b.high - b.low
          if (t - b.start > 500) s.bend = null
          else if (ratio - b.low >= .6 * depth) {
            if (depth >= .18) curls.push({ hand: side, finger })
            s.bend = null
          }
        }
        s.ratio = ratio
        s.t = t
      }
    }
    return curls
  }
}

export function createGuide(sentence) {
  const letters = sentence.toLowerCase().replace(/[^a-z]/g, '')
  const detect = createCurlDetector()
  let at = 0
  return (t, hands) => {
    const next = layout.find(k => k.char === letters[at])
    if (!next) return
    if (detect(t, hands).some(c => c.hand === next.hand && c.finger === next.finger)) at++
    return letters[at]
  }
}

export function drawAirKeys(c, projected, hands, letter) {
  c.save()
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  function key({ char, x, y, pitch, angle }, lit) {
    const r = pitch * .39
    c.save()
    c.translate(x, y)
    c.rotate(angle)
    c.beginPath()
    c.roundRect(-r, -r, 2 * r, 2 * r, .22 * r)
    c.fillStyle = lit ? signal : ink
    c.globalAlpha = lit ? .96 : .42
    c.fill()
    c.strokeStyle = lit ? ink : light
    c.globalAlpha = lit ? .9 : .65
    c.lineWidth = Math.max(1, pitch * .026)
    c.stroke()
    c.restore()
    // The camera is already mirrored. Draw upright in frame coordinates.
    c.fillStyle = lit ? ink : light
    c.font = `600 ${pitch * .42}px "Helvetica Neue", Arial, sans-serif`
    c.fillText(char.toUpperCase(), x, y)
  }
  let active
  for (const k of projected) {
    if (k.char === letter) active = k
    else key(k, false)
  }
  if (active) {
    key(active, true)
    const target = layout.find(k => k.char === letter)
    const hand = hands.find(q => q.side === target.hand)
    if (hand) {
      const [x, y] = hand.p[tip(target.finger)]
      c.beginPath()
      const onKey = Math.hypot(active.x - x, active.y - y) < active.pitch * .25
      c.arc(x, y, active.pitch * (onKey ? .53 : .32), 0, Math.PI * 2)
      c.lineWidth = active.pitch * .06
      c.strokeStyle = signal
      c.globalAlpha = .72
      c.stroke()
    }
  }
  c.restore()
}
