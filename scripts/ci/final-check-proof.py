#!/usr/bin/env python3
"""One line of proof for the Jira close of a card, from a merged PR number.

    python3 scripts/ci/final-check-proof.py 636
    python3 scripts/ci/final-check-proof.py 636 --tests 'rec-ui-01.*AC-13'

What it does (read only, the gh CLI, GET requests only, no comments, no writes):
  1. Reads the PR and takes its merge commit.
  2. Finds the "Deploy Lambdas" run for that commit and its job "App E2E on pepla-dev",
     in every attempt (re-runs), newest last.
  3. Judges the newest attempt by its job result and, when the job was cancelled (a later
     merge cancels the running one), by its step results.
  4. Reads the job log for the card's own test lines and counts passed / failed / skipped.
     The card's own tests are --tests (a regex on the test line), or by default the
     spec files the PR adds and the card pages it adds (pepla-web/e2e/acceptance/cards/*.md).
  5. Prints one line. Exit 0 = clean answer. Exit 2 = no clean answer: a thread looks.

It never says "clean" on a guess: a missing run, a run still going, a cancelled run with
steps that never ran, a red job, or a card line that only skipped all print NOT CLEAN.
"""
import argparse
import json
import re
import subprocess
import sys

REPO = "obsydian-tech/hr-portal"
RUN_NAME = "Deploy Lambdas"
JOB_SUFFIX = "App E2E on pepla-dev"
# Steps that run tests. A cancelled job counts as proof only if every one of these passed.
TEST_STEP = re.compile(r"^(Run journeys|Run new app acceptance tests|Company walk|Hire board)", re.I)
# Playwright list-reporter lines: "  ✓  75 [desktop-1280] › e2e/acceptance/x.spec.ts:797:7 › title (12.1s)"
LINE = re.compile(r"^\S+\s+(?P<mark>[✓✘\-])\s+\d+\s+\[(?P<proj>[^\]]+)\]\s+›\s+(?P<rest>.*)$")


class Unclear(Exception):
    pass


def gh(path, raw=False):
    cmd = ["gh", "api", "-X", "GET", path]
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0:
        raise Unclear(f"gh could not read {path.split('?')[0]}: {r.stderr.strip().splitlines()[-1] if r.stderr.strip() else 'no reason given'}")
    return r.stdout if raw else json.loads(r.stdout)


def paged(path, key):
    out, page = [], 1
    while True:
        sep = "&" if "?" in path else "?"
        d = gh(f"{path}{sep}per_page=100&page={page}")
        items = d[key] if isinstance(d, dict) else d
        out += items
        if len(items) < 100:
            return out
        page += 1


def card_tests_regex(files):
    """Default meaning of 'the card's own tests'."""
    parts = []
    for f in files:
        name = f["filename"]
        if f["status"] != "added":
            continue
        m = re.match(r"pepla-web/e2e/acceptance/([^/]+)\.spec\.ts$", name)
        if m:
            parts.append(re.escape(m.group(1)) + r"\.spec\.ts")
        m = re.match(r"pepla-web/e2e/acceptance/cards/([^/]+)\.md$", name)
        if m:
            parts.append(re.escape(m.group(1)) + r"\.spec\.ts")
    return "|".join(sorted(set(parts))) or None


def judge_attempt(job):
    """Return (verdict, detail) for one attempt: verdict is green, red, or incomplete."""
    steps = job.get("steps", [])
    bad = [s["name"] for s in steps if s["conclusion"] == "failure"]
    if job["conclusion"] == "success":
        return "green", ""
    if job["conclusion"] == "failure":
        return "red", "; ".join(bad) or "no step marked failed"
    # cancelled, skipped or still going: judge by the steps
    test_steps = [s for s in steps if TEST_STEP.match(s["name"])]
    if bad:
        return "red", "; ".join(bad)
    if test_steps and all(s["conclusion"] == "success" for s in test_steps):
        return "green", f"job was {job['conclusion'] or job['status']} but all {len(test_steps)} test steps passed"
    not_done = [s["name"] for s in test_steps if s["conclusion"] != "success"]
    return "incomplete", f"job {job['conclusion'] or job['status']}; test steps not passed: " + ("; ".join(not_done) or "none found")


