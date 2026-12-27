#!/usr/bin/env python3
"""Choose which of the new app's spec files run on pepla-dev after a merge (NH-474). Standard library only.

  pick-dev-specs.py          before the main run: writes the choice to the run summary and, when the run is short, puts
                             PW_FILES (acceptance/<name>.spec.ts ...) in GITHUB_ENV. No PW_FILES means everything runs.
  pick-dev-specs.py record   after both halves: prints "DEV-TESTED {json}". A later run reads that line from this job's log
                             to know where its range starts and which spec files were red.

A run may be short only for a push (and only while the switch DEV_SHORT_RUN is "true") or a by-hand run with "short".
Chosen = the always-run list + spec files changed in the range + spec files red in the last counting run + for every other
changed file, the spec files linked to it. A support file is linked to the specs that import or name it; any other file to
the specs changed in the same merge into develop. Anything unclear (no counting run, GitHub or git does not answer, a file
linked to nothing) means everything runs.

The log is public: it gets file names and reasons only.
Test: python3 -B scripts/ci/test_pick_dev_specs.py
"""
from __future__ import annotations

import json
import os
import posixpath
import re
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path

ALWAYS = (
    "ten-01 ten-02 ten-03 ten-04 ten-05 ten-06 ten-07 ten-08 ten-04.2 ten-04.7 ten-06.2 nh-387 nh-388 nh-388-b "
    "int-01 be-17 be-17.1 nh-384 nh-252 rec-04 pins mod-01 mod-02 mod-03"
).split()

ACC = "pepla-web/e2e/acceptance/"
SUPPORT = ACC + "support/"
APP_TESTS = ".github/workflows/app-e2e-dev.yml"
DEPLOY = ".github/workflows/deploy-lambdas.yml"
# The workflows whose runs can say what was tested.
WORKFLOWS = (DEPLOY, ".github/workflows/app-e2e-dev-nightly.yml", APP_TESTS)
DEPLOY_JOB = "Deploy to pepla-dev"
TEST_JOB = "App E2E on pepla-dev"
MARK = "DEV-TESTED "
RUNS_LOOKED_AT = 40

# A change to one of these changes what every test meets on pepla-dev.
FULL = [re.compile(p) for p in (
    r"\.github/workflows/app-e2e-dev[^/]*\.yml",
    r"\.github/workflows/deploy-lambdas\.yml",
    r"scripts/ci/(pick-dev-specs\.py|seed-dev[^/]*\.py|cleanup-dev-e2e\.py|reset-dev-[^/]*\.py|load-e2e-logins\.py|dev-[^/]*\.sh|deploy-web-dev\.sh)",
    r"pepla-web/e2e/acceptance/playwright\.config\.ts",
    r"pepla-web/(package[^/]*\.json|angular\.json|tsconfig[^/]*)",
)]
# The dev run never reads these, or only reads and cannot fail on them.
IGNORED = [re.compile(p) for p in (
    r".*\.md",
    r"docs/.*",
    r"pepla-web/help/media/.*\.(png|jpe?g|gif|webp|svg|webm|mp4)",
    r"pepla-web/e2e/(journeys|parity)/.*",
    r"pepla-web/e2e/acceptance/(allow|cards)/.*",
    r"bootstrap/.*",
    r"\.github/workflows/(?!app-e2e-dev|deploy-lambdas\.yml|terraform-apply\.yml)[^/]*",
    r"scripts/ci/(test_[^/]*\.py|pick-acceptance-specs\.py|acceptance-spec-seconds\.json|check-ai-guard\.py|check-permissions\.py"
    r"|check-lambda-settings\.py|check-rule-slips\.py|check-tf-duplicates\.py|check-prevent-destroy\.py"
    r"|permission-check-exceptions\.txt|show-[^/]*\.py|time-hire-reads\.py)",
)]


class Full(Exception):
    """Everything runs; the message says why."""


def matches(path: str, patterns: list) -> bool:
    return any(p.fullmatch(path) for p in patterns)


def spec_name(path: str) -> str | None:
    """"nh-1" for pepla-web/e2e/acceptance/nh-1.spec.ts, else None."""
    m = re.fullmatch(re.escape(ACC) + r"([^/]+)\.spec\.ts", path)
    return m.group(1) if m else None


# ---------------------------------------------------------------- git

def git(*args: str) -> str:
    done = subprocess.run(["git", "-c", "core.quotepath=false", *args], capture_output=True, text=True, errors="replace")
    if done.returncode != 0:
        raise Full(f"git {args[0]} failed")
    return done.stdout


def merges(tip: str) -> list[list[str]]:
    """The files of every commit on develop's first-parent line up to `tip` (a merge: against its first parent)."""
    out = git("log", "--first-parent", "-m", "--no-renames", "--name-only", "--format=%x01", tip)
    return [[line for line in block.splitlines() if line] for block in out.split("\x01")[1:]]


