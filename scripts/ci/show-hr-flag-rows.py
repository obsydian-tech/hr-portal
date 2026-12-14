#!/usr/bin/env python3
"""
Read only. REC-09 AC-10 goes red now and then: the Recruiter's list (newest 100 rows of the HR test login) has no Over time row for the
seeded overdue candidate. Runs after the company walk step only when that step failed. Prints, for the HR test login: how many flag rows it
has, how many of those are newer than the overdue candidate's row, the oldest and newest time of the first 100, whether the overdue row
exists at all, its place in the list (1 is newest), how many Member rows the login has, and how many of the first 100 rows carry another
company id than the overdue row. Prints counts, times and the made-up seeded candidate id only: no names, emails, tokens or passwords.
Writes nothing. Refuses to run outside pepla-dev.
"""
import json
import os
import pathlib
import sys

import boto3

DEV_ACCOUNT = "424556617428"
REGION = "af-south-1"
NALEKO_POOL = "naleko-dev-user-pool"
NOTIFICATIONS = "talent-flow-notifications"
TENANTS = "naleko-people-dev-tenants"


def main() -> None:
    if boto3.client("sts", region_name=REGION).get_caller_identity()["Account"] != DEV_ACCOUNT:
        sys.exit("::error::show-hr-flag-rows only runs in pepla-dev")
    ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "rec-09" / "dev-ids.json").read_text())
    overdue = ids["overdue"]
    cognito = boto3.client("cognito-idp", region_name=REGION)
    ddb = boto3.client("dynamodb", region_name=REGION)
    pool = next(p["Id"] for page in cognito.get_paginator("list_user_pools").paginate(MaxResults=60) for p in page["UserPools"] if p["Name"] == NALEKO_POOL)
    attrs = cognito.admin_get_user(UserPoolId=pool, Username=os.environ["E2E_HR_EMAIL"])["UserAttributes"]
    sub = next(a["Value"] for a in attrs if a["Name"] == "sub")
    rows = []
    for page in ddb.get_paginator("query").paginate(TableName=NOTIFICATIONS, KeyConditionExpression="PK = :pk",
                                                    ExpressionAttributeValues={":pk": {"S": f"USER#{sub}"}}, ScanIndexForward=False,
                                                    ProjectionExpression="SK, candidateId, ruleId, tenant_id, createdAt"):
        rows += page.get("Items", [])
    g = lambda r, k: r.get(k, {}).get("S", "")
    mine = [i for i, r in enumerate(rows) if g(r, "candidateId") == overdue and g(r, "ruleId") == "RULE-SLA-001"]
    members = ddb.query(TableName=TENANTS, KeyConditionExpression="pk = :pk AND begins_with(sk, :t)",
                        ExpressionAttributeValues={":pk": {"S": f"USER#{sub}"}, ":t": {"S": "TENANT#"}}, Select="COUNT")["Count"]
    first = rows[:100]
    tenant_of_overdue = g(rows[mine[0]], "tenant_id") if mine else ""
    print(f"HR login rows under its key: {len(rows)}; Member rows: {members}")
    print(f"first 100 (what the list returns): oldest {g(first[-1], 'createdAt') if first else '-'}, newest {g(first[0], 'createdAt') if first else '-'}")
    print(f"overdue row present: {bool(mine)}; place (1 = newest): {mine[0] + 1 if mine else '-'}; its time: {g(rows[mine[0]], 'createdAt') if mine else '-'}")
    print(f"rows in the first 100 with another company id than the overdue row: {sum(1 for r in first if tenant_of_overdue and g(r, 'tenant_id') != tenant_of_overdue)}")
    print(f"rows without a company id in the first 100: {sum(1 for r in first if not g(r, 'tenant_id'))}")


if __name__ == "__main__":
    main()
