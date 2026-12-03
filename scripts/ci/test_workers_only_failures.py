#!/usr/bin/env python3
"""Test for workers-only-failures.py. Run: python3 -B scripts/ci/test_workers_only_failures.py"""
import importlib.util
import sys
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("wof", Path(__file__).with_name("workers-only-failures.py"))
wof = importlib.util.module_from_spec(spec)
sys.modules["wof"] = wof
spec.loader.exec_module(wof)


def test(project, status, title="t", line=10, file="a.spec.ts"):
    return {"file": file, "line": line, "title": title, "tests": [{"projectName": project, "results": [{"status": status}]}]}


RESULTS = {"suites": [{"title": "a.spec.ts", "file": "a.spec.ts", "specs": [
    test("desktop-1280", "passed", "ok"),
    test("desktop-1280", "failed", "AC-1 breaks", 12),
    test("phone-390", "timedOut", "AC-2 slow", 20),
    test("phone-390", "skipped", "AC-3 dev only", 30),
], "suites": [{"title": "inner", "specs": [test("desktop-1280", "failed", "AC-4 nested", 40)]}]}]}


class T(unittest.TestCase):
    def test_finds_failed_and_timed_out_only(self):
        got = wof.failed_tests(RESULTS)
        self.assertEqual([(t["project"], t["line"]) for t in got], [("desktop-1280", 12), ("phone-390", 20), ("desktop-1280", 40)])
        self.assertEqual(got[2]["title"], "inner › AC-4 nested")

    def test_last_attempt_decides(self):
        r = {"suites": [{"file": "a.spec.ts", "specs": [{"file": "a.spec.ts", "line": 1, "title": "x", "tests": [
            {"projectName": "desktop-1280", "results": [{"status": "failed"}, {"status": "passed"}]}]}]}]}
        self.assertEqual(wof.failed_tests(r), [])

    def test_report_names_both_kinds_and_the_unrun(self):
        tests = wof.failed_tests(RESULTS)
        text = wof.report(tests, {0: True, 1: False}, 1)
        self.assertIn(wof.ONLY_WITH_WORKERS + ": desktop-1280", text)
        self.assertIn(wof.ALSO_ALONE + ": phone-390", text)
        self.assertIn("NOT RUN ALONE", text)
        self.assertIn("Only with several workers: 1. Also fail alone: 1. Not re-run: 1.", text)


if __name__ == "__main__":
    unittest.main()
