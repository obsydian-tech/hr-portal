"""
Fake boto3 for the TEN-06.2 (NH-338) acceptance tests. Never talks to AWS. Nothing here is application code.

ten-06.2.spec.ts runs the real scripts/ci/seed-dev.py and scripts/ci/load-e2e-logins.py with this folder first on
PYTHONPATH (python3 -S, so no real boto3 can be picked up). It keeps a world the way the real services keep it:

  * STS says the account is the one in the world (pepla-dev unless a test says otherwise).
  * Cognito: the two pools, each with its groups and users. Both pools sign people in by email
    (username_attributes = ["email"], infra/cognito.tf and talent-flow-infra/talent-flow-cognito.tf), so, as in the real
    pools, AdminCreateUser with an email makes a user whose username is a generated id (the same as its sub), and every
    Admin* call finds a user by that username or by its email (the alias). A missing user is UserNotFoundException; a
    group the pool does not have is ResourceNotFoundException; CreateGroup on an existing group is GroupExistsException.
    ListUsers reads a Filter of the form  attribute = "value"  or  attribute ^= "value".
    world.noSubFor (emails): the pools never show the sub attribute of these users (a sub that "cannot be read").
  * Secrets Manager: the secrets in the world; a missing one is ResourceNotFoundException; CreateSecret of an existing
    one is ResourceExistsException.
  * DynamoDB: rows as DynamoDB stores them, per table, keyed as the tables are keyed. PutItem, UpdateItem (SET with
    if_not_exists, + and list_append, REMOVE, ADD, DELETE, nested paths), GetItem, DeleteItem, Query (table or index),
    Scan, BatchWriteItem and TransactWriteItems, with condition and filter expressions read the way DynamoDB reads them.
    A table named in world.missingTables answers ResourceNotFoundException.
  * Any other call is recorded and answers {}.

Every call is recorded with its parameters, the pool it named and the user it reached (Cognito), and any error.
At exit the world after the run and the calls are written to the file named by TEN062_OUT.
"""
import atexit
import copy
import json
import os
import re
import uuid

from botocore.exceptions import ClientError

_WORLD = json.load(open(os.environ["TEN062_WORLD"]))
_OUT = os.environ["TEN062_OUT"]
_CALLS = []
_POOLS = _WORLD.setdefault("pools", {})
for _n, _p in _POOLS.items():
    _p.setdefault("users", [])
    _p.setdefault("groups", [])
_BY_ID = {p["id"]: (n, p) for n, p in _POOLS.items()}
_SECRETS = _WORLD.setdefault("secrets", {})
_TABLES = _WORLD.setdefault("tables", {})
_MISSING = set(_WORLD.get("missingTables", []))
_NOSUB = {e.lower() for e in _WORLD.get("noSubFor", [])}
_WARN = []


@atexit.register
def _dump():
    with open(_OUT, "w") as f:
        json.dump({"pools": _POOLS, "secrets": _SECRETS, "tables": _TABLES, "calls": _CALLS, "fakeWarnings": _WARN}, f, default=str)


def _pascal(name):
    return "".join(part[:1].upper() + part[1:] for part in name.split("_"))


class _Exceptions:
    """client.exceptions.<Code>: one ClientError subclass per error code, like botocore."""

    def __init__(self):
        self._made = {}

    def __getattr__(self, code):
        if code.startswith("_"):
            raise AttributeError(code)
        if code not in self._made:
            self._made[code] = type(code, (ClientError,), {})
        return self._made[code]


_EXC = _Exceptions()


def _raise(code, op, message="fake"):
    raise getattr(_EXC, code)({"Error": {"Code": code, "Message": message}}, op)


class _Paginator:
    def __init__(self, client, name):
        self._client, self._name = client, name

    def paginate(self, **params):
        params.pop("PaginationConfig", None)
        yield getattr(self._client, self._name)(**params)


class _Client:
    service = "?"

    def __init__(self, region_name=None):
        self.exceptions = _EXC
        self.meta = type("Meta", (), {"region_name": region_name})()

    def get_paginator(self, name):
        return _Paginator(self, name)

    def can_paginate(self, name):
        return True

    def __getattr__(self, name):
        if name.startswith("_"):
            raise AttributeError(name)
        op = _pascal(name)

        def call(**params):
            handler = getattr(type(self), "_op_" + name, None)
            rec = {"service": self.service, "op": op, "params": copy.deepcopy(params), "error": None}
            _CALLS.append(rec)
            try:
                return handler(self, op, rec, **params) if handler else {}
            except ClientError as e:
                rec["error"] = e.response["Error"]["Code"]
                raise

        return call