# ---------------------------------------------------------------- support files (rule 6)

IMPORT = re.compile(r"""(?:\bfrom|\bimport|\brequire)\s*\(?\s*['"](\.{1,2}/[^'"]*)['"]""")


class Support:
    """Who imports and who names each file under e2e/acceptance. Paths are relative to the repository."""

    def __init__(self) -> None:
        self.text = {p.as_posix(): p.read_text(errors="replace") for p in Path(ACC).rglob("*")
                     if p.suffix in (".ts", ".mjs", ".js") and ".output" not in p.parts}
        # join(__dirname, 'support', 'a', 'b.json') names support/a/b.json as much as the plain path does
        self.joined = {f: re.sub(r"""['"`]\s*,\s*['"`]""", "/", t) for f, t in self.text.items()}
        self.importers: dict[str, set[str]] = {}
        for f, text in self.text.items():
            for rel in IMPORT.findall(text):
                base = posixpath.normpath(posixpath.join(posixpath.dirname(f), rel))
                tries = [base, base + ".ts", base + ".mjs", base + ".js", base + "/index.ts"]
                if base.endswith(".js"):
                    tries.append(base[:-3] + ".ts")
                for target in tries:
                    self.importers.setdefault(target, set()).add(f)

    def specs_reading(self, files: set[str]) -> set[str]:
        """The spec names among `files` and everything that imports them, directly or through another file."""
        seen, todo = set(files), list(files)
        while todo:
            for user in self.importers.get(todo.pop(), ()):
                if user not in seen:
                    seen.add(user)
                    todo.append(user)
        return {name for name in map(spec_name, seen) if name}

    def of(self, path: str) -> set[str] | None:
        """The specs a changed support file picks; None when nothing at all reads it."""
        users = set(self.importers.get(path, ()))
        if not users:  # a data file: whoever imports a file of its folder, or of the nearest folder above it that has one
            parts = path[len(SUPPORT):].split("/")[:-1]
            for depth in range(len(parts), min(len(parts), 1) - 1, -1):  # never wider than the card's own folder
                folder = SUPPORT + "".join(f"{p}/" for p in parts[:depth])
                users = {f for target, who in self.importers.items() if target.startswith(folder) for f in who}
                if users:
                    break
        named = path[len(ACC):]  # support/...
        users |= {f for f, text in self.joined.items() if f != path and named in text}
        return self.specs_reading(users) if users else None


# ---------------------------------------------------------------- which specs have a dev test

def listed() -> tuple[set[str], set[str]]:
    """(spec names with an @pepla-dev test, those with one in the main run), as Playwright lists them."""
    workflow = Path(APP_TESTS).read_text()
    split_off = re.search(r'--shard=1/2 --grep-invert "([^"]*)"', workflow)
    if not split_off:
        raise Full(f"{APP_TESTS}: the main run's --grep-invert was not found")
    command = ["npx", "--no-install", "playwright", "test", "-c", "e2e/acceptance/playwright.config.ts",
               "--project=desktop-1280", "--list", "--reporter=json"]
    env = dict(os.environ, ACCEPTANCE_TARGET="pepla-dev", E2E_BASE_URL="http://127.0.0.1:4300")
    env.pop("PLAYWRIGHT_JSON_OUTPUT_NAME", None)
    found = []
    for extra in ([], ["--grep-invert", split_off.group(1)]):
        try:
            done = subprocess.run(command + extra, cwd="pepla-web", env=env, capture_output=True, text=True, timeout=240)
            report = json.loads(done.stdout)
            if done.returncode != 0 or report.get("errors"):
                raise ValueError
            # the outermost suite is the spec file, also when a test is written in a support file
            names = {m.group(1) for s in report["suites"] if (m := re.fullmatch(r"([^/]+)\.spec\.ts", s["file"]))}
        except (OSError, subprocess.SubprocessError, ValueError, KeyError):
            raise Full("Playwright could not list the dev tests") from None
        found.append(names)
    return found[0], found[1]


# ---------------------------------------------------------------- earlier runs (rule 2)

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


