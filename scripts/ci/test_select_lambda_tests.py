#!/usr/bin/env python3
"""Tests for select-lambda-tests.py. Run: python3 -B scripts/ci/test_select_lambda_tests.py"""
import importlib.util
import os
import sys

here = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('sel', os.path.join(here, 'select-lambda-tests.py'))
sel = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sel)

EVERY = ['alpha', 'beta', 'shared']
fails = []


def check(name, got, want):
    if got != want:
        fails.append(f'{name}: got {got!r}, wanted {want!r}')


check('one folder', sel.select(['lambda/beta/index.js', 'lambda/beta/tests/a.test.mjs'], EVERY), ['beta'])
check('two folders', sel.select(['lambda/beta/x.js', 'lambda/alpha/y.js'], EVERY), ['alpha', 'beta'])
check('folder without tests', sel.select(['lambda/nodeps/index.js'], EVERY), [])
check('shared runs all', sel.select(['lambda/shared/modules.mjs'], EVERY), EVERY)
check('root lock runs all', sel.select(['lambda/package-lock.json'], EVERY), EVERY)
check('workflow runs all', sel.select(['.github/workflows/lambda-tests.yml'], EVERY), EVERY)
check('infra only runs none', sel.select(['infra/main.tf', 'scripts/ci/seed-dev.py'], EVERY), [])
check('root lambda file runs none', sel.select(['lambda/check-signals.js'], EVERY), [])
check('no change runs none', sel.select([], EVERY), [])
real = sel.folders_with_tests()
check('real tree finds folders', len(real) > 0 and 'shared' in real, True)

if fails:
    print('\n'.join(fails))
    sys.exit(1)
print(f'ok: select-lambda-tests ({len(real)} folders with tests on this tree)')