# ---------------------------------------------------------------- STS

class _Sts(_Client):
    service = "sts"

    def _op_get_caller_identity(self, op, rec, **_):
        acct = _WORLD.get("account", "424556617428")
        return {"Account": acct, "UserId": "AROAFAKE:seed", "Arn": f"arn:aws:sts::{acct}:assumed-role/pepla-github-deploy-dev/seed"}


# ---------------------------------------------------------------- Cognito

def _attr_list(user):
    hide = str(user["attributes"].get("email", "")).lower() in _NOSUB
    return [{"Name": k, "Value": v} for k, v in user["attributes"].items() if not (hide and k == "sub")]


def _user_out(user):
    return {"Username": user["username"], "Attributes": _attr_list(user), "UserStatus": user.get("status", "CONFIRMED"),
            "Enabled": user.get("enabled", True)}


class _Cognito(_Client):
    service = "cognito-idp"

    def _pool(self, op, rec, pool_id):
        if pool_id not in _BY_ID:
            _raise("ResourceNotFoundException", op, "User pool does not exist.")
        rec["pool"] = _BY_ID[pool_id][0]
        return _BY_ID[pool_id][1]

    def _find(self, pool, username):
        u = str(username)
        for user in pool["users"]:
            if user["username"] == u:
                return user
        for user in pool["users"]:
            if str(user["attributes"].get("email", "")).lower() == u.lower():
                return user
        return None

    def _user(self, op, rec, pool_id, username):
        pool = self._pool(op, rec, pool_id)
        user = self._find(pool, username)
        if user is None:
            _raise("UserNotFoundException", op, "User does not exist.")
        rec["user"] = user["username"]
        rec["userEmail"] = user["attributes"].get("email")
        return pool, user

    def _op_list_user_pools(self, op, rec, **_):
        return {"UserPools": [{"Id": p["id"], "Name": n} for n, p in _POOLS.items()]}

    def _op_describe_user_pool(self, op, rec, UserPoolId, **_):
        self._pool(op, rec, UserPoolId)
        return {"UserPool": {"Id": UserPoolId, "Name": rec["pool"], "UsernameAttributes": ["email"]}}

    def _op_list_groups(self, op, rec, UserPoolId, **_):
        return {"Groups": [{"GroupName": g, "UserPoolId": UserPoolId} for g in self._pool(op, rec, UserPoolId)["groups"]]}

    def _op_get_group(self, op, rec, GroupName, UserPoolId, **_):
        if GroupName not in self._pool(op, rec, UserPoolId)["groups"]:
            _raise("ResourceNotFoundException", op, "Group not found.")
        return {"Group": {"GroupName": GroupName, "UserPoolId": UserPoolId}}

    def _op_create_group(self, op, rec, GroupName, UserPoolId, **_):
        pool = self._pool(op, rec, UserPoolId)
        if GroupName in pool["groups"]:
            _raise("GroupExistsException", op, "A group with the name already exists.")
        pool["groups"].append(GroupName)
        return {"Group": {"GroupName": GroupName, "UserPoolId": UserPoolId}}

    def _op_admin_create_user(self, op, rec, UserPoolId, Username, UserAttributes=(), TemporaryPassword=None, **_):
        pool = self._pool(op, rec, UserPoolId)
        if "@" not in str(Username):
            _raise("InvalidParameterException", op, "Username should be an email.")
        if self._find(pool, Username) is not None:
            _raise("UsernameExistsException", op, "An account with the given email already exists.")
        sub = str(uuid.uuid4())
        attrs = {"sub": sub, "email": str(Username)}
        for a in UserAttributes or []:
            if a["Name"] != "sub":
                attrs[a["Name"]] = a["Value"]
        user = {"username": sub, "attributes": attrs, "groups": [], "status": "FORCE_CHANGE_PASSWORD", "enabled": True,
                "password": TemporaryPassword}
        pool["users"].append(user)
        rec["user"] = sub
        rec["userEmail"] = attrs["email"]
        return {"User": _user_out(user)}

    def _op_admin_get_user(self, op, rec, UserPoolId, Username, **_):
        _, user = self._user(op, rec, UserPoolId, Username)
        return {"Username": user["username"], "UserAttributes": _attr_list(user), "UserStatus": user.get("status", "CONFIRMED"),
                "Enabled": user.get("enabled", True)}

    def _op_admin_update_user_attributes(self, op, rec, UserPoolId, Username, UserAttributes=(), **_):
        _, user = self._user(op, rec, UserPoolId, Username)
        for a in UserAttributes or []:
            user["attributes"][a["Name"]] = a["Value"]
        return {}

    def _op_admin_delete_user_attributes(self, op, rec, UserPoolId, Username, UserAttributeNames=(), **_):
        _, user = self._user(op, rec, UserPoolId, Username)
        for n in UserAttributeNames or []:
            user["attributes"].pop(n, None)
        return {}

    def _op_admin_set_user_password(self, op, rec, UserPoolId, Username, Password, Permanent=False, **_):
        _, user = self._user(op, rec, UserPoolId, Username)
        user["password"] = Password
        user["status"] = "CONFIRMED" if Permanent else "FORCE_CHANGE_PASSWORD"
        return {}

    def _op_admin_add_user_to_group(self, op, rec, UserPoolId, Username, GroupName, **_):
        pool, user = self._user(op, rec, UserPoolId, Username)
        if GroupName not in pool["groups"]:
            _raise("ResourceNotFoundException", op, "Group not found.")
        if GroupName not in user["groups"]:
            user["groups"].append(GroupName)
        return {}

    def _op_admin_remove_user_from_group(self, op, rec, UserPoolId, Username, GroupName, **_):
        pool, user = self._user(op, rec, UserPoolId, Username)
        if GroupName not in pool["groups"]:
            _raise("ResourceNotFoundException", op, "Group not found.")
        if GroupName in user["groups"]:
            user["groups"].remove(GroupName)
        return {}

    def _op_admin_list_groups_for_user(self, op, rec, UserPoolId, Username, **_):
        _, user = self._user(op, rec, UserPoolId, Username)
        return {"Groups": [{"GroupName": g, "UserPoolId": UserPoolId} for g in user["groups"]]}

    def _op_admin_delete_user(self, op, rec, UserPoolId, Username, **_):
        pool, user = self._user(op, rec, UserPoolId, Username)
        pool["users"].remove(user)
        return {}

    def _op_admin_disable_user(self, op, rec, UserPoolId, Username, **_):
        self._user(op, rec, UserPoolId, Username)[1]["enabled"] = False
        return {}

    def _op_admin_enable_user(self, op, rec, UserPoolId, Username, **_):
        self._user(op, rec, UserPoolId, Username)[1]["enabled"] = True
        return {}

    def _op_admin_confirm_sign_up(self, op, rec, UserPoolId, Username, **_):
        self._user(op, rec, UserPoolId, Username)[1]["status"] = "CONFIRMED"
        return {}

    def _op_admin_reset_user_password(self, op, rec, UserPoolId, Username, **_):
        self._user(op, rec, UserPoolId, Username)[1]["status"] = "RESET_REQUIRED"
        return {}

    def _op_admin_initiate_auth(self, op, rec, UserPoolId, AuthParameters=None, **_):
        self._user(op, rec, UserPoolId, (AuthParameters or {}).get("USERNAME", ""))
        _raise("NotAuthorizedException", op, "Incorrect username or password.")

    def _op_list_users(self, op, rec, UserPoolId, Filter="", **_):
        pool = self._pool(op, rec, UserPoolId)
        users = list(pool["users"])
        m = re.match(r'\s*"?([\w:]+)"?\s*(\^?=)\s*"(.*)"\s*$', Filter or "")
        if Filter and not m:
            _raise("InvalidParameterException", op, "Invalid filter.")
        if m:
            name, kind, value = m.group(1), m.group(2), m.group(3)

            def val(u):
                if name == "username":
                    return u["username"]
                if name == "status":
                    return "Enabled" if u.get("enabled", True) else "Disabled"
                if name == "cognito:user_status":
                    return u.get("status", "CONFIRMED")
                return str(u["attributes"].get(name, ""))

            if kind == "=":
                users = [u for u in users if (val(u).lower() == value.lower() if name in ("email", "username") else val(u) == value)]
            else:
                users = [u for u in users if val(u).lower().startswith(value.lower())]
        return {"Users": [_user_out(u) for u in users]}

    def _op_list_users_in_group(self, op, rec, UserPoolId, GroupName, **_):
        pool = self._pool(op, rec, UserPoolId)
        if GroupName not in pool["groups"]:
            _raise("ResourceNotFoundException", op, "Group not found.")
        return {"Users": [_user_out(u) for u in pool["users"] if GroupName in u["groups"]]}


