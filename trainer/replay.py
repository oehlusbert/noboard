"""Pack the page reader, replay both local readers and optionally compare Astra."""

import base64
import json
from pathlib import Path
import struct
import subprocess
import tempfile

import numpy as np

from native import HERE


def weights(nets, camera, size, matrices):
    meta = dict(format="noboard-ctc1", camera=camera, size=size, transforms=matrices)
    header = json.dumps(meta, separators=(",", ":"), allow_nan=False).encode()
    header += b" " * (-len(header) % 4)
    shared = ("mean", "inv", "keymap", "deskmap")
    for key in shared:
        assert np.array_equal(nets[0][key], nets[1][key])
    parts = [nets[0][key].ravel() for key in shared]
    for net in nets:
        parts.extend(net[key].ravel() for key in ("W0", "b0", "W1", "b1", "W2", "b2"))
    values = np.concatenate(parts).astype("<f4")
    if not np.isfinite(values).all():
        raise ValueError("Non-finite model weights")
    return struct.pack("<I", len(header)) + header + values.tobytes()


def encode(row):
    return {key: base64.b64encode(row[key].tobytes()).decode() for key in ("t", "xy")}


def replay(payload, *args, stderr=None):
    raw = subprocess.check_output(
        ["node", "--v8-pool-size=1", HERE / "replay.mjs", *args],
        input=json.dumps(payload, allow_nan=False),
        stderr=stderr,
        text=True,
        timeout=165,
    )
    return json.loads(raw)


def baseline(training, held, size, astra):
    fit = [dict(encode(r), desk=r["desk"], hints=r["hints"]) for r in training]
    return replay(
        dict(
            fit=fit,
            held=list(map(encode, held)),
            size=size,
            astra=astra,
            swapped=[r["swapped"] for r in held],
        )
    )


def parity(file, test, expected):
    try:
        result = replay(test, file)
        same = sum(
            a == b == c for a, b, c in zip(result["guesses"], result["api"], expected, strict=True)
        )
    except (OSError, ValueError, KeyError, subprocess.SubprocessError) as error:
        raise RuntimeError(f"JS parity check failed. No weights published. {error}") from error
    print(f"JS beam and reader API match Python: {same}/{len(test['held'])}")
    if not test["held"] or same != len(test["held"]):
        raise ValueError("JS parity failed. The readers disagree. No weights published.")


def ask(prompt):
    # Same empty working directory and tools-off settings as server.mjs.
    flags = ["--ignore-user-config", "--ignore-rules", "-c", 'web_search="disabled"']
    for tool in (
        "shell_tool",
        "unified_exec",
        "apps",
        "plugins",
        "browser_use",
        "in_app_browser",
        "image_generation",
        "view_image",
        "multi_agent",
        "hooks",
    ):
        flags.extend(["--disable", tool])
    with tempfile.TemporaryDirectory() as folder:
        out = Path(folder) / "answer.txt"
        cmd = [
            "codex",
            "exec",
            "--skip-git-repo-check",
            "--ephemeral",
            "-C",
            folder,
            "-s",
            "read-only",
            *flags,
            "-m",
            "gpt-6.3-astra",
            "-c",
            'model_reasoning_effort="low"',
            "-o",
            str(out),
            "-",
        ]
        subprocess.run(
            cmd,
            input=prompt,
            text=True,
            cwd=folder,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=True,
            timeout=45,
        )
        lines = out.read_text().strip().splitlines()
        if not lines:
            raise ValueError("No answer")
        return "" if lines[-1] == "-" else lines[-1]
