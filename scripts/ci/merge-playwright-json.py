#!/usr/bin/env python3
"""Join the json reports of two Playwright runs into one file (NH-454).

The new app's pepla-dev tests run in two halves with a fresh AWS sign-in before each. Playwright empties its output
folder when a run starts, so the first half's results.json is kept elsewhere and joined here after the second half.

  merge-playwright-json.py <first-half.json> <second-half-results.json>

The second path is read and written back as the joined report. A missing or empty first file leaves the second as it is;
a missing second file (the second half wrote nothing) becomes a copy of the first. Suites are put one after the other,
the counts and the duration add up, errors are kept. Standard library only.
Test: python3 -B scripts/ci/test_merge_playwright_json.py
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

COUNTS = ("expected", "skipped", "unexpected", "flaky")


def read(path: Path) -> dict | None:
    try:
        text = path.read_text(encoding="utf8")
    except OSError:
        return None
    if not text.strip():
        return None
    try:
        data = json.loads(text)
    except json.JSONDecodeError:
        return None
    return data if isinstance(data, dict) else None


def merge(first: dict | None, second: dict | None) -> dict | None:
    if first is None:
        return second
    if second is None:
        return first
    out = dict(second)
    out["suites"] = list(first.get("suites") or []) + list(second.get("suites") or [])
    out["errors"] = list(first.get("errors") or []) + list(second.get("errors") or [])
    a, b = first.get("stats") or {}, second.get("stats") or {}
    stats = dict(b)
    for key in COUNTS:
        stats[key] = int(a.get(key, 0)) + int(b.get(key, 0))
    stats["duration"] = float(a.get("duration", 0)) + float(b.get("duration", 0))
    if a.get("startTime"):
        stats["startTime"] = a["startTime"]
    out["stats"] = stats
    return out


def main(argv: list[str]) -> int:
    if len(argv) != 3:
        print(__doc__)
        return 2
    first, target = Path(argv[1]), Path(argv[2])
    joined = merge(read(first), read(target))
    if joined is None:
        print("merge-playwright-json: no report from either half; nothing written")
        return 0
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(joined), encoding="utf8")
    print(f"merge-playwright-json: {len(joined.get('suites', []))} suites, {joined.get('stats', {})}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