# ---------------------------------------------------------------- Secrets Manager

class _Secrets(_Client):
    service = "secretsmanager"

    def _op_get_secret_value(self, op, rec, SecretId, **_):
        # world.anyLogin: every pepla-dev/e2e/<role> the world does not hold answers a made-up login of its own
        # (for the login loader, so the test never pins the loader's list of roles).
        m = re.match(r"^pepla-dev/e2e/(.+)$", SecretId)
        if SecretId not in _SECRETS and _WORLD.get("anyLogin") and m:
            return {"Name": SecretId, "SecretString": json.dumps({"username": f"made-up-{m.group(1)}@login.example",
                                                                  "password": f"Pp1!MadeUp-{m.group(1)}-pw"})}
        if SecretId not in _SECRETS:
            _raise("ResourceNotFoundException", op, "Secrets Manager can't find the specified secret.")
        return {"Name": SecretId, "SecretString": _SECRETS[SecretId]}

    def _op_describe_secret(self, op, rec, SecretId, **_):
        if SecretId not in _SECRETS:
            _raise("ResourceNotFoundException", op, "Secrets Manager can't find the specified secret.")
        return {"Name": SecretId}

    def _op_create_secret(self, op, rec, Name, SecretString=None, **_):
        if Name in _SECRETS:
            _raise("ResourceExistsException", op, "The secret already exists.")
        _SECRETS[Name] = SecretString
        return {"Name": Name}

    def _op_put_secret_value(self, op, rec, SecretId, SecretString=None, **_):
        if SecretId not in _SECRETS:
            _raise("ResourceNotFoundException", op, "Secrets Manager can't find the specified secret.")
        _SECRETS[SecretId] = SecretString
        return {"Name": SecretId}

    def _op_update_secret(self, op, rec, SecretId, SecretString=None, **_):
        return self._op_put_secret_value(op, rec, SecretId=SecretId, SecretString=SecretString)

    def _op_list_secrets(self, op, rec, **_):
        return {"SecretList": [{"Name": n} for n in _SECRETS]}


