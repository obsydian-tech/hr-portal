#!/usr/bin/env python3
"""Test for merge-playwright-json.py. Run: python3 -B scripts/ci/test_merge_playwright_json.py"""
import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).parent
SCRIPT = HERE / "merge-playwright-json.py"
spec = importlib.util.spec_from_file_location("merge_playwright_json", SCRIPT)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


def report(title, failed=0, passed=1, duration=1000, start="2026-12-26T05:00:00.000Z"):
    return {"suites": [{"title": title, "specs": []}], "errors": [],
            "stats": {"startTime": start, "duration": duration, "expected": passed, "skipped": 0, "unexpected": failed, "flaky": 0}}


class Merge(unittest.TestCase):
    def test_counts_add_and_suites_follow_each_other(self):
        out = mod.merge(report("a.spec.ts", failed=1, passed=4, duration=3000), report("b.spec.ts", passed=6, duration=2000, start="2026-12-26T06:00:00.000Z"))
        self.assertEqual([s["title"] for s in out["suites"]], ["a.spec.ts", "b.spec.ts"])
        self.assertEqual((out["stats"]["expected"], out["stats"]["unexpected"], out["stats"]["duration"]), (10, 1, 5000.0))
        self.assertEqual(out["stats"]["startTime"], "2026-12-26T05:00:00.000Z")

    def test_a_failure_in_the_first_half_stays_a_failure(self):
        out = mod.merge(report("a", failed=2, passed=0), report("b"))
        self.assertEqual(out["stats"]["unexpected"], 2)

    def test_missing_halves(self):
        one = report("a")
        self.assertIs(mod.merge(None, one), one)
        self.assertIs(mod.merge(one, None), one)
        self.assertIsNone(mod.merge(None, None))

    def test_command_line_with_no_second_report_copies_the_first(self):
        with tempfile.TemporaryDirectory() as d:
            first, second = Path(d, "first.json"), Path(d, "out", "results.json")
            first.write_text(json.dumps(report("a", passed=3)))
            r = subprocess.run([sys.executable, "-B", str(SCRIPT), str(first), str(second)], capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertEqual(json.loads(second.read_text())["stats"]["expected"], 3)

    def test_empty_or_broken_files_do_not_stop_the_job(self):
        with tempfile.TemporaryDirectory() as d:
            first, second = Path(d, "first.json"), Path(d, "results.json")
            first.write_text("")
            second.write_text("{not json")
            r = subprocess.run([sys.executable, "-B", str(SCRIPT), str(first), str(second)], capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, r.stderr)


if __name__ == "__main__":
    unittest.main()
