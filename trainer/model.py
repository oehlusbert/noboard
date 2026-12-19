"""Train the two temporal networks used in neural/net.js."""

import ctypes as ct
from functools import lru_cache

import numpy as np

from features import ABC, N, calibrate, features
from native import library


@lru_cache(maxsize=1)
def ctc_kernel():
    kernel = library("ctc").ctc
    kernel.argtypes = [ct.c_int] * 3 + [ct.c_void_p] * 3
    kernel.restype = ct.c_double
    return kernel


def ctc(p, y):
    p = np.ascontiguousarray(p, dtype="f")
    y = np.ascontiguousarray(y, dtype=np.int32)
    g = np.empty_like(p)
    assert p.shape[1] == len(ABC) and y.min() >= 1 and y.max() < len(ABC)
    loss = ctc_kernel()(*p.shape, len(y), y.ctypes.data, p.ctypes.data, g.ctypes.data)
    if not np.isfinite(loss):
        raise ArithmeticError("CTC path underflow or infeasible label")
    return loss, g


def distance(a, b):
    # Myers' bit-vector edit distance, also works with lists of words.
    if not a:
        return len(b)
    mask = {}
    for i, c in enumerate(a):
        mask[c] = mask.get(c, 0) | (1 << i)
    plus, minus, score, top = -1, 0, len(a), 1 << (len(a) - 1)
    for c in b:
        x = mask.get(c, 0) | minus
        d = (((x & plus) + plus) ^ plus) | x
        pos = minus | ~(d | plus)
        neg = plus & d
        score += int(bool(pos & top)) - int(bool(neg & top))
        pos = (pos << 1) | 1
        plus = (neg << 1) | ~(d | pos)
        minus = pos & d
    return score


def init(rows, rng, context=False):
    keys = calibrate(rows, False)
    desk = calibrate(rows, True)
    if keys is None and desk is None:
        raise ValueError("Need labelled presses. Save more keyboard and desk practice.")
    # Desk-only exports still need both map slots in the page format.
    m = dict(keymap=keys if keys is not None else desk, deskmap=desk if desk is not None else keys)
    if context:
        m["context"] = np.array(1)
    sample = np.concatenate([features(r, m)[0][::10] for r in rows])
    m["mean"] = sample.mean((0, 1))
    m["inv"] = 1 / sample.std((0, 1)).clip(min=0.15)
    for i, (a, b) in enumerate([(sample.shape[-1], 64), (64 * (4 if context else 1), 32), (32, 1)]):
        m["W" + str(i)] = rng.standard_normal((a, b), dtype="f") * np.float32(
            (2 / a) ** 0.5 if i < 2 else 0.03
        )
        m["b" + str(i)] = np.full(b, 0 if i < 2 else -3.8, "f")
    return m


# Pool evidence from the other fingers and the other hand. A centered
# temporal difference lets the second layer resolve a broad activation.
_side = np.arange(N) >= 5
_same = (_side[:, None] == _side[None, :]) & ~np.eye(N, dtype=bool)
_cross = _side[:, None] != _side[None, :]
pool = np.stack([a / a.sum(1, keepdims=True) for a in (_same, _cross)]).astype("f")


def contrast(h, reverse=False):
    a = h.reshape(-1, N, 64 * (4 if reverse else 1))
    if reverse:
        x, b, c, d = np.split(a, 4, axis=2)
        out = x + pool[0].T @ b + pool[1].T @ c + d
    else:
        d = a
        out = a.copy()
    out[2:] -= 0.5 * d[:-2]
    out[:-2] -= 0.5 * d[2:]
    if reverse:
        return out.reshape(-1, 64)
    return np.concatenate([a, pool[0] @ a, pool[1] @ a, out], axis=2).reshape(-1, 256)


def single(m, example, rng=None):
    x, spatial, y, aux = example
    h = ((x - m["mean"]) * m["inv"]).clip(-4, 4).reshape(len(x) * N, -1)
    cache = []
    for i in range(3):
        z = h @ m["W" + str(i)] + m["b" + str(i)]
        if i < 2:
            mask = (z > 0).astype("f")
            if rng is not None:
                mask *= (rng.random((len(x), 1, z.shape[1]), dtype="f") > 0.12).repeat(
                    N, axis=1
                ).reshape(z.shape) / np.float32(0.88)
            cache.append((h, mask))
            h = z * mask
            if i == 0 and "context" in m:
                h = contrast(h)
        else:
            cache.append((h, None))
    odds = np.exp(z.reshape(-1, N).clip(-20, 18))
    u = np.einsum("tf,tfc->tc", odds, spatial) + 1e-10
    score = np.column_stack([np.ones(len(x), "f"), u])
    p = score / score.sum(1, keepdims=True)
    return p, (cache, odds, u, spatial)


def single_backward(m, ctx, g):
    cache, odds, u, spatial = ctx
    delta = (np.einsum("tc,tfc->tf", g[:, 1:] / u, spatial) * odds).reshape(-1, 1)
    grad = {}
    for i in reversed(range(3)):
        h, mask = cache[i]
        if mask is not None:
            delta *= mask
        grad["W" + str(i)] = h.T @ delta
        grad["b" + str(i)] = delta.sum(0)
        if i:
            delta = delta @ m["W" + str(i)].T
        if i == 1 and "context" in m:
            delta = contrast(delta, True)
    return grad


class Adam:
    def __init__(self):
        self.steps = 0
        self.v = {}
        self.s = {}

    def update(self, m, gs, lr):
        self.steps += 1
        avg = {k: sum(g[k] for g in gs) / len(gs) for k in gs[0]}
        norm = sum(float((g * g).sum()) for g in avg.values()) ** 0.5
        for k, g in avg.items():
            g = g * min(1.0, 4 / (norm + 1e-8))
            self.v[k] = 0.9 * self.v.get(k, 0) + 0.1 * g
            self.s[k] = 0.99 * self.s.get(k, 0) + 0.01 * g * g
            m[k] -= lr * (
                (self.v[k] / (1 - 0.9**self.steps))
                / (np.sqrt(self.s[k] / (1 - 0.99**self.steps)) + 1e-7)
                + 0.01 * m[k]
            )


def loss_grad(m, ex, rng=None, weight=0):
    p, ctx = single(m, ex, rng)
    y, aux = ex[2:]
    loss, g = ctc(p, y)
    if weight:
        ii = np.flatnonzero(aux >= 0)
        g[ii] += p[ii] * weight
        g[ii, aux[ii]] -= weight
    return loss / len(y), single_backward(m, ctx, g / len(y))
