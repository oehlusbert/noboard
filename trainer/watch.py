#!/usr/bin/env python3
"""Train once on each stable Noboard practice export. Stop with Ctrl+C."""

import argparse
import fcntl
import json
import os
from pathlib import Path
import subprocess
import sys
import time

HERE = Path(__file__).resolve().parent
STATE = HERE / "watch-state.json"


def signature(path):
    stat = path.stat()
    return [stat.st_dev, stat.st_ino, stat.st_size, stat.st_mtime_ns]


def watch(source, out):
    state = json.loads(STATE.read_text()) if STATE.exists() else {}
    done = state.setdefault(str(out.resolve()), {})
    failed = {}
    pending = {}
    print(f"watching {source}", flush=True)
    while True:
        ready = []
        for path in source.glob("noboard-practice-*.json"):
            try:
                sig = signature(path)
            except OSError:
                continue
            if not sig[2] or done.get(path.name) == sig or failed.get(path) == sig:
                pending.pop(path, None)
                continue
            previous, deadline = pending.get(path, (None, None))
            if previous != sig:
                pending[path] = (sig, time.monotonic() + 4)
            elif time.monotonic() >= deadline:
                ready.append((sig[3], path, sig))

        for _, path, sig in sorted(ready):
            pending.pop(path, None)
            try:
                if signature(path) != sig:
                    continue
                print(f"stable: {path.name}", flush=True)
                result = subprocess.run([sys.executable, HERE / "train.py", path, "--out", out])
                if signature(path) != sig:
                    continue
            except FileNotFoundError:
                continue
            if result.returncode:
                # Retry this version only after a restart. A changed file gets a new signature.
                failed[path] = sig
                print(
                    f"training failed for {path.name}. "
                    "Check the error above and save again or restart the watcher.",
                    file=sys.stderr,
                    flush=True,
                )
                continue
            failed.pop(path, None)
            done[path.name] = sig
            temp = STATE.with_suffix(".tmp")
            temp.write_text(json.dumps(state, indent=2) + "\n")
            os.replace(temp, STATE)
            print(f"processed: {path.name}", flush=True)
        time.sleep(2)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--downloads", type=Path, default=Path.home() / "Downloads")
    parser.add_argument("--out", type=Path, default=HERE.parent / "neural")
    args = parser.parse_args()
    if not args.downloads.is_dir():
        parser.error("--downloads must be an existing directory")
    folder = HERE / ".build"
    folder.mkdir(exist_ok=True)
    with (folder / "watch.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            sys.exit("A trainer watcher is already running.")
        try:
            watch(args.downloads, args.out)
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
