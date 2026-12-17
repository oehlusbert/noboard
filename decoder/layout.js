// QWERTY in the shared desk plane. Finger assignments are soft evidence only.
export const keys = []
for (const [y, row] of ['qwertyuiop', "asdfghjkl'", 'zxcvbnm,.?!'].entries()) {
  for (const [i, char] of [...row].entries()) {
    keys.push({ char, x: i + [0, .25, .75][y], y,
      hand: i < 5 ? 'L' : 'R', finger: [4,3,2,1,1,1,1,2,3,4,4][i] })
  }
}
export const space = { char: ' ', x: 4.5, y: 3, width: 5, finger: 0 }
keys.push(space)
export const byChar = Object.fromEntries(keys.map(key => [key.char, key]))

export function distance2(x, y, key) {
  const dx = key === space ? Math.max(0, Math.abs(x - key.x) - 2) : x - key.x
  return dx * dx + (y - key.y) ** 2
}

export function nearest({x,y}) {
  let best, min = Infinity
  for (const key of keys) {
    const d = distance2(x,y,key)
    if (d < min) { min = d; best = key }
  }
  return best
}