def count_lines(log, rx, dev_only=False):
    """Distinct (width, test) lines. A test that shows ✓ anywhere and ✘ nowhere counts as passed."""
    seen = {}
    for raw in log.splitlines():
        m = LINE.match(raw.lstrip("﻿"))
        if not m or not rx.search(m.group("rest")):
            continue
        title = m.group("rest").rsplit(" (", 1)[0]
        if dev_only and "@pepla-dev" not in title:
            continue
        seen.setdefault((m.group("proj"), title), set()).add(m.group("mark"))
    passed = sum(1 for v in seen.values() if "✓" in v and "✘" not in v)
    failed = sum(1 for v in seen.values() if "✘" in v)
    skipped = sum(1 for v in seen.values() if v == {"-"})
    return len(seen), passed, failed, skipped


def run(pr, tests):
    p = gh(f"repos/{REPO}/pulls/{pr}")
    if not p.get("merged"):
        raise Unclear(f"PR {pr} is not merged ({p.get('state')})")
    sha = p["merge_commit_sha"]
    short = sha[:7]
    runs = [r for r in paged(f"repos/{REPO}/actions/runs?head_sha={sha}", "workflow_runs") if r["name"] == RUN_NAME]
    if not runs:
        raise Unclear(f"PR {pr} merge {short}: no '{RUN_NAME}' run found for it")
    run = max(runs, key=lambda r: r["id"])
    jobs = [j for j in paged(f"repos/{REPO}/actions/runs/{run['id']}/jobs?filter=all", "jobs") if j["name"].endswith(JOB_SUFFIX)]
    if not jobs:
        raise Unclear(f"PR {pr} run {run['id']}: no job '{JOB_SUFFIX}' (the dev test job did not start)")
    jobs.sort(key=lambda j: (j.get("run_attempt") or 1, j["id"]))
    judged = [(j, *judge_attempt(j)) for j in jobs]
    last, verdict, detail = judged[-1]
    history = ", ".join(
        f"attempt {j.get('run_attempt') or 1} {v}" + (f" on {d}" if v == "red" and d else "") for j, v, d in judged
    )
    head = f"PR {pr} (merge {short}) run {run['id']}: {history}"
    if run["status"] != "completed" and last["status"] != "completed":
        raise Unclear(f"{head}; still running")
    if verdict != "green":
        raise Unclear(f"{head}; newest attempt {verdict}: {detail}")

    regex = tests or card_tests_regex(paged(f"repos/{REPO}/pulls/{pr}/files", "files"))
    tail = ""
    if regex:
        log = gh(f"repos/{REPO}/actions/jobs/{last['id']}/logs", raw=True)
        rx = re.compile(regex)
        n, ok, bad, skip = count_lines(log, rx, dev_only=True)
        if n == 0 and count_lines(log, rx)[0] == 0:
            tail = f"; no test lines in the dev job matched /{regex}/ (the card may have none there, or pass --tests)"
        elif n == 0:
            tail = f"; the card's tests (/{regex}/) have no @pepla-dev line, so dev proves only that the job is green"
        elif bad:
            raise Unclear(f"{head}; card test lines /{regex}/: {bad} failed of {n}")
        elif ok == 0:
            raise Unclear(f"{head}; card test lines /{regex}/: its {n} @pepla-dev line(s) all skipped on dev (they run in the no-backend run), nothing proven there; name the real dev tests with --tests")
        else:
            tail = f"; card test lines /{regex}/: {ok} passed, {skip} skipped, 0 failed (of {n})"
    else:
        tail = "; the PR adds no spec of its own, so no card test lines were checked (pass --tests to check some)"
    extra = f" ({detail})" if detail else ""
    return f"CLEAN: {head}; job {last['conclusion']}{extra}{tail}"


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("pr", type=int, help="merged PR number")
    ap.add_argument("--tests", help="regex for the card's own test lines in the dev job log")
    a = ap.parse_args()
    try:
        print(run(a.pr, a.tests))
        return 0
    except Unclear as e:
        print(f"NOT CLEAN, a thread looks: {e}")
        return 2


if __name__ == "__main__":
    sys.exit(main())