# ---------------------------------------------------------------- DynamoDB

_KEYS = {
    "naleko-people-dev-tenants": ["pk", "sk"],
    "employees": ["employee_id"],
    "documents": ["employee_id", "document_id"],
    "employee_consents": ["employee_id", "notice_version"],
    "document-verification": ["verificationId"],
    "provisioning-bundles": ["bundleId"],
    "talent-flow-roles": ["pk", "sk"],
}


def _key_names(table, item):
    if table in _KEYS:
        return _KEYS[table]
    if "PK" in item:
        return ["PK", "SK"] if "SK" in item else ["PK"]
    if "pk" in item:
        return ["pk", "sk"] if "sk" in item else ["pk"]
    return sorted(item)[:1]


def _py(v):
    if v is None:
        return None
    if "S" in v:
        return v["S"]
    if "N" in v:
        return float(v["N"])
    if "BOOL" in v:
        return v["BOOL"]
    if "NULL" in v:
        return None
    if "SS" in v:
        return set(v["SS"])
    if "NS" in v:
        return {float(x) for x in v["NS"]}
    if "L" in v:
        return [_py(x) for x in v["L"]]
    if "M" in v:
        return {k: _py(x) for k, x in v["M"].items()}
    return v


_TOK = re.compile(r"\s*(<>|<=|>=|=|<|>|\(|\)|,|[#:]?[A-Za-z_][\w-]*(?:\.[#]?[A-Za-z_][\w-]*|\[\d+\])*)")


def _tokens(expr):
    out, pos = [], 0
    while pos < len(expr):
        if expr[pos:].strip() == "":
            break
        m = _TOK.match(expr, pos)
        if not m:
            raise ValueError(f"cannot read {expr!r} at {pos}")
        out.append(m.group(1))
        pos = m.end()
    return out


