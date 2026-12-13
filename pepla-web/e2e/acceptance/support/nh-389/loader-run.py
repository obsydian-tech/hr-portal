"""NH-389 (MT-03): runs scripts/ci/load-e2e-logins.py once against a fake boto3, so a test can read what it prints and what it
appends to $GITHUB_ENV without touching AWS.

    python3 loader-run.py <load-e2e-logins.py> <out.json>        (env: GITHUB_ENV = a file, FAKE_ACCOUNT = the account STS names)

STS answers FAKE_ACCOUNT (pepla-dev unless the test says otherwise). Secrets Manager answers, for pepla-dev/e2e/<role>, the username
pepla-e2e-<role>@blackhole.postmarkapp.com and the password Pp1!fake-<role>-secret (one per role, so a swapped login shows). out.json
gets the exit code and the secret ids asked for. The script's own output (stdout, stderr) is left to the caller.
"""
import json
import os
import runpy
import sys
import types

SCRIPT, OUT = sys.argv[1], sys.argv[2]
requested = []


class STS:
    def get_caller_identity(self, **kw):
        return {"Account": os.environ.get("FAKE_ACCOUNT", "424556617428")}


class SM:
    def get_secret_value(self, **kw):
        sid = kw["SecretId"]
        requested.append(sid)
        role = sid.rsplit("/", 1)[-1]
        return {"SecretString": json.dumps({"username": f"pepla-e2e-{role}@blackhole.postmarkapp.com", "password": f"Pp1!fake-{role}-secret"})}


def client(service, *a, **kw):
    return {"sts": STS, "secretsmanager": SM}[service]()


boto3 = types.ModuleType("boto3")
boto3.client = client
sys.modules["boto3"] = boto3

code = 0
try:
    runpy.run_path(SCRIPT, run_name="__main__")
except SystemExit as e:
    code = e.code if isinstance(e.code, int) else (0 if e.code is None else 1)
    if isinstance(e.code, str):
        print(e.code, file=sys.stderr)
except Exception as e:  # noqa: BLE001
    print(f"loader-run: the script failed: {type(e).__name__}: {e}", file=sys.stderr)
    code = 1
json.dump({"code": code, "requested": requested}, open(OUT, "w"))
