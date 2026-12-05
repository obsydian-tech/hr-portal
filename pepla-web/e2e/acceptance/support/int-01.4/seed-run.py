"""INT-01.4: loads scripts/ci/seed-dev.py with a fake boto3 (nothing reaches AWS) and calls its seed_int01 function twice on one
in-memory world (the seed runs on every dev run, so the second run must leave the same result).

    python3 -I seed-run.py <seed-dev.py> <world.json> <out.json>

world.json: {"tenant": str, "panel": [sub, sub], "tables": {name: [item, ...]}}, items in DynamoDB's AttributeValue form.
out.json: {"error": str | null, "runs": [{"calls": [...], "stdout": str, "error": str | null, "t0": float, "t1": float,
"tables": {...}}, ...]}. Every DynamoDB call is recorded with its input.

Answered: query (a key condition `PK = :v`, optionally `AND begins_with(SK, :p)`; FilterExpression and ConditionExpression of
`a = :v` or `a <> :v` joined by AND; ProjectionExpression; Limit; ExclusiveStartKey; ScanIndexForward), get_paginator("query"),
get_item, put_item, delete_item. A query page holds at most 50 key matches, the way DynamoDB cuts a big answer into pages.
Every other call (scan, update_item, batch_write_item, transact_write_items, ...) is recorded and then refused.
"""
import contextlib
import importlib.util
import io
import json
import re
import sys
import time
import types

SEED, WORLD, OUT = sys.argv[1:4]
world = json.load(open(WORLD, encoding="utf8"))
tables = world["tables"]
PAGE = 50


class ClientError(Exception):
    def __init__(self, code="Error", msg=""):
        super().__init__(msg or code)
        self.response = {"Error": {"Code": code, "Message": msg}}


class _Exceptions:
    def __getattr__(self, name):
        cls = type(name, (ClientError,), {})
        setattr(self, name, cls)
        return cls


def same(a, b):
    return json.dumps(a, sort_keys=True) == json.dumps(b, sort_keys=True)


def key_of(item):
    return {"PK": item["PK"], "SK": item["SK"]}


def name_of(n, kw):
    return kw.get("ExpressionAttributeNames", {}).get(n, n)


def cond_ok(expr, kw, item):
    if not expr:
        return True
    for part in re.split(r"\s+AND\s+", expr.strip(), flags=re.I):
        m = re.fullmatch(r"\s*attribute_not_exists\(\s*([#\w]+)\s*\)\s*", part)
        if m:
            if item is not None and name_of(m.group(1), kw) in item:
                return False
            continue
        m = re.fullmatch(r"\s*attribute_exists\(\s*([#\w]+)\s*\)\s*", part)
        if m:
            if item is None or name_of(m.group(1), kw) not in item:
                return False
            continue
        m = re.fullmatch(r"\s*([#\w]+)\s*(=|<>)\s*(:\w+)\s*", part)
        if m:
            eq = item is not None and same(item.get(name_of(m.group(1), kw)), kw["ExpressionAttributeValues"][m.group(3)])
            if eq != (m.group(2) == "="):
                return False
            continue
        raise RuntimeError(f"seed-run: condition not understood: {part}")
    return True


def project(item, kw):
    pe = kw.get("ProjectionExpression")
    if not pe:
        return json.loads(json.dumps(item))
    names = [name_of(n.strip(), kw) for n in pe.split(",")]
    return {n: json.loads(json.dumps(item[n])) for n in names if n in item}


