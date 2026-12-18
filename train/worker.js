// Learns in the background so typing never stutters.
import { train, swapYZ } from '../track/learn.js'
import { homeShape, fitSimilarity, mapRound } from '../track/borrow.js'
import { fits, labelled, sources, uniqueRounds } from './store.js'
const MAX_FRAMES = 60000                                // half an hour at 30 pictures a second; the newest practice counts
let swapped = false

function practice(all, { camera, size, borrow }) {
  const mine = all.filter(r => fits(r, camera, size)), desk = mine.filter(r => r.desk)
  // Enough desk practice: the keyboard adds nothing any more and only costs time (98 s against 25 s, same words right).
  const count = rounds => rounds.reduce((n, r) => n + labelled(r), 0)
  const enough = count(desk) > 2000, rounds = []
  let frames = 0
  for (const r of enough ? desk : mine) if (frames < MAX_FRAMES) {
    rounds.push(...Array(r.desk && !enough ? 3 : 1).fill(r)); frames += r.frames.length
  }
  if (borrow && count(mine) <= 2000 && frames < MAX_FRAMES) {
    const from = []
    for (const g of sources(all, camera)) {
      const saved = borrow.from?.find(r => fits(r, g.camera, g.size))
      const T = saved?.T ?? fitSimilarity(homeShape(all.filter(r => fits(r, g.camera, g.size))), borrow.rest)
      if (T) from.push({ camera: g.camera, size: g.size, T })
    }
    for (const r of all) {
      if (frames + r.frames.length > MAX_FRAMES) continue
      const source = from.find(g => fits(r, g.camera, g.size))
      if (!source) continue
      rounds.push({ ...mapRound(r, source.T, { camera, size }), borrowed: true })
      frames += r.frames.length
    }
    if (!rounds.length) throw Error('Load more practice with both hands on the home keys.')
    return { rounds, borrow: { rest: borrow.rest, from } }
  }
  if (!rounds.length) throw Error('no practice with this camera.')
  return { rounds }
}

onmessage = async ({ data }) => {
  const { camera, size } = data
  try {
    if (data.swapped !== swapped) { swapYZ(); swapped = data.swapped }
    const { rounds, borrow } = practice((await uniqueRounds(r => !r.air || r.camera === camera)).reverse(), data)   // air rounds of other cameras are never used
    postMessage({ camera, size, borrow, model: { ...train(rounds, size), swapped } })
  } catch (e) { postMessage({ camera, size, error: e.message }) }
}
