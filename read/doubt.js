// Two readers get the same taps: the large model and the small one in this page. A word both read is sure, any other is marked.
// Measured on 18 new desk sentences: marks 22 of 25 wrong words, and 28 of 113 right ones for nothing.
const fold = s => s.toLowerCase().replace(/[^a-z0-9]/g, '')
const split = s => (s ?? '').match(/\S+/g)?.filter(fold) ?? []

// Lays b along a: for every word of a its partner in b (or none), and the words of b that have no partner, by the word of a before them.
function along(a, b) {
  const D = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => i && j ? 0 : i + j))
  const differ = (i, j) => fold(a[i]) === fold(b[j]) ? 0 : 1
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) D[i][j] = Math.min(D[i - 1][j] + 1, D[i][j - 1] + 1, D[i - 1][j - 1] + differ(i - 1, j - 1))
  const partner = Array(a.length).fill(), loose = []
  for (let i = a.length, j = b.length; i || j;) {
    if (i && j && D[i][j] === D[i - 1][j - 1] + differ(i - 1, j - 1)) partner[--i] = b[--j]
    else if (i && D[i][j] === D[i - 1][j] + 1) i--
    else loose.unshift({ after: i - 1, word: b[--j] })
  }
  return { partner, loose }
}

// text: what the large model read. local: { text, alternatives } of the small one for the same taps.
// taps: only to notice that far more was typed than read (more finger taps than letters).
export function judge(text, local, taps = []) {
  const said = split(text), { partner, loose } = along(said, split(local.text))
  const others = (local.alternatives ?? []).map(s => along(said, split(s)).partner)
  const words = said.map((word, i) => {
    const sure = !!partner[i] && fold(partner[i]) === fold(word), choices = new Map()
    if (!sure) for (const w of [partner[i], ...others.map(o => o[i])]) {
      const plain = w?.replace(/^\W+|\W+$/g, ''), key = fold(plain ?? '')
      if (key && key !== fold(word) && !choices.has(key) && choices.size < 3) choices.set(key, /^[A-Z]/.test(word) ? plain[0].toUpperCase() + plain.slice(1) : plain)
    }
    return { text: word, sure, choices: [...choices.values()] }
  })
  const gaps = [...new Set(loose.map(l => l.after))].map(after => ({ after, words: loose.filter(l => l.after === after).map(l => l.word).join(' ') }))
  const typed = taps.filter(t => t.finger && t.conf > .15).length
  if (words.length && typed > 1.1 * fold(text).length && !gaps.some(g => g.after === words.length - 1)) gaps.push({ after: words.length - 1, words: '' })
  return { words, gaps, sure: words.length > 0 && !gaps.length && words.every(w => w.sure) }
}
