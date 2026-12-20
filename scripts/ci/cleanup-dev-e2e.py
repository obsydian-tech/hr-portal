#!/usr/bin/env python3
"""
Remove the records an E2E run created in pepla-dev.

Journeys mark everything they create with an email that starts with
"e2e.run-". This deletes those employees (and their documents), TalentFlow
candidates (every row of theirs in talent-flow-state) and any matching
Cognito users. Seeded demo people and test logins stay.
Refuses to run outside pepla-dev. Prints counts only.
"""
import sys

import boto3
from botocore.exceptions import ClientError

DEV_ACCOUNT = "424556617428"
REGION = "af-south-1"
MARKER = "e2e.run-"
TF_STATE = "talent-flow-state"
EMPLOYEE_LOGIN_ID = "E2E-EMP-0001"  # the employee test login (scripts/ci/seed-dev.py)
PENDING_ACTIONS = "naleko-pending-actions"
CORE_PEOPLE = "naleko-people-dev-core-people"  # NH-375 AC-A15: people the dev tests added, and every upload record
# ONB-22 AC-7: the two waiting documents scripts/ci/seed-dev.py writes (pepla-web/e2e/acceptance/support/onb-22/dev-ids.json).
ONB22_DOCUMENTS = ("doc-onb22-0001", "doc-onb22-b-0001")


def main() -> None:
    if boto3.client("sts", region_name=REGION).get_caller_identity()["Account"] != DEV_ACCOUNT:
        sys.exit("::error::cleanup-dev-e2e only runs in pepla-dev")

    ddb = boto3.client("dynamodb", region_name=REGION)
    if "--agent-actions" in sys.argv:
        print(f"cleanup-dev-e2e: agent proposals on the ONB-22 test documents {remove_agent_proposals(ddb)}")
        return
    cognito = boto3.client("cognito-idp", region_name=REGION)

    employees = docs = users = 0
    for page in ddb.get_paginator("scan").paginate(
            TableName="employees",
            FilterExpression="begins_with(email, :m)",
            ExpressionAttributeValues={":m": {"S": MARKER}},
            ProjectionExpression="employee_id"):
        for item in page["Items"]:
            for dpage in ddb.get_paginator("query").paginate(
                    TableName="documents",
                    KeyConditionExpression="employee_id = :e",
                    ExpressionAttributeValues={":e": item["employee_id"]},
                    ProjectionExpression="employee_id, document_id"):
                for d in dpage["Items"]:
                    ddb.delete_item(TableName="documents", Key=d)
                    docs += 1
            for ipage in ddb.get_paginator("query").paginate(
                    TableName="employee_invites", IndexName="employee-index",
                    KeyConditionExpression="employee_id = :e",
                    ExpressionAttributeValues={":e": item["employee_id"]},
                    ProjectionExpression="token_hash"):
                for i in ipage["Items"]:
                    ddb.delete_item(TableName="employee_invites", Key=i)
            remove_consents(ddb, item["employee_id"]["S"])
            ddb.delete_item(TableName="employees", Key={"employee_id": item["employee_id"]})
            employees += 1

    for pool_page in cognito.get_paginator("list_user_pools").paginate(MaxResults=60):
        for pool in pool_page["UserPools"]:
            for upage in cognito.get_paginator("list_users").paginate(
                    UserPoolId=pool["Id"], Filter=f'email ^= "{MARKER}"'):
                for u in upage["Users"]:
                    cognito.admin_delete_user(UserPoolId=pool["Id"], Username=u["Username"])
                    users += 1

    candidates = remove_candidates(ddb)
    people, uploads = remove_core_people(ddb)
    login_docs = remove_login_documents(ddb)
    login_consents = remove_consents(ddb, EMPLOYEE_LOGIN_ID)
    print(f"cleanup-dev-e2e: employees {employees}; documents {docs}; "
          f"test login documents {login_docs}; test login consents {login_consents}; candidates {candidates}; logins {users}; "
          f"people {people}; upload records {uploads}")


def remove_core_people(ddb) -> tuple:
    """NH-375 AC-A15: every item of a person whose PROFILE email carries the run marker (people the dev tests added or mirrored),
    and every upload record (UPLOAD and UPLOAD_CURRENT). Dev holds no real data. Deletes by key; counts only."""
    people = uploads = 0
    try:
        marked, records = [], []
        for page in ddb.get_paginator("scan").paginate(
                TableName=CORE_PEOPLE,
                FilterExpression="(#k = :profile AND begins_with(work_email, :m)) OR #k IN (:u, :c)",
                ExpressionAttributeNames={"#k": "kind"},
                ExpressionAttributeValues={":profile": {"S": "PROFILE"}, ":m": {"S": MARKER}, ":u": {"S": "UPLOAD"}, ":c": {"S": "UPLOAD_CURRENT"}},
                ProjectionExpression="pk, sk, #k"):
            for item in page["Items"]:
                (marked if item["kind"]["S"] == "PROFILE" else records).append(item)
        for item in marked:
            for page in ddb.get_paginator("query").paginate(
                    TableName=CORE_PEOPLE, KeyConditionExpression="pk = :pk",
                    ExpressionAttributeValues={":pk": item["pk"]}, ProjectionExpression="pk, sk"):
                for key in page["Items"]:
                    ddb.delete_item(TableName=CORE_PEOPLE, Key=key)
            people += 1
        for item in records:
            ddb.delete_item(TableName=CORE_PEOPLE, Key={"pk": item["pk"], "sk": item["sk"]})
            uploads += 1
    except ddb.exceptions.ResourceNotFoundException:
        return 0, 0  # the table arrives with the apply after the merge
    return people, uploads


