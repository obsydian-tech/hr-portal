# NH-375 AC-A15: a stand-in for boto3 that holds a small DynamoDB world in a JSON file (NH375_WORLD) and writes the world it ends with to
# NH375_OUT. Only what scripts/ci/cleanup-dev-e2e.py uses: sts, dynamodb (scan and query paginators in pages of 25 rows read from a snapshot,
# a filter and key condition evaluator, projection, delete_item that refuses a key with extra or missing attributes) and cognito-idp (no
# users). A table the world does not hold answers ResourceNotFoundException, as DynamoDB does.
import atexit, json, os, re
from botocore.exceptions import ClientError

_world = json.load(open(os.environ["NH375_WORLD"]))
_calls = []
PAGE = int(_world.get("pageSize", 25))


class ResourceNotFoundException(ClientError):
    def __init__(self, table):
        super().__init__({"Error": {"Code": "ResourceNotFoundException", "Message": "Requested resource not found: " + str(table)}}, "dynamodb")


def _save():
    json.dump({"tables": {n: t["rows"] for n, t in _world["tables"].items()}, "calls": _calls}, open(os.environ["NH375_OUT"], "w"))


atexit.register(_save)


def _table(name):
    t = _world["tables"].get(name)
    if t is None:
        raise ResourceNotFoundException(name)
    return t


def _val(av):
    return list(av.values())[0] if isinstance(av, dict) and av else None


_TOK = re.compile(r"\s*(\(|\)|,|=|<>|[#:]?[A-Za-z_][A-Za-z0-9_]*)")


def _tokens(text):
    out, i = [], 0
    while i < len(text):
        m = _TOK.match(text, i)
        if not m:
            raise ValueError("fake boto3: cannot read expression: " + text)
        out.append(m.group(1))
        i = m.end()
    return out


def _evaluate(text, names, values, item):
    toks = _tokens(text)
    pos = [0]

    def peek():
        return toks[pos[0]] if pos[0] < len(toks) else None

    def take():
        t = toks[pos[0]]
        pos[0] += 1
        return t

    def attr(tok):
        n = names.get(tok, tok)
        return item.get(n)

    def operand():
        t = take()
        if t.startswith(":"):
            return values[t]
        return attr(t)

    def primary():
        t = peek()
        if t == "(":
            take()
            v = orx()
            take()
            return v
        if t == "begins_with":
            take(); take()
            a = operand(); take()
            b = operand(); take()
            return a is not None and "S" in a and "S" in b and a["S"].startswith(b["S"])
        if t == "attribute_not_exists":
            take(); take()
            n = names.get(peek(), peek()); take(); take()
            return n not in item
        left = operand()
        op = take()
        if op == "=":
            return left == operand()
        if op == "IN":
            take()
            opts = [operand()]
            while peek() == ",":
                take()
                opts.append(operand())
            take()
            return left in opts
        raise ValueError("fake boto3: operator " + op)

    def andx():
        v = primary()
        while peek() == "AND":
            take()
            r = primary()
            v = v and r
        return v

    def orx():
        v = andx()
        while peek() == "OR":
            take()
            r = andx()
            v = v or r
        return v

    return bool(orx())


def _project(item, expr, names):
    if not expr:
        return dict(item)
    keep = [names.get(p.strip(), p.strip()) for p in expr.split(",")]
    return {k: v for k, v in item.items() if k in keep}


class _Paginator:
    def __init__(self, op):
        self.op = op

    def paginate(self, **kw):
        t = _table(kw["TableName"])
        names, values = kw.get("ExpressionAttributeNames", {}), kw.get("ExpressionAttributeValues", {})
        _calls.append({"op": self.op, "table": kw["TableName"]})
        rows = json.loads(json.dumps(t["rows"]))  # a snapshot: deletes during the walk do not move the pages
        cond = kw.get("KeyConditionExpression") if self.op == "query" else kw.get("FilterExpression")
        if self.op == "query" and not cond:
            raise ValueError("fake boto3: a query needs a key condition")
        for i in range(0, max(len(rows), 1), PAGE):
            chunk = rows[i:i + PAGE]
            hits = [r for r in chunk if (not cond) or _evaluate(cond, names, values, r)]
            yield {"Items": [_project(r, kw.get("ProjectionExpression"), names) for r in hits], "Count": len(hits)}


class _Exceptions:
    ResourceNotFoundException = ResourceNotFoundException


class _Dynamo:
    exceptions = _Exceptions

    def get_paginator(self, op):
        return _Paginator(op)

    def delete_item(self, TableName, Key, **_):
        t = _table(TableName)
        if sorted(Key.keys()) != sorted(t["keys"]):
            raise ClientError({"Error": {"Code": "ValidationException", "Message": "The provided key element does not match the schema"}}, "DeleteItem")
        _calls.append({"op": "delete_item", "table": TableName})
        t["rows"] = [r for r in t["rows"] if not all(r.get(k) == v for k, v in Key.items())]


class _Sts:
    def get_caller_identity(self):
        return {"Account": _world.get("account", "424556617428")}


class _Cognito:
    def get_paginator(self, op):
        class P:
            def paginate(self, **_):
                yield {"UserPools": [], "Users": []}
        return P()


def client(service, region_name=None, **_):
    if service == "sts":
        return _Sts()
    if service == "dynamodb":
        return _Dynamo()
    if service == "cognito-idp":
        return _Cognito()
    raise ValueError("fake boto3: no client for " + service)