class FakeDdb:
    def __init__(self, calls):
        self.calls = calls
        self.exceptions = _Exceptions()

    def _rows(self, name):
        if name not in tables:
            raise self.exceptions.ResourceNotFoundException("ResourceNotFoundException", f"Requested resource not found: {name}")
        return tables[name]

    def query(self, **kw):
        self.calls.append({"op": "query", **json.loads(json.dumps(kw))})
        rows = self._rows(kw["TableName"])
        kce = kw["KeyConditionExpression"]
        vals = kw.get("ExpressionAttributeValues", {})
        m = re.fullmatch(r"\s*([#\w]+)\s*=\s*(:\w+)\s*(?:AND\s+begins_with\(\s*([#\w]+)\s*,\s*(:\w+)\s*\)\s*)?", kce, flags=re.I)
        if not m or name_of(m.group(1), kw) != "PK" or (m.group(3) and name_of(m.group(3), kw) != "SK"):
            raise RuntimeError(f"seed-run: key condition not understood: {kce}")
        pk = vals[m.group(2)]["S"]
        pre = vals[m.group(4)]["S"] if m.group(4) else None
        match = sorted((r for r in rows if r["PK"]["S"] == pk and (pre is None or r["SK"]["S"].startswith(pre))), key=lambda r: r["SK"]["S"])
        if kw.get("ScanIndexForward") is False:
            match.reverse()
        start = kw.get("ExclusiveStartKey")
        if start:
            idx = next((i for i, r in enumerate(match) if same(key_of(r), start)), None)
            match = match[idx + 1:] if idx is not None else []
        size = min(int(kw.get("Limit", PAGE)), PAGE)
        page = match[:size]
        items = [project(r, kw) for r in page if cond_ok(kw.get("FilterExpression"), kw, r)]
        out = {"Items": items, "Count": len(items), "ScannedCount": len(page)}
        if len(match) > size:
            out["LastEvaluatedKey"] = json.loads(json.dumps(key_of(page[-1])))
        return out

    def get_paginator(self, op):
        if op != "query":
            self.calls.append({"op": f"get_paginator:{op}"})
            raise RuntimeError(f"seed-run: paginator {op} refused")
        ddb = self

        class P:
            def paginate(self, **kw):
                kw = dict(kw)
                kw.pop("PaginationConfig", None)
                while True:
                    page = ddb.query(**kw)
                    yield page
                    if "LastEvaluatedKey" not in page:
                        return
                    kw["ExclusiveStartKey"] = page["LastEvaluatedKey"]

        return P()

    def get_item(self, **kw):
        self.calls.append({"op": "get_item", **json.loads(json.dumps(kw))})
        rows = self._rows(kw["TableName"])
        hit = next((r for r in rows if same(key_of(r), kw["Key"])), None)
        return {"Item": project(hit, kw)} if hit else {}

    def put_item(self, **kw):
        self.calls.append({"op": "put_item", **json.loads(json.dumps(kw))})
        rows = self._rows(kw["TableName"])
        item = json.loads(json.dumps(kw["Item"]))
        idx = next((i for i, r in enumerate(rows) if same(key_of(r), key_of(item))), None)
        if not cond_ok(kw.get("ConditionExpression"), kw, rows[idx] if idx is not None else None):
            raise self.exceptions.ConditionalCheckFailedException("ConditionalCheckFailedException", "The conditional request failed")
        if idx is None:
            rows.append(item)
        else:
            rows[idx] = item
        return {}

    def delete_item(self, **kw):
        self.calls.append({"op": "delete_item", **json.loads(json.dumps(kw))})
        rows = self._rows(kw["TableName"])
        idx = next((i for i, r in enumerate(rows) if same(key_of(r), kw["Key"])), None)
        if not cond_ok(kw.get("ConditionExpression"), kw, rows[idx] if idx is not None else None):
            raise self.exceptions.ConditionalCheckFailedException("ConditionalCheckFailedException", "The conditional request failed")
        if idx is not None:
            rows.pop(idx)
        return {}

    def __getattr__(self, op):
        if op.startswith("_"):
            raise AttributeError(op)

        def refused(**kw):
            self.calls.append({"op": op, **json.loads(json.dumps(kw, default=str))})
            raise RuntimeError(f"seed-run: {op} refused")
        return refused


def _refuse(*_a, **_k):
    raise RuntimeError("seed-run: boto3 clients are not made here")


boto3 = types.ModuleType("boto3")
boto3.client = _refuse
boto3.resource = _refuse
boto3.Session = _refuse
botocore = types.ModuleType("botocore")
exc = types.ModuleType("botocore.exceptions")
exc.ClientError = ClientError
botocore.exceptions = exc
sys.modules.update({"boto3": boto3, "botocore": botocore, "botocore.exceptions": exc})

out = {"error": None, "runs": []}
try:
    spec = importlib.util.spec_from_file_location("seed_dev_int014", SEED)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    fn = getattr(mod, "seed_int01")
    for _ in range(2):
        calls, buf = [], io.StringIO()
        run = {"calls": calls, "error": None, "t0": time.time()}
        try:
            with contextlib.redirect_stdout(buf):
                run["returned"] = fn(FakeDdb(calls), world["tenant"], tuple(world["panel"]))
        except Exception as e:  # noqa: BLE001 - the test reads the words
            run["error"] = f"{type(e).__name__}: {e}"
        run["t1"] = time.time()
        run["stdout"] = buf.getvalue()
        run["tables"] = json.loads(json.dumps(tables))
        out["runs"].append(run)
        time.sleep(1.1)
except Exception as e:  # noqa: BLE001
    out["error"] = f"{type(e).__name__}: {e}"
json.dump(out, open(OUT, "w", encoding="utf8"))