class GitHub:
    def __init__(self) -> None:
        self.repo = os.environ.get("GITHUB_REPOSITORY", "")
        self.base = f"{os.environ.get('GITHUB_API_URL', 'https://api.github.com')}/repos/{self.repo}"
        self.token = os.environ.get("GH_TOKEN", "")
        self.opener = urllib.request.build_opener(NoRedirect)

    def read(self, url: str, auth: bool = True) -> bytes:
        headers = {"Accept": "application/vnd.github+json", "User-Agent": "pick-dev-specs"}
        if auth:
            headers["Authorization"] = f"Bearer {self.token}"
        with self.opener.open(urllib.request.Request(url, headers=headers), timeout=30) as answer:
            return answer.read()

    def get(self, path: str) -> dict:
        try:
            return json.loads(self.read(self.base + path))
        except urllib.error.HTTPError as e:
            raise Full(f"GitHub did not answer (HTTP {e.code})") from None
        except (OSError, ValueError):
            raise Full("GitHub did not answer") from None

    def log(self, job: int) -> str | None:
        """A job's log, or None when there is none. The answer is a redirect to a store that must not see the token."""
        try:
            try:
                return self.read(f"{self.base}/actions/jobs/{job}/logs").decode("utf-8", "replace")
            except urllib.error.HTTPError as e:
                if e.code not in (301, 302, 303, 307):
                    raise
                return self.read(e.headers["Location"], auth=False).decode("utf-8", "replace")
        except urllib.error.HTTPError as e:
            if e.code in (404, 410):
                return None
            raise Full(f"GitHub did not give a job log (HTTP {e.code})") from None
        except OSError:
            raise Full("GitHub did not give a job log") from None

    def runs(self, workflow: str, query: str = "") -> list[dict]:
        """Runs of one workflow on this repository's develop branch."""
        answer = self.get(f"/actions/workflows/{posixpath.basename(workflow)}/runs?branch=develop&per_page=100{query}")
        return [r for r in answer.get("workflow_runs", [])
                if r.get("head_branch") == "develop"
                and (r.get("head_repository") or {}).get("full_name") == self.repo
                and str(r.get("path", "")).split("@")[0] == workflow]

    def jobs(self, run: int) -> list[dict]:
        return self.get(f"/actions/runs/{run}/jobs?per_page=100").get("jobs", [])


def recorded(log: str) -> dict | None:
    """The last DEV-TESTED line a step printed (each log line starts with its time)."""
    found = re.findall(r"^\ufeff?\d{4}-\d\d-\d\dT[\d:.]+Z " + MARK + r"(\{.*?\})\r?$", log, re.M)
    try:
        return json.loads(found[-1]) if found else None
    except ValueError:
        return None


def last_counting(tip: str) -> tuple[str, set[str]]:
    """The newest commit on develop's first-parent line that a counting run tested, and the spec names red there."""
    github = GitHub()
    place = {sha: i for i, sha in enumerate(git("rev-list", "--first-parent", tip).split())}
    current = os.environ.get("GITHUB_RUN_ID", "")
    runs = [r for w in WORKFLOWS for r in github.runs(w) if str(r["id"]) != current and r.get("head_sha") in place]
    runs.sort(key=lambda r: place[r["head_sha"]])

    deployed: dict[str, list[str]] = {}

    def deploy_times(sha: str) -> list[str]:
        if sha not in deployed:
            deployed[sha] = [j["completed_at"] for r in github.runs(DEPLOY, f"&head_sha={sha}") for j in github.jobs(r["id"])
                             if j.get("name") == DEPLOY_JOB and j.get("conclusion") == "success" and j.get("completed_at")]
        return deployed[sha]

    sha, red = None, set()
    for run in runs[:RUNS_LOOKED_AT]:
        if sha and run["head_sha"] != sha:
            break
        for job in github.jobs(run["id"]):
            # a job still running or waiting has no log yet
            if not job.get("name", "").endswith(TEST_JOB) or job.get("status") != "completed" or job.get("conclusion") == "skipped":
                continue
            began = job.get("started_at") or ""
            if not any(done <= began for done in deploy_times(run["head_sha"])):
                continue
            record = recorded(github.log(job["id"]) or "")
            if record and record.get("counts") is True and record.get("commit") == run["head_sha"]:
                sha = run["head_sha"]
                red |= set(record.get("failed") or [])
    if not sha:
        raise Full("no earlier run counts: none on develop tested a deployed commit to the end")
    return sha, red


# ---------------------------------------------------------------- choosing

def by_hand_range(text: str) -> tuple[str, str]:
    m = re.fullmatch(r"\s*([0-9A-Za-z_][\w/^~-]*)\.\.([0-9A-Za-z_][\w/^~-]*)\s*", text)
    if not m:
        raise Full("the range is not from..to")
    try:
        start, end = (git("rev-parse", "--verify", "--quiet", f"{x}^{{commit}}").strip() for x in m.groups())
        git("merge-base", "--is-ancestor", start, end)
    except Full:
        raise Full("git does not know this range, or its start does not come before its end") from None
    return start, end


