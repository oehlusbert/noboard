# Local English reader

```js
const decoder = await createDecoder()
decoder.decode(taps, { context })   // { text, raw, words, alternatives }
```

A tap is `{ t, x, y, finger, hand, conf }`: milliseconds, key units (Q is 0,0 and P is 9,0), finger 0 for the thumb to 4 for the little finger, and how sure it is. `layout.js` holds the keys.

It searches a tree of 36,000 words and keeps the best 48 readings. A reading may skip a tap, miss up to two letters in a row, land on a neighbouring key or leave out a space, and each of these has a price. Word pairs and triples decide between readings that fit equally well. It invents fluent nonsense when too many taps are missing.

## Build it again

`node decoder/build.mjs` writes `english.bin`. It needs the English sentences from [Tatoeba](https://tatoeba.org/en/downloads) as `data/eng.tsv` (columns: id, `eng`, text). Sentences are split by content before anything is counted: 4 % are kept for tests, and the practice sentences in `train/` come only from that part.

`english.bin` is derived from sentences by Tatoeba contributors, [CC BY 2.0 FR](https://creativecommons.org/licenses/by/2.0/fr/). Keep that note if you pass it on.
