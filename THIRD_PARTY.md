# Work by others in this repository

The MIT licence covers the code of Noboard itself. These parts keep their own licences.

| Part | What it is | Licence |
| --- | --- | --- |
| `vendor/mp/package/` | [MediaPipe Tasks Vision](https://www.npmjs.com/package/@mediapipe/tasks-vision) 1.4.0 by Google, unchanged, files the page does not use left out | Apache 2.0, see `LICENSE` and `NOTICE` there |
| `vendor/hand_landmarker.task` | [MediaPipe hand landmark model](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker) by Google, unchanged | Apache 2.0 |
| `decoder/english.bin` | Words, counts and word sequences counted from English sentences by [Tatoeba](https://tatoeba.org) contributors. Filtered, folded and pruned by `decoder/build.mjs` | [CC BY 2.0 FR](https://creativecommons.org/licenses/by/2.0/fr/) |
| `train/sentences.txt` | 734 practice sentences by Tatoeba contributors, lower-cased, without final punctuation, chosen by `train/make-sentences.mjs` and then read one by one, with about a quarter taken out. `train/sentence-ids.txt` has the number of each one in the same order, and `https://tatoeba.org/sentences/show/<number>` names its author | [CC BY 2.0 FR](https://creativecommons.org/licenses/by/2.0/fr/) |

MediaPipe sends a small usage report to Google when it starts. Noboard blocks it: the page is only allowed to talk to the address it came from.
