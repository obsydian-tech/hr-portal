#!/usr/bin/env python3
"""
Read only. Time the three reads the Candidates page (/hire/candidates) waits for, as the HR test login (E2E_HR_EMAIL / E2E_HR_PASSWORD),
against the real pepla-dev TalentFlow API: GET /v1/roles/options, GET /v1/roles and GET /v1/candidates?limit=100.

Prints ONLY the HTTP status, the seconds taken and the number of rows for each call. No bodies, names, emails or tokens: the repo is public.
Run by app-e2e-dev.yml before and after the main acceptance run to find out whether REC-UI-02 AC-R15 fails because a read fails or is slow.
Writes nothing, calls no AI service, refuses to run outside pepla-dev, and always exits 0 (a problem is printed, never failed on).
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request

import boto3

DEV_ACCOUNT = "424556617428"
REGION = "af-south-1"
NALEKO_POOL = "naleko-dev-user-pool"
WEB_CLIENT = "pepla-web-dev"
API_NAME = "talent-flow-api"
CALLS = ["/v1/roles/options", "/v1/roles", "/v1/candidates?limit=100"]


def rows(body: bytes) -> str:
    """How many rows the answer holds: the length of the first list in it, or the number of keys. Never the content."""
    try:
        data = json.loads(body)
    except ValueError:
        return "not JSON"
    if isinstance(data, list):
        return str(len(data))
    if isinstance(data, dict):
        lists = [len(v) for v in data.values() if isinstance(v, list)]
        return str(lists[0]) if lists else f"0 lists, {len(data)} keys"
    return "n/a"


def main() -> None:
    stamp = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    if boto3.client("sts", region_name=REGION).get_caller_identity()["Account"] != DEV_ACCOUNT:
        print("time-hire-reads: only runs in pepla-dev")
        return
    email, password = os.environ.get("E2E_HR_EMAIL"), os.environ.get("E2E_HR_PASSWORD")
    if not email or not password:
        print("time-hire-reads: the HR login is not in the environment")
        return
    cognito = boto3.client("cognito-idp", region_name=REGION)
    pools = [p["Id"] for page in cognito.get_paginator("list_user_pools").paginate(MaxResults=60)
             for p in page["UserPools"] if p["Name"] == NALEKO_POOL]
    clients = [c["ClientId"] for page in cognito.get_paginator("list_user_pool_clients").paginate(UserPoolId=pools[0], MaxResults=60)
               for c in page["UserPoolClients"] if c["ClientName"] == WEB_CLIENT] if len(pools) == 1 else []
    apis = [a["ApiEndpoint"] for a in boto3.client("apigatewayv2", region_name=REGION).get_apis()["Items"] if a["Name"] == API_NAME]
    if len(pools) != 1 or len(clients) != 1 or len(apis) != 1:
        print(f"time-hire-reads: pools={len(pools)} clients={len(clients)} apis={len(apis)}, expected one of each")
        return
    t0 = time.monotonic()
    token = cognito.initiate_auth(ClientId=clients[0], AuthFlow="USER_PASSWORD_AUTH",
                                  AuthParameters={"USERNAME": email, "PASSWORD": password})["AuthenticationResult"]["IdToken"]
    print(f"::add-mask::{token}")
    print(f"time-hire-reads: at {stamp}; sign-in took {time.monotonic() - t0:.2f}s")
    for path in CALLS:
        request = urllib.request.Request(f"{apis[0]}{path}", headers={"Authorization": f"Bearer {token}"})
        start = time.monotonic()
        try:
            with urllib.request.urlopen(request, timeout=30) as resp:
                status, body = resp.status, resp.read()
        except urllib.error.HTTPError as e:
            status, body = e.code, b""
        except Exception as e:  # timeout, connection reset: say the kind only
            print(f" GET {path.split('?')[0]}: no answer ({type(e).__name__}) after {time.monotonic() - start:.2f}s")
            continue
        taken = time.monotonic() - start
        print(f" GET {path.split('?')[0]}: status {status}, {taken:.2f}s, rows {rows(body) if status == 200 else 'n/a'}")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:  # never fail the run; the kind of error only, no message (it could carry a name)
        print(f"time-hire-reads: stopped on {type(e).__name__}")
    sys.exit(0)
