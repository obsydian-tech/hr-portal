#!/usr/bin/env python3
# REC-08: candidates with the surname Seed-Removal are written by seed-dev.py seed_rec08, which rewrites them on every run.
"""
Put the hiring board's seeded roles and candidates back to their clean start in pepla-dev. Same write seed-dev.py
seed_rec04 does at the start of a run: Tendai Ncube back in Interview, the Not hired rows as seeded, a role a run closed open again.

It also deletes the candidates other dev tests add to the three seeded roles and leave open (REC-12 AC-9, REC-UI-02 AC-17), with every
row they hold, so the open count the company walk pins for REC-04 AC-10 starts clean. Only this company's candidates on the seeded
roles, and never one of the seeded ids.
Also deletes candidates with no seed tag that the manager test login is hiring manager for (a candidate added on a role a test opened): REC-01 AC-9 expects exactly one.

Run by app-e2e-dev.yml before the company walk (REC-04 AC-10), then before REC-UI-01 AC-13 at desktop and again before it at phone. The test records Tendai as Not hired,
and the seed only runs once per run, so without this the phone run finds no Tendai in Interview. Refuses to run outside pepla-dev.
Counts only in the output.
"""
import importlib.util
import json
import pathlib
import sys

import boto3

spec = importlib.util.spec_from_file_location("seed_dev", pathlib.Path(__file__).with_name("seed-dev.py"))
seed = importlib.util.module_from_spec(spec)
spec.loader.exec_module(seed)


