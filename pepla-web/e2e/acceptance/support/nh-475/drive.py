#!/usr/bin/env python3
"""
NH-475 · runs the acceptance picker the way the "plan" job of pepla-web.yml runs it, on a sample copy of this repository.

  python3 -B drive.py <cases.json>      prints one JSON object: {"cases": [...], "errors": [...]}

The sample is `git archive HEAD` of this repository (so a local check must COMMIT the build first), made once per HEAD under the
system temp folder, with two extra files committed in its base commit (so they are never a "changed" file):
  scripts/ci/pick-before.py   the picker as it was on develop 12c1631, before this card (support/nh-475/picker-before.py)
  scripts/ci/pick-off.py      this tree's picker with its one switch line turned off (missing line: an error, AC-5)

Each case is a pull request: a branch off the base commit with the case's changes, merged into develop with --no-ff, as GitHub's
merge commit is. Then each asked picker runs with the job's environment and its output lines and job summary are read back.

A case: {"name", "changes": [{"op": "write"|"delete"|"rename"|"replace", "path", "to"?, "text"?, "old"?, "new"?}], "event"?, "base"?,
"title"?, "without"? (cards whose spec files the base commit does not have), "movedSupport"? (cards whose support folder the base commit has elsewhere), "pickers"? (default now and before), "facts"?, "pickerTests"? (run scripts/ci/test_pick_acceptance_specs.py in the sample)}.
For every case the answer also holds what this tree's specs say (spec text plus every support file they import, followed as the
picker's own follow_imports does), so the spec can judge the chosen set: see `facts()`.

Standard library only. Calls nothing outside this machine.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[4]
ACC = "pepla-web/e2e/acceptance/"
PICKER = "scripts/ci/pick-acceptance-specs.py"
SWITCH = re.compile(r"^HELP_DESK_SHORT\s*=\s*True\b.*$", re.M)

# ---- what the specs say (the searches of the spec, rule 2; written here, not in nh-475.spec.ts, so that spec itself names none of them)
HD_WORDS = re.compile(r"helpDesk|help-desk")
WALKER = r"\b(?:walk\w*|readdirSync|readdir|globSync|glob)\(\s*"
# R-LAMBDA-ROOT: a walk over the whole lambda root, by any helper whose name starts with walk.
LAMBDA_ROOT = re.compile(r"\bwalk\w*\(\s*(?:join\(\s*\w+\s*,\s*['\"]lambda['\"]\s*\)|['\"](?:\./)?lambda/?['\"]|LAMBDA)\s*[,)]")
# R-LAMBDA-FOLDERS: a list of the lambda root's folders (readdirSync of the root itself, not of join(LAMBDA, 'shared')).
LAMBDA_FOLDERS = re.compile(r"\breaddirSync\(\s*(?:join\(\s*\w+\s*,\s*['\"]lambda['\"]\s*\)|['\"](?:\./)?lambda/?['\"]|LAMBDA)\s*[,)]")
# R-SCREENS: a walk or list of src, src/app, features or core as a tree (not of one named folder inside them).
SCREENS = re.compile(
    WALKER + r"(?:(?:join|resolve)\([^()]*['\"](?:src|app|features|core)['\"]\s*\)"
    r"|(?:SRC|APP|app|src|appDir|srcDir|APP_DIR|SRC_DIR|FEATURES|CORE)\s*[,)]"
    r"|['\"][^'\"]*\b(?:src|src/app|src/app/features|src/app/core)/?['\"])"
)
# Wide forms of the same, only to say what a chosen spec may be there for (the upper bound in the spec): a walk or list whose
# argument names lambda, or names src, app, features or core.
WIDE_LAMBDA = re.compile(WALKER + r"[^;\n]*(?:lambda|LAMBDA)")
WIDE_SCREENS = re.compile(WALKER + r"[^;\n]*(?:\bsrc\b|\bapp\b|features|\bcore\b|SRC|APP)")
JOURNEY = re.compile(r"helpRun|runJourney")
IMPORT_RE = re.compile(
    r"""(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\(\s*|\b(?:templateUrl|styleUrls?)\s*:\s*\[?\s*)['"](\.{1,2}/[^'"]*)['"]"""
)
HD_SPEC = re.compile(r"nh-(\d+)(?:\.\d+)?")
SCREENS_DIR = "pepla-web/src/app/features/" + "help" + "-desk/"


def sh(cwd: Path, *args: str, env: dict | None = None, check: bool = True) -> subprocess.CompletedProcess:
    r = subprocess.run(list(args), cwd=cwd, capture_output=True, text=True, env=env)
    if check and r.returncode != 0:
        raise RuntimeError(f"{' '.join(args)}: {r.stderr.strip() or r.stdout.strip()}")
    return r


def git(cwd: Path, *args: str) -> str:
    env = {**os.environ, "GIT_AUTHOR_NAME": "sample", "GIT_AUTHOR_EMAIL": "sample@example.com",
           "GIT_COMMITTER_NAME": "sample", "GIT_COMMITTER_EMAIL": "sample@example.com", "GIT_CONFIG_NOSYSTEM": "1"}
    return sh(cwd, "git", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", *args, env=env).stdout


def head() -> str:
    return sh(REPO, "git", "rev-parse", "HEAD").stdout.strip()


def sample(errors: list[str]) -> Path:
    """One sample per HEAD of this repository, reused by every test of the run."""
    root = Path(tempfile.gettempdir()) / f"nh-475-sample-{head()[:12]}"
    ready = root.with_name(root.name + ".ready")
    if ready.exists():
        return root
    for old in root.parent.glob("nh-475-sample-*"):  # samples of earlier HEADs: about 200 MB each
        if old.is_dir():
            shutil.rmtree(old, ignore_errors=True)
        else:
            old.unlink(missing_ok=True)
    root.mkdir(parents=True)
    tar = subprocess.Popen(["git", "archive", "HEAD"], cwd=REPO, stdout=subprocess.PIPE)
    subprocess.run(["tar", "-x", "-C", str(root)], stdin=tar.stdout, check=True)
    tar.wait()
    now = (root / PICKER).read_text()
    (root / "scripts/ci/pick-before.py").write_text(with_tuning(now, (HERE / "picker-before.py").read_text(), errors))
    if len(SWITCH.findall(now)) != 1:
        errors.append(f"{PICKER} must hold the line HELP_DESK_SHORT = True exactly once; it holds it {len(SWITCH.findall(now))} times")
        off = now
    else:
        off = SWITCH.sub("HELP_DESK_SHORT = False", now)
    (root / "scripts/ci/pick-off.py").write_text(off)
    for rel, body in FIXTURES.items():
        (root / rel).parent.mkdir(parents=True, exist_ok=True)
        (root / rel).write_text(body)
    # Child lock nh-475.1: a made-up spec costs a second, not the guess for an unknown spec (22 minutes for the five together), or the
    # picker's own check of the longest group goes red in the sample while it is green on the tree itself.
    timings = root / "scripts/ci/acceptance-spec-seconds.json"
    seconds = json.loads(timings.read_text())
    seconds["seconds"].update({Path(rel).name: 1.0 for rel in FIXTURES if rel.endswith(".spec.ts")})
    timings.write_text(json.dumps(seconds, indent=2) + "\n")
    git(root, "init", "-q", "-b", "develop")
    git(root, "add", "-A")
    git(root, "commit", "-q", "-m", "base: the tree as it is")
    git(root, "tag", "base")
    root.with_name(root.name + ".errors").write_text(json.dumps(errors))
    ready.write_text("")
    return root


# How runs are grouped, not which specs run: the "before" copy takes these from the picker under test, so a timing tweak on
# develop does not move this lock (lock check round 1, F-1). Each is one line in both copies.
TUNING = ("BASE_SHARDS", "MAX_SHARDS", "DEFAULT_SECONDS", "TIMING_MAX_AGE", "DEFAULT_JOURNEY_SECONDS", "BALANCE_MARGIN_SECONDS",
          "CEILING_SECONDS", "SERIAL_CARDS", "SERIAL_RE", "PARALLEL_WORKERS", "PARALLEL_FACTOR")


def with_tuning(now: str, before: str, errors: list[str]) -> str:
    for name in TUNING:
        line = re.compile(rf"^{name}\s*=.*$", re.M)
        got = line.findall(now)
        if len(got) != 1 or len(line.findall(before)) != 1:
            errors.append(f"{name} must stay one line in {PICKER}")
            continue
        before = line.sub(lambda _m: got[0], before)
    return before


# Made-up specs put into the sample's BASE commit (never into a case's pull request), so the short set must come from the
# searches of rule 2 and not from a list of today's names (lock check round 1, F-2). Their support files sit in their own folders.
FIXTURES = {
    f"{ACC}zzq-91.spec.ts": "import { test } from '@playwright/test';\nimport { fn } from './support/zzq-91/kit';\ntest('AC-1 sample', () => { void fn; });\n",
    f"{ACC}support/zzq-91/kit.ts": "export const fn = 'helpDeskMe';\n",
    f"{ACC}zzq-92.spec.ts": "import { join } from 'node:path';\nimport { test } from '@playwright/test';\nconst REPO = join(__dirname, '..', '..', '..');\n"
    "declare function walk(dir: string): string[];\ntest('AC-1 sample', () => { walk(join(REPO, 'lambda')); });\n",
    f"{ACC}zzq-93.spec.ts": "import { readdirSync } from 'node:fs';\nimport { join } from 'node:path';\nimport { test } from '@playwright/test';\n"
    "const LAMBDA = join(__dirname, '..', '..', '..', 'lambda');\ntest('AC-1 sample', () => { readdirSync(LAMBDA, { withFileTypes: true }); });\n",
    f"{ACC}zzq-94.spec.ts": "import { join } from 'node:path';\nimport { test } from '@playwright/test';\n"
    "declare function walk(dir: string): string[];\ntest('AC-1 sample', () => { walk(join(__dirname, '..', '..', 'src')); });\n",
    f"{ACC}zzq-95.spec.ts": "import { test } from '@playwright/test';\ndeclare function runJourney(name: string): void;\n"
    "test('AC-1 sample', () => { runJourney('topics.page.ts'); });\n",
}
# What each fixture must bring into the short set: by name search; Lambda change; Lambda change; screen change; screen change of
# topics.page.ts (a journey spec that names a changed file, rule 2).
FIXTURE_FOR = {"names": ["zzq-91"], "lambda": ["zzq-92", "zzq-93"], "screens": ["zzq-94"], "journeyTopics": ["zzq-95"]}


def apply(root: Path, changes: list[dict]) -> None:
    for c in changes:
        p = root / c["path"]
        if c["op"] == "write":
            p.parent.mkdir(parents=True, exist_ok=True)
            old = p.read_text() if p.exists() else ""
            p.write_text(c.get("text", old + "\n// a change\n"))
            git(root, "add", "-f", "--", c["path"])  # the repo ignores *.md outside a few folders; a pull request adds them anyway
        elif c["op"] == "delete":
            git(root, "rm", "-q", "-r", c["path"])
        elif c["op"] == "replace":
            old = p.read_text()
            if c["old"] not in old:
                raise ValueError(f"{c['path']} does not hold {c['old']!r}")
            p.write_text(old.replace(c["old"], c["new"], 1))
            git(root, "add", "-f", "--", c["path"])
        elif c["op"] == "rename":
            (root / c["to"]).parent.mkdir(parents=True, exist_ok=True)
            git(root, "mv", c["path"], c["to"])
            git(root, "add", "-f", "--", c["to"])
        else:
            raise ValueError(f"unknown op {c['op']}")
    git(root, "add", "-A")


def run_picker(root: Path, which: str, case: dict, base_sha: str) -> dict:
    script = {"now": PICKER, "before": "scripts/ci/pick-before.py", "off": "scripts/ci/pick-off.py"}[which]
    summary = Path(tempfile.mkstemp(prefix="nh-475-summary-")[1])
    env = {k: v for k, v in os.environ.items() if not k.startswith(("GITHUB_", "TIMING_"))}
    env.update({
        "EVENT_NAME": case.get("event", "pull_request"),
        "BASE_REF": case.get("base", "develop"),
        "BASE_SHA": base_sha,
        "PR_TITLE": case.get("title", "Help desk change"),
        "HEAD_REF": case.get("head", "feat/help-desk-change"),
        "GITHUB_STEP_SUMMARY": str(summary),
    })
    r = subprocess.run(["python3", "-B", script], cwd=root, capture_output=True, text=True, env=env)
    out: dict = {"code": r.returncode, "stderr": r.stderr[-3000:], "summary": summary.read_text()}
    summary.unlink()
    for line in r.stdout.splitlines():
        k, _, v = line.partition("=")
        if k in ("mode", "matrix", "reason"):
            out[k] = v
    try:
        rows = json.loads(out.get("matrix", "")).get("include", [])
    except ValueError:
        rows = []
    out["specs"] = sorted({s[len("e2e/acceptance/"):-len(".spec.ts")] for row in rows for s in row["specs"].split()})
    return out


def follow(root: Path, start: str, cache: dict) -> set[str]:
    """Every file reachable from `start` by relative imports, as the picker's follow_imports does."""
    seen: set[str] = set()
    todo = [start]
    while todo:
        rel = todo.pop()
        if rel in seen:
            continue
        seen.add(rel)
        if not rel.endswith((".ts", ".js", ".mjs", ".mts")):
            continue
        for imp in IMPORT_RE.findall(text(root, rel, cache)):
            base = os.path.normpath(os.path.join(os.path.dirname(rel), imp)).replace(os.sep, "/")
            for cand in (base, base + ".ts", base + "/index.ts", base + ".js", base + ".mjs"):
                if (root / cand).is_file():
                    todo.append(cand)
                    break
    return seen


def text(root: Path, rel: str, cache: dict) -> str:
    if rel not in cache:
        try:
            cache[rel] = (root / rel).read_text(errors="replace")
        except OSError:
            cache[rel] = ""
    return cache[rel]


def facts(root: Path, changed: list[str] | None = None) -> dict:
    """What this tree's specs say, by the searches above: each list is of spec names (nh-458, ten-04.2 ...)."""
    cache: dict = {}
    specs = sorted(p.name[: -len(".spec.ts")] for p in (root / ACC).glob("*.spec.ts"))
    reach = {s: follow(root, f"{ACC}{s}.spec.ts", cache) for s in specs}
    read_all = {s: "\n".join(text(root, f, cache) for f in sorted(reach[s])) for s in specs}
    has = lambda rx: sorted(s for s in specs if rx.search(read_all[s]))  # noqa: E731
    dev = text(root, "scripts/ci/pick-dev-specs.py", cache)
    m = re.search(r"^ALWAYS\s*=\s*\(([\s\S]*?)\)\.split\(\)", dev, re.M)
    always = " ".join(re.findall(r"\"([^\"]*)\"", m.group(1))).split() if m else []

    def help_desk_card(s: str) -> bool:
        m2 = HD_SPEC.fullmatch(s)
        return bool(m2) and 458 <= int(m2.group(1)) <= 473

    # which spec files outside the help desk cards reach a file in each help desk support folder (rule 1, own test files)
    readers: dict[str, list[str]] = {}
    for s in specs:
        if help_desk_card(s):
            continue
        for f in reach[s]:
            mm = re.match(rf"{re.escape(ACC)}support/(nh-\d+)/", f)
            if mm and help_desk_card(mm.group(1)):
                readers.setdefault(mm.group(1), [])
                if s not in readers[mm.group(1)]:
                    readers[mm.group(1)].append(s)
    return {
        "all": specs,
        "always": always,
        "own": [s for s in specs if help_desk_card(s)],
        "names": has(HD_WORDS),
        "namesInSpecText": sorted(s for s in specs if HD_WORDS.search(text(root, f"{ACC}{s}.spec.ts", cache))),
        "lambdaRoot": has(LAMBDA_ROOT),
        "lambdaFolders": has(LAMBDA_FOLDERS),
        "screens": has(SCREENS),
        "wideLambda": has(WIDE_LAMBDA),
        "wideScreens": has(WIDE_SCREENS),
        "journeys": sorted(s for s in specs if JOURNEY.search(text(root, f"{ACC}{s}.spec.ts", cache))),
        "supportReaders": {k: sorted(v) for k, v in readers.items()},
        # journey specs whose text names a changed help desk screen file (rule 2: such a journey joins)
        "journeysNamingChanged": sorted(
            s for s in specs if JOURNEY.search(text(root, f"{ACC}{s}.spec.ts", cache))
            and any(Path(p).name in text(root, f"{ACC}{s}.spec.ts", cache) for p in (changed or []) if p.startswith(SCREENS_DIR))
        ),
        "fixtureFor": FIXTURE_FOR,
    }


def drop_specs(root: Path, cards: list[str]) -> None:
    """Child lock nh-475.1: takes every spec file of these cards (nh-462.spec.ts, nh-462.1.spec.ts, nh-462-page.spec.ts ...) out of
    the sample BEFORE the case's pull request, so "a card with no spec yet" holds however many cards have specs by now."""
    gone = [p.relative_to(root).as_posix() for c in cards for p in sorted((root / ACC).glob(f"{c}*.spec.ts"))
            if re.match(re.escape(c) + r"(?!\d)", p.name)]
    if gone:
        git(root, "rm", "-q", "--", *gone)
        git(root, "commit", "-q", "-m", "base: without the specs of some cards")


def move_support(root: Path, cards: list[str]) -> None:
    """Child lock nh-475.1: gives support/<card>/ another name in the sample BEFORE the case's pull request, and every file that reads it
    the new name, so the folder the case then writes is new and read by nobody else, however many specs read the real one by now."""
    for c in cards:
        if (root / ACC / "support" / c).is_dir():
            git(root, "mv", f"{ACC}support/{c}", f"{ACC}support/{c}-moved")
        for p in sorted((root / ACC).rglob("*")):
            if p.suffix in (".ts", ".js", ".mjs", ".mts", ".py") and p.is_file():
                old = p.read_text(errors="surrogateescape")
                new = re.sub(rf"(?<=/){re.escape(c)}/", f"{c}-moved/", old)
                if new != old:
                    p.write_text(new, errors="surrogateescape")
        git(root, "commit", "-q", "-a", "--allow-empty", "-m", f"base: support/{c}/ under another name")


def run_case(root: Path, case: dict) -> dict:
    git(root, "checkout", "-q", "-f", "develop")
    git(root, "reset", "-q", "--hard", "base")
    git(root, "clean", "-q", "-fdx")
    drop_specs(root, case.get("without", []))
    move_support(root, case.get("movedSupport", []))
    base_sha = git(root, "rev-parse", "HEAD").strip()
    git(root, "checkout", "-q", "-B", "change")
    apply(root, case.get("changes", []))
    git(root, "commit", "-q", "--allow-empty", "-m", case.get("title", "Help desk change"))
    git(root, "checkout", "-q", "develop")
    git(root, "merge", "-q", "--no-ff", "change", "-m", "Merge the change into develop")
    changed = git(root, "diff", "--name-only", "--no-renames", "HEAD^1", "HEAD").split()
    out = {"name": case["name"], "changed": changed}
    for which in case.get("pickers", ["now", "before"]):
        out[which] = run_picker(root, which, case, base_sha)
    if case.get("pickerTests"):
        r = sh(root, "python3", "-B", "scripts/ci/test_pick_acceptance_specs.py", check=False)
        out["pickerTests"] = {"code": r.returncode, "tail": (r.stdout + r.stderr)[-2500:]}
    if case.get("facts"):
        out["facts"] = facts(root, changed)
    return out


def made_errors(root: Path) -> list[str]:
    """Problems found when the sample was made (kept beside it, so a reused sample still says them)."""
    f = root.with_name(root.name + ".errors")
    return json.loads(f.read_text()) if f.exists() else []


def main() -> None:
    cases = json.loads(Path(sys.argv[1]).read_text())
    errors: list[str] = []
    root = sample(errors)
    results = []
    for case in cases:
        try:
            results.append(run_case(root, case))
        except Exception as e:  # noqa: BLE001 - every case gets an answer, the spec says which one broke
            results.append({"name": case["name"], "error": str(e)})
    errors += [e for e in made_errors(root) if e not in errors]
    # The switch error is found when the sample is made; say it on every call.
    if (root / "scripts/ci/pick-off.py").read_text() == (root / PICKER).read_text():
        errors.append(f"{PICKER} must hold the line HELP_DESK_SHORT = True exactly once (the switch, rule 4)")
    print(json.dumps({"cases": results, "errors": errors, "sample": str(root)}))


if __name__ == "__main__":
    main()
