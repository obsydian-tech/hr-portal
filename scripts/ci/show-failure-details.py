#!/usr/bin/env python3
"""Put what a failed acceptance test saw into the run's log (NH-500).

A red nightly names the test and the line, but the page, the failed requests and the clock are in the test's
output folder, and this cloud setup cannot download those files. Playwright also empties that folder when the next
step starts. So this runs right after each half of the main step and prints, for each failed test (at most --max):

  - the page as the browser saw it, from error-context.md, cut to --lines lines, as an allow-list: the kind of each
    element, and its words ONLY when they appear as a whole string in the app's own files (pepla-web/src/app, not tests).
    Every other word, every form value and every link address becomes <hidden>. The repository is public, so so is this log.
    The "Error details" and "Test source" parts are not printed (the log already has them and they can hold typed values).
  - the requests in its trace that came back 400 or higher, never came back, or took over 5 seconds: method, status,
    time and path, where only plain route words stay and every other part of the path becomes <id>.

Every printed line starts with "| " so GitHub can never read one as a command. Nothing is uploaded and nothing is
judged: the step keeps its own result and this one never fails the run. Standard library only.
Test: python3 -B scripts/ci/test_show_failure_details.py

  show-failure-details.py <output folder> [--max=N] [--lines=N] [--app=<app folder>]      run from the repo root
"""
from __future__ import annotations

import json
import re
import sys
import zipfile
from pathlib import Path
from urllib.parse import urlsplit

HIDDEN = "<hidden>"
SLOW_MS = 5000
APP = Path(__file__).resolve().parents[2] / "pepla-web" / "src" / "app"
FORM_ROLES = {"textbox", "combobox", "searchbox", "spinbutton", "slider", "listbox", "option"}
KEEP_FLAGS = re.compile(r"\[(?:level=\d+|checked|disabled|expanded|pressed|selected|active|required|readonly|invalid)\]")
LINE = re.compile(r'^(\s*)- (/?[\w-]+)(?: "((?:[^"\\]|\\.)*)")?(.*)$')
STRING_LITERAL = re.compile(r"""'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`([^`$]*)`""")


def squash(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def app_words(app: Path) -> tuple[set[str], set[str]]:
    """Whole strings written in the app's own files (tests left out), and the plain words of the paths among them."""
    words: set[str] = set()
    routes: set[str] = set()
    if not app.is_dir():
        return words, routes
    for path in app.rglob("*"):
        if path.suffix not in (".ts", ".html") or path.name.endswith((".spec.ts", ".test.ts")) or not path.is_file():
            continue
        try:
            text = path.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        found = [next(g for g in m.groups() if g is not None) for m in STRING_LITERAL.finditer(text)]
        found += [part for part in re.sub(r"<[^>]*>", "\n", text).splitlines()]
        for raw in found:
            one = squash(raw.replace("\\'", "'").replace('\\"', '"'))
            if len(one) < 2 or "{{" in one or "${" in one or "@" in one or re.search(r"\d{6,}", one):
                continue  # never allow an address or a long number, even if the app happens to hold one as a sample
            words.add(one)
            if "/" in one and " " not in one:
                routes.update(p for p in one.split("/") if re.fullmatch(r"[a-z][a-z-]*|v\d+", p))
    return words, routes


def page_lines(context: str, words: set[str], keep: int) -> list[str]:
    """The page snapshot of an error-context.md, reduced to the allow-list. Anything not understood is hidden."""
    block = re.search(r"```yaml\n(.*?)```", context, re.S)
    if not block:
        return ["no page snapshot (yaml block) in error-context.md"]
    out: list[str] = []
    for raw in block.group(1).splitlines():
        if not raw.strip():
            continue
        m = LINE.match(raw)
        if not m:
            out.append(HIDDEN)
            continue
        indent, role, name, rest = m.groups()
        if role.startswith("/"):  # /url:, /placeholder: and the like
            continue
        shown = role
        if name is not None:
            clean = squash(name.replace('\\"', '"'))
            shown += f' "{clean if clean in words else HIDDEN}"'
        shown += "".join(" " + f for f in KEEP_FLAGS.findall(rest))
        rem = re.sub(r"\[[^\]]*\]", "", rest).strip()
        if rem.startswith(":"):
            value = squash(rem[1:])
            if value:
                shown += f": {value if value in words and role not in FORM_ROLES else HIDDEN}"
            else:
                shown += ":"
        elif rem:
            shown += " " + HIDDEN
        out.append(indent + shown)
    cut = out[:keep]
    if len(out) > keep:
        cut.append(f"... ({len(out) - keep} more lines cut)")
    return cut


def safe_path(url: str, routes: set[str]) -> str:
    parts = urlsplit(url).path.split("/")
    return "/".join(p if (p == "" or p in routes) else "<id>" for p in parts)


def slow_or_bad_requests(trace_zip: Path, routes: set[str], limit: int = 15) -> list[str]:
    """Method, status, time and path of requests that came back 400+, not at all, or after more than 5 s."""
    lines: list[str] = []
    try:
        with zipfile.ZipFile(trace_zip) as z:
            for name in z.namelist():
                if not name.endswith(".network"):
                    continue
                for raw in z.read(name).decode("utf-8", "replace").splitlines():
                    try:
                        snap = json.loads(raw).get("snapshot") or {}
                    except ValueError:
                        continue
                    req, res = snap.get("request") or {}, snap.get("response") or {}
                    status, took = res.get("status"), snap.get("time")
                    if not req.get("url"):
                        continue
                    never = status is None or status == -1
                    slow = isinstance(took, (int, float)) and took > SLOW_MS
                    if never or status >= 400 or slow:
                        why = "no answer" if never else str(status)
                        ms = f" {int(took)} ms" if isinstance(took, (int, float)) and took >= 0 else ""
                        lines.append(f"{why} {req.get('method', '?')}{ms} {safe_path(req['url'], routes)}")
    except (OSError, zipfile.BadZipFile, KeyError):
        return []
    return lines[:limit]


def main(argv: list[str]) -> int:
    args = [a for a in argv if not a.startswith("--")]
    opts = dict(a.lstrip("-").split("=", 1) for a in argv if a.startswith("--") and "=" in a)
    top = Path(args[0]) if args else Path("pepla-web/e2e/acceptance/.output")
    most, keep = int(opts.get("max", 8)), int(opts.get("lines", 70))
    words, routes = app_words(Path(opts["app"]) if "app" in opts else APP)
    folders = sorted(p.parent for p in top.glob("*/error-context.md")) if top.is_dir() else []
    print(f"| Failure details: {len(folders)} failed test folder(s) in {top}" + (f", showing {most}" if len(folders) > most else ""))
    for folder in folders[:most]:
        print(f"::group::NH500 {folder.name}")
        try:
            context = (folder / "error-context.md").read_text(encoding="utf-8", errors="replace")
            print("| The page as the browser saw it (words only where the app itself has them):")
            for line in page_lines(context, words, keep):
                print("| " + line)
        except OSError as err:
            print(f"| could not read error-context.md: {err}")
        bad = slow_or_bad_requests(folder / "trace.zip", routes)
        print("| Requests that failed, were never answered or took over 5 s:" + ("" if bad else " none found (or no readable trace)"))
        for line in bad:
            print("|   " + line)
        print("::endgroup::")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
