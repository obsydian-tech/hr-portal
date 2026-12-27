"""NH-447: runs scripts/ci/load-e2e-logins.py once against a fake boto3 of its own, and records, in order, what it prints and
what it writes to $GITHUB_ENV, so a test can judge whether each login was masked before its lines were written.

    python3 -I loader-run.py <load-e2e-logins.py> <out.json>     (env: GITHUB_ENV = a file, FAKE_ACCOUNT = the account STS names)

The fake (made-up values, never a real login):
- STS answers FAKE_ACCOUNT (pepla-dev unless the test says otherwise).
- Secrets Manager answers, for pepla-dev/e2e/<role>, the username "Pepla.E2E+<Role>@Made-Up.Example.TEST" (the role with each
  word capitalised, so "hr-b" gives "Hr-B") and the password "Pp1!Fake-<role>-Pw". Capitals and a "+" on purpose: a mask of a
  lower-cased or otherwise changed address does not match the exported one (spec check F-1). One per role, so a swap shows.

Recorded, in the order they happen (out.json "events"):
- {"k": "out" | "err", "t": text, "env": <the whole $GITHUB_ENV file as it is just BEFORE this text is printed>}
  for every write to sys.stdout / sys.stderr;
- {"k": "env", "t": text} for every write through a file object opened on the $GITHUB_ENV path with open() or io.open()
  (pathlib uses io.open), recorded when it is written, buffered or not;
- {"k": "end", "env": <the whole file after the script ended>}.
out.json also gets the exit code and the secret ids asked for. The real stdout and stderr still get everything, for the caller.
"""
import builtins
import io
import json
import os
import runpy
import sys
import types

SCRIPT, OUT = sys.argv[1], sys.argv[2]
ENV_PATH = os.path.realpath(os.environ["GITHUB_ENV"])
requested = []
events = []
_real_open = builtins.open
_real_io_open = io.open


def env_now():
    try:
        with _real_open(ENV_PATH, "r", encoding="utf-8") as f:
            return f.read()
    except OSError:
        return ""


class Tee(io.TextIOBase):
    def __init__(self, kind, real):
        self.kind, self.real = kind, real

    def write(self, text):
        events.append({"k": self.kind, "t": str(text), "env": env_now()})
        return self.real.write(text)

    def flush(self):
        self.real.flush()

    def writable(self):
        return True

    @property
    def encoding(self):
        return self.real.encoding


class EnvFile:
    """Wraps the real file object for $GITHUB_ENV and records each write."""

    def __init__(self, f):
        self._f = f

    def write(self, text):
        events.append({"k": "env", "t": str(text)})
        return self._f.write(text)

    def writelines(self, items):
        for i in items:
            self.write(i)

    def __enter__(self):
        self._f.__enter__()
        return self

    def __exit__(self, *a):
        return self._f.__exit__(*a)

    def __getattr__(self, name):
        return getattr(self._f, name)


def _is_env(path):
    try:
        return os.path.realpath(os.fspath(path)) == ENV_PATH
    except TypeError:
        return False


def _wrap(real):
    def opener(file, *a, **kw):
        f = real(file, *a, **kw)
        return EnvFile(f) if _is_env(file) else f
    return opener


class STS:
    def get_caller_identity(self, **kw):
        return {"Account": os.environ.get("FAKE_ACCOUNT", "424556617428")}


def made_up_username(role):
    return "Pepla.E2E+" + "-".join(w.capitalize() for w in role.split("-")) + "@Made-Up.Example.TEST"


class SM:
    def get_secret_value(self, **kw):
        sid = kw["SecretId"]
        requested.append(sid)
        role = sid.rsplit("/", 1)[-1]
        return {"SecretString": json.dumps({"username": made_up_username(role), "password": f"Pp1!Fake-{role}-Pw"})}


def client(service, *a, **kw):
    return {"sts": STS, "secretsmanager": SM}[service]()


boto3 = types.ModuleType("boto3")
boto3.client = client
sys.modules["boto3"] = boto3

real_out, real_err = sys.stdout, sys.stderr
sys.stdout, sys.stderr = Tee("out", real_out), Tee("err", real_err)
builtins.open = _wrap(_real_open)
io.open = _wrap(_real_io_open)

code = 0
try:
    runpy.run_path(SCRIPT, run_name="__main__")
except SystemExit as e:
    code = e.code if isinstance(e.code, int) else (0 if e.code is None else 1)
    if isinstance(e.code, str):
        print(e.code, file=sys.stderr)
except Exception as e:  # noqa: BLE001
    print(f"loader-run: the script failed: {type(e).__name__}", file=sys.stderr)
    code = 1
finally:
    sys.stdout.flush()
    sys.stdout, sys.stderr = real_out, real_err
    builtins.open, io.open = _real_open, _real_io_open

events.append({"k": "end", "env": env_now()})
with _real_open(OUT, "w", encoding="utf-8") as f:
    json.dump({"code": code, "requested": requested, "events": events}, f)
