// Turns uncertain taps into a question a large language model can answer. Only taps leave the page, never the picture.
import { keys, distance2 } from '../decoder/layout.js'
const letters = keys.filter(k => k.finger && /[a-z,]/.test(k.char))
// swapped: a QWERTZ keyboard, Y and Z trade places.
export function describe(taps, swapped = false) {
  const name = c => swapped ? { y: 'z', z: 'y' }[c] ?? c : c
  return taps.filter(x => x.conf >= .02).map((x, i, all) => {
    const gap = i ? Math.round(x.t - all[i - 1].t) : 0
    if (!x.finger) return `${gap}ms [space | sure ${x.conf.toFixed(2)}]`
    const near = letters.map(k => [Math.exp(-distance2(x.x, x.y, k) / .35), name(k.char)]).sort((a, b) => b[0] - a[0]).slice(0, 3)
    const sum = near.reduce((s, n) => s + n[0], 0) || 1
    return `${gap}ms [${near.filter(n => n[0] / sum > .08).map(n => `${n[1]} ${(n[0] / sum).toFixed(2)}`).join(' ')} | sure ${x.conf.toFixed(2)}]`
  }).join('  ')
}
export const question = (taps, before, vocabulary, swapped) => `Someone typed English on an imaginary keyboard. A camera guessed the key taps. Work out what was typed, from this text alone: do not run commands or open files.
Each tap: time since the previous tap, then likely keys with their share, then how sure it is that this was a tap at all. Many taps under about 0.2 are phantoms. About one tap in six is missing completely. A typist makes about 5 taps a second, so a long gap hints at missing letters. Neighbouring keys are often confused. Spaces are fairly reliable.
Answer with the typed text only, on one line. Stay close to the taps: do not add words they do not support. Never guess an insult or a slur. If there are hardly any believable taps, answer with a single dash.
${vocabulary ? `Names and words this person sometimes uses, only where the taps fit: ${JSON.stringify(vocabulary.slice(0, 300))}\n` : ''}${before ? `Text typed before, for context only, do not repeat it: ${JSON.stringify(before.slice(-300))}\n` : ''}
${describe(taps, swapped)}`
