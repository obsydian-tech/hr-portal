"""NH-396-cap: runs NH-389's seed runner (support/nh-389/seed-run.py) with the clock set to a chosen moment (epoch seconds, argv[1]),
so the seed's South Africa day can be checked in the two hours when it is not the UTC day. Only time.time is moved; it then runs on.
Usage: python3 -I seed-at.py <epoch-seconds> <seed-run.py> <seed-dev.py> <world.json> <after.json>"""
import runpy
import sys
import time

AT = float(sys.argv[1])
_real = time.time
_start = _real()
time.time = lambda: AT + (_real() - _start)
sys.argv = sys.argv[2:]
runpy.run_path(sys.argv[0], run_name="__main__")
