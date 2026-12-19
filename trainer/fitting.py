"""Fit on training windows only, including the hand transforms and key maps."""

from concurrent.futures import ProcessPoolExecutor
import multiprocessing as mp
import time

import numpy as np

from features import features
from model import Adam, ctc_kernel, distance, init, loss_grad, single
from samples import normal, validation


def basis(rows):
    points = np.concatenate([r["xy"] for r in rows]).astype("d")
    for hand in range(2):
        a = points[:, hand]
        a = a[np.isfinite(a).all((1, 2))]
        if len(a) < 10:
            yield None
            continue
        palm = a[:, [0, 5, 9, 13, 17]].mean(1)
        axes = np.stack((a[:, 5] - a[:, 17], a[:, [8, 12, 16, 20]].mean(1) - palm), axis=-1)
        yield np.median(palm, axis=0), np.median(axes, axis=0)


def transform(row, matrices):
    xy = row["xy"].copy()
    for hand, m in enumerate(np.array(matrices)):
        xy[:, hand] = xy[:, hand].astype("d") @ m[:, :2].T + m[:, 2]
    return dict(row, xy=xy)


def prepare(old, fresh):
    ref = [r for r in old if r["desk"] and not r["new"]] or [r for r in old if not r["new"]]
    new = [r for r in old + fresh if r["new"]]
    matrices = np.stack([np.eye(2, 3), np.eye(2, 3)])
    if ref and new:
        for m, src, dst in zip(matrices, basis(new), basis(ref)):
            if src and dst:
                p, a = src
                q, b = dst
                if abs(np.linalg.det(a)) > 10:
                    m[:, :2] = b @ np.linalg.inv(a)
                    m[:, 2] = q - m[:, :2] @ p
    rows = [transform(r, matrices) if r["new"] else r for r in old + fresh]
    return rows, matrices.tolist()


def fit(rows, weight, name, epochs, end):
    rng = np.random.default_rng(83 if name == "ctx2" else 27)
    # Give the new session the same extra weight in calibration and gradients.
    cal = [r for r in rows if r["hints"]]
    cal += [r for r in cal if r["new"]] * (weight - 1)
    net = init(cal, rng, context=name == "ctx2")
    opt = Adam()
    for epoch in range(epochs):
        order = rng.permutation(len(rows))
        lr = 0.0025 * (0.15 + 0.85 * np.cos(epoch / 55 * np.pi / 2) ** 2)
        for i in range(0, len(order), 6):
            gradients = []
            for j in order[i : i + 6]:
                row = rows[j]
                ex = features(row, net, rng)
                y = ex[2]
                # A time warp can leave too few frames for repeated letters.
                if len(y) + np.sum(y[1:] == y[:-1]) > len(ex[0]):
                    ex = features(row, net)
                hint_weight = (0.22 if row["desk"] else 0.55) * max(0.08, 1 - epoch / 15)
                _, grad = loss_grad(net, ex, rng, hint_weight)
                factor = weight if row["new"] else 1
                gradients.append({k: v * factor for k, v in grad.items()})
            opt.update(net, gradients, lr)
        if time.monotonic() >= end:
            break
    print(f"{name} {weight}x: {epoch + 1} epochs", flush=True)
    return net


def predict(beam, nets, rows, matrices):
    guesses = []
    for row in rows:
        # Only frame positions reach the reader. Both heads share calibration.
        xy = transform(row, matrices)["xy"]
        sample = dict(xy=xy, t=np.arange(len(xy)), desk=True, text="", hints=None)
        example = features(sample, nets[0])
        p = np.mean([single(net, example)[0] for net in nets], axis=0)
        guesses.append(beam.read(p))
    return guesses


def score(rows, guesses):
    right = total = 0
    for row, guess in zip(rows, guesses, strict=True):
        words = row["text"].split()
        total += len(words)
        right += max(0, len(words) - distance(words, normal(guess).split()))
    return right, total


def report(label, rows, guesses):
    right, total = score(rows, guesses)
    pct = 100 * right / total
    print(f"{label} words right: {right}/{total} ({pct:.1f} %)", flush=True)
    return pct


def train_pair(old, fresh, beam, start):
    ctc_kernel()  # Compile once before starting workers.
    weighted = fresh[0]["new"]
    choice = 2 if weighted else 1
    with ProcessPoolExecutor(max_workers=2, mp_context=mp.get_context("spawn")) as pool:
        # Without --since neither the maps nor the gradients depend on the
        # multiplier. There is no model selection to do in that case.
        if weighted:
            a, b, dev = validation(old, fresh)
            if dev and b:
                train, mats = prepare(a, b)
                jobs = {w: pool.submit(fit, train, w, "ctx2", 20, start + 72) for w in (2, 5)}
                results = {}
                for w, job in jobs.items():
                    guesses = predict(beam, [job.result()], dev, mats)
                    pct = report(f"validation {w}x", dev, guesses)
                    edits = sum(distance(r["text"], g) for r, g in zip(dev, guesses))
                    results[w] = (pct, -edits)
                choice = max(results, key=results.get)
            print(f"selected {choice}x on {len(dev)} validation sentences", flush=True)
        train, mats = prepare(old, fresh)
        jobs = [
            pool.submit(fit, train, choice, name, 36, start + 185) for name in ("plain", "ctx2")
        ]
        return [job.result() for job in jobs], mats
