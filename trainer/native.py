"""Build the CPU kernels as needed and load the page's English counts."""

import ctypes as ct
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

import numpy as np

from features import ABC

HERE = Path(__file__).resolve().parent
BUILD = HERE / ".build"


def library(name):
    BUILD.mkdir(exist_ok=True)
    source = HERE / (name + ".cpp")
    output = BUILD / (name + ".so")
    if not output.exists() or output.stat().st_mtime_ns < source.stat().st_mtime_ns:
        with tempfile.TemporaryDirectory(dir=BUILD) as folder:
            temp = Path(folder) / output.name
            try:
                subprocess.run(
                    [
                        os.environ.get("CXX", "c++"),
                        "-std=c++17",
                        "-O3",
                        "-fPIC",
                        "-shared",
                        str(source),
                        "-o",
                        str(temp),
                    ],
                    env=dict(os.environ, CLANG_MODULE_CACHE_PATH=str(BUILD)),
                    check=True,
                )
            except (OSError, subprocess.CalledProcessError) as error:
                raise RuntimeError(
                    "Cannot build " + source.name + ". On macOS install Xcode command line tools "
                    "(xcode-select --install). On Linux install g++."
                ) from error
            os.replace(temp, output)
    return ct.CDLL(str(output))


def greedy(p):
    seq = p.argmax(1)
    return "".join(ABC[x] for x in seq[np.r_[True, seq[1:] != seq[:-1]]] if x).strip()


class Beam:
    def __init__(self):
        header, data = (HERE.parent / "decoder" / "english.bin").read_bytes().split(b"\n", 1)
        vocab, pairs = json.loads(header)
        triples, remainder = divmod(len(data) - 6 * pairs, 8)
        if triples < 0 or remainder:
            raise ValueError("Invalid English counts")
        words = bytearray()
        for word, count, *_ in vocab:
            folded = re.sub("[^a-z]", "", word.lower())
            proper = int(bool(re.match("^[A-HJ-Z]|^I[a-z]", word)))
            words.extend(f"{folded} {int(count)} {proper}\n".encode())
        lib = library("beam")
        lib.initlm.argtypes = [ct.c_int] * 3 + [ct.c_char_p]
        lib.initlm.restype = None
        lib.initlm(len(vocab), pairs, triples, bytes(words) + data)
        self.search = lib.read_desk
        self.search.argtypes = [ct.c_int, ct.c_void_p, ct.c_void_p]
        self.search.restype = None

    def read(self, probabilities):
        p = np.ascontiguousarray(probabilities, dtype="f")
        if p.shape[1] != 28 or not np.isfinite(p).all() or p.min() <= 0:
            raise ValueError("Invalid network probabilities")
        out = ct.create_string_buffer(len(p) + 1)
        self.search(len(p), p.ctypes.data, out)
        return out.value.decode() or greedy(p)
