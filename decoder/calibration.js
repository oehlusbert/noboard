// How often a tap lands where, and with which finger. Taken from the layout alone, no one's typing is in here:
// a personal profile read unseen sentences no better than this one.
import { keys } from './layout.js'
const MISSED = .17, OTHER_FINGER = .3, TO_CENTRE = .05
const round = v => +v.toFixed(3)
const profile = Object.fromEntries(keys.filter(k => /[a-z]/.test(k.char)).map(k => {
  const fingers = Array(10).fill(0), hand = k.hand === 'L' ? 0 : 5, next = [k.finger - 1, k.finger + 1].filter(f => f > 0 && f < 5)
  fingers[hand + k.finger] = 1 - OTHER_FINGER
  for (const f of next) fingers[hand + f] += OTHER_FINGER / next.length
  return [k.char, [round(k.x + (4.5 - k.x) * TO_CENTRE), round(k.y + (1 - k.y) * TO_CENTRE), MISSED, ...fingers.map(round)]]
}))
export const calibration = { profile, options: { bias: 5, lm: 1, timing: .65, sharp: 5, conf: 1.35, space: 4.5 } }