def clear_extra_candidates(ddb, tenant_id: str, manager_sub: str) -> int:
    """Delete every candidate on a seeded REC-04 role, and every untagged one the manager login is hiring manager for,
    whose id is not a seeded one, with all the rows under it."""
    seeded_ids = {cid for cid, *_ in seed.REC04_CANDIDATES}
    role_ids = [rid for rid, *_ in seed.REC04_ROLES]
    names = {f":r{i}": {"S": rid} for i, rid in enumerate(role_ids)}
    kwargs = {"TableName": seed.STATE_TABLE, "IndexName": "GSI1",
              "KeyConditionExpression": "GSI1PK = :pk AND begins_with(GSI1SK, :p)",
              "FilterExpression": f"tenant_id = :t AND (role_id IN ({', '.join(names)}) OR (hiringManagerId = :m AND attribute_not_exists(seed)))",
              "ExpressionAttributeValues": {":pk": {"S": f"TENANT#{tenant_id}"}, ":p": {"S": "SAGA#"}, ":t": {"S": tenant_id}, ":m": {"S": manager_sub}, **names},
              "ProjectionExpression": "PK, candidateId"}
    removed = 0
    while True:
        page = ddb.query(**kwargs)
        for item in page.get("Items", []):
            if item.get("candidateId", {}).get("S") in seeded_ids:
                continue
            rows = ddb.query(TableName=seed.STATE_TABLE, KeyConditionExpression="PK = :pk",
                             ExpressionAttributeValues={":pk": item["PK"]}, ProjectionExpression="PK, SK")
            for row in rows.get("Items", []):
                ddb.delete_item(TableName=seed.STATE_TABLE, Key={"PK": row["PK"], "SK": row["SK"]})
            removed += 1
        if "LastEvaluatedKey" not in page:
            return removed
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def clear_int01f_interviews(ddb) -> int:
    """INT-01.F AC-9: the dev check books its own interview on INT-01's dev candidate, reschedules it and cancels it. Delete what it leaves
    there: every interview row except the two seeded ones, and the per-type booking guard rows (seed_int01 writes none). Only that candidate's
    partition, nothing else."""
    ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "int-01" / "dev-ids.json").read_text())
    keep = {f"INTERVIEW#{ids['pastInterview']}", f"INTERVIEW#{ids['futureInterview']}"}
    pk = {"S": f"CANDIDATE#{ids['candidate']}"}
    removed = 0
    kwargs = {"TableName": seed.STATE_TABLE, "KeyConditionExpression": "PK = :pk", "ExpressionAttributeValues": {":pk": pk}, "ProjectionExpression": "PK, SK"}
    while True:
        page = ddb.query(**kwargs)
        for row in page.get("Items", []):
            sk = row["SK"]["S"]
            if (sk.startswith("INTERVIEW#") and sk not in keep) or sk.startswith("IVTYPE#"):
                ddb.delete_item(TableName=seed.STATE_TABLE, Key={"PK": row["PK"], "SK": row["SK"]})
                removed += 1
        if "LastEvaluatedKey" not in page:
            return removed
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def clear_rec13_dev_roles(ddb, tenant_id: str) -> int:
    """REC-13 AC-8: the dev check opens a role titled "REC-13 dev check <run>" each run and closes it when it can. Delete those roles
    of this company and every candidate (with all its rows) whose role_id is one of them, so test roles do not pile up."""
    removed = 0
    kwargs = {"TableName": "talent-flow-roles", "KeyConditionExpression": "pk = :pk AND begins_with(sk, :r)",
              "FilterExpression": "tenant_id = :t AND begins_with(job_title, :title)",
              "ExpressionAttributeValues": {":pk": {"S": f"TENANT#{tenant_id}"}, ":r": {"S": "ROLE#"}, ":t": {"S": tenant_id}, ":title": {"S": "REC-13 dev check"}},
              "ProjectionExpression": "pk, sk, role_id"}
    while True:
        page = ddb.query(**kwargs)
        for role in page.get("Items", []):
            rid = role.get("role_id", {}).get("S")
            if rid:
                cands = ddb.query(TableName=seed.STATE_TABLE, IndexName="role-id-index", KeyConditionExpression="role_id = :r",
                                  FilterExpression="tenant_id = :t", ExpressionAttributeValues={":r": {"S": rid}, ":t": {"S": tenant_id}},
                                  ProjectionExpression="PK")
                for c in cands.get("Items", []):
                    rows = ddb.query(TableName=seed.STATE_TABLE, KeyConditionExpression="PK = :pk",
                                     ExpressionAttributeValues={":pk": c["PK"]}, ProjectionExpression="PK, SK")
                    for row in rows.get("Items", []):
                        ddb.delete_item(TableName=seed.STATE_TABLE, Key={"PK": row["PK"], "SK": row["SK"]})
            ddb.delete_item(TableName="talent-flow-roles", Key={"pk": role["pk"], "sk": role["sk"]})
            removed += 1
        if "LastEvaluatedKey" not in page:
            return removed
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def delete_dev_roles_titled(ddb, tenant_id: str, title_prefix: str, limit: int) -> int:
    """Delete this company's roles whose title starts with title_prefix, and every candidate (with all its rows) whose role_id is one of them.
    Test data only, found by name prefix, in the dev account. Stops after limit roles so one call cannot run long; the next call carries on."""
    removed = 0
    kwargs = {"TableName": "talent-flow-roles", "KeyConditionExpression": "pk = :pk AND begins_with(sk, :r)",
              "FilterExpression": "tenant_id = :t AND begins_with(job_title, :title)",
              "ExpressionAttributeValues": {":pk": {"S": f"TENANT#{tenant_id}"}, ":r": {"S": "ROLE#"}, ":t": {"S": tenant_id}, ":title": {"S": title_prefix}},
              "ProjectionExpression": "pk, sk, role_id"}
    while True:
        page = ddb.query(**kwargs)
        for role in page.get("Items", []):
            if removed >= limit:
                return removed
            rid = role.get("role_id", {}).get("S")
            if rid:
                cands = ddb.query(TableName=seed.STATE_TABLE, IndexName="role-id-index", KeyConditionExpression="role_id = :r",
                                  FilterExpression="tenant_id = :t", ExpressionAttributeValues={":r": {"S": rid}, ":t": {"S": tenant_id}},
                                  ProjectionExpression="PK")
                for c in cands.get("Items", []):
                    rows = ddb.query(TableName=seed.STATE_TABLE, KeyConditionExpression="PK = :pk",
                                     ExpressionAttributeValues={":pk": c["PK"]}, ProjectionExpression="PK, SK")
                    for row in rows.get("Items", []):
                        ddb.delete_item(TableName=seed.STATE_TABLE, Key={"PK": row["PK"], "SK": row["SK"]})
            ddb.delete_item(TableName="talent-flow-roles", Key={"pk": role["pk"], "sk": role["sk"]})
            removed += 1
        if "LastEvaluatedKey" not in page:
            return removed
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]