def pick(tip: str, start: str, end: str, red: set[str], dev: set[str]) -> set[str]:
    """The chosen spec names for the changes from `start` to `end`."""
    exists = {p.name[: -len(".spec.ts")] for p in Path(ACC).glob("*.spec.ts")}
    changed = sorted(git("diff", "--name-only", "--no-renames", start, end).splitlines())
    chosen = set(ALWAYS) | (red & exists)
    others = []
    for f in changed:
        name = spec_name(f)
        if f.startswith(SUPPORT):  # before every other rule, pictures and notes included
            if re.fullmatch(r"dev-ids[^/]*\.json", posixpath.basename(f)):
                raise Full(f"{f} changed")
        elif matches(f, FULL):
            raise Full(f"{f} changed")
        elif matches(f, IGNORED):
            continue
        if name:
            chosen |= {name} & exists
        else:
            others.append(f)

    support, links = None, None
    for f in others:
        if f.startswith(SUPPORT):
            support = support or Support()
            found = support.of(f)
            if found is None and Path(f).exists():
                raise Full(f"{f} changed and no spec reads it")
            chosen |= found or set()
            continue
        if links is None:  # rule 7: every file of a merge is linked to every spec changed in that merge
            links = {}
            for files in merges(tip):
                specs = {n for n in map(spec_name, files) if n}
                for x in files:
                    links.setdefault(x, set()).update(specs)
        found = links.get(f, set()) & exists
        if not found & dev:
            raise Full(f"{f} changed and is linked to no spec with a dev test")
        chosen |= found
    return chosen


def choose() -> None:
    event = os.environ.get("GITHUB_EVENT_NAME", "")
    by_hand = event == "workflow_dispatch" and os.environ.get("SHORT") == "true"
    switched_off = event == "push" and os.environ.get("DEV_SHORT_RUN") != "true"
    tip = os.environ.get("GITHUB_SHA") or "HEAD"

    start = end = why = None
    run: list[str] = []
    left: list[str] = []
    try:
        if event != "push" and not by_hand:
            raise Full("only a push or a run by hand with \"short\" may be short")
        typed = os.environ.get("RANGE", "").strip() if by_hand else ""
        if typed:
            start, end = by_hand_range(typed)
            red: set[str] = set()
        else:
            start, red = last_counting(tip)
            end = tip
        dev, main = listed()
        chosen = pick(tip, start, end, red, dev)
        run, left = sorted(chosen & main), sorted(main - chosen)
        if not run:
            raise Full("no chosen spec has a test in the main run")
    except Full as e:
        why = str(e)
    except Exception as e:  # whatever goes wrong, everything runs
        why = f"the chooser failed ({type(e).__name__})"

    lines = []
    if switched_off:
        lines.append("Choice: full, because the switch DEV_SHORT_RUN is off")
        lines.append(f"Would choose: full, because {why}" if why else "Would choose: short")
    else:
        lines.append(f"Choice: full, because {why}" if why else "Choice: short")
    if start and end:
        lines.append(f"Range: {start}..{end}")
    if not why:
        would = switched_off
        lines.append(f"{'Would run' if would else 'Run'} ({len(run)}): " + ", ".join(f"{n}.spec.ts" for n in run))
        lines.append(f"{'Would leave out' if would else 'Left out'} ({len(left)}): " + ", ".join(f"{n}.spec.ts" for n in left))
        if not switched_off and os.environ.get("GITHUB_ENV"):
            with open(os.environ["GITHUB_ENV"], "a") as out:
                out.write("PW_FILES=" + " ".join(f"acceptance/{n}.spec.ts" for n in run) + "\n")

    print("\n".join(lines))
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as out:
            out.write("### New app: which pepla-dev spec files run\n\n" + "".join(f"- {line}\n" for line in lines))


# ---------------------------------------------------------------- the record (rule 3)

def half(outcome: str, report: Path) -> tuple[bool, set[str]]:
    """(did this half finish, the spec names with a red test in it), from its own step result and its own report."""
    try:
        data = json.loads(report.read_text(encoding="utf8"))
        finished = outcome in ("success", "failure") and not data.get("errors")

        def red(suite: dict) -> bool:
            return (any(t.get("status") == "unexpected" for s in suite.get("specs", []) for t in s.get("tests", []))
                    or any(red(c) for c in suite.get("suites", [])))

        failed = {m.group(1) for s in data["suites"] if (m := re.fullmatch(r"(?:.*/)?([\w.-]+)\.spec\.ts", s["file"])) and red(s)}
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return False, set()
    return finished, failed


def record() -> None:
    first = half(os.environ.get("FIRST", ""), Path(os.environ.get("RUNNER_TEMP", ""), "first-half-results.json"))
    second = half(os.environ.get("SECOND", ""), Path(ACC, ".output", "results.json"))
    finished = first[0] and second[0]
    print(MARK + json.dumps({
        "commit": os.environ.get("GITHUB_SHA", ""),
        # a run with a typed range tried a choice out; it says nothing about where the next range starts
        "counts": finished and not os.environ.get("RANGE", "").strip(),
        "finished": finished,
        "failed": sorted(first[1] | second[1]),
    }))


if __name__ == "__main__":
    record() if sys.argv[1:] == ["record"] else choose()
