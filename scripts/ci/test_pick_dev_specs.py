#!/usr/bin/env python3
"""Test for pick-dev-specs.py (NH-474). Run: python3 -B scripts/ci/test_pick_dev_specs.py

The chooser's behaviour is held by pepla-web/e2e/acceptance/nh-474.spec.ts. This checks its list against the repository."""
import importlib.util
import unittest
from pathlib import Path

HERE = Path(__file__).parent
spec = importlib.util.spec_from_file_location("pick_dev_specs", HERE / "pick-dev-specs.py")
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class AlwaysRun(unittest.TestCase):
    def test_every_name_is_a_spec_file(self):
        acceptance = HERE.parents[1] / mod.ACC
        self.assertEqual([n for n in mod.ALWAYS if not (acceptance / f"{n}.spec.ts").exists()], [])


if __name__ == "__main__":
    unittest.main()
