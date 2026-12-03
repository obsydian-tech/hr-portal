#!/usr/bin/env python3
"""Name the tests that fail only when several run at once (nightly dev run, plan item 2, stage 2).

The nightly run gives the main acceptance step several Playwright workers. When that step has
failures, this script runs each failed test again on its own (one worker, same pepla-dev, same
web address) and prints one line per test:

  ONLY WITH SEVERAL WORKERS   passed on its own: the clash is the cause (shared login, data, port)
  ALSO FAILS ALONE            failed on its own too: an ordinary fault, not the workers

It judges nothing and changes nothing: the main step keeps its red result, and nothing is skipped
or retried away. The lines go to the log and to the run summary (test names only, no files are
uploaded). Standard library only. Test: python3 -B scripts/ci/test_workers_only_failures.py

  workers-only-failures.py <results.json> [--max N]     run from pepla-web/
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

BAD = {"failed", "timedOut", "interrupted"}
ONLY_WITH_WORKERS = "ONLY WITH SEVERAL WORKERS"
ALSO_ALONE = "ALSO FAILS ALONE"


def failed_tests(results: dict) -> list[dict]:
    """Every test whose last attempt did not pass: file, line, project, title. Skipped tests do not count."""
    found: list[dict] = []
    seen: set[tuple] = set()

    def walk(suite: dict, file: str, titles: list[str]) -> None:
        file = suite.get("file") or file
        here = titles + ([suite["title"]] if suite.get("title") and not str(suite["title"]).endswith((".ts", ".js")) else [])
        for spec in suite.get("specs", []):
            for test in spec.get("tests", []):
                res = test.get("results") or []
                if not res or res[-1].get("status") not in BAD:
                    continue
                key = (spec.get("file") or file, spec.get("line"), test.get("projectName"))
                if key in seen:
                    continue
                seen.add(key)
                found.append({
                    "file": spec.get("file") or file,
                    "line": spec.get("line"),
                    "project": test.get("projectName") or "",
                    "title": " › ".join(here + [spec.get("title", "")]),
                })
        for sub in suite.get("suites", []):
            walk(sub, file, here)

    for top in results.get("suites", []):
        walk(top, top.get("file") or "", [])
    return found


def verdict(passed_alone: bool) -> str:
    return ONLY_WITH_WORKERS if passed_alone else ALSO_ALONE


def run_alone(test: dict) -> bool:
    """One worker, list reporter (so the main step's results.json is left alone). True when it passes."""
    cmd = ["npx", "playwright", "test", "-c", "e2e/acceptance/playwright.config.ts", "--workers=1", "--reporter=list",
           f"--project={test['project']}", f"e2e/acceptance/{Path(test['file']).name}:{test['line']}"]
    return subprocess.run(cmd, check=False).returncode == 0


def report(tests: list[dict], outcomes: dict[int, bool], skipped: int) -> str:
    lines = [f"Several workers, nightly dev run: {len(tests)} test(s) failed in the main step."]
    for i, t in enumerate(tests):
        if i in outcomes:
            lines.append(f"- {verdict(outcomes[i])}: {t['project']} {t['title']}")
        else:
            lines.append(f"- NOT RUN ALONE (over the limit): {t['project']} {t['title']}")
    only = sum(1 for ok in outcomes.values() if ok)
    lines.append(f"Only with several workers: {only}. Also fail alone: {len(outcomes) - only}. Not re-run: {skipped}.")
    return "\n".join(lines)


def main(argv: list[str]) -> int:
    if not argv:
        print(__doc__)
        return 2
    path, limit = Path(argv[0]), 25
    if "--max" in argv:
        limit = int(argv[argv.index("--max") + 1])
    if not path.exists():
        print(f"Several workers, nightly dev run: no results file at {path}, nothing to read.")
        return 0
    tests = failed_tests(json.loads(path.read_text()))
    if not tests:
        text = "Several workers, nightly dev run: no test failed in the main step."
    else:
        outcomes = {i: run_alone(t) for i, t in enumerate(tests[:limit])}
        text = report(tests, outcomes, max(0, len(tests) - limit))
    print(text)
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as fh:
            fh.write(text + "\n")
    return 0  # report only: the main step's own result stands


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