REC02_ROLES_PER_CALL = 150


def clear_rec02_dev_roles(ddb, tenant_id: str) -> int:
    """REC-02 AC-12: the dev check opens two roles titled "REC-02 dev check MID-<ts>" and "REC-02 dev check JUNIOR-<ts>" each run and only closes
    them. Delete them (and their candidates) so they do not pile up and slow the roles list the Candidates page waits for. Only those two exact
    title forms, at most REC02_ROLES_PER_CALL roles per call; this script runs four times a run, so a backlog clears over one run."""
    removed = delete_dev_roles_titled(ddb, tenant_id, "REC-02 dev check MID-", REC02_ROLES_PER_CALL)
    removed += delete_dev_roles_titled(ddb, tenant_id, "REC-02 dev check JUNIOR-", REC02_ROLES_PER_CALL - removed) if removed < REC02_ROLES_PER_CALL else 0
    return removed


def clear_rec14_dev_roles(ddb, tenant_id: str, limit: int) -> int:
    """REC-14 AC-12 (rec-14.3.spec.ts): the dev check opens a role titled "REC-14 dev check <Date.now()>" at desktop and again at phone, each run,
    and only closes it. Nothing deleted these, so they piled up (about 10 a day) and slowed GET /v1/roles. Delete them (and their candidates).
    The prefix ends in "1" (every Date.now() stamp does until 2033) so the test department "REC-14 dev check department" is never matched,
    though that is a department and not a role. At most `limit` roles per call; a backlog clears over the four calls a run makes."""
    return delete_dev_roles_titled(ddb, tenant_id, "REC-14 dev check 1", limit) if limit > 0 else 0


def main() -> None:
    account = boto3.client("sts", region_name=seed.REGION).get_caller_identity()["Account"]
    if account != seed.DEV_ACCOUNT:
        sys.exit("::error::reset-dev-rec04 only runs in pepla-dev")
    cognito = boto3.client("cognito-idp", region_name=seed.REGION)
    ddb = boto3.client("dynamodb", region_name=seed.REGION)
    manager_sub = seed.user_sub(cognito, seed.pool_id(cognito, seed.NALEKO_POOL), "manager")
    tenant_id = seed.founding_tenant_id()
    removed = clear_extra_candidates(ddb, tenant_id, manager_sub)
    written = seed.seed_rec04(ddb, tenant_id, manager_sub)
    int01f = clear_int01f_interviews(ddb)
    rec13 = clear_rec13_dev_roles(ddb, tenant_id)
    rec02 = clear_rec02_dev_roles(ddb, tenant_id)
    rec14 = clear_rec14_dev_roles(ddb, tenant_id, REC02_ROLES_PER_CALL)
    print(f"reset-dev-rec04: extra candidates removed {removed}; rows written {written}; INT-01.F rows removed {int01f}; REC-13 dev roles removed {rec13}; REC-02 dev roles removed {rec02} (at most {REC02_ROLES_PER_CALL} per call); REC-14 dev roles removed {rec14} (at most {REC02_ROLES_PER_CALL} per call)")


if __name__ == "__main__":
    main()