def remove_agent_proposals(ddb) -> int:
    """ONB-22 AC-7: the test proposes Accept document for a seeded document. A proposal an earlier run left open
    (a failed run never reaches its own approve) answers the next run's proposal with 409, so remove the open ones for
    the two seeded documents only. Names no one's real document."""
    removed = 0
    try:
        for page in ddb.get_paginator("scan").paginate(
                TableName=PENDING_ACTIONS,
                FilterExpression="document_id IN (:a, :b)",
                ExpressionAttributeValues={":a": {"S": ONB22_DOCUMENTS[0]}, ":b": {"S": ONB22_DOCUMENTS[1]}},
                ProjectionExpression="actionId"):
            for row in page["Items"]:
                ddb.delete_item(TableName=PENDING_ACTIONS, Key={"actionId": row["actionId"]})
                removed += 1
    except ddb.exceptions.ResourceNotFoundException:
        return 0
    except ClientError as err:
        print(f"::warning::cleanup-dev-e2e: could not clear the ONB-22 proposals ({err.response['Error']['Code']})")
    return removed


def remove_consents(ddb, employee_id: str) -> int:
    """ONB-05: the privacy notice acceptances (employee_consents) of an employee this run created, or of the test login."""
    removed = 0
    try:
        for page in ddb.get_paginator("query").paginate(
                TableName="employee_consents",
                KeyConditionExpression="employee_id = :e",
                ExpressionAttributeValues={":e": {"S": employee_id}},
                ProjectionExpression="employee_id, notice_version"):
            for row in page["Items"]:
                ddb.delete_item(TableName="employee_consents", Key=row)
                removed += 1
    except ddb.exceptions.ResourceNotFoundException:
        return 0  # the table arrives with the apply after the merge; nothing to remove before then
    return removed


def remove_login_documents(ddb) -> int:
    """ONB-07: the employee test login uploads a document; remove it (and its check) at the end of the run."""
    removed = 0
    for page in ddb.get_paginator("query").paginate(
            TableName="documents",
            KeyConditionExpression="employee_id = :e",
            ExpressionAttributeValues={":e": {"S": EMPLOYEE_LOGIN_ID}},
            ProjectionExpression="employee_id, document_id, verification_id"):
        for d in page["Items"]:
            vid = d.get("verification_id", {}).get("S")
            if vid:
                ddb.delete_item(TableName="document-verification", Key={"verificationId": {"S": vid}})
            ddb.delete_item(TableName="documents", Key={"employee_id": d["employee_id"], "document_id": d["document_id"]})
            removed += 1
    return removed


def remove_candidates(ddb) -> int:
    """Delete TalentFlow candidates whose email carries the run marker."""
    ids = []
    try:
        for page in ddb.get_paginator("scan").paginate(
                TableName=TF_STATE,
                FilterExpression="SK = :saga AND begins_with(email, :m)",
                ExpressionAttributeValues={":saga": {"S": "SAGA"}, ":m": {"S": MARKER}},
                ProjectionExpression="candidateId"):
            ids += [i["candidateId"]["S"] for i in page["Items"]]
        for cid in ids:
            # The candidate's own rows (SAGA, STAGE#..., events) ...
            for page in ddb.get_paginator("query").paginate(
                    TableName=TF_STATE, KeyConditionExpression="PK = :pk",
                    ExpressionAttributeValues={":pk": {"S": f"CANDIDATE#{cid}"}},
                    ProjectionExpression="PK, SK"):
                for key in page["Items"]:
                    ddb.delete_item(TableName=TF_STATE, Key=key)
            # ... and rows kept under other keys that name it (snapshots).
            for page in ddb.get_paginator("scan").paginate(
                    TableName=TF_STATE, FilterExpression="candidateId = :c",
                    ExpressionAttributeValues={":c": {"S": cid}},
                    ProjectionExpression="PK, SK"):
                for key in page["Items"]:
                    ddb.delete_item(TableName=TF_STATE, Key=key)
    except ddb.exceptions.ResourceNotFoundException:
        return 0
    return len(ids)


if __name__ == "__main__":
    main()
