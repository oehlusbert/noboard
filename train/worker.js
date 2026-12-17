// Learns in the background so typing never stutters.
import { train, swapYZ } from '../track/learn.js'
import { allRounds, fits } from './store.js'
const MAX_FRAMES = 60000                                // half an hour at 30 pictures a second; the newest practice counts
let swapped = false
onmessage = async ({ data }) => {
  const { camera, size } = data
  try {
    if (data.swapped !== swapped) { swapYZ(); swapped = data.swapped }
    const mine = (await allRounds()).filter(r => fits(r, camera, size)).reverse(), desk = mine.filter(r => r.desk)
    // Enough desk practice: the keyboard adds nothing any more and only costs time (98 s against 25 s, same words right).
    const enough = desk.reduce((n, r) => n + r.presses.filter(p => p.char !== 'unknown').length, 0) > 2000
    const rounds = []; let frames = 0
    for (const r of enough ? desk : mine) if (frames < MAX_FRAMES) { rounds.push(...Array(r.desk && !enough ? 3 : 1).fill(r)); frames += r.frames.length }   // a little desk practice counts three times
    if (!rounds.length) throw Error('no practice with this camera.')
    postMessage({ camera, model: { ...train(rounds, size), swapped } })
  } catch (e) { postMessage({ camera, error: e.message }) }
}
