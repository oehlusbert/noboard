# Changelog

What changed in Noboard, newest first.

## 0.3.1 (19 December 2026)

- Trainer for the local reader: `python3 trainer/train.py "practice export.json"` trains it on your own Save data, holds out about one sentence in four as the test and writes the weights the page loads. `trainer/watch.py` trains again after each save. See [trainer/README.md](trainer/README.md).
- Research notes from 18 December: what was tried, how it was measured, what failed. See [docs/research-2026-12-18.md](docs/research-2026-12-18.md).

## 0.3.0 (18 December 2026)

- MacBook lid camera: the picture is shown upright, and the keyboard and fingertips are turned back onto it.
- Desk View: Desk View cameras are listed first and never turned. If Chrome does not list Desk View, you can share the Desk View app window as the camera.
- MacBook desk camera: a small Mac helper streams the Desk View camera to the page, with no share dialog. It needs the local server and `npm run mac-helper`.
- Desk camera without a keyboard: start from the practice of another camera.
- Air mode: hands in the air in front of the lid camera, Air lessons to record, a ghost keyboard on your hands and a guide to the next key. It records, it cannot read yet.
- Local reader (new): a small neural reader trained on your own typing. The trainer is not in the repository yet.
- Save data writes each round on its own, so large practice files no longer fail, and repeated recordings are skipped.
- More tests.

## 0.2.0 (18 December 2026)

- Desk lessons: a marker follows your taps along the sentence.
- Wipe to delete: a quick wipe to the left with one hand deletes the last word while typing. In a desk lesson it starts the sentence again.
- Logitech C920: the page finds the sharp focus once and keeps it. This needs the small Mac helper (`npm run mac-helper`).
- Practice files now save the sentence that was shown and the finger depth of every frame.
- Training tells you when no key arrives, and how to move on.

## 0.1.0 (17 December 2026)

- First public version: type on your bare desk, a webcam watches your hands, the words appear.
