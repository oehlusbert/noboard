# Noboard

Type without a keyboard, on your bare desk. A normal webcam looks down at your hands, finds the taps and works out the words. [Try it in Chrome](https://oehlusbert.github.io/noboard/) or read [how well it works](https://oehlusbert.github.io/noboard/measured.html).

![Two hands typing "Are you still using a keyboard" on an empty desk](docs/demo.gif)

The yellow tags show what the camera saw and what it made of it. The clip is one live take at normal speed.

I saw [Aaron Ng (@localghost) type without a keyboard](https://x.com/localghost/status/2133295916090261980) and wanted it on my own desk.

## Try it

You need a webcam above your desk that sees both hands, a real keyboard for the first few minutes, and Chrome.

```
git clone https://github.com/oehlusbert/noboard
cd noboard
node server.mjs
```

Then open http://localhost:4188. There is nothing to install besides [Node](https://nodejs.org) 22 or newer.

Or open https://oehlusbert.github.io/noboard/ and skip the install. It is the same page with the local reader only.

1. **Start camera.** Put it on top of your screen, looking down. Both hands must be in the picture.
2. **Train**, about 10 minutes. Type the sentences on your real keyboard, in view of the camera. Every key press teaches it what your taps look like.
3. **Desk lessons**, 15 to 20 minutes. Put the keyboard away and type the sentences on the desk. This helps more than anything else.
4. **Type on desk.**

It has to learn your hands, your desk and your camera. There is no ready-made model that works for everyone. If you move the camera, do a few more desk lessons.

## How well it works

One person so far, one desk, one Logitech C920 at 30 pictures a second, about 40 minutes of practice. Words right on 23 desk sentences (207 words) it had not learned from:

| | Words right |
| --- | --- |
| Local reader, trained on the keyboard only | 59 % |
| Local reader, after the desk lessons | 78 % |
| With GPT-6.3 Astra reading the same taps | 95 % |

Sentences the lesson could not follow are not in there, so this is a little kind. On a harder set with fast typing and music it was 76 % with Astra. More in [docs/findings.md](docs/findings.md).

**Local reader (new)** is a small neural reader trained on your own typing. Train it on your own Save data with [trainer/](trainer/README.md). The choice only shows up when there are weights for your camera. What we tried and measured on 18 December is in [docs/research-2026-12-18.md](docs/research-2026-12-18.md). The result so far is one person, one desk: on 28 desk sentences (240 words) it had not seen, it got 209 words right (87.1 %). GPT-6.3 Astra, reading the taps detected in the same recordings, got 208 (86.7 %), the earlier tap reader 171 (71.3 %). The new reader reads the hand positions themselves.

With Better reading on, it marks the words it is not sure about. It can still leave a word out without noticing, so read a sentence before you use it. English only, QWERTY or QWERTZ.

## What leaves your computer

The video never does. Finger positions and practice stay in your browser, and **Forget my practice** deletes them. **Save data** downloads a practice file and the trainer writes weights into `neural/`. Forget my practice does not delete those files. The trainer sends nothing unless you add `--astra`.

**Better reading** is off until you switch it on. It needs the [Codex CLI](https://github.com/openai/codex) signed in on your computer, and sends the list of taps (time, position, finger), the sentences before it and your own word list to OpenAI. It uses your own plan, one small request per sentence. The request gets no tools, so it cannot open your files. While it is on and you are typing on the desk, do not type passwords in view of the camera.

Air lessons and the local reader run in your browser and send nothing. The desk camera helper stays on your Mac.

The hand tracking library would send a usage report to Google. The page blocks that.

## Cameras on a Mac

Besides a webcam above the desk you can use the MacBook's own camera:

- **The lid camera.** The picture is shown upright.
- **Desk View**, if Chrome lists it. If not, open the Desk View app and choose **Desk View window**, then keep that window the same size.
- **MacBook desk camera.** This needs the local server and `npm run mac-helper` (see below). It streams Desk View to the page without a share dialog.

## Air mode

With a camera that faces you, choose **Hands in the air**, raise both hands with the palms to the camera and do **Air lessons**. A ghost keyboard sits on your hands and shows the next key. For now air mode is a recorder: it cannot read what you type in the air yet. **Type in the air** needs a trained air reader, and no air reader or trainer is in the repository. It only asks for one when the page runs from `node server.mjs`.

## Typing into other apps (Mac)

```
npm run mac-helper
```

This also builds the desk camera helper, which streams the MacBook Desk View camera to the page over 127.0.0.1 only. Frames never leave the Mac, and after a server restart the camera picker lists **MacBook desk camera**.

Restart the server, tick **Type accepted sentences into another app** and allow it under System Settings, Privacy & Security, Accessibility. Text goes into an app only after you press Accept. It never presses Return, Tab or a shortcut.

## Mouse (experimental)

Make a fist, point with your index finger, and a cursor follows inside the page. Touch your middle finger with your thumb to click. It is a practice round with 20 targets and does not move your real cursor yet.

## How it works

1. [MediaPipe](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker) finds 21 points on each hand.
2. `track/learn.js` looks at each fingertip 200 ms back and 167 ms ahead. Boosted trees decide whether it just hit the desk, and a small map turns the place into a key. Both are learned in your browser in under a minute.
3. `decoder/` searches for the words that explain the taps best, with missed taps, false taps and wrong neighbours. It runs offline.
4. `read/` asks Astra to read the same taps, if you want that, and marks every word the two readers do not agree on.

No framework, no build step, no dependencies to install. `npm test` runs the checks. Tested in Chrome on a Mac. Firefox, Safari, Windows and Linux are untested.

Ideas and reports from other desks are very welcome. The most useful thing to know: your camera, how it is mounted, how long you practised, and what "reads % of your words" says.

## What changed

See the [changelog](CHANGELOG.md).

## Licence

MIT. Hand tracking by Google (Apache 2.0), sentences by [Tatoeba](https://tatoeba.org) contributors (CC BY 2.0 FR). Details in [THIRD_PARTY.md](THIRD_PARTY.md).
