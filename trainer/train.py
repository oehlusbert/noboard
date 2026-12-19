#!/usr/bin/env python3
"""Train the local desk reader on one Noboard Save data file."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from datetime import datetime, timezone
import fcntl
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time

# Two fits run side by side. Give each one a single BLAS thread.
os.environ.update(
    OMP_NUM_THREADS="1", OPENBLAS_NUM_THREADS="1", VECLIB_MAXIMUM_THREADS="1", MKL_NUM_THREADS="1"
)

from fitting import predict, report, score, train_pair
from native import Beam, BUILD, HERE
from replay import ask, baseline, encode, parity, replay, weights
from samples import load_export, split


@contextmanager
def staged(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix=".c920-", delete=False) as file:
        temp = Path(file.name)
        try:
            file.write(data)
            file.close()
            yield temp
        finally:
            temp.unlink(missing_ok=True)


def publish(candidate, out, meta, force, test, held, guesses):
    binary = out / "c920.bin"
    info = out / "c920.json"
    backup = out / "c920.previous.bin"
    # Serialize the score check and both replacements, including manual runs
    # while a watcher is active. The page uses trainedAt as its reload signal.
    with (BUILD / "publish.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        old = binary.read_bytes() if binary.exists() else None
        if old is None:
            print("previous weights not found. Publishing new weights.")
        elif not force:
            try:
                result = replay(test, binary, stderr=subprocess.DEVNULL)
                previous, total = score(held, result["guesses"])
            except (OSError, ValueError, KeyError, subprocess.SubprocessError):
                print("Cannot read previous weights for this camera and size. Publishing new weights.")
            else:
                pct = 100 * previous / total
                print(f"previous weights on this test: {previous}/{total} ({pct:.1f} %)")
                right, _ = score(held, guesses)
                if previous > right:
                    print("kept previous weights. Use --force to replace them.")
                    return
        if old is not None:
            with staged(backup, old) as temp:
                os.replace(temp, backup)
        data = (json.dumps(meta, indent=2, allow_nan=False) + "\n").encode()
        with staged(info, data) as temp:
            os.replace(candidate, binary)
            try:
                os.replace(temp, info)
            except OSError:
                if old is None:
                    binary.unlink()
                else:
                    with staged(binary, old) as restore:
                        os.replace(restore, binary)
                raise
        print(f"published {binary} and {info}", flush=True)


def page_note():
    # Keep the lookup notice in sync with the page. It never selects training data.
    source = (HERE.parent / "ui" / "local-reader.js").read_text()
    names = re.findall(r"""\[['"]([^'"]+)['"],\s*['"]\./neural/c920\.bin['"]\]""", source)
    print(
        "The page only requests these weights for "
        + (", ".join(names) or "mapped cameras")
        + ". For another camera add one line to neuralUrls in ui/local-reader.js.",
        flush=True,
    )


def run(args):
    start = time.monotonic()
    page_note()
    if not shutil.which("node"):
        raise RuntimeError("Install Node.js 22 or newer for the page parity check.")
    camera, size, rows = load_export(args.export, args.camera, args.since)
    old, fresh, held = split(rows, args.since is not None)
    training = old + fresh
    minutes = sum(float(r["t"][-1] - r["t"][0]) for r in training + held) / 60000
    print(f"training sentences: {len(training)} ({len(fresh)} in this desk session)")
    print(f"held-out desk sentences: {len(held)}")
    print(f"footage: {minutes:.1f} minutes", flush=True)
    if not fresh or not held:
        raise ValueError(
            "Need both training and held-out desk sentences. Save more desk lessons "
            "or check --since. No weights published."
        )

    beam = Beam()
    with ThreadPoolExecutor(max_workers=1) as pool:
        comparison = pool.submit(baseline, training, held, size, args.astra)
        fit_start = time.monotonic()
        nets, matrices = train_pair(old, fresh, beam, start)
        print(f"training time: {time.monotonic() - fit_start:.1f} seconds")
        guesses = predict(beam, nets, held, matrices)
        pct = report("held-out", held, guesses)
        args.out.mkdir(parents=True, exist_ok=True)
        data = weights(nets, camera, size, matrices)
        with staged(args.out / "c920.bin", data) as candidate:
            test = dict(camera=camera, size=size, held=list(map(encode, held)))
            parity(candidate, test, guesses)
            current = prompts = None
            try:
                result = comparison.result()
                current = report("tap reader", held, result["guesses"])
                prompts = result["prompts"]
            except (OSError, ValueError, KeyError, subprocess.SubprocessError) as error:
                print(f"Tap reader unavailable: {error}")
            meta = dict(
                trainedAt=datetime.now(timezone.utc).isoformat(),
                tonightSentences=len(fresh),
                minutes=round(minutes, 2),
                heldOutWordsRight=pct,
                currentReaderWordsRight=current,
            )
            publish(candidate, args.out, meta, args.force, test, held, guesses)
    print(f"total local time: {time.monotonic() - start:.1f} seconds", flush=True)

    if args.astra:
        if not prompts:
            print("Astra unavailable. No tap comparison.")
            return
        try:
            print(f"Asking Astra to read {len(prompts)} sets of taps.", flush=True)
            report("Astra", held, [ask(p) for p in prompts])
        except (OSError, ValueError, subprocess.SubprocessError) as error:
            print(f"Astra unavailable ({type(error).__name__}). Check the Codex CLI and sign-in.")


def iso_time(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("export", type=Path, help="practice JSON from Save data")
    parser.add_argument("--out", type=Path, default=HERE.parent / "neural")
    parser.add_argument("--camera", help="exact camera name (default: newest desk round)")
    parser.add_argument(
        "--since",
        type=iso_time,
        metavar="ISO-TIME",
        help="give more weight to rounds after this time",
    )
    parser.add_argument("--force", action="store_true", help="allow a lower score after parity")
    parser.add_argument(
        "--astra",
        action="store_true",
        help="send held-out tap descriptions to OpenAI through codex exec for comparison",
    )
    try:
        run(parser.parse_args())
    except (OSError, ValueError, KeyError, ArithmeticError, RuntimeError) as error:
        sys.exit(f"Training stopped: {error}")


if __name__ == "__main__":
    main()
