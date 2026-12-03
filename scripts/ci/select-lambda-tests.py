#!/usr/bin/env python3
"""Pick the lambda/<name>/ folders whose unit tests one CI job should run.

Used by .github/workflows/lambda-tests.yml. Prints one folder name per line.

  select-lambda-tests.py --all                 every folder that has tests (pushes to develop/main)
  select-lambda-tests.py < changed-files.txt   only the folders the change touches

A change runs EVERY folder when it touches lambda/shared/ (every Lambda imports it), the root
lambda/package*.json, this script, or the workflow itself. Any other change runs the folders it
touches that have tests, and nothing when it touches none (for example an infra-only change).

A folder "has tests" exactly as the old discover job decided it: lambda/<name>/package.json exists and
a *.test.js / *.test.mjs / *.spec.js / *.spec.mjs file sits one or two levels below the folder
(never inside node_modules).
"""
import os
import sys

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
RUN_ALL_EXACT = {
    'lambda/package.json',
    'lambda/package-lock.json',
    'scripts/ci/select-lambda-tests.py',
    '.github/workflows/lambda-tests.yml',
}
SUFFIXES = ('.test.js', '.test.mjs', '.spec.js', '.spec.mjs')


def folders_with_tests(repo=REPO):
    lam = os.path.join(repo, 'lambda')
    found = set()
    for name in sorted(os.listdir(lam)):
        d = os.path.join(lam, name)
        if not os.path.isdir(d) or not os.path.isfile(os.path.join(d, 'package.json')):
            continue
        for root, dirs, files in os.walk(d):
            dirs[:] = [x for x in dirs if x != 'node_modules']
            depth = os.path.relpath(root, d).count(os.sep) + (0 if root == d else 1)
            if depth > 1:
                dirs[:] = []
                continue
            if any(f.endswith(SUFFIXES) for f in files):
                found.add(name)
                break
    return sorted(found)


def select(changed, everything):
    for path in changed:
        if path in RUN_ALL_EXACT or path.startswith('lambda/shared/'):
            return list(everything)
    touched = set()
    for path in changed:
        parts = path.split('/')
        if parts[0] == 'lambda' and len(parts) >= 3:
            touched.add(parts[1])
    return [d for d in everything if d in touched]


def main(argv):
    everything = folders_with_tests()
    if '--all' in argv:
        picked = everything
    else:
        changed = [line.strip() for line in sys.stdin if line.strip()]
        picked = select(changed, everything)
    for d in picked:
        print(d)
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
