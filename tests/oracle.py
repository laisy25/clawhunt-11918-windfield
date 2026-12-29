#!/usr/bin/env python3
"""Independent oracle for the #11918 reference task.

Re-implements the written specification in Python without reading app.js:
mulberry32 seeding, bilinear field interpolation, fixed-step Euler advection
and border wrapping.  Used to cross-check reference/app.js determinism.

Run:  python tests/oracle.py [--seed 11918] [--count 480] [--steps 60]
"""
from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
W = 1600
H = 900
SCALE = 0.16
DT = 1.0 / 60.0


def _imul(a: int, b: int) -> int:
    return (a * b) & 0xFFFFFFFF


def mulberry32(seed: int):
    """Bit-exact port of the JavaScript mulberry32 used by the reference."""
    state = seed & 0xFFFFFFFF

    def nxt() -> float:
        nonlocal state
        state = (state + 0x6D2B79F5) & 0xFFFFFFFF
        t = _imul(state ^ (state >> 15), (1 | state) & 0xFFFFFFFF)
        t = ((t + _imul(t ^ (t >> 7), (61 | t) & 0xFFFFFFFF)) & 0xFFFFFFFF) ^ t
        return ((t ^ (t >> 14)) & 0xFFFFFFFF) / 4294967296.0

    return nxt


def sample(wind: dict, x: float, y: float) -> tuple[float, float]:
    cols = wind["meta"]["cols"]
    rows = wind["meta"]["rows"]
    gx = min(max(x, 0.0), 1.0) * (cols - 1)
    gy = min(max(y, 0.0), 1.0) * (rows - 1)
    i = min(cols - 2, int(math.floor(gx)))
    j = min(rows - 2, int(math.floor(gy)))
    fx = gx - i
    fy = gy - j

    def lerp(a: float, b: float, t: float) -> float:
        return a + (b - a) * t

    def bilerp(grid):
        row0 = grid[j]
        row1 = grid[j + 1]
        return lerp(lerp(row0[i], row0[i + 1], fx), lerp(row1[i], row1[i + 1], fx), fy)

    return bilerp(wind["u"]), bilerp(wind["v"])


def simulate(wind: dict, seed: int, count: int, steps: int):
    rng = mulberry32(seed)
    particles = []
    for _ in range(count):
        x = rng()
        y = rng()
        particles.append([x, y])
    for _ in range(steps):
        for p in particles:
            u, v = sample(wind, p[0], p[1])
            nx = p[0] + u * SCALE * DT
            ny = p[1] + v * SCALE * DT
            if nx < 0:
                nx += 1.0
            elif nx >= 1:
                nx -= 1.0
            if ny < 0:
                ny += 1.0
            elif ny >= 1:
                ny -= 1.0
            p[0] = nx
            p[1] = ny
    return [{"x": round(p[0] * W, 4), "y": round(p[1] * H, 4)} for p in particles]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--seed", type=int, default=11918)
    parser.add_argument("--count", type=int, default=480)
    parser.add_argument("--steps", type=int, default=60)
    parser.add_argument("--out", default="")
    args = parser.parse_args()
    wind = json.loads((ROOT / "input" / "wind.json").read_text(encoding="utf-8"))
    particles = simulate(wind, args.seed, args.count, args.steps)
    result = {
        "seed": args.seed,
        "count": args.count,
        "steps": args.steps,
        "vmax": wind["meta"]["vmax"],
        "particles": particles,
        "first": particles[:4],
        "max_x": max(p["x"] for p in particles),
        "max_y": max(p["y"] for p in particles),
    }
    if args.out:
        Path(args.out).write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"wrote {args.out}")
    print(json.dumps(result["first"], ensure_ascii=False))
    print(f"count={len(particles)} steps={args.steps} seed={args.seed}")


if __name__ == "__main__":
    main()
