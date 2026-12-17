// Practice sentences from Tatoeba (CC BY 2.0 FR), only from the share the language model never saw (buckets 0-3).
// The word list below misses things. After running this, read the result: the list in this repository lost 265 of 1,000 that way.
import { writeFileSync } from 'node:fs'
import { corpus } from '../decoder/corpus.mjs'
const NO = /\b(tom|mary|sami|ziri|layla|yanni|boston|kabyle|algeria|berber|islam|muslim|christian|jew|god|allah|sex|rape|kill|dead|die|died|murder|suicide|gun|shot|drunk|drug|naked|stupid|idiot|damn|hell|hate|slave|hitler|nazi|bomb|war|blood|ass|bitch|shit|fuck|penis|breast|bullshit|abus|gay|whore|slut|negro|masturbat|condom|molest|pregnan|porn|nude|virgin|pervert|erect|orgasm|prostitut|corpse|cancer|torture|victim|pistol|rifle|knife|stab|burn|poison|racis|terror|police|prison|jail|arrest|trump|putin|biden|obama|russia|ukrain|israel|palestin|fat|ugly|disgust|vomit|toilet|pee|poop|fart|cheat|wife|husband|negat|church|pray|lord|bible|priest|pope|allerg|disease|abort|cigar|smok|beer|wine|alcohol|liquor|kiss|lover|undress|underwear)\w*\b/
const seen = new Set(), all = [], source = new Map()
for (const { id, text, bucket } of corpus()) {
  if (bucket > 3) continue
  const s = text.toLowerCase().replace(/[.!?]+$/, '')
  if (s.length < 28 || s.length > 62 || !/^[a-z]+(,? [a-z]+)+$/.test(s) || NO.test(s)) continue
  const key = s.split(' ').slice(0, 3).join(' ')
  if (seen.has(key)) continue                           // no ten sentences in a row that start alike
  seen.add(key); all.push(s); source.set(s, id)
}
// Rare letters need practice as well: order by how many rare letters a sentence brings, keep the best 1000, then mix.
const count = {}; for (const s of all) for (const c of s) count[c] = (count[c] ?? 0) + 1
const worth = s => [...new Set(s)].reduce((q, c) => q + 1 / Math.sqrt(count[c]), 0)
const top = all.map(s => [worth(s), s]).sort((a, b) => b[0] - a[0]).slice(0, 1000).map(x => x[1])
let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647
for (let i = top.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [top[i], top[j]] = [top[j], top[i]] }
writeFileSync(new URL('sentences.txt', import.meta.url), top.join('\n') + '\n')
// The number of every sentence, in the same order: tatoeba.org/sentences/show/<number> names its author.
writeFileSync(new URL('sentence-ids.txt', import.meta.url), top.map(s => source.get(s)).join('\n') + '\n')
console.log(all.length, 'fit,', top.length, 'kept')
