#!/usr/bin/env python3
"""
Read only. Print what GET /v1/feedback-due reads for the panel test login (E2E_EMP, the Naleko "employee" login) in pepla-dev, for each
REC-UI-03 tasks interview in support/rec-ui-03-tasks/dev-ids.json: its OPEN/DONE row, the interview row (status, start time, whether the login is on
the panel, votes), the candidate row (exists, company matches, which setting-version attributes it carries), and how many VOTE#/VOTED# rows
the login has there. Also counts the founding company's candidate rows. Ids, states, dates, counts and yes/no only: no names, emails, tokens
or subs. Run by app-e2e-dev.yml before and after the main acceptance run to find out why AC-13 saw no row. Refuses to run outside pepla-dev.
Writes nothing.
"""
import importlib.util
import json
import pathlib
import sys
import time

import boto3

spec = importlib.util.spec_from_file_location("seed_dev", pathlib.Path(__file__).with_name("seed-dev.py"))
seed = importlib.util.module_from_spec(spec)
spec.loader.exec_module(seed)

IDS = pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "rec-ui-03-tasks" / "dev-ids.json"


def s(item, key):
    v = (item or {}).get(key)
    return None if not v else next(iter(v.values()))


def pages(ddb, **params):
    while True:
        page = ddb.query(**params)
        yield from page.get("Items", [])
        if "LastEvaluatedKey" not in page:
            return
        params["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def main() -> None:
    account = boto3.client("sts", region_name=seed.REGION).get_caller_identity()["Account"]
    if account != seed.DEV_ACCOUNT:
        sys.exit("::error::show-feedback-due only runs in pepla-dev")
    cognito = boto3.client("cognito-idp", region_name=seed.REGION)
    ddb = boto3.client("dynamodb", region_name=seed.REGION)
    me = seed.user_sub(cognito, seed.pool_id(cognito, seed.NALEKO_POOL), "employee")
    tid = seed.founding_tenant_id()
    now = time.time()
    print(f"show-feedback-due: at {time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(now))}; login found: {bool(me)}")

    rows = list(pages(ddb, TableName=seed.STATE_TABLE, ConsistentRead=True, KeyConditionExpression="PK = :pk",
                      ExpressionAttributeValues={":pk": {"S": f"FEEDBACK_DUE#{tid}#{me}"}}))
    by_state = {}
    for r in rows:
        by_state[s(r, "state")] = by_state.get(s(r, "state"), 0) + 1
    print(f" the login's feedback-due rows (company A): {len(rows)} in total, by state: {by_state}")
    for r in rows:
        print(f"   SK={s(r, 'SK')} state={s(r, 'state')} updated_at={s(r, 'updated_at')} done_reason={s(r, 'done_reason')} tenant_matches={s(r, 'tenant_id') == tid}")

    ids = json.loads(IDS.read_text())
    for name, one in ids.items():
        cid, iv = one["candidate"], one["interview"]
        pk = {"S": f"CANDIDATE#{cid}"}
        print(f" [{name}] candidate {cid}, interview {iv}")
        due = ddb.get_item(TableName=seed.STATE_TABLE, ConsistentRead=True,
                           Key={"PK": {"S": f"FEEDBACK_DUE#{tid}#{me}"}, "SK": {"S": f"CANDIDATE#{cid}#INTERVIEW#{iv}"}}).get("Item")
        print(f"   due row: " + ("none" if not due else f"state={s(due, 'state')} updated_at={s(due, 'updated_at')} done_reason={s(due, 'done_reason')}"))
        ivr = ddb.get_item(TableName=seed.STATE_TABLE, ConsistentRead=True, Key={"PK": pk, "SK": {"S": f"INTERVIEW#{iv}"}}).get("Item")
        if not ivr:
            print("   interview row: none")
        else:
            panel = [x.get("S") for x in ivr.get("panelMemberIds", {}).get("L", [])]
            at = s(ivr, "scheduledAt")
            print(f"   interview row: status={s(ivr, 'status')} scheduledAt={at} panel_size={len(panel)} login_on_panel={me in panel} "
                  f"tenant_matches={s(ivr, 'tenant_id') == tid} votesSubmitted={s(ivr, 'votesSubmitted')} votesRequired={s(ivr, 'votesRequired')}")
        saga = ddb.get_item(TableName=seed.STATE_TABLE, ConsistentRead=True, Key={"PK": pk, "SK": {"S": "SAGA"}}).get("Item")
        if not saga:
            print("   candidate row: none")
        else:
            keys = sorted(k for k in saga if "setting" in k.lower())
            print(f"   candidate row: tenant_matches={s(saga, 'tenant_id') == tid} stage={s(saga, 'currentStage')} status={s(saga, 'status')} "
                  f"setting attributes={keys} " + " ".join(f"{k}={s(saga, k)}" for k in keys if isinstance(next(iter(saga[k].values())), (str, int))))
        votes = [r for r in pages(ddb, TableName=seed.STATE_TABLE, ConsistentRead=True, KeyConditionExpression="PK = :pk AND begins_with(SK, :p)",
                                   ExpressionAttributeValues={":pk": pk, ":p": {"S": "VOTE#"}})]
        voted = [r for r in pages(ddb, TableName=seed.STATE_TABLE, ConsistentRead=True, KeyConditionExpression="PK = :pk AND begins_with(SK, :p)",
                                   ExpressionAttributeValues={":pk": pk, ":p": {"S": "VOTED#"}})]
        print(f"   VOTE# rows: {len(votes)} (login's: {sum(1 for r in votes if s(r, 'SK').startswith(f'VOTE#{me}#'))}); VOTED# rows: {len(voted)} (login's: {sum(1 for r in voted if s(r, 'SK').endswith('#' + me))})")

    sagas = list(pages(ddb, TableName=seed.STATE_TABLE, IndexName="GSI1", KeyConditionExpression="GSI1PK = :pk AND begins_with(GSI1SK, :p)",
                       ExpressionAttributeValues={":pk": {"S": f"TENANT#{tid}"}, ":p": {"S": "SAGA#"}}, ProjectionExpression="candidateId, currentStage, #st, seed",
                       ExpressionAttributeNames={"#st": "status"}))
    stages = {}
    for r in sagas:
        k = f"{s(r, 'currentStage')}/{s(r, 'status')}"
        stages[k] = stages.get(k, 0) + 1
    print(f" company A candidate rows read through GSI1: {len(sagas)}; by stage/status: {dict(sorted(stages.items()))}")


if __name__ == "__main__":
    main()
