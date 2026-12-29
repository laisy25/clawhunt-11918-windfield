#!/usr/bin/env python3
"""Reproduce the numeric claims in this preview's README.

Runs the app in headless Chromium from file://, compares the 60-step state
with the independent Python oracle, records benchmark numbers and the exported
SVG summary, then writes evidence/claims.json.

Run:  python tests/check_claims.py
Needs: playwright (pip install playwright && python -m playwright install chromium)
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tests"))
import oracle  # noqa: E402

URL = (ROOT / "index.html").as_uri()
WIND = json.loads((ROOT / "input" / "wind.json").read_text(encoding="utf-8"))


def main() -> None:
    console_errors: list[str] = []
    requests: list[str] = []
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page(viewport={"width": 1600, "height": 900})
        page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: console_errors.append(str(e)))
        page.on("request", lambda r: requests.append(r.url))
        page.goto(URL)
        page.wait_for_function("window.__windLab && window.__windLab.getState().ready", timeout=20000)
        page.evaluate("window.__windLab.pause(); window.__windLab.reset({seed:11918, particleCount:480}); window.__windLab.step(60)")
        state = page.evaluate("window.__windLab.getState()")
        golden = oracle.simulate(WIND, 11918, 480, 60)
        max_diff = max(max(abs(a["x"] - b["x"]), abs(a["y"] - b["y"]))
                       for a, b in zip(state["particles"], golden))
        bench = page.evaluate("window.__windLab.reset({seed:11918, particleCount:480}); window.__windLab.benchmark(300)")
        snap = page.evaluate("window.__windLab.snapshotSVG()")
        circles = page.evaluate("document.querySelectorAll('#heads circle').length")
        trail_colors = page.evaluate("Array.from(document.querySelectorAll('#trails path')).map(p=>p.getAttribute('stroke'))")
        browser.close()

    external = [u for u in requests if not u.startswith("file://") and not u.startswith("data:")]
    summary = {
        "check": "clawhunt-11918-windfield preview claims",
        "seed": 11918,
        "particleCount": 480,
        "oracle_max_diff_px": round(max_diff, 6),
        "oracle_tolerance_px": 0.05,
        "oracle_first_particles": golden[:2],
        "benchmark": bench,
        "snapshot_bytes": len(snap.encode("utf-8")),
        "snapshot_circles": circles,
        "trail_colors": trail_colors,
        "console_errors": console_errors,
        "external_requests": external,
        "all_passed": (
            max_diff <= 0.05 and bench["avgMs"] <= 16 and bench["p95Ms"] <= 24
            and len(snap.encode("utf-8")) <= 2 * 1024 * 1024
            and not console_errors and not external
        ),
    }
    out = ROOT / "evidence" / "claims.json"
    out.write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    print(f"wrote {out}")


if __name__ == "__main__":
    main()
