"""NH-255 AC-8: loads scripts/ci/seed-dev.py with a fake boto3 (nothing reaches AWS) and calls its seed_nh255 function once,
then once more (the seed runs on every dev run, so it must write the same rows again).

    python3 -I seed-run.py <seed-dev.py> <out.json>

out.json: {"found": bool, "main_calls": bool, "runs": [[{"op", "TableName", "Item" | "Key" | ...}, ...], ...], "error": str | null}.
Every DynamoDB call the function makes is recorded with its input and answers {} (a get or query answers no item). The tenant
id, the HR login's sub and the employee login's sub are made up here and passed in.
"""
import ast
import json
import runpy
import sys
import types

SEED, OUT = sys.argv[1], sys.argv[2]
TENANT = "ten_nh255aaaaaaaaaaaaaaaaaaaa"
HR_SUB = "hr-sub-nh255-0001"
EMP_SUB = "emp-sub-nh255-0002"


class ClientError(Exception):
    pass


class _Exceptions:
    def __getattr__(self, name):
        cls = type(name, (ClientError,), {})
        setattr(self, name, cls)
        return cls


class FakeClient:
    def __init__(self, service, calls):
        self.service = service
        self.calls = calls
        self.exceptions = _Exceptions()

    def __getattr__(self, op):
        def call(**kwargs):
            self.calls.append({"service": self.service, "op": op, **kwargs})
            if op in ("query", "scan"):
                return {"Items": [], "Count": 0}
            if op == "get_item":
                return {}
            return {}
        return call


def fake_boto3(calls):
    boto3 = types.ModuleType("boto3")
    boto3.client = lambda service, **_kw: FakeClient(service, calls)
    botocore = types.ModuleType("botocore")
    exceptions = types.ModuleType("botocore.exceptions")
    exceptions.ClientError = ClientError
    botocore.exceptions = exceptions
    sys.modules["boto3"] = boto3
    sys.modules["botocore"] = botocore
    sys.modules["botocore.exceptions"] = exceptions


out = {"found": False, "main_calls": False, "runs": [], "error": None}
src = open(SEED, encoding="utf8").read()
tree = ast.parse(src)
for node in tree.body:
    if isinstance(node, ast.FunctionDef) and node.name == "main":
        out["main_calls"] = any(isinstance(n, ast.Call) and getattr(n.func, "id", None) == "seed_nh255" for n in ast.walk(node))
calls = []
fake_boto3(calls)
try:
    ns = runpy.run_path(SEED, run_name="seed_dev_nh255")
    fn = ns.get("seed_nh255")
    out["found"] = callable(fn)
    if callable(fn):
        for _ in range(2):
            calls.clear()
            fn(FakeClient("dynamodb", calls), TENANT, HR_SUB, EMP_SUB)
            out["runs"].append([dict(c) for c in calls])
except Exception as e:  # noqa: BLE001
    out["error"] = f"{type(e).__name__}: {e}"
json.dump(out, open(OUT, "w", encoding="utf8"))
