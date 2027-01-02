#!/usr/bin/env python3
"""
Pick which acceptance spec files a pull request needs, so the "Acceptance tests
(no backend)" check stays short as locked cards pile up (OPS-09).

Runs in the `plan` job of pepla-web.yml and prints lines for GITHUB_OUTPUT:
  mode=full | selected | none
  matrix=<JSON for the shard jobs: per shard its spec files (relative to pepla-web/),
          whether it needs ffmpeg and ImageMagick, whether it never opens the app>
  reason=<plain words, shown in the job summary>

Rules (anything unsure runs everything):
- Not a pull request into develop (nightly, by hand, a release PR into main): full.
- A card's own files (<card>.spec.ts, cards/<card>.md, support/<card>/) run that card.
- Any other file under pepla-web/e2e/acceptance/ (shared support, helpers one card
  imports from another, config), app-wide code (design system, styles, app shell,
  package files, environments), this workflow or this script: full.
- App code under features/, core/, dev/ or the journeys: the cards whose commits
  touched that file before, the cards this PR is for (branch, title, commit
  subjects), and every spec that runs a journey (help pictures read pages
  other cards build). A file no card ever touched: full.
- Help desk only (NH-475): when those rules say full for a pull request into develop and every
  changed file is in the help desk's own places (own_hd_place), only the help desk's short set
  runs (help_desk_set). HELP_DESK_SHORT = False turns it off.
- Docs (*.md, docs/, pictures and videos) run nothing; help pictures run the journey specs.
- Everything else (lambda/, api/, infra/, scripts/ci/, workflows, a path nobody
  planned for): full. Specs read all of them, so only a known-safe list is skipped.

- Rule A (step 5): on a pull request into develop that touches nothing the public site
  tests read (SITE list below, checked by touches_site), no site-NN spec runs, whatever
  else was chosen. The card's own site spec still runs. If such a change edits a file
  under pepla-web/src/, site-01 and site-07 still run as light site checks.
- Timing list: the nightly run uploads fresh per-spec seconds as an artifact; a pull
  request run downloads it (TIMING_FILE) and uses it when it is under 7 days old, else
  the committed acceptance-spec-seconds.json. It only shares work between groups.

Standard library only. Test: python3 -B scripts/ci/test_pick_acceptance_specs.py
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Callable

ACC = "pepla-web/e2e/acceptance/"
SPEC_DIR = "e2e/acceptance/"  # relative to pepla-web/
# Groups start at BASE_SHARDS and the picker adds one at a time while the check_groups() problems
# remain, up to MAX_SHARDS. Nothing has to be edited when the test pile grows (OPS-09 / pipeline plan item 6).
BASE_SHARDS = 8
# 20 on 30 Dec: 19 groups hold about 1,226 min of estimated tests. Develop has 1,186; the help desk cards still to land (NH-462 to NH-473) bring it to about 1,256.
# 21 on 2 Jan 2027: 20 groups hold 1,293 min; the top bar tests (NH-573) add about 5 and left no room for three new files.
MAX_SHARDS = 21
# Measured seconds per spec file (both widths). Fallback copy, refreshed by hand; a fresh
# one comes from the nightly run (TIMING_FILE). A spec missing from both gets a guess (below).
SECONDS_FILE = Path(__file__).with_name("acceptance-spec-seconds.json")
# 26 specs were missing from the list on 20 Nov and took about 2.7 minutes each.
DEFAULT_SECONDS = 180
TIMING_MAX_AGE = timedelta(days=7)
DEFAULT_JOURNEY_SECONDS = 600
# Group checks (NH-323). The longest group may not be more than this far above the average (or above
# the heaviest single file, which no sharing can split), and may never be estimated over the ceiling.
# 65 minutes: real time ran about 10% over the estimate (63.8 real against about 58.5), plus up to
# 18 minutes of slow-runner setup, stays inside the 120 minute job limit (90 until 28 Dec).
BALANCE_MARGIN_SECONDS = 300
CEILING_SECONDS = 65 * 60

# Any "<prefix>-<number>" token; which prefixes are cards comes from the spec files
# (be, onb, help, ops, and whatever comes next), not from a list here.
CARD_RE = re.compile(r"\b([a-z]{2,6})-(\d+)(?:\.\d+)?\b", re.I)
NOT_CARDS = {"nh"}  # Jira keys in commit subjects
JOURNEY_RE = re.compile(r"helpRun|runJourney")
MEDIA_RE = re.compile(r"ffmpeg|\bcompare\b")

FULL_PREFIXES = (
    "pepla-web/src/styles/",
    "pepla-web/src/environments/",
    "pepla-web/src/app/ds/",
    "pepla-web/package",
    "pepla-web/angular.json",
    "pepla-web/tsconfig",
    "pepla-web/scripts/",
    "pepla-web/public/",
    ".github/workflows/pepla-web.yml",
    ".github/workflows/acceptance-lock.yml",
    "scripts/ci/pick-acceptance-specs.py",
)
APP_PREFIXES = (
    "pepla-web/src/app/features/",
    "pepla-web/src/app/core/",
    "pepla-web/src/app/dev/",
    "pepla-web/e2e/journeys/",
    "pepla-web/e2e/support/",
    "pepla-web/e2e/fixtures/",
)


def card_of(text: str) -> set[str]:
    """Card-like keys such as onb-09 named in a text (help-02.3 counts for help-02)."""
    return {
        f"{m.group(1).lower()}-{m.group(2)}"
        for m in CARD_RE.finditer(text)
        if m.group(1).lower() not in NOT_CARDS
    }


def own_card_file(path: str) -> str | None:
    """The card a file under the acceptance folder belongs to, or None for anything else.
    Only <card>.spec.ts and cards/<card>.md are a card's own: support files are imported
    across cards (onb-09 uses onb-15's and onb-07's, ops-06 uses ops-02's)."""
    rest = path[len(ACC):]
    m = re.fullmatch(r"([a-z]+-\d+)\.spec\.ts", rest)
    if m:
        return m.group(1)
    m = re.fullmatch(r"cards/([a-z]+-\d+)(?:\.\d+)?\.md", rest)
    if m:
        return m.group(1)
    return None


DOC_SUFFIXES = (".md", ".png", ".jpg", ".jpeg", ".gif", ".webm", ".mp4", ".svg")


# ---------------------------------------------------------------- the help desk's short set (NH-475)

# The one switch. False: today's choice, and the job summary says what the short set would have been.
HELP_DESK_SHORT = True
HD_CARDS = range(458, 474)  # NH-458 (HD-01) to NH-473 (HD-16)
# Always in the short set. The same names as ALWAYS in pick-dev-specs.py (the picker tests compare the two).
HD_ALWAYS = (
    "ten-01 ten-02 ten-03 ten-04 ten-05 ten-06 ten-07 ten-08 ten-04.2 ten-04.7 ten-06.2 nh-387 nh-388 nh-388-b "
    "int-01 be-17 be-17.1 nh-384 nh-252 rec-04 pins mod-01 mod-02 mod-03"
).split()
HD_LAMBDA_RE = re.compile(r"lambda/helpDesk[^/]*/.+")
HD_SCREENS = "pepla-web/src/app/features/help-desk/"
HD_SPEC_RE = re.compile(r"nh-(\d+)(?:\.\d+)?")
HD_TEST_FILE_RE = re.compile(
    r"(?:nh-(\d+)(?:\.\d+)?\.spec\.ts|cards/nh-(\d+)(?!\d)[^/]*\.md|allow/nh-(\d+)(?!\d)[^/]*\.json)"
)
HD_SUPPORT_RE = re.compile(re.escape(ACC) + r"support/nh-(\d+)/.+")
HD_WORDS_RE = re.compile(r"helpDesk|help-desk")
# Specs (or support files they import) that read a whole tree, so any change in it can turn them red.
_LAMBDA_ROOT_ARG = r"(?:join\(\s*\w+\s*,\s*['\"]lambda['\"]\s*\)|['\"](?:\./)?lambda/?['\"]|LAMBDA)\s*[,)]"
LAMBDA_TREE_RE = re.compile(r"\b(?:walk\w*|readdirSync)\(\s*" + _LAMBDA_ROOT_ARG)
SCREEN_TREE_RE = re.compile(
    r"\b(?:walk\w*|readdirSync|readdir|globSync|glob)\(\s*"
    r"(?:(?:join|resolve)\([^()]*['\"](?:src|app|features|core)['\"]\s*\)"
    r"|(?:SRC|APP|app|src|appDir|srcDir|APP_DIR|SRC_DIR|FEATURES|CORE)\s*[,)]"
    r"|['\"][^'\"]*\b(?:src|src/app|src/app/features|src/app/core)/?['\"])"
)


def hd_card(number: str | None) -> bool:
    return number is not None and int(number) in HD_CARDS


def hd_spec(card: str) -> bool:
    m = HD_SPEC_RE.fullmatch(card)
    return bool(m) and hd_card(m.group(1))


def spec_reach(specs: dict[str, str], read, exists) -> dict[str, set[str]]:
    """Spec -> the spec file and every file it imports."""
    return {c: follow_imports([f"{ACC}{c}.spec.ts"], read, exists) for c in specs}


def own_hd_place(path: str, reach: dict[str, set[str]]) -> bool:
    """True when a change to this file can only matter to the help desk's short set."""
    if HD_LAMBDA_RE.fullmatch(path) or path.startswith(HD_SCREENS):
        return True
    if path.startswith(ACC):
        m = HD_TEST_FILE_RE.fullmatch(path[len(ACC):])
        if m:
            return hd_card(next(g for g in m.groups() if g))
        m = HD_SUPPORT_RE.fullmatch(path)
        if not m or not hd_card(m.group(1)):
            return False
        # A support folder that any other card's spec imports from is shared, not the help desk's own.
        folder = f"{ACC}support/nh-{m.group(1)}/"
        return not any(f.startswith(folder) for c, files in reach.items() if not hd_spec(c) for f in files)
    if path.startswith("pepla-web/help/"):
        return path.endswith(".md")
    return path.endswith(DOC_SUFFIXES) and ("/" not in path or path.startswith("docs/"))


def help_desk_set(
    changed: list[str], specs: dict[str, str], reach: dict[str, set[str]], read
) -> set[str]:
    """The short set for a change that is all in the help desk's own places."""
    texts: dict[str, str] = {}

    def text(path: str) -> str:
        if path not in texts:
            texts[path] = read(path) or ""
        return texts[path]

    def reads(card: str, pattern: re.Pattern) -> bool:
        return bool(pattern.search(specs[card])) or any(pattern.search(text(f)) for f in reach.get(card, ()))

    lambda_changed = any(HD_LAMBDA_RE.fullmatch(p) for p in changed)
    screens = [p for p in changed if p.startswith(HD_SCREENS)]
    chosen: set[str] = set()
    for card in specs:
        if hd_spec(card) or card in HD_ALWAYS or reads(card, HD_WORDS_RE):
            chosen.add(card)
        elif JOURNEY_RE.search(specs[card]):
            # A journey spec joins only when it names a changed help desk screen file.
            if any(os.path.basename(p) in specs[card] for p in screens):
                chosen.add(card)
        elif (lambda_changed and reads(card, LAMBDA_TREE_RE)) or (screens and reads(card, SCREEN_TREE_RE)):
            chosen.add(card)
    return chosen


def help_desk_choice(
    changed: list[str], specs: dict[str, str], own: set[str], reach: dict[str, set[str]], read,
    site: tuple[set[str], Callable[[str], str | None]] | None,
) -> tuple[str, set[str], str]:
    """The short set with rule A applied, and its reason line."""
    cards = help_desk_set(changed, specs, reach, read)
    note = ""
    if site is not None:
        _, cards, ruled = apply_site_rule("selected", cards, "", changed, specs, own, site[0], site[1])
        note = ruled
    reason = f"help desk only: short set of {len(cards)} spec files ({len(set(specs) - cards)} left out)"
    return "selected", cards, reason + note


def pick(
    changed: list[str],
    specs: dict[str, str],  # card key -> spec text, for every spec file that exists
    touched_by: dict[str, set[str]],  # file -> cards whose commits changed it before
    own: set[str],  # cards this PR is for
    event: str = "pull_request",
    base_ref: str = "develop",
    site: tuple[set[str], Callable[[str], str | None]] | None = None,  # (site chain, file reader); None = rule A off
    help_desk: tuple[Callable[[str], str | None], Callable[[str], bool]] | None = None,  # (reader, exists); None = off
) -> tuple[str, set[str], str]:
    """Return (mode, card keys, reason). mode is full, selected or none. With `site` given,
    rule A then leaves the site specs out of a pull request into develop that does not touch
    the site (a reduced "everything" is reported as selected, the judge treats both alike)."""
    mode, cards, reason = pick_base(changed, specs, touched_by, own, event, base_ref)
    paths = [p.strip() for p in changed if p.strip()]
    # The short set only ever replaces "everything", so it can never make a run longer than today's.
    if help_desk is not None and mode == "full" and event == "pull_request" and base_ref == "develop":
        read, exists = help_desk
        reach = spec_reach(specs, read, exists)
        outside = [p for p in paths if not own_hd_place(p, reach)]
        if not outside:
            if HELP_DESK_SHORT:
                return help_desk_choice(paths, specs, own, reach, read, site)
        elif any(HD_LAMBDA_RE.fullmatch(p) or p.startswith(HD_SCREENS) for p in paths) and outside[0] not in reason:
            reason = f"{reason}; not help desk only: {outside[0]} is outside the help desk's own places"
    if site is None or event != "pull_request" or base_ref != "develop":
        return mode, cards, reason
    return apply_site_rule(mode, cards, reason, changed, specs, own, site[0], site[1])


def pick_base(
    changed: list[str],
    specs: dict[str, str],
    touched_by: dict[str, set[str]],
    own: set[str],
    event: str = "pull_request",
    base_ref: str = "develop",
) -> tuple[str, set[str], str]:
    """Today's rules, before rule A."""
    if event != "pull_request":
        return "full", set(), f"{event or 'this trigger'} runs every spec"
    if base_ref != "develop":
        return "full", set(), f"a pull request into {base_ref} runs every spec"

    journeys = {c for c, text in specs.items() if JOURNEY_RE.search(text)}
    prefixes = {c.split("-")[0] for c in specs}
    cards: set[str] = set()
    why: list[str] = []

    for path in (p.strip() for p in changed):
        if not path:
            continue
        if path.startswith(FULL_PREFIXES):
            return "full", set(), f"{path} is shared by every card"
        if path.startswith(ACC):
            card = own_card_file(path)
            if not card:
                return "full", set(), f"{path} is shared acceptance test support"
            if card in specs:
                cards.add(card)
            else:
                # a card file whose spec is not there yet (notes only): nothing to run for it
                why.append(f"{path} has no spec")
            continue
        if path.startswith("pepla-web/help/"):
            if path.endswith(".md"):
                continue
            cards |= journeys
            why.append("help pictures")
            continue
        if path.startswith(APP_PREFIXES):
            before = touched_by.get(path)
            if not before:
                return "full", set(), f"no card has touched {path} before"
            strange = sorted(c for c in before if c.split("-")[0] not in prefixes)
            if strange:
                return "full", set(), f"{path} was touched for {strange[0]}, a kind of card with no spec here"
            cards |= {c for c in before if c in specs}
            cards |= journeys
            why.append("app code")
            continue
        if path.startswith("pepla-web/src/"):
            return "full", set(), f"{path} is app-wide code"
        if path.startswith("pepla-web/"):
            if path.endswith(".md"):
                continue
            return "full", set(), f"{path} is not one a card owns"
        if path.endswith(DOC_SUFFIXES) or path.startswith("docs/"):
            continue  # docs, pictures and videos outside the app: no spec reads them
        # lambda/, api/, infra/, scripts/ci/, workflows, anything new: specs read these
        return "full", set(), f"{path} is read by specs or is not a known-safe path"
    cards |= {c for c in own if c in specs}
    if not cards:
        return "none", set(), "only docs or files no acceptance test reads"
    return "selected", cards, ", ".join(dict.fromkeys(why)) or "the cards this change is for"


# ---------------------------------------------------------------- rule A: the public site

SITE_CARD_RE = re.compile(r"site-\d+$")
APP = "pepla-web/src/"
SITE_START = (
    "pepla-web/src/app/ds/site/gallery.page.ts",
    "pepla-web/src/app/ds/site/landing.gallery.ts",
    "pepla-web/src/app/ds/site/learn/learn.gallery.ts",
    "pepla-web/src/app/ds/site/landing.page.ts",
    "pepla-web/src/app/features/public/public-page.ts",
)
SITE_PREFIXES = (  # S1, S3, S5, S6
    "pepla-web/src/app/ds/site/",
    "pepla-web/src/app/features/public/",
    "pepla-web/src/styles/",
    "pepla-web/scripts/",
    "pepla-web/public/",
    "pepla-web/e2e/parity/",
    "pepla-web/src/environments/",  # S4
)
SITE_FILES = (  # S3, S5, S9
    "pepla-web/src/styles.css",
    "pepla-web/package.json",
    "pepla-web/package-lock.json",
    "pepla-web/angular.json",
    "pepla-web/src/index.html",
    "pepla-web/src/polyfills.ts",
    "pepla-web/src/app/dev/design-system.page.ts",  # site-02 AC-12 opens /dev/design-system
    ACC + "playwright.config.ts",
    ".github/workflows/pepla-web.yml",
    ".github/workflows/acceptance-lock.yml",
    "scripts/ci/pick-acceptance-specs.py",
    "scripts/ci/test_pick_acceptance_specs.py",
)
# S10. site-02 AC-12 also looks for ppSite and for a short path import ('../site'), so those count.
SITE_WORDS = re.compile(r"ds/site|pp-site|PpSite|ppSite|DemoClock|site\.css|from\s+['\"]\.{1,2}/site['/\"]")
# Known to be read by no site test (spec section 3, "not on the list"). Anything else is S11.
NOT_SITE = (
    "lambda/", "api/", "infra/", "talent-flow-infra/", "bootstrap/", "mcp/", "scripts/", ".github/", "docs/",
    "pepla-web/src/app/features/", "pepla-web/src/app/core/", "pepla-web/src/app/dev/", "pepla-web/src/app/ds/",
    "pepla-web/e2e/journeys/", "pepla-web/e2e/support/", "pepla-web/e2e/fixtures/", "pepla-web/help/",
    ACC,
)
IMPORT_RE = re.compile(
    r"""(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\(\s*|\b(?:templateUrl|styleUrls?)\s*:\s*\[?\s*)['"](\.{1,2}/[^'"]*)['"]"""
)


def follow_imports(start: list[str], read: Callable[[str], str | None], exists: Callable[[str], bool]) -> set[str]:
    """Every file reachable from `start` by relative imports (./ and ../ only; path aliases
    are not followed, a test fails if tsconfig gains one). Paths are repo-relative."""
    seen: set[str] = set()
    todo = [p for p in start if exists(p)]
    while todo:
        path = todo.pop()
        if path in seen:
            continue
        seen.add(path)
        if not path.endswith((".ts", ".js", ".mjs", ".mts")):
            continue
        text = read(path) or ""
        for rel in IMPORT_RE.findall(text):
            base = os.path.normpath(os.path.join(os.path.dirname(path), rel)).replace(os.sep, "/")
            for cand in (base, base + ".ts", base + "/index.ts", base + ".js", base + ".mjs"):
                if exists(cand):
                    todo.append(cand)
                    break
    return seen


def site_chain(site_specs: list[str], read, exists) -> set[str]:
    """S2 and S8: the app files the site pages import, and the test files the site specs import."""
    app = follow_imports(list(SITE_START), read, exists)
    tests = follow_imports([f"{ACC}{c}.spec.ts" for c in site_specs], read, exists)
    return app | tests


def touches_site(changed: list[str], chain: set[str], read: Callable[[str], str | None], specs: dict[str, str]) -> str | None:
    """None when no changed file is one a site test reads, else a plain reason naming the file.
    When unsure, it touches the site (S11)."""
    for path in (p.strip() for p in changed):
        if not path:
            continue
        if path in chain or path in SITE_FILES or path.startswith(SITE_PREFIXES):
            return f"{path} is read by the site tests"
        if path.startswith(ACC):
            rest = path[len(ACC):]
            m = re.match(r"(?:cards/)?(?:support/)?(site-\d+)", rest)
            if m:
                return f"{path} is a site test file"
        if re.fullmatch(r"pepla-web/src/[^/]+\.ts", path) or re.fullmatch(r"pepla-web/src/app/[^/]+\.ts", path):
            return f"{path} is app set-up or routes, read by the site tests"  # S4
        if path.endswith(DOC_SUFFIXES) and not path.startswith(APP):
            continue
        if path == "pepla-web/src/app/ds/all.ts" and re.search("site", read(path) or "site", re.I):
            # site-02 AC-12 fails if the gallery list mentions "site" in any case (PpComposite does)
            return f"{path} now has the word site in it"
        if path.startswith(APP):
            text = read(path)
            if text is None:
                return f"{path} was deleted or cannot be read"
            if SITE_WORDS.search(text):
                return f"{path} now mentions the public site code"
            if path.startswith(NOT_SITE):
                continue
            return f"{path} is a path nobody placed"  # S11
        if path.startswith(NOT_SITE):
            continue
        if path.startswith("pepla-web/") and path.endswith(".md"):
            continue
        return f"{path} is a path nobody placed"
    return None


def apply_site_rule(
    mode: str, cards: set[str], reason: str, changed: list[str], specs: dict[str, str], own: set[str],
    chain: set[str], read: Callable[[str], str | None],
) -> tuple[str, set[str], str]:
    """Rule A: leave the site specs out when nothing the site reads changed."""
    if mode == "none":
        return mode, cards, reason
    site = {c for c in specs if SITE_CARD_RE.fullmatch(c)}
    if not site or touches_site(changed, chain, read, specs):
        return mode, cards, reason
    light = {"site-01", "site-07"} & site if any(p.strip().startswith(APP) for p in changed) else set()
    drop = site - {c for c in own if c in site} - light
    base = set(specs) if mode == "full" else set(cards)
    kept = (base - drop) | light
    if kept == base:
        return mode, cards, reason
    note = "site tests left out: this change touches no file the site tests read"
    if light:
        note += " (site-01 and site-07 still run as light checks)"
    if not kept:
        return "none", set(), f"{reason}; {note}"
    return "selected", kept, f"{reason}; {note}"


# ---------------------------------------------------------------- git side


def read_seconds(path: Path) -> dict[str, float]:
    """{card: seconds} from a timing file; raises on a missing or broken file."""
    raw = json.loads(path.read_text())["seconds"]
    return {k[: -len(".spec.ts")]: float(v) for k, v in raw.items() if k.endswith(".spec.ts")}


def load_timing(
    fresh: Path | None = None, now: datetime | None = None, committed: Path | None = None
) -> tuple[dict[str, float], str]:
    """Seconds per spec, keyed by card (site-08), and a plain sentence on where they came from.
    The nightly run's file (fresh) replaces the committed list file by file when it is under
    7 days old. Missing, old or broken: the committed list, and the sentence says so."""
    try:
        base = read_seconds(committed or SECONDS_FILE)
    except (OSError, ValueError, KeyError):
        base = {}
    if fresh is None:
        return base, "Timing list: the committed file (no nightly file was offered)."
    now = now or datetime.now(timezone.utc)
    try:
        data = json.loads(fresh.read_text())
        made = datetime.fromisoformat(str(data["generated"]).replace("Z", "+00:00"))
        if made.tzinfo is None:
            made = made.replace(tzinfo=timezone.utc)
        new = read_seconds(fresh)
        if not new:
            raise ValueError("empty")
    except (OSError, ValueError, KeyError, TypeError):
        return base, "Timing list: the committed file (the nightly file was missing or could not be read)."
    if now - made > TIMING_MAX_AGE:
        return base, "Timing list: the committed file (the nightly file is more than 7 days old)."
    return {**base, **new}, f"Timing list: the nightly file of {made:%d %b %Y}, {len(new)} specs."


def load_seconds() -> dict[str, float]:
    """The committed list only, keyed by card."""
    try:
        return read_seconds(SECONDS_FILE)
    except (OSError, ValueError, KeyError):
        return {}


def weight(card: str, text: str, seconds: dict[str, float]) -> float:
    """Measured seconds for a spec. Unknown specs: 10 minutes for a journey (helpRun or
    runJourney: pictures and video), 1 minute for the rest."""
    if card in seconds:
        return seconds[card]
    return DEFAULT_JOURNEY_SECONDS if JOURNEY_RE.search(text) else DEFAULT_SECONDS


def balance(
    cards: list[str], specs: dict[str, str], shards: int, seconds: dict[str, float] | None = None
) -> list[list[str]]:
    """Spread specs over shards by measured time, heaviest first onto the lightest shard
    (Playwright's own --shard splits by test count, and a weight of 1 per spec put site-04
    and help-04, 38 minutes together, in one shard)."""
    seconds = seconds if seconds is not None else {}
    groups: list[list[str]] = [[] for _ in range(shards)]
    load = [0.0] * shards
    w = {c: weight(c, specs[c], seconds) for c in cards}
    for c in sorted(cards, key=lambda c: (-w[c], c)):
        i = load.index(min(load))
        groups[i].append(c)
        load[i] += w[c]
    return [sorted(g) for g in groups]


def check_groups(groups: list[list[str]], weights: dict[str, float]) -> list[str]:
    """Plain-sentence problems with the groups from balance(); an empty list means fine.
    weights is the resolved seconds per file for every file in the groups. Reads no files."""
    if not groups or not any(groups):
        return []
    loads = [sum(weights[c] for c in g) for g in groups]
    longest = max(loads)
    avg = sum(loads) / len(groups)
    heaviest_file = max(weights[c] for g in groups for c in g)
    problems: list[str] = []
    if longest > max(avg, heaviest_file) + BALANCE_MARGIN_SECONDS:
        problems.append(f"Groups are uneven: the longest is {longest / 60:.1f} min, the average is {avg / 60:.1f} min.")
    if longest > CEILING_SECONDS:
        problems.append(
            f"The longest group is estimated at {longest / 60:.1f} min, over the {CEILING_SECONDS // 60} min ceiling. "
            "The picker adds groups by itself up to MAX_SHARDS; if this shows, raise MAX_SHARDS."
        )
    return problems


def pick_groups(
    chosen: list[str], specs: dict[str, str], seconds: dict[str, float] | None = None
) -> list[list[str]]:
    """Groups for the chosen specs: BASE_SHARDS, plus one more at a time while check_groups() still
    reports a problem, never more than MAX_SHARDS or one per spec. The ceiling still holds: when
    MAX_SHARDS is not enough the problems stay and the picker tests fail."""
    seconds = seconds if seconds is not None else {}
    if not chosen:
        return []
    weights = {c: weight(c, specs[c], seconds) for c in chosen}
    n = min(BASE_SHARDS, len(chosen))
    groups = balance(chosen, specs, n, seconds)
    while n < min(MAX_SHARDS, len(chosen)) and check_groups(groups, weights):
        n += 1
        groups = balance(chosen, specs, n, seconds)
    return groups


# One-at-a-time specs (pull request groups run the rest four at once; PR 676 trial, 5 Dec).
# - Help picture and video specs (they run a journey) write into the same help/media and .output
#   folders, so tests at once make ffmpeg fail.
# - Public site specs (site-NN) check what is on screen at a moment (scroll position, state order) and
#   fail when the runner is busy.
# - mod-02, mod-03, onb-23 and rec-ui-06 have tests of about 50 s against the 60 s test limit (many sign-ins
#   in one test), so any load times them out (PR 676 runs, 5 Dec).
# - rec-ui-02 AC-1 "The next page loads..." counts the Candidates page's own list reads after the sign-in
#   settles; under four workers the first counted read carried a nextToken (a page-two read, so the
#   page-one read fell before the count started). Green at one worker in every run before PR 676.
# - chat-03 AC-12 makes about twenty page loads and five sign-ins in one test against the 60 s test limit;
#   under four workers it timed out on PR 692 (page.goto ERR_ABORTED, desktop and phone, 6 Dec).
SERIAL_CARDS = {"mod-02", "mod-03", "onb-23", "rec-ui-06", "rec-ui-02", "chat-03"}
SERIAL_RE = re.compile(r"(site-\d+|help-\d+)(\.\d+)?$")
PARALLEL_WORKERS = 4
# Time a spec takes with PARALLEL_WORKERS at once, as a share of its one-at-a-time time. The trial
# measured 2.1 times faster at 4 workers, and PR 676 groups ran at about 0.5. On 28 Dec (PR 948) the groups
# ran at 0.43 to 0.84 of the one-at-a-time estimate (the heavy rec-07, rec-15d and nh-459 slow down most
# under four workers), so groups are sized at 0.65 and the picker adds groups sooner.
PARALLEL_FACTOR = 0.65


def runs_alone(card: str, text: str) -> bool:
    """True for a spec that must run one test at a time (see SERIAL_CARDS and SERIAL_RE above)."""
    return card in SERIAL_CARDS or bool(SERIAL_RE.fullmatch(card)) or bool(JOURNEY_RE.search(text))


def pick_split_groups(
    chosen: list[str], specs: dict[str, str], seconds: dict[str, float] | None = None
) -> list[tuple[list[str], int]]:
    """Pull request groups as (specs, workers). The one-at-a-time specs share groups of their own, the rest
    run PARALLEL_WORKERS at once and count PARALLEL_FACTOR of their measured time when groups are sized.
    Like pick_groups, it starts at BASE_SHARDS and adds a group while check_groups() reports a problem,
    never more than MAX_SHARDS or one per spec."""
    seconds = seconds if seconds is not None else {}
    if not chosen:
        return []
    alone = [c for c in chosen if runs_alone(c, specs[c])]
    rest = [c for c in chosen if c not in alone]
    adjusted = {c: weight(c, specs[c], seconds) * (1 if c in alone else PARALLEL_FACTOR) for c in chosen}
    if not alone or not rest:
        # Nothing to split: one kind only.
        groups = pick_groups(chosen, specs, adjusted)
        return [(g, 1 if alone else PARALLEL_WORKERS) for g in groups]
    total = sum(adjusted.values())
    share = sum(adjusted[c] for c in alone) / total
    n = min(BASE_SHARDS, len(chosen))
    while True:
        n_alone = min(len(alone), max(1, round(n * share)))
        n_rest = min(len(rest), max(1, n - n_alone))
        groups = balance(alone, specs, n_alone, adjusted) + balance(rest, specs, n_rest, adjusted)
        if n >= min(MAX_SHARDS, len(chosen)) or not check_groups(groups, adjusted):
            break
        n += 1
    return [(g, 1) for g in groups[:n_alone]] + [(g, PARALLEL_WORKERS) for g in groups[n_alone:]]


def git(*args: str) -> str:
    return subprocess.run(["git", *args], check=True, capture_output=True, text=True).stdout


def history_map() -> dict[str, set[str]]:
    """File -> cards, from the subjects of every non-merge commit before this change."""
    out = git("log", "--no-merges", "--name-only", "--format=%x01%s", "HEAD^1" if has_two_parents() else "HEAD")
    touched: dict[str, set[str]] = {}
    for block in out.split("\x01")[1:]:
        lines = block.splitlines()
        cards = card_of(lines[0])
        if not cards:
            continue
        for f in lines[1:]:
            if f.strip():
                touched.setdefault(f.strip(), set()).update(cards)
    return touched


def has_two_parents() -> bool:
    return len(git("rev-list", "--parents", "-n", "1", "HEAD").split()) == 3


def main() -> None:
    root = Path("pepla-web")
    specs = {
        p.name[: -len(".spec.ts")]: p.read_text()
        for p in sorted((root / "e2e" / "acceptance").glob("*.spec.ts"))
    }
    event = os.environ.get("EVENT_NAME", "")
    base_ref = os.environ.get("BASE_REF", "")
    changed: list[str] = []
    own: set[str] = set()
    touched: dict[str, set[str]] = {}
    if event == "pull_request":
        if has_two_parents():
            changed = git("diff", "--name-only", "--no-renames", "HEAD^1", "HEAD").splitlines()
            subjects = git("log", "--no-merges", "--format=%s", "HEAD^1..HEAD^2")
        else:
            changed = git("diff", "--name-only", "--no-renames", os.environ["BASE_SHA"], "HEAD").splitlines()
            subjects = git("log", "--no-merges", "--format=%s", f"{os.environ['BASE_SHA']}..HEAD")
        own = card_of(os.environ.get("PR_TITLE", "") + "\n" + os.environ.get("HEAD_REF", "") + "\n" + subjects)
        touched = history_map()
    site = None
    help_desk = None
    if event == "pull_request":
        def read(path: str) -> str | None:
            try:
                return Path(path).read_text(errors="replace")
            except OSError:
                return None

        site_specs = sorted(c for c in specs if SITE_CARD_RE.fullmatch(c))
        def exists(path: str) -> bool:
            return Path(path).is_file()

        site = (site_chain(site_specs, read, exists), read)
        help_desk = (read, exists)
    mode, cards, reason = pick(changed, specs, touched, own, event, base_ref, site, help_desk)

    # Switched off: say what the short set would have been (only when it would have applied).
    would_be = ""
    if not HELP_DESK_SHORT and help_desk is not None and base_ref == "develop" and changed:
        reach = spec_reach(specs, help_desk[0], help_desk[1])
        paths = [p.strip() for p in changed if p.strip()]
        full_today = pick_base(changed, specs, touched, own, event, base_ref)[0] == "full"
        if full_today and all(own_hd_place(p, reach) for p in paths):
            _, short, why = help_desk_choice(paths, specs, own, reach, help_desk[0], site)
            would_be = f"Help desk short run is switched off. It would have been: {why}. Specs: {', '.join(sorted(short))}.\n"

    chosen = sorted(cards) if mode == "selected" else sorted(specs)
    fresh = os.environ.get("TIMING_FILE")
    seconds, timing_note = load_timing(Path(fresh) if fresh else None)
    # Nothing to run (a docs-only change): no groups, no matrix rows. balance() needs at least one group.
    # Pull requests: one-at-a-time and four-at-once groups. Every other event (the nightly run, whose seconds
    # feed this picker, a by-hand run, a release PR) keeps one test at a time everywhere.
    if mode == "none":
        counted: list[tuple[list[str], int]] = []
    elif event == "pull_request":
        counted = pick_split_groups(chosen, specs, seconds)
    else:
        counted = [(g, 1) for g in pick_groups(chosen, specs, seconds)]
    groups = [g for g, _ in counted]
    adjusted = {
        c: weight(c, specs[c], seconds) * (PARALLEL_FACTOR if w > 1 else 1) for g, w in counted for c in g
    }
    n = len(groups)
    matrix = {
        "include": [
            {
                "shard": i + 1,
                "of": n,
                "specs": " ".join(f"{SPEC_DIR}{c}.spec.ts" for c in g),
                "workers": str(w),
                "media": str(any(MEDIA_RE.search(specs[c]) for c in g)).lower(),
                "infra_only": str(all(c.startswith(("be-", "ops-")) for c in g)).lower(),
            }
            for i, (g, w) in enumerate(counted)
        ]
    }
    out = {"mode": mode, "matrix": json.dumps(matrix), "reason": reason}
    problems = check_groups(groups, adjusted)
    for problem in problems:
        print(f"Shard warning: {problem}", file=sys.stderr)
    for g in groups:
        print(
            f"shard: {sum(adjusted[c] for c in g) / 60:.1f} min est:",
            " ".join(g),
            file=sys.stderr,
        )
    for k, v in out.items():
        print(f"{k}={v}")
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        left = sorted(set(specs) - set(chosen)) if mode != "none" else []
        names = mode if len(cards) > 20 else (", ".join(sorted(cards)) if mode == "selected" else mode)
        text = f"Acceptance specs: **{mode}** ({names}). Why: {reason}.\n"
        if reason.startswith("help desk only:"):
            text += f"Runs ({len(cards)}): {', '.join(sorted(cards))}.\nLeft out ({len(left)}): {', '.join(left)}.\n"
        elif left and mode == "selected" and len(cards) > 20:
            text += f"Left out: {', '.join(left)}.\n"
        warnings = "".join(f"Shard warning: {problem}\n" for problem in problems)
        Path(summary).open("a").write(text + would_be + timing_note + "\n" + warnings)


if __name__ == "__main__":
    sys.exit(main())
