// Take a sentence from a growing session using only detected taps. The
// detector timestamps point into the video, before its look-ahead delay.
export function segment(frames,taps,desk = true) {
  const first = taps.find(q => q.conf > .15) ?? taps[0]
  const last = taps.findLast(q => q.conf > .15) ?? taps.at(-1)
  if (!first) return []
  const lo = first.t-(desk ? 260 : 125), hi = last.t+(desk ? 200 : 45)
  let b = frames.length
  while (b && frames[b-1].t > hi) b--
  let a = b
  while (a && frames[a-1].t >= lo) a--
  return frames.slice(a,b)
}
