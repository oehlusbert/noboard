# Train the local reader

The trainer learns how you type on your desk. It reads one practice file from Noboard. The file contains hand positions, key presses and lesson text. There is no video. Training stays on your computer.

## How to run it

1. Click **Save data** on the page after keyboard practice and desk lessons. Keep the downloaded file on your computer.
2. Open a terminal in the Noboard folder. You need Python 3.12 or newer, Node.js 22 or newer and a C++17 compiler. On a Mac run `xcode-select --install` if you need the command line tools. On Linux install g++.
3. Make a Python environment and install NumPy.

   ```sh
   python3 -m venv .venv
   source .venv/bin/activate
   python3 -m pip install -r trainer/requirements.txt
   ```

4. Run the trainer. Replace `"practice export.json"` with the path to the file you saved. You can drag the file into the terminal.

   ```sh
   python3 trainer/train.py "practice export.json"
   ```

5. Check the score and the message about the weights. Run `node server.mjs` if the server is not running. Open or reload http://localhost:4188, start the same camera at the same size and choose **Local reader (new)**. The hosted page cannot see files on your computer.

The page currently asks for these weights only for `HD Pro Webcam C920 (046d:0892)`. For another camera, add one entry to the `neuralUrls` map in [ui/local-reader.js](../ui/local-reader.js). Use the exact camera name the trainer prints and the same `'./neural/c920.bin'` path. Only one camera and frame size fit that file at a time.

## How long it takes

Allow a few minutes. The first run builds two small C++ files in `trainer/.build/`. On one Mac, 39 minutes of practice took about 40 seconds with the default settings. Tested with Python 3.12.16 and 3.15.3, NumPy 2.5.5 and Node.js 22.23.4.

## What to expect

The trainer sets aside about one in four desk sentences by a hash of the words. Saving again keeps the same text on the same side of the test. It removes matching text from training, including keyboard practice. With too few sentences there may be no test yet. Do more desk lessons and save again.

One person, one desk, one camera. On 28 held-out desk sentences with 240 words, the research version of this trainer gave these results on the evening of 18 December.

| Reader | Words right |
| --- | --- |
| Local reader, research version | 209/240 (87.1 %) |
| GPT-6.3 Astra, reading the detected taps | 208/240 (86.7 %) |
| Earlier tap reader | 171/240 (71.3 %) |

The earlier run could tell old practice from new and had sentence boundaries for older lessons. With the saved file alone, this trainer got 223 of 265 words right (84.2 %) on 31 held-out sentences. On the same 28 sentences as above it got 207 of 240 (86.3 %).

The test uses the sentence boundaries from the lessons. It counts missing, extra and wrong words. Free typing can be harder. The trainer skips air lessons, failed attempts and old desk recordings without sentence text. A keyboard recording without sentence boundaries counts as one training example.

The page reader and Python must give the same text for every test sentence. Only then can the trainer replace `neural/c920.bin` and `neural/c920.json`. It keeps the last binary as `c920.previous.bin` in the same folder. The trainer tries the old weights on the same test sentences as the new ones. It leaves the old files in place only if the old weights get more words right. Use `--force` to allow a lower score. Use `--out DIR` to try a run in another folder.

## More options

- `--camera NAME` picks a camera. The default is the newest desk round. Only practice at that frame size counts. Older keyboard rounds without a camera name also count.
- By default all desk rounds form one session. They have equal weight and no adjustment for a camera move. With `--since ISO-TIME`, the test comes from the later desk rounds. The trainer lines up the hands with earlier practice when available and tries giving later rounds two or five times the weight. It chooses on separate validation sentences, then trains again with those sentences included.
- Use an ISO date and time with a time zone. Without a zone the trainer uses local time. The page currently saves times relative to the tab. For undated rounds the trainer uses the UTC time in the file name, or the file modification time if needed. A single save cannot tell you when those rounds were recorded.
- `--astra` sends the held-out tap descriptions to GPT-6.3 Astra through a signed-in Codex CLI, one request per sentence on your plan. It is off by default.

To train after each save, run `python3 trainer/watch.py`. It checks your Downloads folder every two seconds for `noboard-practice-*.json`, including existing files. It waits four seconds for a file to stop changing. It records successful runs for each output folder in `trainer/watch-state.json`. If training fails, it tries again only when the file changes or you restart the watcher. Use `--downloads DIR` to watch another folder and `--out DIR` to change the output folder. Stop it with Ctrl+C.

## What is not there yet

Training runs in Python on your computer. The browser only reads the weights. One person has tried it. The page only looks up the C920 out of the box. There is no trainer for typing in the air.
