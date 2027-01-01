"""NH-505: runs NH-459's stand-in for the dev seed with the clock standing at a given moment, so the South African day differs from the UTC day.
Usage: seed-at.py <seconds since 1970> <nh-459/seed-run.py> <seed-dev.py> <world.json> <after.json>"""
import datetime
import sys
import time

AT = float(sys.argv[1])
real = {k: getattr(time, k) for k in ("gmtime", "localtime", "strftime")}
time.time = lambda: AT
time.time_ns = lambda: int(AT * 1e9)
time.gmtime = lambda s=None: real["gmtime"](AT if s is None else s)
time.localtime = lambda s=None: real["localtime"](AT if s is None else s)
time.strftime = lambda f, t=None: real["strftime"](f, time.localtime() if t is None else t)


class Moment(datetime.datetime):
    @classmethod
    def now(cls, tz=None):
        return cls.fromtimestamp(AT, tz)

    @classmethod
    def utcnow(cls):
        return cls.fromtimestamp(AT, datetime.timezone.utc).replace(tzinfo=None)


class Day(datetime.date):
    @classmethod
    def today(cls):
        return cls.fromtimestamp(AT)


datetime.datetime, datetime.date = Moment, Day
sys.argv = sys.argv[2:]
with open(sys.argv[0], encoding="utf-8") as f:
    exec(compile(f.read(), sys.argv[0], "exec"), {"__name__": "__main__", "__file__": sys.argv[0]})
