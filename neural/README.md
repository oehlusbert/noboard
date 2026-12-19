# Local neural reader
Load once per camera and resolution. Serve `neural/` alongside `decoder/` on the same origin.
```js
import {createNeuralReader, forCamera, readSession} from './neural/index.js'
const reader = await createNeuralReader({weightsUrl})
const {text, raw, words, alternatives} = reader.read(frames, context)
const neural = await forCamera(weightsUrl, camera, size)
result = readSession(taps[0]?.t <= wiped ? null : neural, decoder, session.frames, taps, done())
```
The last line replaces the decode call in frameIn after appending fresh taps.
forCamera returns null for missing or incompatible weights. readSession then uses decoder.decode.
Pass `{t,hands:[{side:'L'|'R',p:[[x,y],…]}]}` frames in time order, 21 pixel pairs per hand.
read is synchronous and takes one segment plus prior text or `{context,taps}`. Desk mode is the default.
raw is greedy CTC. Word fields are text, raw, corrected, tapFrom, tapTo, score and confidence.
Ranges index raw characters without taps or approximate detector indices with taps, end exclusive.
Confidence is aligned word support in the top 12 beams. Score is its log. Neither is calibrated.
`node neural/test.mjs` runs the frozen keyboard test when the weights and test files are present, and skips otherwise. The factory accepts `desk:false` for keys.
The trainer is in [../trainer](../trainer/README.md). Trained weights are not in this repository. Use a weights file only for the camera it was trained on.
English counts from Tatoeba contributors, [CC BY 2.0 FR](https://creativecommons.org/licenses/by/2.0/fr/).