def _path_parts(tok, names):
    parts = []
    for p in re.findall(r"[#]?[A-Za-z_][\w-]*|\[\d+\]", tok):
        if p.startswith("["):
            parts.append(int(p[1:-1]))
        else:
            parts.append(names.get(p, p) if p.startswith("#") else p)
    return parts


def _get_path(item, parts):
    cur = {"M": item}
    for p in parts:
        if cur is None:
            return None
        if isinstance(p, int):
            cur = cur.get("L", [None] * (p + 1))[p] if "L" in cur and len(cur["L"]) > p else None
        else:
            cur = cur.get("M", {}).get(p) if "M" in cur else None
    return cur


class _Cond:
    """A condition / filter expression read as DynamoDB reads it."""

    def __init__(self, expr, names, values):
        self.t = _tokens(expr)
        self.i = 0
        self.names, self.values = names or {}, values or {}

    def peek(self):
        return self.t[self.i] if self.i < len(self.t) else None

    def take(self, want=None):
        tok = self.peek()
        if want is not None and (tok is None or tok.upper() != want):
            raise ValueError(f"wanted {want}, got {tok}")
        self.i += 1
        return tok

    def parse(self):
        node = self.or_()
        if self.peek() is not None:
            raise ValueError(f"left over {self.t[self.i:]}")
        return node

    def or_(self):
        node = self.and_()
        while self.peek() and self.peek().upper() == "OR":
            self.take()
            right = self.and_()
            node = ("or", node, right)
        return node

    def and_(self):
        node = self.not_()
        while self.peek() and self.peek().upper() == "AND":
            self.take()
            right = self.not_()
            node = ("and", node, right)
        return node

    def not_(self):
        if self.peek() and self.peek().upper() == "NOT":
            self.take()
            return ("not", self.not_())
        return self.cmp()

    def operand(self):
        tok = self.take()
        if tok.startswith(":"):
            return ("val", tok)
        if self.peek() == "(" and tok.lower() == "size":
            self.take("(")
            inner = self.operand()
            self.take(")")
            return ("size", inner)
        return ("path", _path_parts(tok, self.names))

    def cmp(self):
        tok = self.peek()
        if tok == "(":
            self.take("(")
            node = self.or_()
            self.take(")")
            return node
        if tok and tok.lower() in ("attribute_exists", "attribute_not_exists", "begins_with", "contains", "attribute_type"):
            fn = self.take().lower()
            self.take("(")
            args = [self.operand()]
            while self.peek() == ",":
                self.take(",")
                args.append(self.operand())
            self.take(")")
            return ("fn", fn, args)
        left = self.operand()
        nxt = self.peek()
        if nxt in ("=", "<>", "<", "<=", ">", ">="):
            self.take()
            return ("cmp", nxt, left, self.operand())
        if nxt and nxt.upper() == "BETWEEN":
            self.take()
            lo = self.operand()
            self.take("AND")
            return ("between", left, lo, self.operand())
        if nxt and nxt.upper() == "IN":
            self.take()
            self.take("(")
            opts = [self.operand()]
            while self.peek() == ",":
                self.take(",")
                opts.append(self.operand())
            self.take(")")
            return ("in", left, opts)
        raise ValueError(f"cannot read near {nxt}")

    def val(self, node, item):
        if node[0] == "val":
            return self.values.get(node[1])
        if node[0] == "size":
            v = self.val(node[1], item)
            p = _py(v) if v else None
            return {"N": str(len(p))} if p is not None and hasattr(p, "__len__") else None
        return _get_path(item, node[1])

    def ev(self, node, item):
        k = node[0]
        if k == "or":
            return self.ev(node[1], item) or self.ev(node[2], item)
        if k == "and":
            return self.ev(node[1], item) and self.ev(node[2], item)
        if k == "not":
            return not self.ev(node[1], item)
        if k == "fn":
            fn, args = node[1], node[2]
            a = self.val(args[0], item)
            if fn == "attribute_exists":
                return a is not None
            if fn == "attribute_not_exists":
                return a is None
            b = self.val(args[1], item)
            if a is None or b is None:
                return False
            pa, pb = _py(a), _py(b)
            if fn == "begins_with":
                return isinstance(pa, str) and pa.startswith(pb)
            if fn == "contains":
                return pb in pa if isinstance(pa, (str, set, list)) else False
            return list(a.keys())[0] == pb
        if k == "cmp":
            a, b = self.val(node[2], item), self.val(node[3], item)
            if node[1] == "=":
                return a is not None and b is not None and _py(a) == _py(b)
            if node[1] == "<>":
                return not (a is not None and b is not None and _py(a) == _py(b))
            if a is None or b is None:
                return False
            pa, pb = _py(a), _py(b)
            try:
                return {"<": pa < pb, "<=": pa <= pb, ">": pa > pb, ">=": pa >= pb}[node[1]]
            except TypeError:
                return False
        if k == "between":
            a, lo, hi = (self.val(n, item) for n in node[1:])
            if a is None or lo is None or hi is None:
                return False
            return _py(lo) <= _py(a) <= _py(hi)
        if k == "in":
            a = self.val(node[1], item)
            return a is not None and any(_py(a) == _py(self.val(o, item)) for o in node[2])
        raise ValueError(k)


