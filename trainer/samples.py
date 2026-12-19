"""Read one Save data export and reserve whole sentence texts for testing."""

import hashlib
import json
import re
from datetime import datetime, timezone

import numpy as np


def normal(text):
    return " ".join(re.findall("[a-z]+", text.lower()))


def digest(text):
    return hashlib.sha256(text.encode()).digest()


def each_round(path):
    # Decode one round at a time. Expanding every frame into Python objects
    # at once takes several times the size of the file.
    data = path.read_text(encoding="utf-8")
    match = re.match(r'\s*\{\s*"rounds"\s*:\s*\[\s*', data)
    if not match:
        raise ValueError("Expected a practice export from Save data")
    decoder = json.JSONDecoder()
    pos = match.end()
    while data[pos : pos + 1] != "]":
        row, pos = decoder.raw_decode(data, pos)
        yield row
        pos = re.compile(r"\s*,?\s*").match(data, pos).end()
    if not re.fullmatch(r"\]\s*\}\s*", data[pos:]):
        raise ValueError("Incomplete practice export")


def pack(frames):
    t = np.array([f["t"] for f in frames], dtype="<f8")
    if not np.isfinite(t).all() or np.any(np.diff(t) < 0):
        raise ValueError("Invalid frame times")
    xy = np.full((len(t), 2, 21, 2), np.nan, dtype="<f8")
    for i, frame in enumerate(frames):
        for hand in frame["hands"]:
            side = {"L": 0, "R": 1}[hand["side"]]
            if not np.isnan(xy[i, side, 0, 0]):
                raise ValueError("Duplicate hand in frame")
            xy[i, side] = hand["p"]
    key = hashlib.sha256(t)
    key.update(xy)
    return key.digest(), t, xy.astype("<f4")


def typed(presses):
    text = ""
    for press in presses:
        c = press["char"]
        if c == "backspace":
            text = text[:-1]
        elif len(c) == 1:
            text += c
    return text


def export_time(path):
    match = re.search(r"practice-(\d{4}(?:-\d\d){5})", path.name)
    if match:
        dt = datetime.strptime(match[1], "%Y-%m-%d-%H-%M-%S")
        return dt.replace(tzinfo=timezone.utc).timestamp()
    return path.stat().st_mtime


def wall_time(value):
    if isinstance(value, str):
        try:
            return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()
        except ValueError:
            try:
                value = float(value)
            except ValueError:
                return None
    if isinstance(value, (float, int)):
        if value > 1e12:
            value /= 1000
        # Ignore tab-relative millisecond clocks.
        if 1.5e9 < value < 4e9:
            return value


def round_time(row):
    for name in (
        "startedAt",
        "recordedAt",
        "createdAt",
        "timestamp",
        "time",
        "date",
        "savedAt",
        "at",
        "start",
        "t0",
        "end",
    ):
        when = wall_time(row.get(name))
        if when is not None:
            return when
    first = row["frames"][0]["t"]
    origin = wall_time(row.get("timeOrigin"))
    return origin + first / 1000 if origin is not None else wall_time(first)


def intervals(row, t):
    desk = row.get("desk", False)
    presses = row.get("presses", [])
    lines = row.get("lines") or []
    if not lines:
        # Some older keyboard lessons have a continuous key stream.
        # A desk press is only a guess, so require a prompt there.
        lines = [{"text": row.get("text") or row.get("prompt") or ""}]
    for i, line in enumerate(lines):
        if not line.get("ok", True):
            continue
        lo, hi = line.get("from", t[0]), line.get("to", t[-1])
        stop = hi + 230
        if i + 1 < len(lines):
            stop = min(stop, lines[i + 1].get("from", stop))
        a, b = map(int, t.searchsorted([lo, stop]))
        if desk:
            target = line.get("text") or line.get("typed", "")
        else:
            keys = typed(p for p in presses if lo <= p["t"] <= hi)
            target = keys or line.get("typed") or line.get("text", "")
        text = normal(target)
        repeats = sum(x == y for x, y in zip(text, text[1:]))
        if not text or b - a < max(12, len(text) + repeats):
            continue
        end = min(hi + 150, stop - 0.01)
        hints = [(p["t"], p["char"]) for p in presses if lo <= p["t"] <= end]
        yield dict(a=a, b=b, text=text, prompt=normal(line.get("text", "")), hints=hints)


def load_export(path, camera=None, since=None):
    records = []
    latest = None
    saved = export_time(path)
    for index, row in enumerate(each_round(path)):
        if row.get("air") or not row.get("frames"):
            continue
        name = row.get("camera") or ""
        desk = bool(row.get("desk"))
        if (desk and not name) or (camera and name and name != camera):
            continue
        size = row["size"]
        when = round_time(row)
        if desk:
            # Save data preserves insertion order. Use it to break ties and
            # to order rounds whose only date is the date of the export.
            candidate = (when if when is not None else saved, index, name, size)
            latest = max(latest, candidate) if latest else candidate
        key, t, xy = pack(row["frames"])
        windows = list(intervals(row, t))
        records.append((name, size, key, desk, when, row.get("swapped", False), t, xy, windows))

    if not latest:
        raise ValueError("No desk rounds for this camera. Save some desk lessons first.")
    _, _, camera, size = latest
    print(f"camera: {camera} ({size[0]} x {size[1]})")
    seen = set()
    rows = []
    undated = skipped = 0
    for name, dims, key, desk, when, swapped, t, xy, windows in records:
        if (name and name != camera) or dims != size or key in seen:
            continue
        seen.add(key)
        if not windows:
            skipped += 1
            continue
        if when is None:
            undated += 1
            when = saved
        # A single export often has no wall clock. Without --since keep
        # all desk practice in one session, with identity pose and unit weight.
        new = since is not None and when > since
        for w in windows:
            span = slice(w["a"], w["b"])
            rows.append(
                dict(w, record=key, t=t[span], xy=xy[span], desk=desk, swapped=swapped, new=new)
            )
    if skipped:
        print(f"skipped {skipped} rounds without usable sentence labels")
    if since is not None and undated:
        print(f"using export time for {undated} undated rounds with usable labels")
    return camera, size, rows


def matches(row, texts):
    if row["text"] in texts or row["prompt"] in texts:
        return True
    # A continuous keyboard lesson may contain several complete sentences.
    return not row["desk"] and any(f" {s} " in f" {row['text']} " for s in texts)


def check_split(fit, held):
    if {r["text"] for r in fit} & {r["text"] for r in held}:
        raise ValueError("Training and held-out sets share sentence text")
    if any(
        a["record"] == b["record"] and a["a"] < b["b"] and b["a"] < a["b"]
        for a in fit
        for b in held
    ):
        raise ValueError("Training and held-out windows overlap in the same recording")


def split(rows, use_since):
    session = [r for r in rows if r["desk"] and (r["new"] or not use_since)]
    test = {r["text"] for r in session if int.from_bytes(digest(r["text"]), "big") % 4 == 0}
    held = [r for r in session if r["text"] in test]
    fresh = [r for r in session if not matches(r, test)]
    old = [
        r for r in rows if not (r["desk"] and (r["new"] or not use_since)) and not matches(r, test)
    ]
    check_split(old + fresh, held)
    return old, fresh, held


def validation(old, fresh):
    texts = sorted({r["text"] for r in fresh}, key=lambda s: digest("dev " + s))
    dev = set(texts[: min(24, (len(texts) + 3) // 5)])
    a = [r for r in old if not matches(r, dev)]
    b = [r for r in fresh if not matches(r, dev)]
    held = [r for r in fresh if r["text"] in dev]
    check_split(a + b, held)
    return a, b, held
