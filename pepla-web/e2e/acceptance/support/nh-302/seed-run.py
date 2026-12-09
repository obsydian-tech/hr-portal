"""NH-302 AC-10 seed: runs scripts/ci/seed-dev.py's seed_nh302 once against a recording fake DynamoDB client, so a test can
read what the dev seed writes for the decider line without touching AWS.

    python3 -I seed-run.py <seed-dev.py>

The fake holds one stray row under each candidate (a VOTE# row, as a vote of an earlier run leaves it) so the test sees it
removed. Prints JSON: {"calls": [[op, table, key or item], ...], "main_calls": [[function, [argument names]], ...]}.
"""
import ast
import json
import runpy
import sys
import types

SEED = sys.argv[1]
# No AWS here: boto3 and botocore are empty stand-ins (seed_nh302 gets the fake client below).
for name in ("boto3", "botocore", "botocore.exceptions"):
    m = types.ModuleType(name)
    m.client = lambda *a, **k: None
    m.Session = lambda *a, **k: None
    m.ClientError = type("ClientError", (Exception,), {})
    m.exceptions = m
    sys.modules[name] = m
mod = runpy.run_path(SEED, run_name="nh302_seed_check")
calls = []


class Pages:
    def __init__(self, pk):
        self.pk = pk

    def paginate(self, **kw):
        pk = kw.get("ExpressionAttributeValues", {}).get(":pk", {}).get("S", "")
        calls.append(["Query", kw.get("TableName"), pk])
        yield {"Items": [{"PK": {"S": pk}, "SK": {"S": "VOTE#old-run#sub-x"}}]}


class FakeDdb:
    def get_paginator(self, name):
        return Pages(name)

    def delete_item(self, **kw):
        calls.append(["DeleteItem", kw.get("TableName"), kw.get("Key")])
        return {}

    def put_item(self, **kw):
        calls.append(["PutItem", kw.get("TableName"), kw.get("Item")])
        return {}

    def __getattr__(self, name):
        def other(**kw):
            calls.append([name, kw.get("TableName"), None])
            return {}
        return other


written = mod["seed_nh302"](FakeDdb(), "tenant-a", "sub-panel", "sub-hm")

# How main() calls it: the names of the arguments it passes (ast, no text match).
tree = ast.parse(open(SEED).read())
main_calls = []
for node in ast.walk(tree):
    if isinstance(node, ast.FunctionDef) and node.name == "main":
        for c in ast.walk(node):
            if isinstance(c, ast.Call) and isinstance(c.func, ast.Name) and c.func.id == "seed_nh302":
                main_calls.append([c.func.id, [a.id if isinstance(a, ast.Name) else ast.dump(a) for a in c.args]])
print(json.dumps({"written": written, "calls": calls, "main_calls": main_calls}))