def _holds(expr, item, names, values):
    if not expr:
        return True
    return _Cond(expr, names, values).ev(_Cond(expr, names, values).parse(), item or {})


def _split_top(s):
    out, depth, cur = [], 0, ""
    for c in s:
        if c == "(":
            depth += 1
        if c == ")":
            depth -= 1
        if c == "," and depth == 0:
            out.append(cur.strip())
            cur = ""
        else:
            cur += c
    if cur.strip():
        out.append(cur.strip())
    return out


def _set_path(item, parts, value):
    cur = item
    for p in parts[:-1]:
        nxt = cur.get(p)
        if nxt is None or "M" not in nxt:
            raise ValueError("The document path provided in the update expression is invalid for update")
        cur = nxt["M"]
    if value is None:
        cur.pop(parts[-1], None)
    else:
        cur[parts[-1]] = value


def _set_value(expr, item, names, values):
    expr = expr.strip()
    f = re.match(r"if_not_exists\s*\(\s*([^,]+?)\s*,\s*(.+)\)$", expr)
    if f:
        cur = _get_path(item, _path_parts(f.group(1), names))
        return cur if cur is not None else _set_value(f.group(2), item, names, values)
    f = re.match(r"list_append\s*\(\s*(.+?)\s*,\s*(.+)\)$", expr)
    if f:
        a = _set_value(f.group(1), item, names, values) or {"L": []}
        b = _set_value(f.group(2), item, names, values) or {"L": []}
        return {"L": a.get("L", []) + b.get("L", [])}
    parts = _split_top(expr.replace("+", ",+,").replace(" - ", ",-,")) if ("+" in expr or " - " in expr) else [expr]
    if len(parts) == 3:
        a = _set_value(parts[0], item, names, values)
        b = _set_value(parts[2], item, names, values)
        x = float((a or {"N": "0"})["N"]) + (1 if parts[1] == "+" else -1) * float(b["N"])
        return {"N": str(int(x)) if x == int(x) else str(x)}
    if expr.startswith(":"):
        return copy.deepcopy(values[expr])
    return copy.deepcopy(_get_path(item, _path_parts(expr, names)))


def _apply_update(item, expr, names, values):
    marks = list(re.finditer(r"\b(SET|REMOVE|ADD|DELETE)\b", expr, re.I))
    if not marks:
        raise ValueError(f"cannot read the update {expr!r}")
    for i, m in enumerate(marks):
        body = expr[m.end(): marks[i + 1].start() if i + 1 < len(marks) else len(expr)]
        kind = m.group(1).upper()
        for part in _split_top(body):
            if kind == "SET":
                left, right = part.split("=", 1)
                _set_path(item, _path_parts(left.strip(), names), _set_value(right, item, names, values))
            elif kind == "REMOVE":
                _set_path(item, _path_parts(part.strip(), names), None)
            else:
                p, v = part.split()
                parts = _path_parts(p, names)
                val = values[v]
                cur = _get_path(item, parts)
                if kind == "ADD":
                    if "N" in val:
                        x = float((cur or {"N": "0"})["N"]) + float(val["N"])
                        _set_path(item, parts, {"N": str(int(x)) if x == int(x) else str(x)})
                    else:
                        t = "SS" if "SS" in val else "NS"
                        _set_path(item, parts, {t: sorted(set((cur or {}).get(t, [])) | set(val[t]))})
                elif cur:
                    t = "SS" if "SS" in cur else "NS"
                    left_over = [x for x in cur.get(t, []) if x not in val.get(t, [])]
                    _set_path(item, parts, {t: left_over} if left_over else None)
    return item


