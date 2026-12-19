"""Frame-only finger features. No labels or detection times used for extraction."""

import numpy as np

ABC = "_ abcdefghijklmnopqrstuvwxyz"
KEY = {
    c: (j + [0, 0.25, 0.75][i], i, (5 if j >= 5 else 0) + [4, 3, 2, 1, 1, 1, 1, 2, 3, 4][j])
    for i, row in enumerate(("qwertyuiop", "asdfghjkl", "zxcvbnm"))
    for j, c in enumerate(row)
}
K = np.array([KEY[c] for c in ABC[2:]], np.float32)
F = np.array([0, 1, 2, 3, 4, 6, 7, 8, 9])  # The page uses the left thumb for space.
N = len(F)


def geometry(r, rng=None):
    p = r["xy"].copy()
    t = r["t"]
    visible = np.isfinite(p[:, :, 0, 0])
    for h in range(2):
        ix = np.where(visible[:, h])[0]
        if not len(ix):
            p[:, h] = 0
        elif len(ix) < len(p):
            bad = np.where(~visible[:, h])[0]
            for j in range(21):
                for k in range(2):
                    p[bad, h, j, k] = np.interp(bad, ix, p[ix, h, j, k])
    if rng is not None:
        p = (p - 640) * np.float32(rng.uniform(0.96, 1.04)) + 640
        p += rng.normal(0, 12, (1, 2, 1, 2)).astype("f")
        p += rng.standard_normal(p.shape, dtype="f") * np.float32(rng.uniform(0, 0.35))
        # Smooth time warp plus occasional dropped frames, preserving both endpoints.
        n = len(p)
        step = rng.uniform(0.94, 1.06)
        grid = np.linspace(0, n - 1, round(n * step))
        knots = np.linspace(0, n - 1, 7)
        grid += np.interp(grid, knots, np.r_[0, rng.uniform(-2, 2, 5), 0])
        grid = grid[np.r_[True, rng.random(len(grid) - 2) > 0.012, True]]
        i = grid.astype(int)
        f = (grid - i).astype("f")[:, None, None, None]
        p = p[i] * (1 - f) + p[(i + 1).clip(max=n - 1)] * f
        t = np.interp(grid, np.arange(n), t)
        visible = visible[i]
    palm = p[:, :, [0, 5, 9, 13, 17]].mean(2)
    span = np.linalg.norm(p[:, :, 5] - p[:, :, 17], axis=2)
    scale = np.clip(np.median(span) / 2.6, 34, 52)
    # Centre on the typical hand location in this window. Blend a long
    # moving average to accommodate drift without erasing individual reaches.
    pad = np.pad(palm, ((35, 35), (0, 0), (0, 0)), mode="reflect").cumsum(0, dtype="d")
    home = (0.5 * np.median(palm, axis=0) + 0.5 * (pad[70:] - pad[:-70]) / 70).astype("f")
    tip = p[:, :, 4::4]
    rel = ((tip - home[:, :, None]) / scale).reshape(len(t), 10, 2)[:, F]
    return t, rel, p, visible, palm, span, scale


def calibrate(rows, desk):
    pos, truth = [], []
    for r in rows:
        if r["desk"] != desk:
            continue
        t, rel, *_ = geometry(r)
        for tt, c in r["hints"]:
            if c in KEY:
                pos.append(rel[np.argmin(abs(t - tt - 56))])
                truth.append(KEY[c])
    if not pos:
        return None
    pos = np.array(pos)
    truth = np.array(truth)
    base = basis(pos)
    std = F[None, :] == truth[:, 2, None]
    choice = std.argmax(1)
    for it in range(5):
        x = base[np.arange(len(pos)), choice]
        penalty = np.diag([0.01, 0.01, 0.01, 0.1, 0.1, 0.1] * 2 + [1.0] * N)
        w = np.linalg.solve(x.T @ x + penalty, x.T @ truth[:, :2]).astype("f")
        dist = ((base @ w - truth[:, None, :2]) ** 2).sum(-1)
        cost = dist + 0.55 * (~std)
        cost[:, 0] = 1000
        choice = cost.argmin(1)
    return w


