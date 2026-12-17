// Split by normalized content before any counts. Case, punctuation, duplicates
// and even re-spacing cannot put a test sentence back into training.
import { readFileSync } from 'node:fs'

export function fold(text) {
  return text.toLowerCase().replace(/[^a-z]/g, '')
}

export function bucket(text) {
  let h = 0x7addbabe
  for (const c of fold(text)) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  return (h >>> 0) % 100
}

export function* corpus() {
  const data = readFileSync(new URL('../data/eng.tsv', import.meta.url), 'utf8')
  let start = 0
  while (start < data.length) {
    let end = data.indexOf('\n', start)
    if (end < 0) end = data.length
    const line = data.slice(start, end)
    start = end + 1
    const text = line.slice(line.indexOf('\teng\t') + 5).trim().replaceAll('’', "'")
    yield { id: line.slice(0, line.indexOf('\t')), text, bucket: bucket(text) }
  }
}