class _Dynamo(_Client):
    service = "dynamodb"

    def _rows(self, op, table):
        if table in _MISSING:
            _raise("ResourceNotFoundException", op, "Requested resource not found")
        return _TABLES.setdefault(table, [])

    def _at(self, table, key):
        rows = _TABLES.get(table, [])
        names = _key_names(table, key)
        for i, r in enumerate(rows):
            if all(r.get(k) == key.get(k) for k in names):
                return i, r
        return -1, None

    def _check(self, op, expr, old, names, values):
        try:
            ok = _holds(expr, old, names, values)
        except ValueError as e:
            _WARN.append(f"{op}: condition not read ({e}); taken as true")
            ok = True
        if not ok:
            _raise("ConditionalCheckFailedException", op, "The conditional request failed")

    def _put(self, op, TableName, Item, ConditionExpression=None, ExpressionAttributeNames=None, ExpressionAttributeValues=None):
        rows = self._rows(op, TableName)
        at, old = self._at(TableName, Item)
        self._check(op, ConditionExpression, old, ExpressionAttributeNames, ExpressionAttributeValues)
        if at >= 0:
            rows[at] = copy.deepcopy(Item)
        else:
            rows.append(copy.deepcopy(Item))
        return old

    def _update(self, op, TableName, Key, UpdateExpression, ConditionExpression=None, ExpressionAttributeNames=None, ExpressionAttributeValues=None):
        rows = self._rows(op, TableName)
        at, old = self._at(TableName, Key)
        names, values = ExpressionAttributeNames or {}, ExpressionAttributeValues or {}
        self._check(op, ConditionExpression, old, names, values)
        item = copy.deepcopy(old) if old else copy.deepcopy(Key)
        try:
            _apply_update(item, UpdateExpression, names, values)
        except ValueError as e:
            if "invalid for update" in str(e):
                _raise("ValidationException", op, str(e))
            _WARN.append(f"{op}: update not read ({e}); row left as it was")
            return old, old
        item.update(copy.deepcopy(Key))
        if at >= 0:
            rows[at] = item
        else:
            rows.append(item)
        return old, item

    def _delete(self, op, TableName, Key, ConditionExpression=None, ExpressionAttributeNames=None, ExpressionAttributeValues=None):
        rows = self._rows(op, TableName)
        at, old = self._at(TableName, Key)
        self._check(op, ConditionExpression, old, ExpressionAttributeNames, ExpressionAttributeValues)
        if at >= 0:
            rows.pop(at)
        return old

    def _op_put_item(self, op, rec, TableName, Item, ReturnValues=None, **kw):
        rec["table"] = TableName
        old = self._put(op, TableName, Item, kw.get("ConditionExpression"), kw.get("ExpressionAttributeNames"), kw.get("ExpressionAttributeValues"))
        return {"Attributes": old} if ReturnValues == "ALL_OLD" and old else {}

    def _op_update_item(self, op, rec, TableName, Key, UpdateExpression, ReturnValues=None, **kw):
        rec["table"] = TableName
        old, new = self._update(op, TableName, Key, UpdateExpression, kw.get("ConditionExpression"), kw.get("ExpressionAttributeNames"), kw.get("ExpressionAttributeValues"))
        if ReturnValues in ("ALL_NEW", "UPDATED_NEW"):
            return {"Attributes": new}
        if ReturnValues in ("ALL_OLD", "UPDATED_OLD") and old:
            return {"Attributes": old}
        return {}

    def _op_delete_item(self, op, rec, TableName, Key, ReturnValues=None, **kw):
        rec["table"] = TableName
        old = self._delete(op, TableName, Key, kw.get("ConditionExpression"), kw.get("ExpressionAttributeNames"), kw.get("ExpressionAttributeValues"))
        return {"Attributes": old} if ReturnValues == "ALL_OLD" and old else {}

    def _op_get_item(self, op, rec, TableName, Key, **_):
        rec["table"] = TableName
        self._rows(op, TableName)
        _, old = self._at(TableName, Key)
        return {"Item": copy.deepcopy(old)} if old else {}

    def _filter(self, op, rows, expr, names, values):
        if not expr:
            return rows
        try:
            c = _Cond(expr, names, values)
            tree = c.parse()
            return [r for r in rows if c.ev(tree, r)]
        except ValueError as e:
            _WARN.append(f"{op}: filter not read ({e}); every row kept")
            return rows

    def _op_query(self, op, rec, TableName, KeyConditionExpression, IndexName=None, FilterExpression=None, ExpressionAttributeNames=None,
                  ExpressionAttributeValues=None, Select=None, ScanIndexForward=True, Limit=None, **_):
        rec["table"] = TableName
        rows = self._rows(op, TableName)
        names, values = ExpressionAttributeNames or {}, ExpressionAttributeValues or {}
        try:
            c = _Cond(KeyConditionExpression, names, values)
            tree = c.parse()
            found = [copy.deepcopy(r) for r in rows if c.ev(tree, r)]
        except ValueError as e:
            _raise("ValidationException", op, f"fake: key condition not read: {e}")
        found = self._filter(op, found, FilterExpression, names, values)
        if Select == "COUNT":
            return {"Count": len(found), "ScannedCount": len(found)}
        return {"Items": found, "Count": len(found), "ScannedCount": len(found)}

    def _op_scan(self, op, rec, TableName, FilterExpression=None, ExpressionAttributeNames=None, ExpressionAttributeValues=None, Select=None, **_):
        rec["table"] = TableName
        found = [copy.deepcopy(r) for r in self._rows(op, TableName)]
        found = self._filter(op, found, FilterExpression, ExpressionAttributeNames or {}, ExpressionAttributeValues or {})
        if Select == "COUNT":
            return {"Count": len(found), "ScannedCount": len(found)}
        return {"Items": found, "Count": len(found), "ScannedCount": len(found)}

    def _op_batch_write_item(self, op, rec, RequestItems, **_):
        for table, reqs in RequestItems.items():
            for r in reqs:
                if "PutRequest" in r:
                    self._put(op, table, r["PutRequest"]["Item"])
                elif "DeleteRequest" in r:
                    self._delete(op, table, r["DeleteRequest"]["Key"])
        return {"UnprocessedItems": {}}

    def _op_batch_get_item(self, op, rec, RequestItems, **_):
        out = {}
        for table, req in RequestItems.items():
            out[table] = [copy.deepcopy(r) for k in req.get("Keys", []) for _, r in [self._at(table, k)] if r]
        return {"Responses": out, "UnprocessedKeys": {}}

    def _op_transact_write_items(self, op, rec, TransactItems, **_):
        for t in TransactItems:
            kind, body = next(iter(t.items()))
            key = body.get("Key") or body.get("Item")
            self._rows(op, body["TableName"])
            _, old = self._at(body["TableName"], key)
            try:
                ok = _holds(body.get("ConditionExpression"), old, body.get("ExpressionAttributeNames"), body.get("ExpressionAttributeValues"))
            except ValueError:
                ok = True
            if not ok:
                _raise("TransactionCanceledException", op, "Transaction cancelled")
        for t in TransactItems:
            kind, body = next(iter(t.items()))
            names, values = body.get("ExpressionAttributeNames"), body.get("ExpressionAttributeValues")
            if kind == "Put":
                self._put(op, body["TableName"], body["Item"], None, names, values)
            elif kind == "Update":
                self._update(op, body["TableName"], body["Key"], body["UpdateExpression"], None, names, values)
            elif kind == "Delete":
                self._delete(op, body["TableName"], body["Key"])
        return {}


class _S3(_Client):
    service = "s3"


class _Other(_Client):
    def __init__(self, service, region_name=None):
        super().__init__(region_name)
        self.service = service


_SERVICES = {"sts": _Sts, "cognito-idp": _Cognito, "secretsmanager": _Secrets, "dynamodb": _Dynamo, "s3": _S3}


def client(service_name, *args, region_name=None, **kwargs):
    if service_name in _SERVICES:
        return _SERVICES[service_name](region_name=region_name)
    return _Other(service_name, region_name=region_name)


def resource(*args, **kwargs):
    raise RuntimeError("fake boto3: resource() is not supported")


from .session import Session  # noqa: E402  (after client is defined)