def basis(rel):
    x, y = (rel / 4).transpose(2, 0, 1)
    b = np.stack([np.ones_like(x), x, y, x * y, x * x, y * y], axis=-1)
    return np.concatenate(
        [
            b * (F < 5)[None, :, None],
            b * (F >= 5)[None, :, None],
            np.broadcast_to(np.eye(N, dtype="f"), (*x.shape, N)),
        ],
        axis=2,
    )


def spatial(rel, w):
    # Fixed likelihood over keys for each candidate finger. Keep weak tails for odd reaches.
    loc = basis(rel) @ w
    diff = loc[:, :, None, :] - K[None, None, :, :2]
    d = (diff**2).sum(-1)
    finger = K[:, 2][None, :] != F[:, None]
    v = np.exp(-3.1 * d - 1.6 * finger.astype("f")) + 0.015 * np.exp(-1.3 * d)
    v /= v.sum(2, keepdims=True).clip(min=1e-8)
    prob = np.zeros((len(rel), N, len(ABC) - 1), "f")
    prob[:, 1:, 1:] = v[:, 1:]
    prob[:, 0, 0] = 1
    return prob, loc


def features(r, model, rng=None):
    t, rel, p, vis, palm, span, scale = geometry(r, rng)
    prob, loc = spatial(rel, model["deskmap" if r["desk"] else "keymap"])
    T = len(t)
    h = F // 5
    tip = p[:, :, 4::4].reshape(T, 10, 2)[:, F]
    joint = p[:, :, 2::4].reshape(T, 10, 2)[:, F]
    mid = p[:, :, 3::4].reshape(T, 10, 2)[:, F]
    base = palm[:, h]

    def velocity(x):
        return np.diff(x, axis=0, prepend=x[:1])

    v = velocity(tip)
    speed = np.linalg.norm(v, axis=-1, keepdims=True)
    hand_v = velocity(palm)[:, h]
    rest = v - hand_v
    byhand = np.stack([speed[:, 1:5].mean(1), speed[:, 5:].mean(1)], axis=1)[:, h]
    maxspeed = np.stack([speed[:, 1:5].max(1), speed[:, 5:].max(1)], axis=1)[:, h]
    motion = np.concatenate(
        [
            v / 5,
            speed / 5,
            rest / 4,
            velocity(tip - joint) / 3,
            hand_v / 3,
            byhand / 5,
            maxspeed / 6,
            velocity(joint) / 4,
            velocity(tip - mid) / 2,
        ],
        axis=2,
    )
    # A shared width-12 temporal convolution over each finger trajectory.
    idx = np.clip(np.arange(T)[:, None] + np.arange(-6, 6), 0, T - 1)
    win = motion[idx].transpose(0, 2, 1, 3).reshape(T, N, -1)
    static = np.concatenate(
        [
            rel,
            (tip - base) / scale,
            (tip - joint) / scale,
            (tip - mid) / scale,
            (joint - base) / scale,
            (base - [[[640, 480]]]) / 170,
            (span[:, h, None] - 110) / 15,
            vis[:, h, None],
            (loc - [4.5, 1]) / 2,
            np.broadcast_to(np.eye(N, dtype="f") * 2, (T, N, N)),
            np.full((T, N, 1), float(r["desk"]), "f"),
        ],
        axis=-1,
    )
    x = np.concatenate([win, static], axis=-1).astype("f").clip(-5, 5)
    y = np.array([ABC.index(c) for c in r["text"]], np.int32)
    aux = np.full(T, -1, np.int32)
    if r["hints"]:
        if not r["desk"]:
            aux.fill(0)
        for tt, c in r["hints"]:
            if len(c) == 1 and c in ABC:
                j = np.argmin(abs(t - tt - 42))
                aux[j] = ABC.index(c)
    return x, prob, y, aux
