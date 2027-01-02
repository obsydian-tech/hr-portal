#!/usr/bin/env python3
"""
Seed pepla-dev with a made-up demo company and one test login per role.

Runs in CI (deploy-lambdas.yml, job "E2E on pepla-dev") with the dev OIDC
role, and refuses to run in any account other than pepla-dev.

What it makes, every run, idempotently:
  * Demo company "Kestrel Outdoor (demo)": fake people in the employees
    table, all tagged seed=pepla-demo. Names, phones and dates are invented;
    no ID numbers, so nothing is KMS-encrypted.
  * One Cognito user per role (Naleko pool: HR, employee; TalentFlow pool:
    one per group). Passwords are random, kept in Secrets Manager under
    pepla-dev/e2e/<role> as {"username", "password"}. Logins use the Postmark
    blackhole domain, so no real mailbox can ever receive anything.
  * Resets the employee persona to a clean start: stage INVITED, step INVITED, no documents.
  * Four documents for Naledi Dlamini (ONB-13), written straight to DynamoDB with
    fixed ids: no Textract, no ID number. Three wait for an HR decision, the
    matric certificate is already accepted. Each one also gets a one-page sample
    PDF (fake text only) in the dev upload bucket, so "Open the file" works
    (seed-dev-files.py puts the files there; this script only writes the keys).
    The files sit under seed-samples/, not uploads/, because anything under
    uploads/ starts the OCR Lambda.

  * TEN-02: a second company (B) with its own HR test login (group hr_staff, a Member row
    for B). Only that login belongs to B; every other test login stays in the first company.
  * TEN-01: the first company's row (TENANT#<id> / PROFILE) in the tenants table,
    written once and never changed after. The id comes from infra/env/dev.tfvars.
  * REC-01: two more Naleko-pool logins of the first company, a manager (group manager, no tick) and an HR login
    without the Recruitment tick (group hr_staff only); two candidates in talent-flow-state, the manager as hiring
    manager of one and not of the other; and an interview of the first with the employee login on its panel.
Output is role names and counts only: the repo and its Actions logs are public.
"""
import hashlib
import json
import os
import pathlib
import re
import secrets
import string
import sys
import time
import uuid

import boto3
from botocore.exceptions import ClientError

DEV_ACCOUNT = "424556617428"
NS = uuid.UUID("6f1c2b1e-5d0a-4c55-9a59-2f1f0e1d7c11")
UPLOAD_BUCKET = f"pepla-dev-document-uploads-{DEV_ACCOUNT}"
REGION = "af-south-1"
SECRET_PREFIX = "pepla-dev/e2e/"
MAIL_DOMAIN = "blackhole.postmarkapp.com"
SEED_TAG = "pepla-demo"
NALEKO_POOL = "naleko-dev-user-pool"
TF_POOL = "talent-flow-user-pool"

HR_STAFF_ID = "E2EHR01"
EMPLOYEE_ID = "E2E-EMP-0001"  # custom:employee_id holds at most 20 characters

# AI cost guardrail: every test login is in this group, and the AI Lambdas
# never call Bedrock or Textract for its members (lambda/shared/ai-guard.mjs).
ROBOT_GROUP = "e2e-robots"
# TEN-05: groups the Terraform apply adds after the merge. Until pepla-dev has them, the seed leaves them out
# (one warning) so the other tests still run; every other group stays required.
TEN05_GROUPS = {"admin", "manager", "guest", "perm-recruitment", "perm-it", "perm-approve-offers"}

NALEKO_PERSONAS = {
    "hr": {
        "attrs": {"custom:role": "hr_staff", "custom:staff_id": HR_STAFF_ID,
                  "given_name": "Thandi", "family_name": "Demo-HR"},
        "groups": ["hr_staff", "naleko-onboarding-hr", "naleko-talentflow-hr", "perm-recruitment"],
    },
    # TEN-02: the HR login of the second company (B). Its Member row is written below.
    "hr-b": {
        "attrs": {"custom:role": "hr_staff", "custom:staff_id": "E2EHRB1",
                  "given_name": "Zanele", "family_name": "Companyb-Lead"},
        "groups": ["hr_staff", "naleko-onboarding-hr", "naleko-talentflow-hr", "perm-recruitment"],
    },
    # NH-389: company B's Administrator and a manager (invented test data); each gets a Member row for company B in main().
    "admin-b": {
        "attrs": {"given_name": "Ruth", "family_name": "Mokoena"},
        "groups": ["admin"],
    },
    "manager-b": {
        "attrs": {"given_name": "Johan", "family_name": "Pretorius"},
        "groups": ["manager"],
    },
    # TEN-05: an IT login and a guest login of company A in the Naleko pool.
    "it": {
        "attrs": {"given_name": "Lindo", "family_name": "Demo-IT"},
        "groups": ["naleko-it-provisioning", "perm-it"],
    },
    # TEN-04: the company walk. tf holds every TalentFlow role and tick in company A. The walk's "company B" callers
    # (hr-c, tf-b, it-b) belong to the THIRD company (WALK_TENANT_ID), which has Onboarding and Recruitment switched
    # on: company B has only Onboarding, so on B every Recruitment route would answer 403 (module off) instead of the
    # 404 the walk looks for. MOD-01 AC-10 keeps using company B (hr-b) unchanged. Each caller holds the roles, so a
    # 404 proves the row is hidden, not that a role is missing. victim is a company A user nobody signs in as: the
    # admin user routes need one to aim at. The test reads hr-c as E2E_HR_B (see app-e2e-dev.yml).
    "hr-c": {
        "attrs": {"custom:role": "hr_staff", "custom:staff_id": "E2EHRC1",
                  "given_name": "Cebo", "family_name": "Companyb-Walk"},
        "groups": ["hr_staff", "naleko-onboarding-hr", "naleko-talentflow-hr", "perm-recruitment"],
    },
    # REC-05 AC-11: the offer approver of company A; the Member row is written in main(). An employee with the Approve
    # offers tick, as the locked REC-UI-04 tests have it (D-T-04.3). Without a role the app refuses the sign-in ("This
    # account can't use Naleko People yet.") and REC-UI-04.2 AC-14.1 never gets a token. REC-05 AC-11 signs in through
    # the API and does not mind either way.
    "approver": {
        "attrs": {"given_name": "Anele", "family_name": "Demo-Approver"},
        "groups": ["employee", "perm-approve-offers"],
    },
    # NH-326 (REC-05.4) AC-16: an employee of company A that the Admin gives the Approve offers tick on the Users and roles
    # screen and takes it away from again. Every run removes the tick (below), so the test always starts from "no tick".
    "offer-tick": {
        "attrs": {"given_name": "Olwethu", "family_name": "Demo-OfferTick"},
        "groups": ["employee"],
    },
    "tf": {
        "attrs": {"given_name": "Tessa", "family_name": "Demo-TF"},
        "groups": ["admin", "manager", "perm-recruitment", "perm-it", "perm-approve-offers"],
    },
    "tf-b": {
        "attrs": {"given_name": "Zola", "family_name": "Companyb-TF"},
        "groups": ["admin", "manager", "perm-recruitment", "perm-it", "perm-approve-offers"],
    },
    "it-b": {
        "attrs": {"given_name": "Zinhle", "family_name": "Companyb-IT"},
        "groups": ["naleko-it-provisioning", "perm-it"],
    },
    "victim": {
        "attrs": {"given_name": "Vic", "family_name": "Demo-Victim"},
        "groups": ["guest"],
    },
    "guest": {
        "attrs": {"given_name": "Nandi", "family_name": "Demo-Guest"},
        "groups": ["guest"],
    },
    # REC-16 AC-7 (d): the hiring manager of the REC-16 seeded candidate only (REC-01 AC-9 keeps "manager" at exactly one candidate).
    "hm-it": {
        "attrs": {"given_name": "Hana", "family_name": "Demo-HM-IT"},
        "groups": ["manager"],
    },
    # REC-01: a manager (hiring manager of one seeded candidate) and HR without the Recruitment tick.
    "manager": {
        "attrs": {"given_name": "Mpho", "family_name": "Demo-Manager"},
        "groups": ["manager"],
    },
    "hr-notick": {
        "attrs": {"custom:role": "hr_staff", "custom:staff_id": "E2EHRN1",
                  "given_name": "Hlengiwe", "family_name": "Demo-NoTick"},
        "groups": ["hr_staff"],
    },
    "employee": {
        "attrs": {"custom:role": "employee", "custom:employee_id": EMPLOYEE_ID,
                  "given_name": "Sipho", "family_name": "Demo-Starter"},
        "groups": ["employee"],
    },
    # NH-395 (AC-A13): the HR login and the employee login of the paused company (test data, invented names). Their Member rows are
    # written in main(); the company card is PAUSED on every run.
    "hr-paused": {
        "attrs": {"custom:role": "hr_staff", "custom:staff_id": "E2EHRP1",
                  "given_name": "Palesa", "family_name": "Demo-Paused"},
        "groups": ["hr_staff", "naleko-onboarding-hr", "naleko-talentflow-hr", "perm-recruitment"],
    },
    "employee-paused": {
        "attrs": {"given_name": "Pule", "family_name": "Demo-PausedStarter"},
        "groups": ["employee"],
    },
    # NH-396 B (AC-B10): the HR login and the invited employee of company E (limited). Test data, invented names.
    "hr-limited": {
        "attrs": {"custom:role": "hr_staff", "custom:staff_id": "E2EHRL1",
                  "given_name": "Lindiwe", "family_name": "Demo-Limited"},
        "groups": ["hr_staff", "naleko-onboarding-hr"],
    },
    "employee-limited": {
        "attrs": {"given_name": "Lwazi", "family_name": "Demo-LimitedStarter"},
        "groups": ["employee"],
    },
    # NH-458: the three logins of company F (help desk). Test data, invented names.
    "hr-help": {
        "attrs": {"custom:role": "hr_staff", "custom:staff_id": "E2EHRF1",
                  "given_name": "Hlengiwe", "family_name": "Demo-Help"},
        "groups": ["hr_staff"],
    },
    "admin-help": {
        "attrs": {"given_name": "Amahle", "family_name": "Demo-HelpAdmin"},
        "groups": ["admin"],
    },
    "employee-help": {
        "attrs": {"given_name": "Fikile", "family_name": "Demo-HelpStarter"},
        "groups": ["employee"],
    },
    # NH-459 (HD-02): the sign-ins of the two made-up help desk companies. Test data, invented names.
    "hr-shop": {
        "attrs": {"custom:role": "hr_staff", "custom:staff_id": "E2EHRS1", "given_name": "Noluthando", "family_name": "Bergh"},
        "groups": ["hr_staff", "naleko-onboarding-hr", "admin"],
    },
    "employee-shop": {
        "attrs": {"given_name": "Sizwe", "family_name": "Mthembu"},
        "groups": ["employee"],
    },
    "hr-factory": {
        "attrs": {"custom:role": "hr_staff", "custom:staff_id": "E2EHRY1", "given_name": "Refilwe", "family_name": "Tau"},
        "groups": ["hr_staff", "naleko-onboarding-hr"],
    },
    "admin-factory": {
        "attrs": {"given_name": "Gerhard", "family_name": "Louw"},
        "groups": ["admin"],
    },
    "manager-factory": {
        "attrs": {"given_name": "Thabang", "family_name": "Molefe"},
        "groups": ["manager"],
    },
    "employee-factory": {
        "attrs": {"given_name": "Lerato", "family_name": "Zwane"},
        "groups": ["employee"],
    },
    # NH-390 step B: a login with NO Member row, ever. It proves a sign-in with no company gets no company.
    "no-company": {
        "attrs": {"given_name": "Noma", "family_name": "Demo-NoCompany"},
        "groups": ["employee"],
    },
}

TF_GROUPS = ["TalentFlowAdmin", "HiringManager", "PanelMember", "ComplianceOfficer",
             "ITAdmin", "FinanceLead", "HRDirector"]

# Invented people for the demo company. Stages cover the onboarding journey.
DEMO_PEOPLE = [
    ("Lerato", "Mokoena", "Sales", "Account Executive", "INVITED"),
    ("Pieter", "van Wyk", "Operations", "Warehouse Lead", "ACTIVE"),
    ("Naledi", "Dlamini", "Finance", "Bookkeeper", "DOCUMENTS_SUBMITTED"),
    ("Tendai", "Moyo", "Engineering", "Support Engineer", "VERIFIED"),
    ("Chipo", "Banda", "People", "HR Assistant", "TRAINING"),
    ("Ayesha", "Patel", "Marketing", "Content Lead", "ONBOARDED"),
    ("Kagiso", "Nkosi", "Sales", "Store Manager", "ACTIVE"),
    ("Mwila", "Phiri", "Operations", "Driver", "INVITED"),
]

# ONB-10: Pieter's documents were due on 3 Nov 2026, so he is always overdue; Mwila starts in 2030, so he never is.
# Everyone else, and the test employee, start on 1 Dec 2026.
START_DATES = {("Pieter", "van Wyk"): "2026-11-10", ("Mwila", "Phiri"): "2030-01-01"}

# ONB-09: the stored onboarding step of each current stage. Chipo (TRAINING) and Ayesha (ONBOARDED)
# get none on purpose: pepla-dev keeps two rows like the prod ones, and the API answers their step from
# the stage.
STEP_OF_STAGE = {
    "INVITED": "INVITED",
    "ACTIVE": "DOCUMENTS",
    "DOCUMENTS_SUBMITTED": "IN_REVIEW",
    "VERIFIED": "VERIFIED",
}


def email_key(tenant_id: str, email: str) -> str:
    """NH-449: the by_work_email key of a person's PROFILE, as lambda/shared/people-items.mjs builds it."""
    return f"TENANT#{tenant_id}#EMAIL#{email.strip().lower()}"


def login(role: str) -> str:
    return f"pepla-e2e-{role.lower()}@{MAIL_DOMAIN}"


def new_password() -> str:
    # Meets both pools' policies: 12+ chars with upper, lower, digit, symbol.
    alphabet = string.ascii_letters + string.digits
    core = "".join(secrets.choice(alphabet) for _ in range(20))
    return f"Pp1!{core}"


def pool_id(cognito, name: str) -> str:
    ids = [p["Id"] for page in cognito.get_paginator("list_user_pools").paginate(MaxResults=60)
           for p in page["UserPools"] if p["Name"] == name]
    if len(ids) != 1:
        sys.exit(f"::error::expected one Cognito pool named {name}, found {len(ids)}")
    return ids[0]


def require_groups(cognito, pool: str, groups: list[str]) -> None:
    """Terraform owns the Naleko groups (infra/cognito.tf). Stop if one is missing."""
    existing = {g["GroupName"] for page in cognito.get_paginator("list_groups").paginate(UserPoolId=pool)
                for g in page["Groups"]}
    for g in groups:
        if g not in existing:
            sys.exit(f"::error::Cognito group {g} is missing: Terraform owns it (infra/cognito.tf), apply Terraform first")


def ensure_groups(cognito, pool: str, groups: list[str]) -> int:
    made = 0
    for g in groups:
        try:
            cognito.create_group(UserPoolId=pool, GroupName=g,
                                 Description="Seeded for pepla-dev (prod has it by hand)")
            made += 1
        except cognito.exceptions.GroupExistsException:
            pass
    return made


def secret_password(sm, role: str) -> str:
    name = SECRET_PREFIX + role
    try:
        return json.loads(sm.get_secret_value(SecretId=name)["SecretString"])["password"]
    except sm.exceptions.ResourceNotFoundException:
        pw = new_password()
        sm.create_secret(Name=name, Description="pepla-dev E2E test login (fake persona)",
                         SecretString=json.dumps({"username": login(role), "password": pw}))
        return pw


def ensure_user(cognito, pool: str, role: str, password: str,
                attrs: dict[str, str], groups: list[str]) -> None:
    username = login(role)
    attr_list = [{"Name": "email", "Value": username}, {"Name": "email_verified", "Value": "true"}]
    attr_list += [{"Name": k, "Value": v} for k, v in attrs.items()]
    try:
        cognito.admin_create_user(UserPoolId=pool, Username=username,
                                  UserAttributes=attr_list, MessageAction="SUPPRESS")
    except cognito.exceptions.UsernameExistsException:
        if attrs:
            cognito.admin_update_user_attributes(
                UserPoolId=pool, Username=username,
                UserAttributes=[{"Name": k, "Value": v} for k, v in attrs.items()])
    cognito.admin_set_user_password(UserPoolId=pool, Username=username,
                                    Password=password, Permanent=True)
    for g in groups:
        cognito.admin_add_user_to_group(UserPoolId=pool, Username=username, GroupName=g)


def user_sub(cognito, pool: str, role: str) -> str:
    attrs = cognito.admin_get_user(UserPoolId=pool, Username=login(role))["UserAttributes"]
    return next((a["Value"] for a in attrs if a["Name"] == "sub"), "")


TF_ONLY_ROLE = "tf-only"
TF_ONLY_GROUPS = ["HiringManager", ROBOT_GROUP]
TF_ONLY_ATTRS = {"given_name": "Tumelo", "family_name": "Demo-TFOnly"}
TF_ONLY_CANDIDATES = [("CAND-SEEDTFONLY0000000000001", "Lebo", "Seed-TFOnly-One"),
                      ("CAND-SEEDTFONLY0000000000002", "Kabelo", "Seed-TFOnly-Two")]


def seed_tf_only(cognito, sm, ddb, naleko: str, tf: str, tenant_id: str) -> int:
    """NH-338: the TalentFlow-only login (TalentFlow pool only, until NH-198 AC-8 moves it) and its two candidates."""
    ensure_user(cognito, tf, TF_ONLY_ROLE, secret_password(sm, TF_ONLY_ROLE), TF_ONLY_ATTRS, TF_ONLY_GROUPS)
    try:
        cognito.admin_get_user(UserPoolId=naleko, Username=login(TF_ONLY_ROLE))
        moved = True
    except cognito.exceptions.UserNotFoundException:
        moved = False
    if moved:
        cognito.admin_add_user_to_group(UserPoolId=naleko, Username=login(TF_ONLY_ROLE), GroupName=ROBOT_GROUP)
    try:
        sub = user_sub(cognito, tf, TF_ONLY_ROLE)
    except ClientError:
        sub = ""
    if not sub:
        print("warning: the tf-only login has no TalentFlow sub; its candidates were not written")
        return 0
    now = "2026-11-10T08:00:00.000Z"
    for cid, first, last in TF_ONLY_CANDIDATES:
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": f"CANDIDATE#{cid}"}, "SK": {"S": "SAGA"},
            "GSI1PK": {"S": f"TENANT#{tenant_id}"}, "GSI1SK": {"S": f"SAGA#{now}#{cid}"},
            "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id},
            "firstName": {"S": first}, "lastName": {"S": last},
            "email": {"S": f"pepla-demo-{first.lower()}.{last.lower()}@{MAIL_DOMAIN}"},
            "positionTitle": {"S": "Demo role"}, "positionLevel": {"S": "MID"}, "department": {"S": "Operations"},
            "currentStage": {"S": "APPLIED"}, "stageEnteredAt": {"S": now}, "status": {"S": "ACTIVE"},
            "slaStatus": {"S": "ON_TRACK"}, "createdAt": {"S": now}, "appliedDate": {"S": now},
            "hiringManagerId": {"S": sub}, "seed": {"S": SEED_TAG},
        })
    return len(TF_ONLY_CANDIDATES)


def employee_item(employee_id: str, first: str, last: str, email: str, dept: str,
                  title: str, stage: str, tenant_id: str = "", owner_sub: str = "",
                  start_date: str = "2026-12-01") -> dict:
    item = {
        "employee_id": {"S": employee_id},
        "first_name": {"S": first},
        "middle_name": {"S": ""},
        "last_name": {"S": last},
        "email": {"S": email},
        "phone": {"S": "0800000000"},
        "department": {"S": dept},
        "job_title": {"S": title},
        "stage": {"S": stage},
        "offer_accept_date": {"S": "2026-11-01"},
        "planned_start_date": {"S": start_date},
        "created_at": {"S": "2026-11-01T08:00:00.000Z"},
        "created_by": {"S": HR_STAFF_ID},
        "hr_staff_id": {"S": HR_STAFF_ID},
        "hr_staff_name": {"S": "Thandi Demo-HR"},
        "hr_staff_email": {"S": login("hr")},
        "seed": {"S": SEED_TAG},
    }
    if stage in STEP_OF_STAGE:
        item["step"] = {"S": STEP_OF_STAGE[stage]}
    # TEN-02: the seed rewrites these rows on every run, so it must give them their company (and the test
    # employee its sign-in id) again, as the backfill does. Without them the company checks refuse the rows.
    if tenant_id:
        item["tenant_id"] = {"S": tenant_id}
    if owner_sub:
        item["user_sub"] = {"S": owner_sub}
    return item


def reset_employee_consents(ddb, employee_id: str) -> int:
    """ONB-05: the test persona starts every run without having accepted the privacy notice (dev only)."""
    removed = 0
    try:
        for page in ddb.get_paginator("query").paginate(
                TableName="employee_consents",
                KeyConditionExpression="employee_id = :e",
                ExpressionAttributeValues={":e": {"S": employee_id}},
                ProjectionExpression="employee_id, notice_version"):
            for item in page["Items"]:
                ddb.delete_item(TableName="employee_consents", Key=item)
                removed += 1
    except ddb.exceptions.ResourceNotFoundException:
        return 0  # the table arrives with the apply after the merge; nothing to remove before then
    return removed


def reset_employee_documents(ddb, employee_id: str) -> int:
    removed = 0
    for page in ddb.get_paginator("query").paginate(
            TableName="documents",
            KeyConditionExpression="employee_id = :e",
            ExpressionAttributeValues={":e": {"S": employee_id}},
            ProjectionExpression="employee_id, document_id"):
        for item in page["Items"]:
            ddb.delete_item(TableName="documents", Key=item)
            removed += 1
    return removed


# ONB-14: made-up numbers so Show has something to show on dev. They fail the SA ID check digit and are zeros: never real.
# Nothing prints them.
MADE_UP_NUMBERS = {
    "NATIONAL_ID": {"idNumber": {"S": "9801010000001"}, "idNumber_last4": {"S": "0001"}},
    "BANK_CONFIRMATION": {"accountNumber": {"S": "0000000000"}},
}

# Naledi Dlamini's documents (ONB-13). (document_id, type, uploaded, ocr_status, confidence or None, decided)
NALEDI_DOCUMENTS = [
    ("doc_1762156800000", "NATIONAL_ID", "2026-11-03T08:00:00Z", "MANUAL_REVIEW", 96, False),
    ("doc_1762243200000", "BANK_CONFIRMATION", "2026-11-04T08:00:00Z", "MANUAL_REVIEW", 72, False),
    ("doc_1762329600000", "TERTIARY_QUALIFICATION", "2026-11-05T08:00:00Z", "PENDING", None, False),
    ("doc_1762070400000", "MATRIC_CERTIFICATE", "2026-11-02T08:00:00Z", "PASSED", 95, True),
]


def sample_key(employee_id: str, doc_id: str) -> str:
    return f"seed-samples/{employee_id}/{doc_id}.pdf"


def sample_pdf(title: str) -> bytes:
    """A one-page PDF with a fake line of text. Built by hand so the seed needs no extra package."""
    text = f"({title}) Tj".replace("\\", "\\\\")
    stream = f"BT /F1 20 Tf 72 720 Td {text} ET\nBT /F1 12 Tf 72 690 Td (Sample document. Fake data for testing only.) Tj ET"
    objects = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R "
        "/Resources << /Font << /F1 5 0 R >> >> >>",
        f"<< /Length {len(stream)} >>\nstream\n{stream}\nendstream",
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for number, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += f"{number} 0 obj\n{body}\nendobj\n".encode()
    xref = len(out)
    out += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode()
    for offset in offsets:
        out += f"{offset:010d} 00000 n \n".encode()
    out += f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    return bytes(out)


def seed_documents(ddb, ns: uuid.UUID, employee_id: str, tenant_id: str = "") -> int:
    """Replace the person's documents with the fixed set. The ID and bank rows carry one made-up number each (ONB-14); never printed."""
    reset_employee_documents(ddb, employee_id)
    for doc_id, doc_type, uploaded, status, confidence, decided in NALEDI_DOCUMENTS:
        s3_key = sample_key(employee_id, doc_id)
        item = {
            "employee_id": {"S": employee_id},
            "document_id": {"S": doc_id},
            "document_type": {"S": doc_type},
            "file_name": {"S": f"{doc_type.lower()}.pdf"},
            # ONB-15: the file link route signs this key, so a sample file must sit behind it.
            # Not under uploads/: that prefix starts the OCR Lambda.
            "s3_key": {"S": s3_key},
            "upload_timestamp": {"S": uploaded},
            "ocr_status": {"S": status},
            "seed": {"S": SEED_TAG},
        }
        if tenant_id:
            item["tenant_id"] = {"S": tenant_id}
        if status == "PENDING":
            # NH-259: a file that arrived and is being checked carries the marker the reader stamps (ocr_started_at), so the HR list shows it.
            item["ocr_started_at"] = {"S": uploaded}
        if confidence is not None:
            vid = str(uuid.uuid5(ns, f"verification:{doc_id}"))
            item["verification_id"] = {"S": vid}
            ddb.put_item(TableName="document-verification", Item={
                "verificationId": {"S": vid},
                "employeeId": {"S": employee_id},
                "documentId": {"S": doc_id},
                "documentType": {"S": doc_type},
                "confidence": {"N": str(confidence)},
                "decision": {"S": status},
                # ONB-07: Batsi's check is stored on the row; 90 or more matches, as the screens showed before.
                "check": {"S": "MATCHES" if confidence >= 90 else "NEEDS_A_LOOK"},
                "createdAt": {"S": uploaded},
                "seed": {"S": SEED_TAG},
                **MADE_UP_NUMBERS.get(doc_type, {}),
                **({"tenant_id": {"S": tenant_id}} if tenant_id else {}),
            })
        if decided:
            item["hr_reviewed_at"] = {"S": "2026-11-06T08:00:00Z"}
            # ONB-15: a decision carries who made it, so the decided view has a name on dev.
            item["hr_reviewed_by"] = {"S": login("hr")}
            item["hr_reviewed_by_name"] = {"S": "Thandi Demo-HR"}
        ddb.put_item(TableName="documents", Item=item)
    return len(NALEDI_DOCUMENTS)


TENANTS_TABLE = "naleko-people-dev-tenants"
CORE_PEOPLE_TABLE = "naleko-people-dev-core-people"  # NH-365: the employee record (pk, sk); NH-367 clears a reset offer's record
DEV_TFVARS = pathlib.Path(__file__).resolve().parents[2] / "infra" / "env" / "dev.tfvars"


def founding_tenant_id() -> str:
    m = re.search(r'^\s*founding_tenant_id\s*=\s*"(ten_[0-9a-z]{26})"', DEV_TFVARS.read_text(), re.M)
    if not m:
        sys.exit("::error::infra/env/dev.tfvars has no founding_tenant_id")
    return m.group(1)


def ensure_founding_company(ddb) -> int:
    """TEN-01: the first company's row. Written once; an existing row is left as it is."""
    tid = founding_tenant_id()
    try:
        ddb.put_item(TableName=TENANTS_TABLE, Item={
            "pk": {"S": f"TENANT#{tid}"}, "sk": {"S": "PROFILE"}, "tenant_id": {"S": tid},
            "name": {"S": "Founding client"}, "status": {"S": "ACTIVE"}, "country": {"S": "ZA"},
            "founding": {"BOOL": True}, "created_at": {"S": "2026-11-16T00:00:00Z"},
        }, ConditionExpression="attribute_not_exists(pk)")
        written = 1
    except ClientError as e:
        if e.response["Error"]["Code"] != "ConditionalCheckFailedException":
            raise
        written = 0
    # NH-388 (D-388.10): dev's first company is called Sunbird Bakery. Only a card still named "Founding client" is renamed.
    try:
        ddb.update_item(TableName=TENANTS_TABLE, Key={"pk": {"S": f"TENANT#{tid}"}, "sk": {"S": "PROFILE"}},
                        UpdateExpression="SET #name = :new", ConditionExpression="#name = :old",
                        ExpressionAttributeNames={"#name": "name"},
                        ExpressionAttributeValues={":new": {"S": "Sunbird Bakery"}, ":old": {"S": "Founding client"}})
    except ClientError as e:
        if e.response["Error"]["Code"] != "ConditionalCheckFailedException":
            raise
    return written


def ensure_founding_member(ddb, sub: str) -> int:
    """REC-14 rule 12: a hiring manager needs a Member row (no legacy-company fallback). The manager login's row for the
    first company, written once; an existing row stays as it is."""
    tid = founding_tenant_id()
    try:
        ddb.put_item(TableName=TENANTS_TABLE, Item={
            "pk": {"S": f"USER#{sub}"}, "sk": {"S": f"TENANT#{tid}"}, "tenant_id": {"S": tid},
            "created_at": {"S": "2026-11-23T00:00:00Z"},
        }, ConditionExpression="attribute_not_exists(pk)")
        return 1
    except ClientError as e:
        if e.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return 0
        raise


# TEN-02: the second company. Fixed id, so every run finds the same rows.
SECOND_TENANT_ID = "ten_b2e2ec0mpanyb00000000000da"


def ensure_second_company(ddb, hr_b_sub: str) -> int:
    """The second company's row and its HR login's Member row. Each is written once; an existing row stays as it is."""
    written = 0
    items = [
        {"pk": {"S": f"TENANT#{SECOND_TENANT_ID}"}, "sk": {"S": "PROFILE"}, "tenant_id": {"S": SECOND_TENANT_ID},
         "name": {"S": "Mokoena Logistics"}, "status": {"S": "ACTIVE"}, "country": {"S": "ZA"},
         "created_at": {"S": "2026-11-17T00:00:00Z"}},
        {"pk": {"S": f"USER#{hr_b_sub}"}, "sk": {"S": f"TENANT#{SECOND_TENANT_ID}"}, "tenant_id": {"S": SECOND_TENANT_ID},
         "created_at": {"S": "2026-11-17T00:00:00Z"}},
    ]
    for item in items:
        try:
            ddb.put_item(TableName=TENANTS_TABLE, Item=item, ConditionExpression="attribute_not_exists(pk)")
            written += 1
        except ClientError as e:
            if e.response["Error"]["Code"] != "ConditionalCheckFailedException":
                raise
    # NH-389 (D-389.1): a card still named "Company B (demo)" is renamed; any other name stays.
    try:
        ddb.update_item(TableName=TENANTS_TABLE, Key={"pk": {"S": f"TENANT#{SECOND_TENANT_ID}"}, "sk": {"S": "PROFILE"}},
                        UpdateExpression="SET #name = :new", ConditionExpression="#name = :old",
                        ExpressionAttributeNames={"#name": "name"},
                        ExpressionAttributeValues={":new": {"S": "Mokoena Logistics"}, ":old": {"S": "Company B (demo)"}})
    except ClientError as e:
        if e.response["Error"]["Code"] != "ConditionalCheckFailedException":
            raise
    return written


def ensure_second_member(ddb, sub: str) -> int:
    """NH-389: a Member row of company B for one more of its logins, written once."""
    try:
        ddb.put_item(TableName=TENANTS_TABLE, Item={
            "pk": {"S": f"USER#{sub}"}, "sk": {"S": f"TENANT#{SECOND_TENANT_ID}"}, "tenant_id": {"S": SECOND_TENANT_ID},
            "created_at": {"S": "2026-12-13T00:00:00Z"},
        }, ConditionExpression="attribute_not_exists(pk)")
        return 1
    except ClientError as e:
        if e.response["Error"]["Code"] == "ConditionalCheckFailedException":
            return 0
        raise


# TEN-04: the third company, for the company walk only. Fixed id, so every run finds the same rows.
WALK_TENANT_ID = "ten_c3w4lkc0mpanyc0000000000ab"


# NH-394: company C (the walk company) starts every run with no reply address. AC-A14 sets one on it and removes it again; a
# run that stopped half way must not leave the next run a confirmed or waiting address. Only existing fields are removed.
REPLY_ADDRESS_FIELDS = ("reply_address", "reply_address_confirmed_at", "reply_address_waiting", "reply_address_sent_at",
                        "reply_address_link", "reply_address_sends")


def clear_walk_reply_address(ddb) -> None:
    try:
        ddb.update_item(TableName=TENANTS_TABLE, Key={"pk": {"S": f"TENANT#{WALK_TENANT_ID}"}, "sk": {"S": "PROFILE"}},
                        UpdateExpression="REMOVE " + ", ".join(REPLY_ADDRESS_FIELDS),
                        ConditionExpression="attribute_exists(pk)")
    except ClientError as e:
        if e.response["Error"]["Code"] != "ConditionalCheckFailedException":
            raise


def ensure_walk_company(ddb, member_subs: tuple) -> int:
    """The walk company's row and a Member row for each of its logins. Each is written once; an existing row stays."""
    written = 0
    items = [{"pk": {"S": f"TENANT#{WALK_TENANT_ID}"}, "sk": {"S": "PROFILE"}, "tenant_id": {"S": WALK_TENANT_ID},
              "name": {"S": "Company C (walk)"}, "status": {"S": "ACTIVE"}, "country": {"S": "ZA"},
              "created_at": {"S": "2026-11-18T00:00:00Z"}}]
    for sub in member_subs:
        # An earlier version of the seed put tf-b and it-b in company B; take that membership away.
        ddb.delete_item(TableName=TENANTS_TABLE, Key={"pk": {"S": f"USER#{sub}"}, "sk": {"S": f"TENANT#{SECOND_TENANT_ID}"}})
        items.append({"pk": {"S": f"USER#{sub}"}, "sk": {"S": f"TENANT#{WALK_TENANT_ID}"}, "tenant_id": {"S": WALK_TENANT_ID},
                      "created_at": {"S": "2026-11-18T00:00:00Z"}})
    for item in items:
        try:
            ddb.put_item(TableName=TENANTS_TABLE, Item=item, ConditionExpression="attribute_not_exists(pk)")
            written += 1
        except ClientError as e:
            if e.response["Error"]["Code"] != "ConditionalCheckFailedException":
                raise
    return written


# NH-395: the paused company, for the pause tests only. Fixed id, so every run finds the same rows. Its card is set back to PAUSED with
# Onboarding and Recruitment on, on every run (a test may have lifted it); the other companies' cards are not touched here.
PAUSED_TENANT_ID = "ten_d4p4usedc0mpanyd00000000ab"
PAUSED_MODULES = ["onboarding", "recruitment"]
PAUSED_PERSON = ("Pule", "Demo-PausedStarter", "Operations", "New Starter", "ACTIVE")


def ensure_paused_company(ddb, member_subs: tuple) -> int:
    """The paused company's card, a Member row for each of its logins and one person. The card is made once, then put back to PAUSED."""
    written = 0
    items = [{"pk": {"S": f"TENANT#{PAUSED_TENANT_ID}"}, "sk": {"S": "PROFILE"}, "tenant_id": {"S": PAUSED_TENANT_ID},
              "name": {"S": "Company D (paused)"}, "status": {"S": "PAUSED"}, "country": {"S": "ZA"},
              "modules": {"SS": PAUSED_MODULES}, "created_at": {"S": "2026-12-16T00:00:00Z"}}]
    for sub in member_subs:
        items.append({"pk": {"S": f"USER#{sub}"}, "sk": {"S": f"TENANT#{PAUSED_TENANT_ID}"}, "tenant_id": {"S": PAUSED_TENANT_ID},
                      "created_at": {"S": "2026-12-16T00:00:00Z"}})
    for item in items:
        try:
            ddb.put_item(TableName=TENANTS_TABLE, Item=item, ConditionExpression="attribute_not_exists(pk)")
            written += 1
        except ClientError as e:
            if e.response["Error"]["Code"] != "ConditionalCheckFailedException":
                raise
    ddb.update_item(TableName=TENANTS_TABLE, Key={"pk": {"S": f"TENANT#{PAUSED_TENANT_ID}"}, "sk": {"S": "PROFILE"}},
                    UpdateExpression="SET #s = :p, #m = :m", ExpressionAttributeNames={"#s": "status", "#m": "modules"},
                    ExpressionAttributeValues={":p": {"S": "PAUSED"}, ":m": {"SS": PAUSED_MODULES}})
    first, last, dept, title, stage = PAUSED_PERSON
    email = login("employee-paused")
    item = employee_item(str(uuid.uuid5(NS, email)), first, last, email, dept, title, stage, tenant_id=PAUSED_TENANT_ID)
    hr = NALEKO_PERSONAS["hr-paused"]["attrs"]
    item["hr_staff_id"] = {"S": hr["custom:staff_id"]}
    item["hr_staff_name"] = {"S": f"{hr['given_name']} {hr['family_name']}"}
    item["hr_staff_email"] = {"S": login("hr-paused")}
    ddb.put_item(TableName="employees", Item=item)
    return written + 1


# NH-396 B: company E (limited), for the invitation limit dev test only. Fixed id. On every run the card is put back to invite_limit 20 and
# today's and tomorrow's (South Africa) invitation counts to 20, so its HR login is always at the limit.
LIMITED_TENANT_ID = "ten_e5l1m1tedc0mpanye0000000ab"
LIMITED_PERSON = ("Lwazi", "Demo-LimitedStarter", "Operations", "New Starter", "INVITED")


def ensure_limited_company(ddb, member_subs: tuple) -> int:
    written = 0
    items = [{"pk": {"S": f"TENANT#{LIMITED_TENANT_ID}"}, "sk": {"S": "PROFILE"}, "tenant_id": {"S": LIMITED_TENANT_ID},
              "name": {"S": "Company E (limited)"}, "status": {"S": "ACTIVE"}, "country": {"S": "ZA"},
              "invite_limit": {"N": "20"}, "created_at": {"S": "2026-12-20T00:00:00Z"}}]
    for sub in member_subs:
        items.append({"pk": {"S": f"USER#{sub}"}, "sk": {"S": f"TENANT#{LIMITED_TENANT_ID}"}, "tenant_id": {"S": LIMITED_TENANT_ID},
                      "created_at": {"S": "2026-12-20T00:00:00Z"}})
    for item in items:
        try:
            ddb.put_item(TableName=TENANTS_TABLE, Item=item, ConditionExpression="attribute_not_exists(pk)")
            written += 1
        except ClientError as e:
            if e.response["Error"]["Code"] != "ConditionalCheckFailedException":
                raise
    ddb.update_item(TableName=TENANTS_TABLE, Key={"pk": {"S": f"TENANT#{LIMITED_TENANT_ID}"}, "sk": {"S": "PROFILE"}},
                    UpdateExpression="SET invite_limit = :l, #s = :a", ExpressionAttributeNames={"#s": "status"},
                    ExpressionAttributeValues={":l": {"N": "20"}, ":a": {"S": "ACTIVE"}})
    now = time.time()
    for days in (0, 1):
        day = time.strftime("%Y-%m-%d", time.gmtime(now + 2 * 3600 + days * 86400))
        ddb.put_item(TableName=TENANTS_TABLE, Item={"pk": {"S": f"TENANT#{LIMITED_TENANT_ID}"}, "sk": {"S": f"INVITES#{day}"},
                                                    "tenant_id": {"S": LIMITED_TENANT_ID}, "n": {"N": "20"},
                                                    "expires_at": {"N": str(int(now) + (days + 2) * 86400)}})
    first, last, dept, title, stage = LIMITED_PERSON
    email = login("employee-limited")
    item = employee_item(str(uuid.uuid5(NS, email)), first, last, email, dept, title, stage, tenant_id=LIMITED_TENANT_ID)
    hr = NALEKO_PERSONAS["hr-limited"]["attrs"]
    item["hr_staff_id"] = {"S": hr["custom:staff_id"]}
    item["hr_staff_name"] = {"S": f"{hr['given_name']} {hr['family_name']}"}
    item["hr_staff_email"] = {"S": login("hr-limited")}
    ddb.put_item(TableName="employees", Item=item)
    return written + 1


# NH-458 (HD-01): company F (help desk), the one dev company with the HR help desk on. Fixed ids, shared with the dev test. Closed to staff:
# it has no OPEN row, and an earlier one is taken away. One employee with a record and one question of theirs, written whole on every run.
HELP_DESK_TABLE = "naleko-people-dev-help-desk"
HELP_DESK_MODULES = ["help_desk", "onboarding"]


def ensure_help_desk_company(ddb, member_subs: tuple, employee_sub: str) -> int:
    ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "nh-458" / "dev-ids.json").read_text())
    tenant, person, question = ids["tenant"], ids["person"], ids["question"]
    written = 0
    items = [{"pk": {"S": f"TENANT#{tenant}"}, "sk": {"S": "PROFILE"}, "tenant_id": {"S": tenant},
              "name": {"S": ids["name"]}, "status": {"S": "ACTIVE"}, "country": {"S": "ZA"},
              "modules": {"SS": HELP_DESK_MODULES}, "created_at": {"S": "2026-12-27T00:00:00Z"}}]
    for sub in member_subs:
        items.append({"pk": {"S": f"USER#{sub}"}, "sk": {"S": f"TENANT#{tenant}"}, "tenant_id": {"S": tenant},
                      "created_at": {"S": "2026-12-27T00:00:00Z"}})
    for item in items:
        try:
            ddb.put_item(TableName=TENANTS_TABLE, Item=item, ConditionExpression="attribute_not_exists(pk)")
            written += 1
        except ClientError as e:
            if e.response["Error"]["Code"] != "ConditionalCheckFailedException":
                raise
    ddb.update_item(TableName=TENANTS_TABLE, Key={"pk": {"S": f"TENANT#{tenant}"}, "sk": {"S": "PROFILE"}},
                    UpdateExpression="SET #s = :a, #m = :m", ExpressionAttributeNames={"#s": "status", "#m": "modules"},
                    ExpressionAttributeValues={":a": {"S": "ACTIVE"}, ":m": {"SS": HELP_DESK_MODULES}})
    ddb.put_item(TableName=CORE_PEOPLE_TABLE, Item={
        "pk": {"S": f"TENANT#{tenant}#PERSON#{person['id']}"}, "sk": {"S": "PROFILE"}, "kind": {"S": "PROFILE"}, "tenant_id": {"S": tenant},
        "person_id": {"S": person["id"]}, "first_name": {"S": person["first"]}, "last_name": {"S": person["last"]}, "status": {"S": "ACTIVE"},
        "department": {"S": person["department"]}, "version": {"N": "1"}, "list_key": {"S": "ACTIVE#demo-helpstarter#fikile"},
        "origin": {"S": "e2e"}, "changed_by": {"S": "seed-dev"}, "changed_at": {"S": "2026-12-27T00:00:00.000Z"},
        **({"user_sub": {"S": employee_sub}} if employee_sub else {})})
    asked = "2026-12-27T08:00:00.000Z"
    ddb.delete_item(TableName=HELP_DESK_TABLE, Key={"pk": {"S": f"TENANT#{tenant}#SETTINGS"}, "sk": {"S": "OPEN#ACTIVE"}})
    ddb.put_item(TableName=HELP_DESK_TABLE, Item={
        "pk": {"S": f"TENANT#{tenant}#Q#{question}"}, "sk": {"S": "HEAD"}, "tenant_id": {"S": tenant}, "question_id": {"S": question},
        "asker_id": {"S": person["id"]}, "topic_id": {"S": ""}, "topic_since": {"S": asked}, "state": {"S": "WAITING"}, "version": {"N": "1"},
        "hr_pk": {"S": f"TENANT#{tenant}#STATE#WAITING"}, "hr_sk": {"S": f"{asked}#{question}"},
        "person_pk": {"S": f"TENANT#{tenant}#ASKER#{person['id']}"}, "person_sk": {"S": f"{asked}#{question}"}})
    ddb.put_item(TableName=HELP_DESK_TABLE, Item={
        "pk": {"S": f"TENANT#{tenant}#Q#{question}"}, "sk": {"S": f"MSG#{asked}#m-seed-f-0001"}, "tenant_id": {"S": tenant},
        "question_id": {"S": question}, "text": {"S": "Test question"}, "by": {"S": person["id"]}, "at": {"S": asked}})
    return written + 3


# MOD-01: the dev companies' modules, set on every run (the founding company Onboarding, Recruitment and, since NH-617, the HR help desk; company B Onboarding only), so a
# test that turned Recruitment on for B is put back. Only an existing Company row is changed. Prod is never seeded:
# there the set-modules script does it, with an audit row.
DEV_MODULES = {"founding": ["onboarding", "recruitment", "help_desk"], "second": ["onboarding"], "walk": ["onboarding", "recruitment"]}


def set_dev_modules(ddb) -> int:
    changed = 0
    for tid, keys in ((founding_tenant_id(), DEV_MODULES["founding"]), (SECOND_TENANT_ID, DEV_MODULES["second"]),
                      (WALK_TENANT_ID, DEV_MODULES["walk"])):
        try:
            ddb.update_item(TableName=TENANTS_TABLE, Key={"pk": {"S": f"TENANT#{tid}"}, "sk": {"S": "PROFILE"}},
                            UpdateExpression="SET #m = :m", ConditionExpression="attribute_exists(pk)",
                            ExpressionAttributeNames={"#m": "modules"}, ExpressionAttributeValues={":m": {"SS": keys}})
            changed += 1
        except ClientError as e:
            if e.response["Error"]["Code"] != "ConditionalCheckFailedException":
                raise
    return changed


def open_founding_help_desk(ddb) -> int:
    """NH-617: the first company (Jowo Resources on dev) keeps the HR help desk open to staff. Written only when nobody opened or closed it yet."""
    tid = founding_tenant_id()
    now = time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime())
    written = 0
    try:
        for sk in ("OPEN#ACTIVE", "OPEN#V#000001"):
            try:
                ddb.put_item(TableName=HELP_DESK_TABLE, ConditionExpression="attribute_not_exists(pk)", Item={
                    "pk": {"S": f"TENANT#{tid}#SETTINGS"}, "sk": {"S": sk}, "tenant_id": {"S": tid}, "version": {"N": "1"},
                    "saved_by": {"S": "seed-dev"}, "saved_at": {"S": now}, "value": {"M": {"open": {"BOOL": True}}}})
                written += 1
            except ddb.exceptions.ConditionalCheckFailedException:
                pass
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: the help desk table is not there; the first company was not opened to staff")
    return written


# REC-01: two candidates of the first company, so the access checks have something to tell apart. Fixed ids, so every run
# finds the same rows; invented people on the blackhole domain. The manager login is the hiring manager of the first and
# not of the second; the employee login is on the panel of the first one's interview.
STATE_TABLE = "talent-flow-state"
SEED_CANDIDATES = [
    ("CAND-SEEDDEV00000000000000001", "Thabo", "Seed-One", "MANAGER"),
    ("CAND-SEEDDEV00000000000000002", "Naomi", "Seed-Two", "OTHER"),
]
SEED_INTERVIEW_ID = "iv-seed-dev-0001"
OTHER_HIRING_MANAGER = "seed-other-hiring-manager"


# REC-14: every dev company gets its department list. The starting names are read from the seed prod uses
# (scripts/tenancy/company-seeds/departments.mjs, STARTING), so there is one list of names; this file does not start node,
# because the BE-16 seed test runs seed-dev.py with a fake boto3 only. Like that seed, a company with a list keeps it.
# The founding company also gets "Fleet" with a fixed id for the company walk (support/ten-04/dev-ids.json `department`);
# a test that renamed or archived it is put back on every run. The second company gets a name of its own so the two
# lists differ. Nothing is ever deleted; a change writes the next version.
DEPARTMENTS_SEED = pathlib.Path(__file__).resolve().parents[2] / "scripts" / "tenancy" / "company-seeds" / "departments.mjs"
WALK_DEPARTMENT = {"id": "dep_01TEN04A000000000000000001", "name": "Fleet"}
SECOND_COMPANY_DEPARTMENT = "Dispatch"
SECOND_COMPANY_MORE_DEPARTMENTS = ["Warehouse", "Drivers"]  # NH-389
_CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"


def starting_departments() -> list:
    m = re.search(r"export const STARTING = \[([^\]]*)\];", DEPARTMENTS_SEED.read_text())
    names = re.findall(r"'([^']+)'", m.group(1)) if m else []
    if not names:
        sys.exit("::error::scripts/tenancy/company-seeds/departments.mjs has no STARTING list")
    return names


def _department_id() -> str:
    t = int(time.time() * 1000)
    stamp = ""
    for _ in range(10):
        stamp = _CROCKFORD[t % 32] + stamp
        t //= 32
    return "dep_" + stamp + "".join(secrets.choice(_CROCKFORD) for _ in range(16))


def _department_list(ddb, tid: str):
    item = ddb.get_item(TableName=TENANTS_TABLE, Key={"pk": {"S": f"TENANT#{tid}"}, "sk": {"S": "DEPARTMENTS"}},
                        ConsistentRead=True).get("Item")
    if not item:
        return None, []
    deps = [{"id": d["M"]["id"]["S"], "name": d["M"]["name"]["S"], "status": d["M"]["status"]["S"]}
            for d in item.get("departments", {}).get("L", [])]
    return int(item["version"]["N"]), deps


def _write_department_list(ddb, tid: str, version, deps: list) -> None:
    """Writes the next version (version None: the first one, only when there is still none)."""
    cond = ({"ConditionExpression": "attribute_not_exists(sk)"} if version is None else
            {"ConditionExpression": "#version = :read", "ExpressionAttributeNames": {"#version": "version"},
             "ExpressionAttributeValues": {":read": {"N": str(version)}}})
    ddb.put_item(TableName=TENANTS_TABLE, Item={
        "pk": {"S": f"TENANT#{tid}"}, "sk": {"S": "DEPARTMENTS"}, "tenant_id": {"S": tid},
        "version": {"N": str((version or 0) + 1)},
        "departments": {"L": [{"M": {"id": {"S": d["id"]}, "name": {"S": d["name"]}, "status": {"S": d["status"]}}} for d in deps]},
        "updated_at": {"S": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}, "updated_by": {"S": "seed-dev"},
    }, **cond)


def seed_departments(ddb) -> int:
    """The three dev companies' lists, the walk's Fleet and company B's own name. A second run changes nothing."""
    founding = founding_tenant_id()
    written = 0
    for tid in (founding, SECOND_TENANT_ID, WALK_TENANT_ID):
        version, _ = _department_list(ddb, tid)
        if version is None:
            _write_department_list(ddb, tid, None, [{"id": _department_id(), "name": n, "status": "ACTIVE"} for n in starting_departments()])
            written += 1
    version, deps = _department_list(ddb, founding)
    want = {**WALK_DEPARTMENT, "status": "ACTIVE"}
    if want not in deps:
        if any(d["id"] != want["id"] and d["name"].lower() == want["name"].lower() for d in deps):
            print("warning: the founding company has another department called Fleet; the walk department was not put back")
        else:
            _write_department_list(ddb, founding, version, [d for d in deps if d["id"] != want["id"]] + [want])
            written += 1
    version, deps = _department_list(ddb, SECOND_TENANT_ID)
    if not any(d["name"].lower() == SECOND_COMPANY_DEPARTMENT.lower() for d in deps):
        _write_department_list(ddb, SECOND_TENANT_ID, version,
                               deps + [{"id": _department_id(), "name": SECOND_COMPANY_DEPARTMENT, "status": "ACTIVE"}])
        written += 1
    version, deps = _department_list(ddb, SECOND_TENANT_ID)
    missing = [n for n in SECOND_COMPANY_MORE_DEPARTMENTS if not any(d["name"].lower() == n.lower() for d in deps)]
    if missing:
        _write_department_list(ddb, SECOND_TENANT_ID, version,
                               deps + [{"id": _department_id(), "name": n, "status": "ACTIVE"} for n in missing])
        written += 1
    return written

def seed_candidates(ddb, tenant_id: str, manager_sub: str, employee_sub: str) -> int:
    """Write the two seeded candidates (and the interview with the employee login on its panel). Idempotent."""
    if not manager_sub or not employee_sub:
        print("warning: the manager or employee login has no sub; the seeded candidates were not written")
        return 0
    now = "2026-11-10T08:00:00.000Z"
    written = 0
    for cid, first, last, who in SEED_CANDIDATES:
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": f"CANDIDATE#{cid}"}, "SK": {"S": "SAGA"},
            "GSI1PK": {"S": f"TENANT#{tenant_id}"}, "GSI1SK": {"S": f"SAGA#{now}#{cid}"},
            "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id},
            "firstName": {"S": first}, "lastName": {"S": last},
            "email": {"S": f"pepla-demo-{first.lower()}.{last.lower()}@{MAIL_DOMAIN}"},
            "positionTitle": {"S": "Demo role"}, "positionLevel": {"S": "MID"}, "department": {"S": "Operations"},
            "currentStage": {"S": "APPLIED"}, "stageEnteredAt": {"S": now}, "status": {"S": "ACTIVE"},
            "slaStatus": {"S": "ON_TRACK"}, "createdAt": {"S": now}, "appliedDate": {"S": now},
            "hiringManagerId": {"S": manager_sub if who == "MANAGER" else OTHER_HIRING_MANAGER},
            "seed": {"S": SEED_TAG},
        })
        written += 1
    ddb.put_item(TableName=STATE_TABLE, Item={
        "PK": {"S": f"CANDIDATE#{SEED_CANDIDATES[0][0]}"}, "SK": {"S": f"INTERVIEW#{SEED_INTERVIEW_ID}"},
        "interviewId": {"S": SEED_INTERVIEW_ID}, "candidateId": {"S": SEED_CANDIDATES[0][0]}, "tenant_id": {"S": tenant_id},
        "interviewType": {"S": "HR_SCREEN"}, "status": {"S": "SCHEDULED"}, "scheduledAt": {"S": "2026-11-20T09:00:00.000Z"},
        "votesRequired": {"N": "2"}, "votesSubmitted": {"N": "0"}, "panelMemberIds": {"L": [{"S": employee_sub}]},
        "createdAt": {"S": now}, "seed": {"S": SEED_TAG},
    })
    return written + 1


# REC-02: the candidate the dev test casts a Strong No on. The row, its interview and its votes are written again on every run,
# so the panel login can vote once each time and the Strong No count starts at nothing (D-T-12). Company A, MID level, in Interview;
# the employee login is on the panel and has not voted. The other manager is the hiring manager, so the manager test login
# still lists exactly one candidate (REC-01 AC-9); the test reads this candidate as HR and votes as the panel login.
REC02_CANDIDATE = "CAND-SEEDREC020000000000001"
REC02_INTERVIEW = "iv-seed-rec02-0001"


def active_config_version(ddb, tenant_id: str, config_type: str) -> str:
    """The version of one setting the company has active (the candidate is locked to it); "1" when the company has none yet."""
    try:
        r = ddb.query(TableName="talent-flow-config", IndexName="GSI1-active-configs",
                      KeyConditionExpression="GSI1PK = :pk AND GSI1SK = :sk",
                      ExpressionAttributeValues={":pk": {"S": f"TENANT#{tenant_id}#ACTIVE"}, ":sk": {"S": f"CONFIG#{config_type}"}}, Limit=1)
    except ddb.exceptions.ResourceNotFoundException:
        return "1"
    items = r.get("Items", [])
    return items[0].get("version", {}).get("N", "1") if items else "1"


def clear_rec02_test_candidates(ddb, tenant_id: str) -> int:
    """Delete the candidates the REC-02 (AC-12) and REC-03 (AC-11) dev tests create each run (first name Rec, last name
    Zero-Two or Zero-Three, email rec02.* or rec03.*) with every row they hold, so the manager test login is hiring manager
    for one candidate again (REC-01 AC-9). Only this company's rows, only those three markers together."""
    return sum(_clear_marked_candidates(ddb, tenant_id, last, prefix) for last, prefix in (("Zero-Two", "rec02."), ("Zero-Three", "rec03.")))


def _clear_marked_candidates(ddb, tenant_id: str, last: str, prefix: str) -> int:
    removed = 0
    kwargs = {"TableName": STATE_TABLE, "IndexName": "GSI1",
              "KeyConditionExpression": "GSI1PK = :pk AND begins_with(GSI1SK, :p)",
              "FilterExpression": "firstName = :f AND lastName = :l AND begins_with(email, :e) AND tenant_id = :t",
              "ExpressionAttributeValues": {":pk": {"S": f"TENANT#{tenant_id}"}, ":p": {"S": "SAGA#"}, ":f": {"S": "Rec"},
                                            ":l": {"S": last}, ":e": {"S": prefix}, ":t": {"S": tenant_id}},
              "ProjectionExpression": "PK"}
    while True:
        page = ddb.query(**kwargs)
        for item in page.get("Items", []):
            pk = item["PK"]
            rows = ddb.query(TableName=STATE_TABLE, KeyConditionExpression="PK = :pk",
                             ExpressionAttributeValues={":pk": pk}, ProjectionExpression="PK, SK")
            for row in rows.get("Items", []):
                ddb.delete_item(TableName=STATE_TABLE, Key={"PK": row["PK"], "SK": row["SK"]})
            removed += 1
        if "LastEvaluatedKey" not in page:
            return removed
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def seed_rec02(ddb, tenant_id: str, manager_sub: str, employee_sub: str) -> int:
    """Write the REC-02 vote candidate fresh: no votes, no flags, no decision. Idempotent."""
    if not manager_sub or not employee_sub:
        print("warning: the manager or employee login has no sub; the REC-02 candidate was not written")
        return 0
    removed = clear_rec02_test_candidates(ddb, tenant_id)
    if removed:
        print(f"cleared {removed} candidate(s) an earlier REC-02 or REC-03 dev test left behind")
    now = "2026-11-10T08:00:00.000Z"
    pk = f"CANDIDATE#{REC02_CANDIDATE}"
    for prefix in ("VOTE#", "VOTED#"):  # INT-01: the scores and the one-vote guard row both go
        stale = ddb.query(TableName=STATE_TABLE, KeyConditionExpression="PK = :pk AND begins_with(SK, :p)",
                          ExpressionAttributeValues={":pk": {"S": pk}, ":p": {"S": prefix}}, ProjectionExpression="PK, SK")
        for item in stale.get("Items", []):
            ddb.delete_item(TableName=STATE_TABLE, Key={"PK": item["PK"], "SK": item["SK"]})
    ddb.put_item(TableName=STATE_TABLE, Item={
        "PK": {"S": pk}, "SK": {"S": "SAGA"},
        "GSI1PK": {"S": f"TENANT#{tenant_id}"}, "GSI1SK": {"S": f"SAGA#{now}#{REC02_CANDIDATE}"},
        "candidateId": {"S": REC02_CANDIDATE}, "tenant_id": {"S": tenant_id},
        "firstName": {"S": "Rec"}, "lastName": {"S": "Seed-Vote"},
        "email": {"S": f"pepla-demo-rec.seed-vote@{MAIL_DOMAIN}"},
        "positionTitle": {"S": "Demo role"}, "positionLevel": {"S": "MID"}, "department": {"S": "Operations"},
        "currentStage": {"S": "INTERVIEW"}, "stageEnteredAt": {"S": now}, "status": {"S": "ACTIVE"},
        "slaStatus": {"S": "ON_TRACK"}, "createdAt": {"S": now}, "appliedDate": {"S": now},
        "configVersion": {"S": active_config_version(ddb, tenant_id, "SCORING_WEIGHTS")},
        "hiringManagerId": {"S": OTHER_HIRING_MANAGER}, "seed": {"S": SEED_TAG},
    })
    ddb.put_item(TableName=STATE_TABLE, Item={
        "PK": {"S": pk}, "SK": {"S": f"INTERVIEW#{REC02_INTERVIEW}"},
        "interviewId": {"S": REC02_INTERVIEW}, "candidateId": {"S": REC02_CANDIDATE}, "tenant_id": {"S": tenant_id},
        "interviewType": {"S": "HR_SCREEN"}, "status": {"S": "SCHEDULED"}, "scheduledAt": {"S": "2026-11-20T09:00:00.000Z"},
        "votesRequired": {"N": "2"}, "votesSubmitted": {"N": "0"}, "panelMemberIds": {"L": [{"S": employee_sub}]},
        "createdAt": {"S": now}, "seed": {"S": SEED_TAG},
    })
    return 2


# NH-255: a candidate already Not hired, with a note, for the dev test that checks the note and the decider stay away from the
# assistant and from a panel member. Company A. The HR login decided; the employee login is on the interview panel. The other manager
# is the hiring manager, so the manager login's list and reset-dev-rec04.py leave it alone. Every row carries the seed tag. Idempotent.
NH255_CANDIDATE = "CAND-SEEDNH2550000000000001"
NH255_INTERVIEW = "iv-seed-nh255-0001"
NH255_NOTE = "NH255-DEV-NOTE"


def seed_nh255(ddb, tenant_id: str, hr_sub: str, employee_sub: str) -> int:
    """Write the NH-255 candidate (Not hired, with a note), its move to Not hired and its interview. Puts rows only."""
    if not hr_sub or not employee_sub:
        print("warning: the HR or employee login has no sub; the NH-255 candidate was not written")
        return 0
    now = "2026-11-10T08:00:00.000Z"
    decided = "2026-11-12T10:00:00.000Z"
    pk = f"CANDIDATE#{NH255_CANDIDATE}"
    ddb.put_item(TableName=STATE_TABLE, Item={
        "PK": {"S": pk}, "SK": {"S": "SAGA"},
        "GSI1PK": {"S": f"TENANT#{tenant_id}"}, "GSI1SK": {"S": f"SAGA#{now}#{NH255_CANDIDATE}"},
        "candidateId": {"S": NH255_CANDIDATE}, "tenant_id": {"S": tenant_id},
        "firstName": {"S": "Nh255"}, "lastName": {"S": "Seed-Not-Hired"},
        "email": {"S": f"pepla-demo-nh255.seed-not-hired@{MAIL_DOMAIN}"},
        "positionTitle": {"S": "Demo role"}, "positionLevel": {"S": "MID"}, "department": {"S": "Operations"},
        "currentStage": {"S": "NOT_HIRED"}, "stage_before_not_hired": {"S": "INTERVIEW"}, "not_hired_at": {"S": decided},
        "reason_code": {"S": "NOT_RIGHT_SKILLS"}, "reason_note": {"S": NH255_NOTE},
        "decided_by": {"S": hr_sub}, "decided_by_kind": {"S": "PERSON"},
        "stageEnteredAt": {"S": decided}, "status": {"S": "ACTIVE"},
        "slaStatus": {"S": "ON_TRACK"}, "createdAt": {"S": now}, "appliedDate": {"S": now},
        "hiringManagerId": {"S": OTHER_HIRING_MANAGER}, "seed": {"S": SEED_TAG},
    })
    ddb.put_item(TableName=STATE_TABLE, Item={
        "PK": {"S": pk}, "SK": {"S": f"STAGE#{decided}#NOT_HIRED"},
        "candidateId": {"S": NH255_CANDIDATE}, "tenant_id": {"S": tenant_id},
        "from": {"S": "INTERVIEW"}, "to": {"S": "NOT_HIRED"}, "by": {"S": hr_sub}, "at": {"S": decided},
        "reason_code": {"S": "NOT_RIGHT_SKILLS"}, "seed": {"S": SEED_TAG},
    })
    ddb.put_item(TableName=STATE_TABLE, Item={
        "PK": {"S": pk}, "SK": {"S": f"INTERVIEW#{NH255_INTERVIEW}"},
        "interviewId": {"S": NH255_INTERVIEW}, "candidateId": {"S": NH255_CANDIDATE}, "tenant_id": {"S": tenant_id},
        "interviewType": {"S": "HR_SCREEN"}, "status": {"S": "COMPLETED"}, "scheduledAt": {"S": "2026-11-11T09:00:00.000Z"},
        "votesRequired": {"N": "0"}, "votesSubmitted": {"N": "0"}, "panelMemberIds": {"L": [{"S": employee_sub}]},
        "createdAt": {"S": now}, "seed": {"S": SEED_TAG},
    })
    return 3


# REC-03: three candidates the dev test reads after the stage move. They are written again on every run in the OLD form (the stage
# move, scripts/recruitment/migrate-stages.mjs, runs right after the seed and changes them), and anything an earlier move left on
# them (history rows) is removed first, so every run starts from the same three rows. Company A, MID level. Their hiring manager is
# the other manager, not the manager test login, so that login still lists exactly one candidate (REC-01 AC-9).
#   1 Applied with one interview: the level lock (LEVEL_LOCKED)
#   2 stored as INTERVIEWING: reads as INTERVIEW after the move, the old name kept as legacy_stage
#   3 stored as EVALUATION with status REJECTED and a rejection time: Not hired by the old system, on REC-02's list
REC03_CANDIDATES = [
    ("CAND-SEEDREC030000000000001", "Applied-One", "APPLIED", {}),
    ("CAND-SEEDREC030000000000002", "Old-Interview", "INTERVIEWING", {}),
    ("CAND-SEEDREC030000000000003", "Old-Rejected", "EVALUATION", {"status": "REJECTED", "evaluationCompletedAt": "2026-09-14T10:00:00.000Z"}),
]
REC03_INTERVIEW = "iv-seed-rec03-0001"


def seed_rec03(ddb, tenant_id: str, manager_sub: str) -> int:
    """Write the three REC-03 candidates fresh (and the one interview). Idempotent."""
    if not manager_sub:
        print("warning: the manager login has no sub; the REC-03 candidates were not written")
        return 0
    now = "2026-11-10T08:00:00.000Z"
    written = 0
    for cid, last, stage, extra in REC03_CANDIDATES:
        pk = f"CANDIDATE#{cid}"
        stale = ddb.query(TableName=STATE_TABLE, KeyConditionExpression="PK = :pk AND begins_with(SK, :p)",
                          ExpressionAttributeValues={":pk": {"S": pk}, ":p": {"S": "STAGE#"}}, ProjectionExpression="PK, SK")
        for item in stale.get("Items", []):
            ddb.delete_item(TableName=STATE_TABLE, Key={"PK": item["PK"], "SK": item["SK"]})
        item = {
            "PK": {"S": pk}, "SK": {"S": "SAGA"},
            "GSI1PK": {"S": f"TENANT#{tenant_id}"}, "GSI1SK": {"S": f"SAGA#{now}#{cid}"},
            "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id},
            "firstName": {"S": "Rec"}, "lastName": {"S": last},
            "email": {"S": f"pepla-demo-rec.{last.lower()}@{MAIL_DOMAIN}"},
            "positionTitle": {"S": "Demo role"}, "positionLevel": {"S": "MID"}, "department": {"S": "Operations"},
            "currentStage": {"S": stage}, "stageEnteredAt": {"S": now}, "status": {"S": "ACTIVE"},
            "slaStatus": {"S": "ON_TRACK"}, "createdAt": {"S": now}, "appliedDate": {"S": now},
            "hiringManagerId": {"S": OTHER_HIRING_MANAGER}, "seed": {"S": SEED_TAG},
        }
        for k, v in extra.items():
            item[k] = {"S": v}
        ddb.put_item(TableName=STATE_TABLE, Item=item)
        written += 1
    ddb.put_item(TableName=STATE_TABLE, Item={
        "PK": {"S": f"CANDIDATE#{REC03_CANDIDATES[0][0]}"}, "SK": {"S": f"INTERVIEW#{REC03_INTERVIEW}"},
        "interviewId": {"S": REC03_INTERVIEW}, "candidateId": {"S": REC03_CANDIDATES[0][0]}, "tenant_id": {"S": tenant_id},
        "interviewType": {"S": "HR_SCREEN"}, "status": {"S": "SCHEDULED"}, "scheduledAt": {"S": "2026-11-20T09:00:00.000Z"},
        "votesRequired": {"N": "0"}, "votesSubmitted": {"N": "0"}, "panelMemberIds": {"L": []},
        "createdAt": {"S": now}, "seed": {"S": SEED_TAG},
    })
    return written + 1


# REC-04: the roles and candidates the hiring board reads on pepla-dev (REC-UI-01 AC-13, cards/rec-ui-01.md). Fixed ids, written
# again on every run, so whatever a dev run did to them (a candidate moved or Not hired, a history row, a role closed) is put back.
# The manager login is the hiring manager of Senior accountant only, and of no seeded candidate (REC-01 AC-9 counts its candidates).
ROLES_TABLE = "talent-flow-roles"
REC04_ROLES = [
    # (role id, title, department, level, hiring manager is the manager login)
    ("role-seed-rec04-fleet-controller", "Fleet controller", "Operations", "MID", False),
    ("role-seed-rec04-warehouse-supervisor", "Warehouse supervisor", "Operations", "SENIOR", False),
    ("role-seed-rec04-senior-accountant", "Senior accountant", "Finance", "SENIOR", True),
]
REC04_PANEL = {"JUNIOR": 2, "MID": 3, "SENIOR": 4}
REC04_CRITERIA = [("technical", "Technical"), ("communication", "Communication"), ("culturalFit", "Cultural fit"), ("problemSolving", "Problem solving")]
REC04_CANDIDATES = [
    # (candidate id, first, last, role id, stage, extra)
    ("CAND-SEEDREC040000000000001", "Amahle", "Dlamini", REC04_ROLES[0][0], "APPLIED", {}),
    ("CAND-SEEDREC040000000000002", "Tariro", "Moyo", REC04_ROLES[0][0], "SCREENING", {}),
    ("CAND-SEEDREC040000000000003", "Ayanda", "Mkhize", REC04_ROLES[0][0], "SCREENING", {}),
    ("CAND-SEEDREC040000000000004", "Tendai", "Ncube", REC04_ROLES[0][0], "INTERVIEW", {}),
    ("CAND-SEEDREC040000000000005", "Bongani", "Mthembu", REC04_ROLES[0][0], "INTERVIEW", {}),
    ("CAND-SEEDREC040000000000006", "Kagiso", "Molefe", REC04_ROLES[0][0], "OFFER", {}),
    ("CAND-SEEDREC040000000000007", "Nomvula", "Zulu", REC04_ROLES[0][0], "NOT_HIRED", {"reason_code": "WITHDREW", "decided_by_kind": "PERSON"}),
    ("CAND-SEEDREC040000000000008", "Farai", "Moyo", REC04_ROLES[0][0], "NOT_HIRED", {"reason_code": "NOT_RIGHT_SKILLS", "decided_by_kind": "PERSON"}),
    ("CAND-SEEDREC040000000000009", "Mpho", "Sithole", REC04_ROLES[1][0], "NOT_HIRED", {"status": "REJECTED", "decided_by_kind": "OLD_SYSTEM"}),
    # A live (not Not hired) candidate on a second role, so the Candidates list on pepla-dev shows more than one role (REC-UI-02 AC-15).
    # Warehouse supervisor is not the manager login's role and every row here names the other hiring manager, so REC-01 AC-9 still counts one.
    ("CAND-SEEDREC040000000000010", "Lerato", "Khumalo", REC04_ROLES[1][0], "APPLIED", {}),
]


def seed_rec04(ddb, tenant_id: str, manager_sub: str) -> int:
    """Write the REC-04 roles and candidates fresh, and remove the roles a dev run opened. Idempotent."""
    if not manager_sub:
        print("warning: the manager login has no sub; the REC-04 roles were not written")
        return 0
    now = "2026-11-10T08:00:00.000Z"
    written = 0
    # Roles the REC-04 dev test opened (and closed) on an earlier run.
    kwargs = {"TableName": ROLES_TABLE, "KeyConditionExpression": "pk = :pk AND begins_with(sk, :r)",
              "ExpressionAttributeValues": {":pk": {"S": f"TENANT#{tenant_id}"}, ":r": {"S": "ROLE#"}}}
    while True:
        page = ddb.query(**kwargs)
        for item in page.get("Items", []):
            if item.get("job_title", {}).get("S", "").startswith("REC-04 dev check") and item.get("tenant_id", {}).get("S") == tenant_id:
                ddb.delete_item(TableName=ROLES_TABLE, Key={"pk": item["pk"], "sk": item["sk"]})
        if "LastEvaluatedKey" not in page:
            break
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]
    roles = {}
    for rid, title, dept, level, mine in REC04_ROLES:
        roles[rid] = (title, level)
        ddb.put_item(TableName=ROLES_TABLE, Item={
            "pk": {"S": f"TENANT#{tenant_id}"}, "sk": {"S": f"ROLE#{rid}"}, "tenant_id": {"S": tenant_id}, "role_id": {"S": rid},
            "job_title": {"S": title}, "department": {"S": dept}, "level": {"S": level},
            "hiring_manager_id": {"S": manager_sub if mine else OTHER_HIRING_MANAGER},
            "criteria": {"L": [{"M": {"key": {"S": k}, "label": {"S": l}}} for k, l in REC04_CRITERIA]},
            "panel_size": {"N": str(REC04_PANEL[level])}, "status": {"S": "OPEN"}, "opened_at": {"S": now},
            "opened_by": {"S": "seed-dev"}, "legacy": {"BOOL": False}, "seed": {"S": SEED_TAG},
        })
        written += 1
    for cid, first, last, rid, stage, extra in REC04_CANDIDATES:
        pk = f"CANDIDATE#{cid}"
        stale = ddb.query(TableName=STATE_TABLE, KeyConditionExpression="PK = :pk AND begins_with(SK, :p)",
                          ExpressionAttributeValues={":pk": {"S": pk}, ":p": {"S": "STAGE#"}}, ProjectionExpression="PK, SK")
        for item in stale.get("Items", []):
            ddb.delete_item(TableName=STATE_TABLE, Key={"PK": item["PK"], "SK": item["SK"]})
        title, level = roles[rid]
        item = {
            "PK": {"S": pk}, "SK": {"S": "SAGA"},
            "GSI1PK": {"S": f"TENANT#{tenant_id}"}, "GSI1SK": {"S": f"SAGA#{now}#{cid}"},
            "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id}, "role_id": {"S": rid},
            "firstName": {"S": first}, "lastName": {"S": last},
            "email": {"S": f"pepla-demo-{first.lower()}.{last.lower()}@{MAIL_DOMAIN}"},
            "positionTitle": {"S": title}, "positionLevel": {"S": level}, "department": {"S": "Operations"},
            "currentStage": {"S": stage}, "stageEnteredAt": {"S": now}, "status": {"S": "ACTIVE"},
            "slaStatus": {"S": "ON_TRACK"}, "createdAt": {"S": now}, "appliedDate": {"S": now},
            "hiringManagerId": {"S": OTHER_HIRING_MANAGER}, "seed": {"S": SEED_TAG},
        }
        for k, v in extra.items():
            item[k] = {"S": v}
        ddb.put_item(TableName=STATE_TABLE, Item=item)
        written += 1
        if stage == "OFFER":
            ddb.put_item(TableName=STATE_TABLE, Item={
                "PK": {"S": pk}, "SK": {"S": "OFFER"}, "offerId": {"S": f"OFFER#{cid}"}, "candidateId": {"S": cid},
                "tenant_id": {"S": tenant_id}, "state": {"S": "OFFER_SENT"}, "positionLevel": {"S": level},
                "createdAt": {"S": now}, "updatedAt": {"S": now}, "seed": {"S": SEED_TAG},
            })
            written += 1
    return written


# TEN-04: the rows company A owns that the company B walk aims at. The ids are the ones in
# pepla-web/e2e/acceptance/support/ten-04/dev-ids.json; the word TEN04A is what the walk looks for in an answer.
# Written with put_item on every run, with A's company on each (Terraform never manages table data, and the seed must
# not wipe tenant_id: PR 374). A table pepla-dev does not have is skipped with a warning.
TEN04 = {
    "candidate": "CAND-01TEN04AAAAAAAAAAAAAAA1",
    "interview": "iv-ten04-a-0001",
    # A tile is not a stored row: its id is the candidate plus a rule, and the tile routes check the candidate is the caller's.
    "tile": "tile-CAND-01TEN04AAAAAAAAAAAAAAA1-RULE-SLA-002",
    "config": "cfg-ten04-a-0001",
    "itTask": "task-ten04-a-0001",
    "bundle": "bundle-ten04-a-0001",
    "notification": "NOTIF#2026-11-10T08:00:00.000Z#notif-ten04-a-0001",
    "action": "act-ten04-a-0001",
    # REC-13 (ten-04.11): a role of company A the walk's other-company caller tries to read, close and change. Nothing else changes it.
    "role": "role-ten04-a-0001",
}


def seed_ten04_rows(ddb, tenant_id: str, tf_sub: str) -> int:
    now = "2026-11-10T08:00:00.000Z"
    cid = TEN04["candidate"]
    t = {"S": tenant_id}
    config_type = "TEN04A_" + TEN04["config"]
    rows = [
        ("talent-flow-state", {
            "PK": {"S": f"CANDIDATE#{cid}"}, "SK": {"S": "SAGA"}, "GSI1PK": {"S": f"TENANT#{tenant_id}"},
            "GSI1SK": {"S": f"SAGA#{now}"}, "tenant_id": t, "candidateId": {"S": cid},
            "firstName": {"S": "TEN04A"}, "lastName": {"S": "Demo-Candidate"}, "email": {"S": "ten04a@example.com"},
            "phone": {"S": "0800000000"}, "positionTitle": {"S": "TEN04A Baker"}, "positionLevel": {"S": "JUNIOR"},
            "department": {"S": "Operations"}, "currentStage": {"S": "APPLICATION_REVIEW"},
            "stageEnteredAt": {"S": now}, "status": {"S": "ACTIVE"}, "slaStatus": {"S": "ON_TRACK"},
            "appliedDate": {"S": now}, "createdAt": {"S": now}, "seed": {"S": SEED_TAG},
        }),
        ("talent-flow-state", {
            "PK": {"S": f"CANDIDATE#{cid}"}, "SK": {"S": f"INTERVIEW#{TEN04['interview']}"}, "tenant_id": t,
            "candidateId": {"S": cid}, "interviewId": {"S": TEN04["interview"]}, "interviewType": {"S": "HR_SCREEN"},
            "status": {"S": "SCHEDULED"}, "panelMemberIds": {"L": []}, "scheduledAt": {"S": "2026-12-01T09:00:00.000Z"},
            "notes": {"S": "TEN04A"}, "createdAt": {"S": now}, "seed": {"S": SEED_TAG},
        }),
        ("talent-flow-state", {
            "PK": {"S": f"CANDIDATE#{cid}"}, "SK": {"S": "OFFER"}, "tenant_id": t, "tenantId": t,
            "offerId": {"S": f"OFFER#{cid}"}, "candidateId": {"S": cid}, "state": {"S": "OFFER_CREATED"},
            "positionLevel": {"S": "JUNIOR"}, "role": {"S": "TEN04A Baker"}, "department": {"S": "Operations"},
            "approvalChain": {"L": []}, "currentApprovalStep": {"N": "0"}, "interactionLog": {"L": []},
            "createdAt": {"S": now}, "updatedAt": {"S": now},
        }),
        ("talent-flow-config", {
            "PK": {"S": f"TENANT#{tenant_id}"}, "SK": {"S": f"CONFIG#{config_type}#v1"},
            "GSI1PK": {"S": f"TENANT#{tenant_id}#ACTIVE"}, "GSI1SK": {"S": f"CONFIG#{config_type}"},
            "tenant_id": t, "configType": {"S": config_type}, "version": {"N": "1"},
            "isActive": {"BOOL": True}, "data": {"M": {"note": {"S": "TEN04A"}}}, "createdAt": {"S": now},
        }),
        ("it-tasks", {
            "taskId": {"S": TEN04["itTask"]}, "tenant_id": t, "candidateId": {"S": cid},
            "title": {"S": "TEN04A laptop"}, "status": {"S": "PENDING"}, "queue": {"S": "Hardware"},
            "createdAt": {"S": now}, "seed": {"S": SEED_TAG},
        }),
        ("provisioning-bundles", {
            "bundleId": {"S": TEN04["bundle"]}, "tenant_id": t, "candidateId": {"S": cid},
            "candidateName": {"S": "TEN04A Demo-Candidate"}, "candidateRole": {"S": "Baker"},
            "startDate": {"S": "2026-12-01"}, "status": {"S": "DRAFT"}, "items": {"L": []},
            "createdAt": {"S": now}, "seed": {"S": SEED_TAG},
        }),
        ("talent-flow-pending-actions", {
            "actionId": {"S": TEN04["action"]}, "tenant_id": t, "candidateId": {"S": cid},
            "status": {"S": "PENDING"}, "actionType": {"S": "TEN04A"}, "createdAt": {"S": now}, "seed": {"S": SEED_TAG},
        }),
    ]
    rows.append(("talent-flow-roles", {
        "pk": {"S": f"TENANT#{tenant_id}"}, "sk": {"S": f"ROLE#{TEN04['role']}"}, "tenant_id": t, "role_id": {"S": TEN04["role"]},
        "job_title": {"S": "TEN04A Walk role"}, "department": {"S": "Operations"}, "level": {"S": "MID"},
        "hiring_manager_id": {"S": tf_sub or "ten04-no-manager"}, "criteria": {"L": [{"M": {"key": {"S": "technical"}, "label": {"S": "Technical"}}}]},
        "panel_size": {"N": "3"}, "status": {"S": "OPEN"}, "opened_at": {"S": now}, "opened_by": {"S": "seed-dev"}, "legacy": {"BOOL": False},
    }))
    if tf_sub:
        rows.append(("talent-flow-notifications", {
            "PK": {"S": f"USER#{tf_sub}"}, "SK": {"S": TEN04["notification"]}, "tenant_id": t,
            "title": {"S": "TEN04A"}, "read": {"BOOL": False}, "createdAt": {"S": now},
        }))
    written = 0
    for table, item in rows:
        try:
            ddb.put_item(TableName=table, Item=item)
            written += 1
        except ddb.exceptions.ResourceNotFoundException:
            print(f"warning: pepla-dev has no table {table}; a TEN-04 row was not written")
    return written


def remove_foreign_bundles(ddb, founding_tenant: str) -> int:
    """TEN-04.2: earlier walks left a bundle of another company that holds the founding company's seeded candidate.
    The route now refuses that, so such a row is stale test data. Found by a Query of the byCandidateId index (never a Scan),
    deleted by its own key, only while it still carries the same company and candidate (a changed row is left alone).
    Dev only: main() exits unless the account is pepla-dev, before anything runs. Counts only in the output."""
    removed = 0
    cid = TEN04["candidate"]
    kwargs = {
        "TableName": "provisioning-bundles", "IndexName": "byCandidateId",
        "KeyConditionExpression": "candidateId = :c", "FilterExpression": "tenant_id <> :f",
        "ExpressionAttributeValues": {":c": {"S": cid}, ":f": {"S": founding_tenant}},
    }
    while True:
        res = ddb.query(**kwargs)
        for item in res.get("Items", []):
            try:
                ddb.delete_item(
                    TableName="provisioning-bundles", Key={"bundleId": item["bundleId"]},
                    ConditionExpression="tenant_id = :t AND candidateId = :c",
                    ExpressionAttributeValues={":t": item["tenant_id"], ":c": {"S": cid}})
                removed += 1
            except ClientError as e:
                if e.response["Error"]["Code"] != "ConditionalCheckFailedException":
                    raise
        if not res.get("LastEvaluatedKey"):
            return removed
        kwargs["ExclusiveStartKey"] = res["LastEvaluatedKey"]


def reset_persona(ddb, tenant_id: str, employee_sub: str) -> tuple[int, int]:
    """The employee test login's own row, back to a clean start: stage INVITED, no documents, no accepted notice.
    The seed runs it once; the dev E2E workflow runs it again before the one test that needs the clean start
    (ONB-10 AC-8), because ONB-07 and ONB-08 upload and accept the persona's required documents earlier in the run."""
    ddb.put_item(TableName="employees", Item=employee_item(
        EMPLOYEE_ID, "Sipho", "Demo-Starter", login("employee"),
        "Operations", "New Starter", "INVITED", tenant_id=tenant_id, owner_sub=employee_sub))
    return reset_employee_documents(ddb, EMPLOYEE_ID), reset_employee_consents(ddb, EMPLOYEE_ID)


# NH-389: company B's six people (invented test data), written with employee_item and company B's HR.
COMPANY_B_PEOPLE = [
    ("Kagiso", "Molefe", "Operations", "Sales Consultant", "INVITED"),
    ("Grace", "Banda", "Drivers", "Driver", "ACTIVE"),
    ("Sipho", "Ndlovu", "Dispatch", "Shift Supervisor", "ACTIVE"),
    ("Nomsa", "Khoza", "Dispatch", "Dispatcher", "ONBOARDED"),
    ("Pule", "Sithole", "Warehouse", "Warehouse Lead", "DOCUMENTS_SUBMITTED"),
    ("Lindiwe", "Zungu", "Finance", "Fleet Accountant", "ACTIVE"),
]


def seed_company_b_people(ddb) -> int:
    hr = NALEKO_PERSONAS["hr-b"]["attrs"]
    for first, last, dept, title, stage in COMPANY_B_PEOPLE:
        email = f"pepla-demo-b-{first.lower()}.{last.lower()}@{MAIL_DOMAIN}"
        item = employee_item(str(uuid.uuid5(NS, email)), first, last, email, dept, title, stage, tenant_id=SECOND_TENANT_ID)
        item["hr_staff_id"] = {"S": hr["custom:staff_id"]}
        item["hr_staff_name"] = {"S": f"{hr['given_name']} {hr['family_name']}"}
        item["hr_staff_email"] = {"S": login("hr-b")}
        ddb.put_item(TableName="employees", Item=item)
    return len(COMPANY_B_PEOPLE)


# ONB-22: the person and the documents the agent walk reads. The test person is a robot (test-domain email), so the
# summary and the risk check never reach the model. Company B has one waiting document of its own, for the 404 check.
ONB22_EMAIL = "onb22.agent.test@blackhole.postmarkapp.com"
ONB22_EMPLOYEE_ID = str(uuid.uuid5(NS, ONB22_EMAIL))
ONB22_DOCUMENT = "doc-onb22-0001"
ONB22_DOCUMENT_B = "doc-onb22-b-0001"


def seed_onb22(ddb, tenant_id: str) -> int:
    """A new person with one bank letter waiting for HR whose check is Matches, and company B's own waiting document."""
    written = 0
    for tid, eid, email, doc_id, first in ((tenant_id, ONB22_EMPLOYEE_ID, ONB22_EMAIL, ONB22_DOCUMENT, "Agent"),
                                           (SECOND_TENANT_ID, str(uuid.uuid5(NS, "onb22.b.test@blackhole.postmarkapp.com")),
                                            "onb22.b.test@blackhole.postmarkapp.com", ONB22_DOCUMENT_B, "Other")):
        ddb.put_item(TableName="employees", Item=employee_item(eid, first, "Walk-Test", email, "Operations", "New Starter", "ACTIVE", tenant_id=tid))
        reset_employee_documents(ddb, eid)
        vid = str(uuid.uuid5(NS, f"verification:{doc_id}"))
        ddb.put_item(TableName="document-verification", Item={
            "verificationId": {"S": vid}, "employeeId": {"S": eid}, "documentId": {"S": doc_id},
            "documentType": {"S": "BANK_CONFIRMATION"}, "confidence": {"N": "96"}, "decision": {"S": "MANUAL_REVIEW"},
            "check": {"S": "MATCHES"}, "createdAt": {"S": "2026-11-17T08:00:00Z"}, "seed": {"S": SEED_TAG}, "tenant_id": {"S": tid},
        })
        ddb.put_item(TableName="documents", Item={
            "employee_id": {"S": eid}, "document_id": {"S": doc_id}, "document_type": {"S": "BANK_CONFIRMATION"},
            "file_name": {"S": "bank_confirmation.pdf"}, "s3_key": {"S": sample_key(eid, doc_id)},
            "upload_timestamp": {"S": "2026-11-17T08:00:00Z"}, "ocr_status": {"S": "MANUAL_REVIEW"},
            "verification_id": {"S": vid}, "seed": {"S": SEED_TAG}, "tenant_id": {"S": tid},
        })
        written += 2
    return written


def seed_rec07(ddb, tenant_id: str, panel_subs: tuple, manager_sub: str) -> int:
    """REC-07: put the scoring interview, its guest link and company B's forged link back every run (cards/rec-07.md, "REC-07 dev seed").

    Votes the last run left are removed, the link is unused again, so the dev check can score each time. Idempotent.
    """
    ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "rec-07" / "dev-ids.json").read_text())
    if not manager_sub or len(panel_subs) < 2 or not all(panel_subs):
        print("warning: the manager or a panel login has no sub; the REC-07 rows were not written")
        return 0
    now = "2026-11-10T08:00:00.000Z"
    expires = time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() + 7 * 86400))
    ttl = int(time.time()) + 7 * 86400
    criteria = {"L": [{"M": {"key": {"S": k}, "label": {"S": label}}} for k, label in REC04_CRITERIA]}
    written = 0

    # The list is read oldest first, so the later date in GSI1SK puts these candidates last: REC-01 AC-9 takes the first candidate that is not the manager's.
    def candidate(cid: str, tid: str, first: str, last: str, iv_id: str, panel: list, hm: str) -> None:
        pk = f"CANDIDATE#{cid}"
        # INT-01: a vote leaves two rows, VOTE# (the scores) and VOTED# (the one-vote guard); both go, or the next run is told ALREADY_SCORED.
        for prefix in ("VOTE#", "VOTED#"):
            stale = ddb.query(TableName=STATE_TABLE, KeyConditionExpression="PK = :pk AND begins_with(SK, :p)",
                              ExpressionAttributeValues={":pk": {"S": pk}, ":p": {"S": prefix}}, ProjectionExpression="PK, SK")
            for item in stale.get("Items", []):
                ddb.delete_item(TableName=STATE_TABLE, Key={"PK": item["PK"], "SK": item["SK"]})
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": pk}, "SK": {"S": "SAGA"},
            "GSI1PK": {"S": f"TENANT#{tid}"}, "GSI1SK": {"S": f"SAGA#2026-12-31T00:00:00.000Z#{cid}"},
            "candidateId": {"S": cid}, "tenant_id": {"S": tid},
            "firstName": {"S": first}, "lastName": {"S": last},
            "email": {"S": f"pepla-demo-{first.lower()}.{last.lower()}@{MAIL_DOMAIN}"},
            "positionTitle": {"S": "Demo role"}, "positionLevel": {"S": "MID"}, "department": {"S": "Operations"},
            "currentStage": {"S": "INTERVIEW"}, "stageEnteredAt": {"S": now}, "status": {"S": "ACTIVE"},
            "slaStatus": {"S": "ON_TRACK"}, "createdAt": {"S": now}, "appliedDate": {"S": now},
            "hiringManagerId": {"S": hm}, "seed": {"S": SEED_TAG},
        })
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": pk}, "SK": {"S": f"INTERVIEW#{iv_id}"},
            "interviewId": {"S": iv_id}, "candidateId": {"S": cid}, "tenant_id": {"S": tid},
            "interviewType": {"S": "HR_SCREEN"}, "status": {"S": "SCHEDULED"}, "scheduledAt": {"S": "2026-11-20T09:00:00.000Z"},
            "votesRequired": {"N": str(len(panel))}, "votesSubmitted": {"N": "0"},
            "panelMemberIds": {"L": [{"S": p} for p in panel]}, "criteria_snapshot": criteria,
            "PANEL_FEEDBACK_PENDING_COUNT": {"N": str(len(panel))}, "PANEL_SPLIT_FLAG": {"BOOL": False},
            "createdAt": {"S": now}, "seed": {"S": SEED_TAG},
        })

    def link(token: str, link_tid: str, cid: str, iv_id: str) -> None:
        h = hashlib.sha256(token.encode()).hexdigest()
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": f"SCORING_LINK#{h}"}, "SK": {"S": "META"}, "token_hash": {"S": h}, "tenant_id": {"S": link_tid},
            "interview_id": {"S": iv_id}, "candidate_id": {"S": cid}, "guest_email": {"S": f"pepla-demo-guest@{MAIL_DOMAIN}"},
            "expires_at": {"S": expires}, "used_at": {"NULL": True}, "created_at": {"S": now}, "ttl": {"N": str(ttl)}, "seed": {"S": SEED_TAG},
        })

    # REC-01 AC-9 (locked) says the manager login lists exactly one candidate, the one it is hiring for, so this candidate belongs to the
    # other hiring manager. The manager login sits on the panel as a third member so it can still open the sheet (it sees its own vote only).
    candidate(ids["candidate"], tenant_id, "Rec", "Seed-Score", ids["interview"], list(panel_subs[:2]) + [manager_sub], OTHER_HIRING_MANAGER)
    link(ids["guestToken"], tenant_id, ids["candidate"], ids["interview"])
    written += 3
    # REC-15 step D (lock check F-1): one history row by a company A login, so the dev check sees a name in the history. The row carries
    # company A's tenant_id (the history read drops a row that does not), and `by` is the IT login's sub. That login has no Member row of its own, so its name comes through the legacy-company rule (LEGACY_TENANT_ID on getCandidateEvents is company A on dev).
    stale = ddb.query(TableName=STATE_TABLE, KeyConditionExpression="PK = :pk AND begins_with(SK, :p)",
                      ExpressionAttributeValues={":pk": {"S": f"CANDIDATE#{ids['candidate']}"}, ":p": {"S": "STAGE#"}}, ProjectionExpression="PK, SK")
    for item in stale.get("Items", []):
        ddb.delete_item(TableName=STATE_TABLE, Key={"PK": item["PK"], "SK": item["SK"]})
    ddb.put_item(TableName=STATE_TABLE, Item={
        "PK": {"S": f"CANDIDATE#{ids['candidate']}"}, "SK": {"S": f"STAGE#{now}#INTERVIEW"},
        "candidateId": {"S": ids["candidate"]}, "tenant_id": {"S": tenant_id}, "from": {"S": "APPLIED"}, "to": {"S": "INTERVIEW"},
        "by": {"S": panel_subs[1]}, "by_kind": {"S": "PERSON"}, "at": {"S": now}, "recordType": {"S": "STAGE_HISTORY"}, "seed": {"S": SEED_TAG},
    })
    written += 1
    # Company B's candidate and interview, and a link row that names company A for B's interview (the dev form of AC-7's forged row).
    b_candidate, b_interview = "CAND-REC07DEVBBBBBBBBBBBBBB1", "iv-rec07-dev-b-1"
    candidate(b_candidate, SECOND_TENANT_ID, "Rec", "Seed-ScoreB", b_interview, [OTHER_HIRING_MANAGER], OTHER_HIRING_MANAGER)
    link(ids["crossCompanyToken"], tenant_id, b_candidate, b_interview)
    return written + 3


def seed_int_ui04(ddb, tenant_id: str, b_tenant_id: str) -> int:
    """INT-UI-04 (NH-273): the guest page before the interview (cards/int-ui-04.md, "INT-UI-04 dev seed"), put back every run.

    One company A candidate with no GSI1 keys (never on a board or list), three interviews (future, past, cancelled), an unused
    guest link for each, and company B's link to the future interview (the mirror of seed_rec07's crossCompanyToken). Idempotent.
    """
    ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "int-ui-04" / "dev-ids.json").read_text())
    iso = lambda t: time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(t))
    now_s = time.time()
    now = iso(now_s)
    future_s = int((now_s + 3 * 86400) // 60) * 60
    past_s = int(now_s - 3600)
    future, past = iso(future_s), iso(past_s)
    criteria = {"L": [{"M": {"key": {"S": k}, "label": {"S": label}}} for k, label in REC04_CRITERIA]}
    cid = ids["candidate"]
    pk = f"CANDIDATE#{cid}"
    stale = ddb.query(TableName=STATE_TABLE, KeyConditionExpression="PK = :pk", ExpressionAttributeValues={":pk": {"S": pk}}, ProjectionExpression="PK, SK")
    for item in stale.get("Items", []):
        ddb.delete_item(TableName=STATE_TABLE, Key={"PK": item["PK"], "SK": item["SK"]})
    # No GSI1 keys: the link read gets the SAGA by key, and no board, list or count sees it.
    ddb.put_item(TableName=STATE_TABLE, Item={
        "PK": {"S": pk}, "SK": {"S": "SAGA"}, "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id},
        "firstName": {"S": "Int"}, "lastName": {"S": "Seed-Guest"}, "email": {"S": f"pepla-demo-int.seed-guest@{MAIL_DOMAIN}"},
        "positionTitle": {"S": "Demo role"}, "currentStage": {"S": "INTERVIEW"}, "status": {"S": "ACTIVE"},
        "createdAt": {"S": now}, "seed": {"S": SEED_TAG},
    })
    panel = "int-ui-04-seed-panel-member"  # a made-up id, not a test login: no feedback-due row, no task for anyone
    written = 1
    for iv_id, at, status in ((ids["futureInterview"], future, "SCHEDULED"), (ids["pastInterview"], past, "SCHEDULED"), (ids["cancelledInterview"], future, "CANCELLED")):
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": pk}, "SK": {"S": f"INTERVIEW#{iv_id}"}, "interviewId": {"S": iv_id}, "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id},
            "interviewType": {"S": "TECHNICAL"}, "status": {"S": status}, "scheduledAt": {"S": at},
            "votesRequired": {"N": "1"}, "votesSubmitted": {"N": "0"}, "panelMemberIds": {"L": [{"S": panel}]}, "criteria_snapshot": criteria,
            "createdAt": {"S": now}, "seed": {"S": SEED_TAG},
        })
        written += 1

    def link(token: str, link_tid: str, iv_id: str, at_s: int) -> None:
        h = hashlib.sha256(token.encode()).hexdigest()
        expires_t = at_s + 7 * 86400
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": f"SCORING_LINK#{h}"}, "SK": {"S": "META"}, "token_hash": {"S": h}, "tenant_id": {"S": link_tid},
            "interview_id": {"S": iv_id}, "candidate_id": {"S": cid}, "guest_email": {"S": f"pepla-demo-guest@{MAIL_DOMAIN}"},
            "expires_at": {"S": iso(expires_t)}, "used_at": {"NULL": True}, "created_at": {"S": now}, "ttl": {"N": str(int(expires_t))}, "seed": {"S": SEED_TAG},
        })

    link(ids["futureToken"], tenant_id, ids["futureInterview"], future_s)
    link(ids["pastToken"], tenant_id, ids["pastInterview"], past_s)
    link(ids["cancelledToken"], tenant_id, ids["cancelledInterview"], future_s)
    # Company B's link row, pointing at company A's candidate and future interview: the read refuses it with the one 410.
    link(ids["crossCompanyFutureToken"], b_tenant_id, ids["futureInterview"], future_s)
    return written + 4


def seed_rec_ui_03(ddb, tenant_id: str, panel_sub: str) -> int:
    """REC-UI-03 step 3: the read-only interview "REC-UI-03.3 read" (cards/rec-ui-03.md, "REC-UI-03 step 3 dev seed"), put back every run.

    No test votes on it, but both row kinds a vote leaves (VOTE# and VOTED#) are removed anyway, and the counters are put back. Idempotent.
    """
    ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "rec-ui-03-read" / "dev-ids.json").read_text())
    if not panel_sub:
        print("warning: the panel login has no sub; the REC-UI-03 rows were not written")
        return 0
    now = "2026-11-10T08:00:00.000Z"
    started = time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 86400))
    cid, iv_id = ids["candidate"], ids["interview"]
    pk = f"CANDIDATE#{cid}"
    for prefix in ("VOTE#", "VOTED#"):
        stale = ddb.query(TableName=STATE_TABLE, KeyConditionExpression="PK = :pk AND begins_with(SK, :p)",
                          ExpressionAttributeValues={":pk": {"S": pk}, ":p": {"S": prefix}}, ProjectionExpression="PK, SK")
        for item in stale.get("Items", []):
            ddb.delete_item(TableName=STATE_TABLE, Key={"PK": item["PK"], "SK": item["SK"]})
    ddb.put_item(TableName=STATE_TABLE, Item={
        "PK": {"S": pk}, "SK": {"S": "SAGA"},
        "GSI1PK": {"S": f"TENANT#{tenant_id}"}, "GSI1SK": {"S": f"SAGA#2026-12-31T00:00:00.000Z#{cid}"},
        "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id},
        "firstName": {"S": "Rec"}, "lastName": {"S": "Seed-Read"},
        "email": {"S": f"pepla-demo-rec.seed-read@{MAIL_DOMAIN}"},
        "positionTitle": {"S": "Demo role"}, "positionLevel": {"S": "MID"}, "department": {"S": "Operations"},
        "currentStage": {"S": "INTERVIEW"}, "stageEnteredAt": {"S": now}, "status": {"S": "ACTIVE"},
        "slaStatus": {"S": "ON_TRACK"}, "createdAt": {"S": now}, "appliedDate": {"S": now},
        "hiringManagerId": {"S": OTHER_HIRING_MANAGER}, "seed": {"S": SEED_TAG},
    })
    ddb.put_item(TableName=STATE_TABLE, Item={
        "PK": {"S": pk}, "SK": {"S": f"INTERVIEW#{iv_id}"},
        "interviewId": {"S": iv_id}, "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id},
        "interviewType": {"S": "TECHNICAL"}, "status": {"S": "SCHEDULED"}, "scheduledAt": {"S": started},
        "votesRequired": {"N": "1"}, "votesSubmitted": {"N": "0"},
        "panelMemberIds": {"L": [{"S": panel_sub}]},
        "criteria_snapshot": {"L": [{"M": {"key": {"S": k}, "label": {"S": label}}} for k, label in REC04_CRITERIA]},
        "PANEL_FEEDBACK_PENDING_COUNT": {"N": "1"}, "PANEL_SPLIT_FLAG": {"BOOL": False},
        "createdAt": {"S": now}, "seed": {"S": SEED_TAG},
    })
    return 2


def seed_int01(ddb, tenant_id: str, panel_subs: tuple) -> int:
    """INT-01: the dev candidate, a past interview booked the new way (two panel logins and a guest link in the R-21 format) and a
    future one. Everything the last run left on the candidate is removed first, so each run starts the same. Idempotent."""
    ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "int-01" / "dev-ids.json").read_text())
    if len(panel_subs) < 2 or not all(panel_subs):
        print("warning: a panel login has no sub; the INT-01 rows were not written")
        return 0
    cid = ids["candidate"]
    pk = f"CANDIDATE#{cid}"
    now_s = time.time()
    iso = lambda t: time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(t))
    past_at, future_at = iso(now_s - 3600), iso(now_s + 3 * 86400)
    expires = iso(now_s - 3600 + 7 * 86400)
    # INT-01.4: close the feedback-due rows the delete below orphans (put_item to DONE, never delete).
    people = set(panel_subs)
    for page in ddb.get_paginator("query").paginate(TableName=STATE_TABLE, KeyConditionExpression="PK = :pk AND begins_with(SK, :p)",
                                                     ExpressionAttributeValues={":pk": {"S": pk}, ":p": {"S": "INTERVIEW#"}},
                                                     ProjectionExpression="SK, interviewId, panelMemberIds"):
        for item in page.get("Items", []):
            people.update(m.get("S") for m in item.get("panelMemberIds", {}).get("L", []) if m.get("S"))
    keep_ivs = {ids["pastInterview"], ids["futureInterview"]}
    closed = 0
    for person in sorted(people):
        for page in ddb.get_paginator("query").paginate(TableName=STATE_TABLE, KeyConditionExpression="PK = :pk AND begins_with(SK, :p)",
                                                         ExpressionAttributeValues={":pk": {"S": f"FEEDBACK_DUE#{tenant_id}#{person}"}, ":p": {"S": f"CANDIDATE#{cid}#INTERVIEW#"}}):
            for row in page.get("Items", []):
                if row.get("state", {}).get("S") != "OPEN" or row["SK"]["S"].split("#INTERVIEW#", 1)[1] in keep_ivs:
                    continue
                ddb.put_item(TableName=STATE_TABLE, Item={**row, "state": {"S": "DONE"}, "done_reason": {"S": "SEED_RESET"}, "updated_at": {"S": iso(time.time())}})
                closed += 1
    print(f"int-01 feedback-due rows closed: {closed}")
    old = ddb.query(TableName=STATE_TABLE, KeyConditionExpression="PK = :pk", ExpressionAttributeValues={":pk": {"S": pk}}, ProjectionExpression="PK, SK")
    for item in old.get("Items", []):
        ddb.delete_item(TableName=STATE_TABLE, Key={"PK": item["PK"], "SK": item["SK"]})
    stamp = iso(now_s - 86400)
    criteria = {"L": [{"M": {"key": {"S": k}, "label": {"S": label}}} for k, label in REC04_CRITERIA]}
    ddb.put_item(TableName=STATE_TABLE, Item={
        "PK": {"S": pk}, "SK": {"S": "SAGA"},
        "GSI1PK": {"S": f"TENANT#{tenant_id}"}, "GSI1SK": {"S": f"SAGA#2026-12-31T00:00:00.000Z#{cid}"},
        "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id}, "firstName": {"S": "Int"}, "lastName": {"S": "Seed-Interview"},
        "email": {"S": f"pepla-demo-int.seed-interview@{MAIL_DOMAIN}"},
        "positionTitle": {"S": "Demo role"}, "positionLevel": {"S": "MID"}, "department": {"S": "Operations"},
        "currentStage": {"S": "INTERVIEW"}, "stageEnteredAt": {"S": stamp}, "status": {"S": "ACTIVE"},
        "slaStatus": {"S": "ON_TRACK"}, "createdAt": {"S": stamp}, "appliedDate": {"S": stamp},
        "hiringManagerId": {"S": OTHER_HIRING_MANAGER}, "seed": {"S": SEED_TAG},
    })
    token_hash = hashlib.sha256(ids["guestToken"].encode()).hexdigest()

    def interview(iv_id: str, kind: str, at: str, guest: bool) -> None:
        item = {
            "PK": {"S": pk}, "SK": {"S": f"INTERVIEW#{iv_id}"}, "interviewId": {"S": iv_id}, "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id},
            "interviewType": {"S": kind}, "status": {"S": "SCHEDULED"}, "scheduledAt": {"S": at}, "length_minutes": {"N": "60"},
            "where": {"S": "ONLINE"}, "video_link": {"S": "https://meet.example.test/int-01-seed"}, "sequence": {"N": "1"},
            "booked_by": {"S": panel_subs[0]}, "booked_at": {"S": stamp}, "votesSubmitted": {"N": "0"},
            "panelMemberIds": {"L": [{"S": p} for p in panel_subs[:2]]}, "criteria_snapshot": criteria, "createdAt": {"S": stamp}, "seed": {"S": SEED_TAG},
        }
        if guest:
            item["guest_link_hash"] = {"S": token_hash}
        ddb.put_item(TableName=STATE_TABLE, Item=item)

    interview(ids["pastInterview"], "HR_SCREEN", past_at, True)
    interview(ids["futureInterview"], "FINAL", future_at, False)
    ddb.put_item(TableName=STATE_TABLE, Item={
        "PK": {"S": f"SCORING_LINK#{token_hash}"}, "SK": {"S": "META"}, "token_hash": {"S": token_hash}, "tenant_id": {"S": tenant_id},
        "interview_id": {"S": ids["pastInterview"]}, "candidate_id": {"S": cid}, "guest_email": {"S": f"pepla-demo-guest@{MAIL_DOMAIN}"},
        "expires_at": {"S": expires}, "used_at": {"NULL": True}, "created_at": {"S": stamp}, "ttl": {"N": str(int(now_s) + 8 * 86400)}, "seed": {"S": SEED_TAG},
    })
    return 4


def seed_rec17(ddb, tenant_id: str, manager_sub: str) -> int:
    """REC-17: the candidates that show the gone-quiet flags on pepla-dev. One quiet set per width (desktop and phone each use their own),
    a strong one (score 4.5), one heard from today, one with an interview booked next week, one old row with no date (made 30 days before the
    go-live day, so it reads from the go-live day and has no flag), and a quiet one of company B's. The ids are known (support/rec-17/dev-ids.json),
    so nothing is scanned: what the last run left on each (rows, flags, drafts, markers) is deleted first, so each run starts the same. Idempotent."""
    ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "rec-17" / "dev-ids.json").read_text())
    tfvars = (pathlib.Path(__file__).resolve().parents[2] / "talent-flow-infra" / "env" / "dev.tfvars").read_text()
    m = re.search(r'last_heard_counts_from\s*=\s*"(\d{4}-\d{2}-\d{2})"', tfvars)
    if not m:
        print("warning: dev.tfvars has no last_heard_counts_from; the REC-17 rows were not written")
        return 0
    go_live = time.mktime(time.strptime(m.group(1), "%Y-%m-%d")) - time.timezone
    now_s = time.time()
    iso = lambda t: time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(t))
    days = 8
    written = 0

    def clear(cid: str) -> None:
        pk = f"CANDIDATE#{cid}"
        old = ddb.query(TableName=STATE_TABLE, KeyConditionExpression="PK = :pk", ExpressionAttributeValues={":pk": {"S": pk}}, ProjectionExpression="PK, SK")
        for item in old.get("Items", []):
            ddb.delete_item(TableName=STATE_TABLE, Key={"PK": item["PK"], "SK": item["SK"]})
        snap = {"PK": {"S": f"TENANT#{tenant_id}#SNAP"}, "SK": {"S": f"CAND#{cid}"}}
        ddb.delete_item(TableName=STATE_TABLE, Key=snap)

    def put(cid: str, tid: str, first: str, last: str, heard_days, score=None, created=None, stage: str = "APPLIED") -> None:
        stamp = iso(created if created is not None else now_s - 20 * 86400)
        item = {
            "PK": {"S": f"CANDIDATE#{cid}"}, "SK": {"S": "SAGA"}, "GSI1PK": {"S": f"TENANT#{tid}"}, "GSI1SK": {"S": f"SAGA#{stamp}#{cid}"},
            "candidateId": {"S": cid}, "tenant_id": {"S": tid}, "firstName": {"S": first}, "lastName": {"S": last},
            "email": {"S": f"pepla-demo-rec17.{last.lower()}@{MAIL_DOMAIN}"}, "positionTitle": {"S": "Demo role"}, "positionLevel": {"S": "MID"},
            "currentStage": {"S": stage}, "stageEnteredAt": {"S": stamp}, "status": {"S": "ACTIVE"}, "slaStatus": {"S": "ON_TRACK"},
            "createdAt": {"S": stamp}, "appliedDate": {"S": stamp}, "hiringManagerId": {"S": manager_sub or OTHER_HIRING_MANAGER}, "seed": {"S": SEED_TAG},
        }
        if heard_days is not None:  # the old row is written without last_heard_from_at (no field), as the old rows are
            item["last_heard_from_at"] = {"S": iso(now_s - heard_days * 86400)}
            item["last_heard_from_source"] = {"S": "APPLIED"}
        if score is not None:
            item["finalScore"] = {"N": str(score)}
        ddb.put_item(TableName=STATE_TABLE, Item=item)

    for cid in ids.values():
        clear(cid)
    put(ids["quietDesktop"], tenant_id, "Quin", "Rec17-Desk", days)
    put(ids["quietPhone"], tenant_id, "Quin", "Rec17-Phone", days)
    put(ids["strong"], tenant_id, "Sam", "Rec17-Strong", days, score=4.5)
    put(ids["today"], tenant_id, "Tia", "Rec17-Today", 0)
    put(ids["future"], tenant_id, "Fay", "Rec17-Future", days, stage="INTERVIEW")
    ddb.put_item(TableName=STATE_TABLE, Item={
        "PK": {"S": f"CANDIDATE#{ids['future']}"}, "SK": {"S": "INTERVIEW#iv-rec17-future"}, "interviewId": {"S": "iv-rec17-future"},
        "candidateId": {"S": ids["future"]}, "tenant_id": {"S": tenant_id}, "interviewType": {"S": "FINAL"}, "status": {"S": "SCHEDULED"},
        "scheduledAt": {"S": iso(now_s + 7 * 86400)}, "sequence": {"N": "1"}, "panelMemberIds": {"L": []}, "createdAt": {"S": iso(now_s - 86400)}, "seed": {"S": SEED_TAG},
    })
    put(ids["oldNoField"], tenant_id, "Olu", "Rec17-Old", None, created=go_live - 30 * 86400)
    put(ids["bQuiet"], SECOND_TENANT_ID, "Bea", "Rec17-B", days)
    written = 8
    return written


def seed_int_ui01(ddb, tenant_id: str, panel_subs: tuple, hr_sub: str) -> int:
    """INT-UI-01: the dev candidate the Interviews tab walk opens (cards/int-ui-01.md, "The dev seed"). Four interviews: booked (future,
    two panel logins), waiting (past, exactly one panel login, no vote: "Waiting on 1 feedback"), done (one vote with the seed comment)
    and cancelled. Stored fields are interviewType and scheduledAt (C-1). Every row under the candidate is removed first. Idempotent."""
    ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "int-ui" / "dev-ids.json").read_text())
    if len(panel_subs) < 2 or not all(panel_subs) or not hr_sub:
        print("warning: a panel or HR login has no sub; the INT-UI-01 rows were not written")
        return 0
    cid = ids["candidate"]
    pk = f"CANDIDATE#{cid}"
    now_s = time.time()
    iso = lambda t: time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(t))
    for page in ddb.get_paginator("query").paginate(TableName=STATE_TABLE, KeyConditionExpression="PK = :pk",
                                                     ExpressionAttributeValues={":pk": {"S": pk}}, ProjectionExpression="PK, SK"):
        for item in page.get("Items", []):
            ddb.delete_item(TableName=STATE_TABLE, Key={"PK": item["PK"], "SK": item["SK"]})
    stamp = iso(now_s - 20 * 86400)
    criteria = {"L": [{"M": {"key": {"S": k}, "label": {"S": label}}} for k, label in REC04_CRITERIA]}
    ddb.put_item(TableName=STATE_TABLE, Item={
        "PK": {"S": pk}, "SK": {"S": "SAGA"},
        "GSI1PK": {"S": f"TENANT#{tenant_id}"}, "GSI1SK": {"S": f"SAGA#2026-12-31T00:00:00.000Z#{cid}"},
        "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id}, "firstName": {"S": ids["firstName"]}, "lastName": {"S": ids["lastName"]},
        "positionTitle": {"S": "Demo role"}, "positionLevel": {"S": "MID"}, "department": {"S": "Operations"},
        "currentStage": {"S": "INTERVIEW"}, "stageEnteredAt": {"S": stamp}, "status": {"S": "ACTIVE"},
        "slaStatus": {"S": "ON_TRACK"}, "createdAt": {"S": stamp}, "hiringManagerId": {"S": OTHER_HIRING_MANAGER}, "seed": {"S": SEED_TAG},
    })
    iv = ids["interviews"]

    def interview(iv_id: str, kind: str, at_s: float, status: str, panel: list, extra: dict) -> None:
        item = {
            "PK": {"S": pk}, "SK": {"S": f"INTERVIEW#{iv_id}"}, "interviewId": {"S": iv_id}, "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id},
            "interviewType": {"S": kind}, "status": {"S": status}, "scheduledAt": {"S": iso(at_s)}, "length_minutes": {"N": "60"},
            "where": {"S": "ONLINE"}, "video_link": {"S": "https://meet.example.test/int-ui-01-seed"}, "sequence": {"N": "1"},
            "booked_by": {"S": hr_sub}, "booked_at": {"S": stamp}, "votesSubmitted": {"N": "0"},
            "panelMemberIds": {"L": [{"S": p} for p in panel]}, "criteria_snapshot": criteria, "createdAt": {"S": stamp}, "seed": {"S": SEED_TAG},
        }
        item.update(extra)
        ddb.put_item(TableName=STATE_TABLE, Item=item)

    interview(iv["booked"], "TECHNICAL", now_s + 7 * 86400, "SCHEDULED", list(panel_subs[:2]), {})
    interview(iv["waiting"], "BEHAVIORAL", now_s - 2 * 86400, "SCHEDULED", [panel_subs[0]], {})
    done_at = now_s - 10 * 86400
    interview(iv["done"], "PHONE_SCREEN", done_at, "COMPLETED", [panel_subs[0]], {"votesSubmitted": {"N": "1"}})
    interview(iv["cancelled"], "FINAL", now_s - 5 * 86400, "CANCELLED", [panel_subs[1]], {
        "closed_reason": {"S": "CANDIDATE_ASKED"}, "closed_by": {"S": hr_sub}, "closed_at": {"S": iso(now_s - 6 * 86400)}})
    voted = iso(done_at + 3600)
    ddb.put_item(TableName=STATE_TABLE, Item={
        "PK": {"S": pk}, "SK": {"S": f"VOTE#{panel_subs[0]}#{voted}#{iv['done']}"}, "voterId": {"S": panel_subs[0]}, "candidateId": {"S": cid},
        "interviewId": {"S": iv["done"]}, "tenant_id": {"S": tenant_id}, "rating": {"S": "YES"}, "createdAt": {"S": voted},
        "scores": {"M": {k: {"N": "4"} for k, _ in REC04_CRITERIA}}, "comment": {"S": ids["comment"]}, "seed": {"S": SEED_TAG},
    })
    return 6


def seed_int_ui02(ddb, tenant_id: str, panel_sub: str, hr_sub: str) -> int:
    """INT-UI-02: one candidate per test width (dev-ids-02.json is keyed by Playwright project; the dev step runs each width once and this
    seed once), each at the Interview stage with one booked PHONE_SCREEN interview 7 days ahead and its IVTYPE guard row, so TECHNICAL is
    free to book. Every row under each candidate, and the scoring links its interviews named, is removed first. Idempotent."""
    all_ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "int-ui" / "dev-ids-02.json").read_text())
    if not panel_sub or not hr_sub:
        print("warning: a panel or HR login has no sub; the INT-UI-02 rows were not written")
        return 0
    now_s = time.time()
    iso = lambda t: time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(t))
    stamp = iso(now_s - 20 * 86400)
    criteria = {"L": [{"M": {"key": {"S": k}, "label": {"S": label}}} for k, label in REC04_CRITERIA]}
    written = 0
    for ids in all_ids.values():
        cid = ids["candidate"]
        pk = f"CANDIDATE#{cid}"
        for page in ddb.get_paginator("query").paginate(TableName=STATE_TABLE, KeyConditionExpression="PK = :pk",
                                                         ExpressionAttributeValues={":pk": {"S": pk}}, ProjectionExpression="PK, SK, guest_link_hash"):
            for item in page.get("Items", []):
                link = item.get("guest_link_hash", {}).get("S")
                if link:
                    ddb.delete_item(TableName=STATE_TABLE, Key={"PK": {"S": f"SCORING_LINK#{link}"}, "SK": {"S": "META"}})
                ddb.delete_item(TableName=STATE_TABLE, Key={"PK": item["PK"], "SK": item["SK"]})
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": pk}, "SK": {"S": "SAGA"},
            "GSI1PK": {"S": f"TENANT#{tenant_id}"}, "GSI1SK": {"S": f"SAGA#2026-12-31T00:00:00.000Z#{cid}"},
            "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id}, "firstName": {"S": ids["firstName"]}, "lastName": {"S": ids["lastName"]},
            "positionTitle": {"S": "Demo role"}, "positionLevel": {"S": "MID"}, "department": {"S": "Operations"},
            "currentStage": {"S": "INTERVIEW"}, "stageEnteredAt": {"S": stamp}, "status": {"S": "ACTIVE"},
            "slaStatus": {"S": "ON_TRACK"}, "createdAt": {"S": stamp}, "hiringManagerId": {"S": OTHER_HIRING_MANAGER}, "seed": {"S": SEED_TAG},
        })
        iv_id = ids["booked"]["id"]
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": pk}, "SK": {"S": f"INTERVIEW#{iv_id}"}, "interviewId": {"S": iv_id}, "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id},
            "interviewType": {"S": "PHONE_SCREEN"}, "status": {"S": "SCHEDULED"}, "scheduledAt": {"S": iso(now_s + 7 * 86400)}, "length_minutes": {"N": "60"},
            "where": {"S": "IN_PERSON"}, "place": {"S": "Durban depot"}, "sequence": {"N": "1"},
            "booked_by": {"S": hr_sub}, "booked_at": {"S": stamp}, "votesSubmitted": {"N": "0"},
            "panelMemberIds": {"L": [{"S": panel_sub}]}, "criteria_snapshot": criteria, "createdAt": {"S": stamp}, "seed": {"S": SEED_TAG},
        })
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": pk}, "SK": {"S": "IVTYPE#PHONE_SCREEN"}, "interviewId": {"S": iv_id}, "v": {"N": "1"}, "tenant_id": {"S": tenant_id}, "seed": {"S": SEED_TAG},
        })
        written += 3
    return written


def seed_int_ui03(ddb, tenant_id: str, panel_sub: str, hr_sub: str) -> int:
    """INT-UI-03: one candidate per test width (dev-ids-03.json is keyed by Playwright project; the dev step runs each width once and this
    seed once), each at the Interview stage with two SCHEDULED interviews the INT-01 way and their IVTYPE guard rows: FINAL 7 days after
    the run (to cancel) and TECHNICAL 2 hours before the run (to mark as done). No guest, no votes. Every row under each candidate, and the
    scoring links its interviews named, is removed first, because each dev run closes both interviews. Idempotent."""
    all_ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "int-ui" / "dev-ids-03.json").read_text())
    if not panel_sub or not hr_sub:
        print("warning: a panel or HR login has no sub; the INT-UI-03 rows were not written")
        return 0
    now_s = time.time()
    iso = lambda t: time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(t))
    stamp = iso(now_s - 20 * 86400)
    criteria = {"L": [{"M": {"key": {"S": k}, "label": {"S": label}}} for k, label in REC04_CRITERIA]}
    written = 0
    for ids in all_ids.values():
        cid = ids["candidate"]
        pk = f"CANDIDATE#{cid}"
        for page in ddb.get_paginator("query").paginate(TableName=STATE_TABLE, KeyConditionExpression="PK = :pk",
                                                         ExpressionAttributeValues={":pk": {"S": pk}}, ProjectionExpression="PK, SK, guest_link_hash"):
            for item in page.get("Items", []):
                link = item.get("guest_link_hash", {}).get("S")
                if link:
                    ddb.delete_item(TableName=STATE_TABLE, Key={"PK": {"S": f"SCORING_LINK#{link}"}, "SK": {"S": "META"}})
                ddb.delete_item(TableName=STATE_TABLE, Key={"PK": item["PK"], "SK": item["SK"]})
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": pk}, "SK": {"S": "SAGA"},
            "GSI1PK": {"S": f"TENANT#{tenant_id}"}, "GSI1SK": {"S": f"SAGA#2026-12-31T00:00:00.000Z#{cid}"},
            "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id}, "firstName": {"S": ids["firstName"]}, "lastName": {"S": ids["lastName"]},
            "positionTitle": {"S": "Demo role"}, "positionLevel": {"S": "MID"}, "department": {"S": "Operations"},
            "currentStage": {"S": "INTERVIEW"}, "stageEnteredAt": {"S": stamp}, "status": {"S": "ACTIVE"},
            "slaStatus": {"S": "ON_TRACK"}, "createdAt": {"S": stamp}, "hiringManagerId": {"S": OTHER_HIRING_MANAGER}, "seed": {"S": SEED_TAG},
            # NH-290 D-290.5: a test-only address, so the cancel's panel email builds (dev interview emails go to the test address only).
            "email": {"S": f"pepla-demo-int-ui-03.{cid.lower()}@{MAIL_DOMAIN}"},
        })
        # NH-290: the dev cancel's E5P guard row (sequence 1 booked, 2 after the cancel) would stop the next run's email; removed by its key.
        ddb.delete_item(TableName="talent-flow-notifications", Key={"PK": {"S": f"INTERVIEW_EMAIL#{ids['cancel']['id']}#2#E5P#{panel_sub}"}, "SK": {"S": "EMAIL"}})
        for part, kind, at_s in (("cancel", "FINAL", now_s + 7 * 86400), ("done", "TECHNICAL", now_s - 2 * 3600)):
            iv_id = ids[part]["id"]
            ddb.put_item(TableName=STATE_TABLE, Item={
                "PK": {"S": pk}, "SK": {"S": f"INTERVIEW#{iv_id}"}, "interviewId": {"S": iv_id}, "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id},
                "interviewType": {"S": kind}, "status": {"S": "SCHEDULED"}, "scheduledAt": {"S": iso(at_s)}, "length_minutes": {"N": "60"},
                "where": {"S": "IN_PERSON"}, "place": {"S": "Durban depot"}, "sequence": {"N": "1"},
                "booked_by": {"S": hr_sub}, "booked_at": {"S": stamp}, "votesSubmitted": {"N": "0"},
                "panelMemberIds": {"L": [{"S": panel_sub}]}, "criteria_snapshot": criteria, "createdAt": {"S": stamp}, "seed": {"S": SEED_TAG},
            })
            ddb.put_item(TableName=STATE_TABLE, Item={
                "PK": {"S": pk}, "SK": {"S": f"IVTYPE#{kind}"}, "interviewId": {"S": iv_id}, "v": {"N": "1"}, "tenant_id": {"S": tenant_id}, "seed": {"S": SEED_TAG},
            })
            written += 2
        written += 1
    return written


# One note per vote of the INT-UI-05 Done interview (Technical). They differ on purpose (a Yes of 4 out of 5 and a No of 2.8 out of 5), so the
# Batsi notes summary (INT-UI-07) has something to say about where the panel agrees and where it differs. Dev test data, not app wording.
INT_UI05_NOTES = (
    "Worked through the technical exercise calmly and explained each step of the design. Strong on the data model, and I would hire for that depth.",
    "Got the data model right but stalled on the follow-up questions about scaling. Communication was clear, yet the technical depth is below what the role needs.",
)


def seed_int_ui05(ddb, tenant_id: str, panel_subs: tuple, hr_sub: str) -> int:
    """INT-UI-05: the dev candidate the panel summary check opens (dev-ids-05.json; one seed serves both widths because the page only
    reads). Interview stage, no role_id (reset-dev-rec04 leaves it alone). Two COMPLETED interviews the INT-01 way: TECHNICAL 3 days before
    the run with two new-format votes (scale 1 to 5, so the server counts them: YES all 4, NO 2,3,3,3) and PHONE_SCREEN 5 days before the
    run, marked done by HR with no votes. Every row under the candidate (VOTE# and VOTED# too) is removed first. Idempotent."""
    ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "int-ui" / "dev-ids-05.json").read_text())
    if len(panel_subs) < 2 or not all(panel_subs) or not hr_sub:
        print("warning: a panel or HR login has no sub; the INT-UI-05 rows were not written")
        return 0
    cid = ids["candidate"]
    pk = f"CANDIDATE#{cid}"
    now_s = time.time()
    iso = lambda t: time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(t))
    for page in ddb.get_paginator("query").paginate(TableName=STATE_TABLE, KeyConditionExpression="PK = :pk",
                                                     ExpressionAttributeValues={":pk": {"S": pk}}, ProjectionExpression="PK, SK"):
        for item in page.get("Items", []):
            ddb.delete_item(TableName=STATE_TABLE, Key={"PK": item["PK"], "SK": item["SK"]})
    stamp = iso(now_s - 20 * 86400)
    criteria = {"L": [{"M": {"key": {"S": k}, "label": {"S": label}}} for k, label in REC04_CRITERIA]}
    ddb.put_item(TableName=STATE_TABLE, Item={
        "PK": {"S": pk}, "SK": {"S": "SAGA"},
        "GSI1PK": {"S": f"TENANT#{tenant_id}"}, "GSI1SK": {"S": f"SAGA#2026-12-31T00:00:00.000Z#{cid}"},
        "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id}, "firstName": {"S": ids["firstName"]}, "lastName": {"S": ids["lastName"]},
        "positionTitle": {"S": "Demo role"}, "positionLevel": {"S": "MID"}, "department": {"S": "Operations"},
        "currentStage": {"S": "INTERVIEW"}, "stageEnteredAt": {"S": stamp}, "status": {"S": "ACTIVE"},
        "slaStatus": {"S": "ON_TRACK"}, "createdAt": {"S": stamp}, "hiringManagerId": {"S": OTHER_HIRING_MANAGER}, "seed": {"S": SEED_TAG},
    })
    written = 1
    for part, kind, at_s, extra in (
        ("done", "TECHNICAL", now_s - 3 * 86400, {"votesSubmitted": {"N": "2"}}),
        ("empty", "PHONE_SCREEN", now_s - 5 * 86400, {"votesSubmitted": {"N": "0"}, "completed_by": {"S": hr_sub}, "closed_reason": {"S": "OTHER"}, "closed_note": {"S": "Seed"}}),
    ):
        iv_id = ids[part]["id"]
        item = {
            "PK": {"S": pk}, "SK": {"S": f"INTERVIEW#{iv_id}"}, "interviewId": {"S": iv_id}, "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id},
            "interviewType": {"S": kind}, "status": {"S": "COMPLETED"}, "scheduledAt": {"S": iso(at_s)}, "length_minutes": {"N": "60"},
            "where": {"S": "IN_PERSON"}, "place": {"S": "Durban depot"}, "sequence": {"N": "1"},
            "booked_by": {"S": hr_sub}, "booked_at": {"S": stamp}, "completed_at": {"S": iso(at_s + 2 * 3600)},
            "panelMemberIds": {"L": [{"S": p} for p in panel_subs[:2]]}, "criteria_snapshot": criteria, "createdAt": {"S": stamp}, "seed": {"S": SEED_TAG},
        }
        item.update(extra)
        ddb.put_item(TableName=STATE_TABLE, Item=item)
        written += 1
    done_id = ids["done"]["id"]
    for n, (voter, vote) in enumerate(zip(panel_subs[:2], ids["votes"])):
        at = iso(now_s - 3 * 86400 + 3600 * (n + 1))
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": pk}, "SK": {"S": f"VOTE#{voter}#{done_id}"}, "voterId": {"S": voter}, "interviewId": {"S": done_id}, "candidateId": {"S": cid},
            "tenant_id": {"S": tenant_id}, "scores": {"M": {k: {"N": str(v)} for k, v in vote["scores"].items()}}, "rating": {"S": vote["rating"]},
            "scale": {"M": {"min": {"N": "1"}, "max": {"N": "5"}}}, "on_behalf": {"BOOL": False}, "createdAt": {"S": at}, "seed": {"S": SEED_TAG},
        } | {"comment": {"S": INT_UI05_NOTES[n]}})
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": pk}, "SK": {"S": f"VOTED#{done_id}#{voter}"}, "createdAt": {"S": at}, "tenant_id": {"S": tenant_id}, "seed": {"S": SEED_TAG},
        })
        written += 2
    return written


def seed_int_ui06(ddb, tenant_id: str, panel_subs: tuple, hr_sub: str) -> int:
    """INT-UI-06: two candidates per test width (dev-ids-06.json is keyed by Playwright project; the dev step runs each width once and
    this seed once). The level is the first of JUNIOR, MID, SENIOR whose required interview types in the company's ACTIVE
    INTERVIEW_TYPES setting are not empty (read, never changed). Ready has every required type COMPLETED, the last with two new-format
    votes; Missing has every required type but the last COMPLETED, and is written only when the level has a required type. SAGA rows
    have no role_id and no settingVersions (the candidate locks to the active versions on its first read). Every row under each
    candidate is removed first, because the dev run moves Ready to Offer. Idempotent."""
    all_ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "int-ui" / "dev-ids-06.json").read_text())
    if len(panel_subs) < 2 or not all(panel_subs) or not hr_sub:
        print("warning: a panel or HR login has no sub; the INT-UI-06 rows were not written")
        return 0
    try:
        r = ddb.query(TableName="talent-flow-config", IndexName="GSI1-active-configs", KeyConditionExpression="GSI1PK = :pk AND GSI1SK = :sk",
                      ExpressionAttributeValues={":pk": {"S": f"TENANT#{tenant_id}#ACTIVE"}, ":sk": {"S": "CONFIG#INTERVIEW_TYPES"}}, Limit=1)
        items = r.get("Items", [])
    except ddb.exceptions.ResourceNotFoundException:
        items = []
    by_level = items[0].get("data", {}).get("M", {}).get("requiredByLevel", {}).get("M", {}) if items else {}
    level, required = "MID", []
    for name in ("JUNIOR", "MID", "SENIOR"):
        types = [t.get("S") for t in by_level.get(name, {}).get("L", []) if t.get("S")]
        if types:
            level, required = name, list(dict.fromkeys(types))
            break
    print(f"INT-UI-06 seed: level {level}, required {required or 'none'}")
    now_s = time.time()
    iso = lambda t: time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(t))
    stamp = iso(now_s - 20 * 86400)
    criteria = {"L": [{"M": {"key": {"S": k}, "label": {"S": label}}} for k, label in REC04_CRITERIA]}
    written = 0
    for ids in all_ids.values():
        for part in ("ready", "missing"):
            c = ids[part]
            cid = c["candidate"]
            pk = f"CANDIDATE#{cid}"
            for page in ddb.get_paginator("query").paginate(TableName=STATE_TABLE, KeyConditionExpression="PK = :pk",
                                                             ExpressionAttributeValues={":pk": {"S": pk}}, ProjectionExpression="PK, SK"):
                for item in page.get("Items", []):
                    ddb.delete_item(TableName=STATE_TABLE, Key={"PK": item["PK"], "SK": item["SK"]})
            if part == "missing" and not required:
                print("warning: no level has a required interview type; the INT-UI-06 Missing candidate was not written")
                continue
            ddb.put_item(TableName=STATE_TABLE, Item={
                "PK": {"S": pk}, "SK": {"S": "SAGA"},
                "GSI1PK": {"S": f"TENANT#{tenant_id}"}, "GSI1SK": {"S": f"SAGA#2026-12-31T00:00:00.000Z#{cid}"},
                "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id}, "firstName": {"S": c["firstName"]}, "lastName": {"S": c["lastName"]},
                "positionTitle": {"S": "Demo role"}, "positionLevel": {"S": level}, "department": {"S": "Operations"},
                "currentStage": {"S": "INTERVIEW"}, "stageEnteredAt": {"S": stamp}, "status": {"S": "ACTIVE"},
                "slaStatus": {"S": "ON_TRACK"}, "createdAt": {"S": stamp}, "hiringManagerId": {"S": OTHER_HIRING_MANAGER}, "seed": {"S": SEED_TAG},
            })
            written += 1
            done_types = required if part == "ready" else required[:-1]
            for n, kind in enumerate(done_types):
                iv_id = f"iv-intui06-{part}-{kind.lower().replace('_', '-')}-{cid[-2:].lower()}"
                at_s = now_s - (10 - n) * 86400
                last = part == "ready" and n == len(done_types) - 1
                ddb.put_item(TableName=STATE_TABLE, Item={
                    "PK": {"S": pk}, "SK": {"S": f"INTERVIEW#{iv_id}"}, "interviewId": {"S": iv_id}, "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id},
                    "interviewType": {"S": kind}, "status": {"S": "COMPLETED"}, "scheduledAt": {"S": iso(at_s)}, "length_minutes": {"N": "60"},
                    "where": {"S": "IN_PERSON"}, "place": {"S": "Durban depot"}, "sequence": {"N": "1"},
                    "booked_by": {"S": hr_sub}, "booked_at": {"S": stamp}, "completed_at": {"S": iso(at_s + 2 * 3600)},
                    "votesSubmitted": {"N": "2" if last else "0"}, "panelMemberIds": {"L": [{"S": p} for p in panel_subs[:2]]},
                    "criteria_snapshot": criteria, "createdAt": {"S": stamp}, "seed": {"S": SEED_TAG},
                    **({} if last else {"completed_by": {"S": hr_sub}, "closed_reason": {"S": "OTHER"}, "closed_note": {"S": "Seed"}}),
                })
                ddb.put_item(TableName=STATE_TABLE, Item={
                    "PK": {"S": pk}, "SK": {"S": f"IVTYPE#{kind}"}, "interviewId": {"S": iv_id}, "v": {"N": "1"}, "tenant_id": {"S": tenant_id}, "seed": {"S": SEED_TAG},
                })
                written += 2
                if not last:
                    continue
                for m, (voter, rating, score) in enumerate(zip(panel_subs[:2], ("YES", "NO"), (4, 3))):
                    vat = iso(at_s + 3600 * (m + 1))
                    ddb.put_item(TableName=STATE_TABLE, Item={
                        "PK": {"S": pk}, "SK": {"S": f"VOTE#{voter}#{iv_id}"}, "voterId": {"S": voter}, "interviewId": {"S": iv_id}, "candidateId": {"S": cid},
                        "tenant_id": {"S": tenant_id}, "scores": {"M": {k: {"N": str(score)} for k, _ in REC04_CRITERIA}}, "rating": {"S": rating},
                        "scale": {"M": {"min": {"N": "1"}, "max": {"N": "5"}}}, "on_behalf": {"BOOL": False}, "createdAt": {"S": vat}, "seed": {"S": SEED_TAG},
                    })
                    ddb.put_item(TableName=STATE_TABLE, Item={
                        "PK": {"S": pk}, "SK": {"S": f"VOTED#{iv_id}#{voter}"}, "createdAt": {"S": vat}, "tenant_id": {"S": tenant_id}, "seed": {"S": SEED_TAG},
                    })
                    written += 2
    return written

def seed_rec_ui_03_2(ddb, tenant_id: str, panel_sub: str, hr_sub: str) -> int:
    """REC-UI-03 step 2: one candidate per test width (dev-ids-capture.json is keyed by Playwright project; the dev step runs each width
    once and this seed once), each at the Interview stage with one TECHNICAL interview that started yesterday, still SCHEDULED, the dev
    panel login the only (waiting) panel member, the default criteria snapshot, no guest and no votes. Every row under each candidate is
    removed first (a dev run leaves a VOTE# and a VOTED# row; either left behind makes the next run 409 ALREADY_SCORED or hides the
    button). Company A only. Idempotent."""
    all_ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "rec-ui-03" / "dev-ids-capture.json").read_text())
    if not panel_sub or not hr_sub:
        print("warning: a panel or HR login has no sub; the REC-UI-03 step 2 rows were not written")
        return 0
    now_s = time.time()
    iso = lambda t: time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(t))
    stamp = iso(now_s - 20 * 86400)
    criteria = {"L": [{"M": {"key": {"S": k}, "label": {"S": label}}} for k, label in REC04_CRITERIA]}
    written = 0
    for ids in all_ids.values():
        cid = ids["candidate"]
        pk = f"CANDIDATE#{cid}"
        for page in ddb.get_paginator("query").paginate(TableName=STATE_TABLE, KeyConditionExpression="PK = :pk",
                                                         ExpressionAttributeValues={":pk": {"S": pk}}, ProjectionExpression="PK, SK"):
            for item in page.get("Items", []):
                ddb.delete_item(TableName=STATE_TABLE, Key={"PK": item["PK"], "SK": item["SK"]})
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": pk}, "SK": {"S": "SAGA"},
            "GSI1PK": {"S": f"TENANT#{tenant_id}"}, "GSI1SK": {"S": f"SAGA#2026-12-31T00:00:00.000Z#{cid}"},
            "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id}, "firstName": {"S": ids["firstName"]}, "lastName": {"S": ids["lastName"]},
            "positionTitle": {"S": "Demo role"}, "positionLevel": {"S": "MID"}, "department": {"S": "Operations"},
            "currentStage": {"S": "INTERVIEW"}, "stageEnteredAt": {"S": stamp}, "status": {"S": "ACTIVE"},
            "slaStatus": {"S": "ON_TRACK"}, "createdAt": {"S": stamp}, "hiringManagerId": {"S": OTHER_HIRING_MANAGER}, "seed": {"S": SEED_TAG},
        })
        iv_id = ids["interview"]
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": pk}, "SK": {"S": f"INTERVIEW#{iv_id}"}, "interviewId": {"S": iv_id}, "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id},
            "interviewType": {"S": "TECHNICAL"}, "status": {"S": "SCHEDULED"}, "scheduledAt": {"S": iso(now_s - 26 * 3600)}, "length_minutes": {"N": "60"},
            "where": {"S": "IN_PERSON"}, "place": {"S": "Durban depot"}, "sequence": {"N": "1"},
            "booked_by": {"S": hr_sub}, "booked_at": {"S": stamp}, "votesRequired": {"N": "1"}, "votesSubmitted": {"N": "0"},
            "PANEL_FEEDBACK_PENDING_COUNT": {"N": "1"}, "PANEL_SPLIT_FLAG": {"BOOL": False},
            "panelMemberIds": {"L": [{"S": panel_sub}]}, "criteria_snapshot": criteria, "createdAt": {"S": stamp}, "seed": {"S": SEED_TAG},
        })
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": pk}, "SK": {"S": "IVTYPE#TECHNICAL"}, "interviewId": {"S": iv_id}, "v": {"N": "1"}, "tenant_id": {"S": tenant_id}, "seed": {"S": SEED_TAG},
        })
        written += 3
    return written


def seed_feedback_due(ddb, tenant_id: str, panel_sub: str, hr_sub: str) -> int:
    """REC-UI-03 tasks dev seed (NH-293, cards/rec-ui-03-tasks.md): one candidate per test width (support/rec-ui-03-tasks/dev-ids.json,
    keyed by Playwright project) with one SCHEDULED interview that started an hour ago, the panel login and the HR login on its panel, and
    their two OPEN feedback-due rows; plus one shared interview that starts in 7 days with the panel login on it and an OPEN row (it must
    not be listed). Every run removes the VOTE# and VOTED# rows of each candidate and puts every field back. Company A only, no guest.
    Idempotent."""
    all_ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "rec-ui-03-tasks" / "dev-ids.json").read_text())
    if not panel_sub or not hr_sub:
        print("warning: a panel or HR login has no sub; the REC-UI-03 tasks rows were not written")
        return 0
    now_s = time.time()
    iso = lambda t: time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(t))
    stamp = iso(now_s - 10 * 86400)
    criteria = {"L": [{"M": {"key": {"S": k}, "label": {"S": label}}} for k, label in REC04_CRITERIA]}
    written = 0
    for key, ids in all_ids.items():
        cid, iv_id = ids["candidate"], ids["interview"]
        pk = f"CANDIDATE#{cid}"
        later = key == "future"
        panel = [panel_sub] if later else [panel_sub, hr_sub]
        for prefix in ("VOTE#", "VOTED#"):
            for page in ddb.get_paginator("query").paginate(TableName=STATE_TABLE, KeyConditionExpression="PK = :pk AND begins_with(SK, :p)",
                                                             ExpressionAttributeValues={":pk": {"S": pk}, ":p": {"S": prefix}}, ProjectionExpression="PK, SK"):
                for item in page.get("Items", []):
                    ddb.delete_item(TableName=STATE_TABLE, Key={"PK": item["PK"], "SK": item["SK"]})
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": pk}, "SK": {"S": "SAGA"},
            "GSI1PK": {"S": f"TENANT#{tenant_id}"}, "GSI1SK": {"S": f"SAGA#2026-12-31T00:00:00.000Z#{cid}"},
            "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id}, "firstName": {"S": ids["firstName"]}, "lastName": {"S": ids["lastName"]},
            "positionTitle": {"S": "Demo role"}, "positionLevel": {"S": "MID"}, "department": {"S": "Operations"},
            "currentStage": {"S": "INTERVIEW"}, "stageEnteredAt": {"S": stamp}, "status": {"S": "ACTIVE"},
            "slaStatus": {"S": "ON_TRACK"}, "createdAt": {"S": stamp}, "hiringManagerId": {"S": OTHER_HIRING_MANAGER}, "seed": {"S": SEED_TAG},
        })
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": pk}, "SK": {"S": f"INTERVIEW#{iv_id}"}, "interviewId": {"S": iv_id}, "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id},
            "interviewType": {"S": "TECHNICAL"}, "status": {"S": "SCHEDULED"}, "scheduledAt": {"S": iso(now_s + 7 * 86400 if later else now_s - 3600)},
            "length_minutes": {"N": "60"}, "where": {"S": "IN_PERSON"}, "place": {"S": "Durban depot"}, "sequence": {"N": "1"},
            "booked_by": {"S": hr_sub}, "booked_at": {"S": stamp}, "votesRequired": {"N": str(len(panel))}, "votesSubmitted": {"N": "0"},
            "PANEL_FEEDBACK_PENDING_COUNT": {"N": str(len(panel))}, "PANEL_SPLIT_FLAG": {"BOOL": False},
            "panelMemberIds": {"L": [{"S": p} for p in panel]}, "criteria_snapshot": criteria, "createdAt": {"S": stamp}, "seed": {"S": SEED_TAG},
        })
        for person in panel:
            ddb.put_item(TableName=STATE_TABLE, Item={
                "PK": {"S": f"FEEDBACK_DUE#{tenant_id}#{person}"}, "SK": {"S": f"CANDIDATE#{cid}#INTERVIEW#{iv_id}"}, "tenant_id": {"S": tenant_id},
                "person_id": {"S": person}, "interview_id": {"S": iv_id}, "candidate_id": {"S": cid}, "state": {"S": "OPEN"}, "updated_at": {"S": iso(now_s)},
            })
        written += 2 + len(panel)
    return written


def run_feedback_due_backfill(ddb) -> None:
    """REC-UI-03 tasks (NH-293) rule 6: runs scripts/tenancy/backfill-feedback-due.py with --apply on the dev state table. The file is
    loaded only here (importlib: its name has hyphens), so a run that never gets this far never loads it."""
    import importlib.util
    path = pathlib.Path(__file__).resolve().parents[1] / "tenancy" / "backfill-feedback-due.py"
    spec = importlib.util.spec_from_file_location("backfill_feedback_due", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    c = mod.run(ddb, STATE_TABLE, True)
    print(f"feedback-due backfill: interviews read {c['interviews']}, rows written {c['written']}, rows already there {c['there']}")


def seed_rec_ui_03_4(ddb, tenant_id: str, panel_sub: str, hr_sub: str) -> int:
    """REC-UI-03 step 4: "REC-UI-03.4 own desktop" and "REC-UI-03.4 own phone", one candidate per test width (dev-ids-own.json is keyed by
    Playwright project), each with one TECHNICAL interview that started yesterday, still SCHEDULED, the dev panel login its only (waiting)
    panel member, a criteria snapshot, no guest and no votes. Every row under each candidate is removed first, VOTE# and VOTED# among them
    (the test's own vote closes the interview, so a left-over row would show the own line before the test votes). Company A only. Idempotent."""
    all_ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "rec-ui-03" / "dev-ids-own.json").read_text())
    if not panel_sub or not hr_sub:
        print("warning: a panel or HR login has no sub; the REC-UI-03 step 4 rows were not written")
        return 0
    now_s = time.time()
    iso = lambda t: time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(t))
    stamp = iso(now_s - 20 * 86400)
    criteria = {"L": [{"M": {"key": {"S": k}, "label": {"S": label}}} for k, label in REC04_CRITERIA]}
    written = 0
    for ids in all_ids.values():
        cid = ids["candidate"]
        pk = f"CANDIDATE#{cid}"
        for page in ddb.get_paginator("query").paginate(TableName=STATE_TABLE, KeyConditionExpression="PK = :pk",
                                                         ExpressionAttributeValues={":pk": {"S": pk}}, ProjectionExpression="PK, SK"):
            for item in page.get("Items", []):
                ddb.delete_item(TableName=STATE_TABLE, Key={"PK": item["PK"], "SK": item["SK"]})
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": pk}, "SK": {"S": "SAGA"},
            "GSI1PK": {"S": f"TENANT#{tenant_id}"}, "GSI1SK": {"S": f"SAGA#2026-12-31T00:00:00.000Z#{cid}"},
            "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id}, "firstName": {"S": ids["firstName"]}, "lastName": {"S": ids["lastName"]},
            "positionTitle": {"S": "Demo role"}, "positionLevel": {"S": "MID"}, "department": {"S": "Operations"},
            "currentStage": {"S": "INTERVIEW"}, "stageEnteredAt": {"S": stamp}, "status": {"S": "ACTIVE"},
            "slaStatus": {"S": "ON_TRACK"}, "createdAt": {"S": stamp}, "hiringManagerId": {"S": OTHER_HIRING_MANAGER}, "seed": {"S": SEED_TAG},
        })
        iv_id = ids["interview"]
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": pk}, "SK": {"S": f"INTERVIEW#{iv_id}"}, "interviewId": {"S": iv_id}, "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id},
            "interviewType": {"S": "TECHNICAL"}, "status": {"S": "SCHEDULED"}, "scheduledAt": {"S": iso(now_s - 26 * 3600)}, "length_minutes": {"N": "60"},
            "where": {"S": "IN_PERSON"}, "place": {"S": "Durban depot"}, "sequence": {"N": "1"},
            "booked_by": {"S": hr_sub}, "booked_at": {"S": stamp}, "votesRequired": {"N": "1"}, "votesSubmitted": {"N": "0"},
            "PANEL_FEEDBACK_PENDING_COUNT": {"N": "1"}, "PANEL_SPLIT_FLAG": {"BOOL": False},
            "panelMemberIds": {"L": [{"S": panel_sub}]}, "criteria_snapshot": criteria, "createdAt": {"S": stamp}, "seed": {"S": SEED_TAG},
        })
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": pk}, "SK": {"S": "IVTYPE#TECHNICAL"}, "interviewId": {"S": iv_id}, "v": {"N": "1"}, "tenant_id": {"S": tenant_id}, "seed": {"S": SEED_TAG},
        })
        written += 3
    return written


def seed_nh302(ddb, tenant_id: str, panel_sub: str, hm_sub: str) -> int:
    """NH-302 AC-10: "NH-302 decider desktop" and "NH-302 decider phone", one candidate per test width (support/nh-302/dev-ids.json is keyed
    by Playwright project), level MID, the hm-it login as hiring manager (a real login with a given and family name and a Member row of
    the company; the manager login stays hiring manager of exactly one candidate, REC-01 AC-9), no settings lock (the read uses the
    company's active settings), each with one TECHNICAL interview that started 26 hours before the run, still SCHEDULED, the dev panel
    login its only panel member, waiting, a criteria snapshot, no guest and no votes. The test only opens the page, never votes. Every row
    under each candidate is removed first, VOTE# and VOTED# among them. Company A only. Idempotent."""
    all_ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "nh-302" / "dev-ids.json").read_text())
    if not panel_sub or not hm_sub:
        print("warning: the panel or hm-it login has no sub; the NH-302 rows were not written")
        return 0
    now_s = time.time()
    iso = lambda t: time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(t))
    stamp = iso(now_s - 20 * 86400)
    criteria = {"L": [{"M": {"key": {"S": k}, "label": {"S": label}}} for k, label in REC04_CRITERIA]}
    written = 0
    for ids in all_ids.values():
        cid = ids["candidate"]
        pk = f"CANDIDATE#{cid}"
        for page in ddb.get_paginator("query").paginate(TableName=STATE_TABLE, KeyConditionExpression="PK = :pk",
                                                         ExpressionAttributeValues={":pk": {"S": pk}}, ProjectionExpression="PK, SK"):
            for item in page.get("Items", []):
                ddb.delete_item(TableName=STATE_TABLE, Key={"PK": item["PK"], "SK": item["SK"]})
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": pk}, "SK": {"S": "SAGA"},
            "GSI1PK": {"S": f"TENANT#{tenant_id}"}, "GSI1SK": {"S": f"SAGA#2026-12-31T00:00:00.000Z#{cid}"},
            "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id}, "firstName": {"S": ids["firstName"]}, "lastName": {"S": ids["lastName"]},
            "positionTitle": {"S": "Demo role"}, "positionLevel": {"S": "MID"}, "department": {"S": "Operations"},
            "currentStage": {"S": "INTERVIEW"}, "stageEnteredAt": {"S": stamp}, "status": {"S": "ACTIVE"},
            "slaStatus": {"S": "ON_TRACK"}, "createdAt": {"S": stamp}, "hiringManagerId": {"S": hm_sub}, "seed": {"S": SEED_TAG},
        })
        iv_id = ids["interview"]
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": pk}, "SK": {"S": f"INTERVIEW#{iv_id}"}, "interviewId": {"S": iv_id}, "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id},
            "interviewType": {"S": "TECHNICAL"}, "status": {"S": "SCHEDULED"}, "scheduledAt": {"S": iso(now_s - 26 * 3600)}, "length_minutes": {"N": "60"},
            "where": {"S": "IN_PERSON"}, "place": {"S": "Durban depot"}, "sequence": {"N": "1"},
            "booked_at": {"S": stamp}, "votesRequired": {"N": "1"}, "votesSubmitted": {"N": "0"},
            "PANEL_FEEDBACK_PENDING_COUNT": {"N": "1"}, "PANEL_SPLIT_FLAG": {"BOOL": False},
            "panelMemberIds": {"L": [{"S": panel_sub}]}, "criteria_snapshot": criteria, "createdAt": {"S": stamp}, "seed": {"S": SEED_TAG},
        })
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": pk}, "SK": {"S": "IVTYPE#TECHNICAL"}, "interviewId": {"S": iv_id}, "v": {"N": "1"}, "tenant_id": {"S": tenant_id}, "seed": {"S": SEED_TAG},
        })
        written += 3
    return written


def seed_rec05(ddb, tenant_id: str, hr_sub: str) -> int:
    """REC-05: put the offer rows back every run (cards/rec-05.md, "REC-05 dev seed"). Idempotent."""
    ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "rec-05" / "dev-ids.json").read_text())
    if not hr_sub:
        print("warning: the HR login has no sub; the REC-05 rows were not written")
        return 0
    now = "2026-11-20T08:00:00.000Z"
    for cid, first in ((ids["candidate"], "Seed-Offer"), (ids["draftCandidate"], "Seed-Draft")):
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": f"CANDIDATE#{cid}"}, "SK": {"S": "SAGA"}, "GSI1PK": {"S": f"TENANT#{tenant_id}"}, "GSI1SK": {"S": f"SAGA#2026-12-31T00:00:00.000Z#{cid}"},
            "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id}, "firstName": {"S": "Rec"}, "lastName": {"S": first},
            "positionTitle": {"S": "Demo role"}, "positionLevel": {"S": "MID"}, "currentStage": {"S": "OFFER"}, "stageEnteredAt": {"S": now},
            "status": {"S": "ACTIVE"}, "slaStatus": {"S": "ON_TRACK"}, "createdAt": {"S": now}, "hiringManagerId": {"S": OTHER_HIRING_MANAGER}, "seed": {"S": SEED_TAG},
        })
    # If the dev test stops before its last withdraw, this lock stays and every later run gets 409 OFFER_EXISTS. Clear it each run.
    ddb.delete_item(TableName=STATE_TABLE, Key={"PK": {"S": f"TENANT#{tenant_id}#OFFER_LIVE#{ids['candidate']}"}, "SK": {"S": "LOCK"}})
    oid = ids["draftOffer"]
    ddb.put_item(TableName=STATE_TABLE, Item={
        "PK": {"S": f"OFFER#{oid}"}, "SK": {"S": "OFFER"}, "offer_id": {"S": oid}, "tenant_id": {"S": tenant_id}, "candidate_id": {"S": ids["draftCandidate"]},
        "candidate_name": {"S": "Rec Seed-Draft"}, "role_title": {"S": "Demo role"}, "department": {"S": "Operations"}, "state": {"S": "DRAFT"}, "version": {"N": "1"},
        "salary": {"N": "350000"}, "currency": {"S": "ZAR"}, "start_date": {"S": ids["startDate"]}, "expiry_date": {"S": ids["expiryDate"]},
        "drafted_by": {"S": hr_sub}, "drafted_by_name": {"S": "Thandi Demo-HR"}, "created_at": {"S": now}, "updated_at": {"S": now},
        "approval_history": {"L": []}, "history": {"L": []}, "GSI2PK": {"S": f"TENANT#{tenant_id}#OFFER"}, "GSI2SK": {"S": f"{now}#{oid}"}, "seed": {"S": SEED_TAG},
    })
    ddb.put_item(TableName=STATE_TABLE, Item={"PK": {"S": f"TENANT#{tenant_id}#OFFER_LIVE#{ids['draftCandidate']}"}, "SK": {"S": "LOCK"},
                                               "tenant_id": {"S": tenant_id}, "live_offer_id": {"S": oid}})
    return 4


def clear_hire_leftovers(ddb, tenant_id: str, cid: str, email: str) -> int:
    """REC-06.1 rule 13: remove a seeded candidate's stage history rows (known key, Query on the table key) and the email lock row
    of its address (EMAIL_LOCK#<company>#<sha256 of the address>), each on condition of the company."""
    removed = 0
    rows = []
    for page in ddb.get_paginator("query").paginate(
            TableName=STATE_TABLE, KeyConditionExpression="PK = :pk AND begins_with(SK, :s)",
            ExpressionAttributeValues={":pk": {"S": f"CANDIDATE#{cid}"}, ":s": {"S": "STAGE#"}}, ProjectionExpression="PK, SK"):
        rows += page.get("Items", [])
    lock = f"EMAIL_LOCK#{tenant_id}#{hashlib.sha256(email.strip().lower().encode('utf-8')).hexdigest()}"
    for key in [{"PK": r["PK"], "SK": r["SK"]} for r in rows] + [{"PK": {"S": lock}, "SK": {"S": "EMAIL_LOCK"}}]:
        try:
            ddb.delete_item(TableName=STATE_TABLE, Key=key, ConditionExpression="tenant_id = :t", ExpressionAttributeValues={":t": {"S": tenant_id}})
            removed += 1
        except ClientError as e:
            if e.response["Error"]["Code"] != "ConditionalCheckFailedException":
                raise
    return removed


def clear_offer_record(ddb, tenant_id: str, eid: str, oid: str) -> int:
    """NH-367: an accepted offer also wrote the person's record in core-people (PROFILE, EMP, JOB and the OFFER link). A seed that puts the
    offer back to SENT removes them too, or the next run's accept meets the last run's PROFILE and answers STALE. Known keys only: a Query
    on the table key of that person, and the link's key; each delete on condition of the company."""
    removed = 0
    rows = []
    try:
        for page in ddb.get_paginator("query").paginate(
                TableName=CORE_PEOPLE_TABLE, KeyConditionExpression="pk = :pk",
                ExpressionAttributeValues={":pk": {"S": f"TENANT#{tenant_id}#PERSON#{eid}"}}, ProjectionExpression="pk, sk"):
            rows += page.get("Items", [])
    except ClientError as e:
        if e.response["Error"]["Code"] != "ResourceNotFoundException":
            raise
        return 0  # no record table in this account yet: nothing to clear
    for key in [{"pk": r["pk"], "sk": r["sk"]} for r in rows] + [{"pk": {"S": f"TENANT#{tenant_id}#OFFER#{oid}"}, "sk": {"S": "PERSON"}}]:
        try:
            ddb.delete_item(TableName=CORE_PEOPLE_TABLE, Key=key, ConditionExpression="tenant_id = :t", ExpressionAttributeValues={":t": {"S": tenant_id}})
            removed += 1
        except ClientError as e:
            if e.response["Error"]["Code"] != "ConditionalCheckFailedException":
                raise
    return removed


def seed_nh367(ddb, tenant_id: str) -> int:
    """NH-367 AC-11: put NH-367's offer back to SENT each run, and remove the employee and the person record the last run's accept made."""
    ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "nh-367" / "dev-ids.json").read_text())
    now = "2026-12-12T08:00:00.000Z"
    cid, oid = ids["candidate"], ids["offer"]
    eid = str(uuid.uuid5(uuid.UUID("6b7dcfde-d603-4673-9949-d5d39ac59e17"), f"{tenant_id}:{oid}"))
    try:
        ddb.delete_item(TableName="employees", Key={"employee_id": {"S": eid}}, ConditionExpression="tenant_id = :t",
                        ExpressionAttributeValues={":t": {"S": tenant_id}})
    except ClientError as e:
        if e.response["Error"]["Code"] != "ConditionalCheckFailedException":
            raise
    clear_offer_record(ddb, tenant_id, eid, oid)
    clear_hire_leftovers(ddb, tenant_id, cid, ids["email"])
    ddb.put_item(TableName=STATE_TABLE, Item={
        "PK": {"S": f"CANDIDATE#{cid}"}, "SK": {"S": "SAGA"}, "GSI1PK": {"S": f"TENANT#{tenant_id}"}, "GSI1SK": {"S": f"SAGA#2026-12-31T00:00:00.000Z#{cid}"},
        "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id}, "firstName": {"S": "Nh367"}, "lastName": {"S": "Seed-Hire"}, "email": {"S": ids["email"]},
        "phone": {"S": "0800000000"}, "positionTitle": {"S": "Demo role"}, "positionLevel": {"S": "MID"}, "department": {"S": "Operations"},
        "currentStage": {"S": "OFFER"}, "stageEnteredAt": {"S": now}, "status": {"S": "ACTIVE"}, "slaStatus": {"S": "ON_TRACK"}, "createdAt": {"S": now},
        "hiringManagerId": {"S": OTHER_HIRING_MANAGER}, "seed": {"S": SEED_TAG},
    })
    ddb.put_item(TableName=STATE_TABLE, Item={
        "PK": {"S": f"OFFER#{oid}"}, "SK": {"S": "OFFER"}, "offer_id": {"S": oid}, "tenant_id": {"S": tenant_id}, "candidate_id": {"S": cid},
        "candidate_name": {"S": "Nh367 Seed-Hire"}, "role_title": {"S": "Demo role"}, "department": {"S": "Operations"}, "state": {"S": "SENT"}, "version": {"N": "1"},
        "salary": {"N": "350000"}, "currency": {"S": "ZAR"}, "start_date": {"S": ids["startDate"]}, "expiry_date": {"S": "2030-01-15"},
        "drafted_by": {"S": "seed-drafter"}, "drafted_by_name": {"S": "Thandi Demo-HR"}, "created_at": {"S": now}, "updated_at": {"S": now}, "sent_at": {"S": now},
        "approval_history": {"L": []}, "history": {"L": []}, "GSI2PK": {"S": f"TENANT#{tenant_id}#OFFER"}, "GSI2SK": {"S": f"{now}#{oid}"}, "seed": {"S": SEED_TAG},
    })
    ddb.put_item(TableName=STATE_TABLE, Item={"PK": {"S": f"TENANT#{tenant_id}#OFFER_LIVE#{cid}"}, "SK": {"S": "LOCK"},
                                               "tenant_id": {"S": tenant_id}, "live_offer_id": {"S": oid}})
    return 3


def seed_rec06(ddb, tenant_id: str) -> int:
    """REC-06: put both conversion offers back to SENT each run and remove the employee the last run made (cards/rec-06.md, "Seed and clean-up").

    Both candidates use robot addresses (blackhole.postmarkapp.com), so even a later "send the invite again" can never email a real person. The
    ids are known, so only those employee rows are deleted, each on condition of the company. The rehire pair's employee is written again each run.
    """
    ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "rec-06" / "dev-ids.json").read_text())
    now = "2026-11-20T08:00:00.000Z"
    namespace = uuid.UUID("6b7dcfde-d603-4673-9949-d5d39ac59e17")
    written = 0
    for cid, oid, email, first in ((ids["candidate"], ids["offer"], ids["email"], "Hire"), (ids["rehireCandidate"], ids["rehireOffer"], ids["rehireEmail"], "Rehire")):
        eid = str(uuid.uuid5(namespace, f"{tenant_id}:{oid}"))
        try:
            ddb.delete_item(TableName="employees", Key={"employee_id": {"S": eid}}, ConditionExpression="tenant_id = :t",
                            ExpressionAttributeValues={":t": {"S": tenant_id}})
        except ClientError as e:
            if e.response["Error"]["Code"] != "ConditionalCheckFailedException":
                raise
        clear_offer_record(ddb, tenant_id, eid, oid)
        clear_hire_leftovers(ddb, tenant_id, cid, email)
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": f"CANDIDATE#{cid}"}, "SK": {"S": "SAGA"}, "GSI1PK": {"S": f"TENANT#{tenant_id}"}, "GSI1SK": {"S": f"SAGA#2026-12-31T00:00:00.000Z#{cid}"},
            "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id}, "firstName": {"S": "Rec06"}, "lastName": {"S": f"Seed-{first}"}, "email": {"S": email},
            "phone": {"S": "0800000000"}, "positionTitle": {"S": "Demo role"}, "positionLevel": {"S": "MID"}, "department": {"S": "Operations"},
            "currentStage": {"S": "OFFER"}, "stageEnteredAt": {"S": now}, "status": {"S": "ACTIVE"}, "slaStatus": {"S": "ON_TRACK"}, "createdAt": {"S": now},
            "hiringManagerId": {"S": OTHER_HIRING_MANAGER}, "seed": {"S": SEED_TAG},
        })
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": f"OFFER#{oid}"}, "SK": {"S": "OFFER"}, "offer_id": {"S": oid}, "tenant_id": {"S": tenant_id}, "candidate_id": {"S": cid},
            "candidate_name": {"S": f"Rec06 Seed-{first}"}, "role_title": {"S": "Demo role"}, "department": {"S": "Operations"}, "state": {"S": "SENT"}, "version": {"N": "1"},
            "salary": {"N": "350000"}, "currency": {"S": "ZAR"}, "start_date": {"S": ids["startDate"]}, "expiry_date": {"S": "2030-01-15"},
            "drafted_by": {"S": "seed-drafter"}, "drafted_by_name": {"S": "Thandi Demo-HR"}, "created_at": {"S": now}, "updated_at": {"S": now}, "sent_at": {"S": now},
            "approval_history": {"L": []}, "history": {"L": []}, "GSI2PK": {"S": f"TENANT#{tenant_id}#OFFER"}, "GSI2SK": {"S": f"{now}#{oid}"}, "seed": {"S": SEED_TAG},
        })
        ddb.put_item(TableName=STATE_TABLE, Item={"PK": {"S": f"TENANT#{tenant_id}#OFFER_LIVE#{cid}"}, "SK": {"S": "LOCK"},
                                                   "tenant_id": {"S": tenant_id}, "live_offer_id": {"S": oid}})
        written += 3
    # The rehire pair: the candidate's address belongs to an employee of the company already.
    ddb.put_item(TableName="employees", Item=employee_item(ids["rehireEmployee"], "Rec06", "Seed-Rehire-Employee", ids["rehireEmail"], "Operations", "Clerk", "ACTIVE", tenant_id=tenant_id))
    return written + 1


def seed_rec16(ddb, tenant_id: str, hm_sub: str) -> int:
    """REC-16 AC-7 (d): put the REC-16 offer back to SENT each run, with the hm-it login as the candidate's hiring manager, and remove the
    employee and the guard row the last run made, so each run starts clean."""
    ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "rec-16" / "dev-ids.json").read_text())
    now = "2026-11-20T08:00:00.000Z"
    cid, oid = ids["candidate"], ids["offer"]
    eid = str(uuid.uuid5(uuid.UUID("6b7dcfde-d603-4673-9949-d5d39ac59e17"), f"{tenant_id}:{oid}"))
    try:
        ddb.delete_item(TableName="employees", Key={"employee_id": {"S": eid}}, ConditionExpression="tenant_id = :t",
                        ExpressionAttributeValues={":t": {"S": tenant_id}})
    except ClientError as e:
        if e.response["Error"]["Code"] != "ConditionalCheckFailedException":
            raise
    clear_offer_record(ddb, tenant_id, eid, oid)
    ddb.delete_item(TableName=STATE_TABLE, Key={"PK": {"S": f"NOTICE#HM_IT#{oid}"}, "SK": {"S": "NOTICE"}})
    ddb.put_item(TableName=STATE_TABLE, Item={
        "PK": {"S": f"CANDIDATE#{cid}"}, "SK": {"S": "SAGA"}, "GSI1PK": {"S": f"TENANT#{tenant_id}"}, "GSI1SK": {"S": f"SAGA#2026-12-31T00:00:00.000Z#{cid}"},
        "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id}, "firstName": {"S": ids["firstName"]}, "lastName": {"S": ids["lastName"]}, "email": {"S": ids["email"]},
        "phone": {"S": "0800000000"}, "positionTitle": {"S": "Demo role"}, "positionLevel": {"S": "MID"}, "department": {"S": "Operations"},
        "currentStage": {"S": "OFFER"}, "stageEnteredAt": {"S": now}, "status": {"S": "ACTIVE"}, "slaStatus": {"S": "ON_TRACK"}, "createdAt": {"S": now},
        "hiringManagerId": {"S": hm_sub}, "seed": {"S": SEED_TAG},
    })
    ddb.put_item(TableName=STATE_TABLE, Item={
        "PK": {"S": f"OFFER#{oid}"}, "SK": {"S": "OFFER"}, "offer_id": {"S": oid}, "tenant_id": {"S": tenant_id}, "candidate_id": {"S": cid},
        "candidate_name": {"S": f"{ids['firstName']} {ids['lastName']}"}, "role_title": {"S": "Demo role"}, "department": {"S": "Operations"}, "state": {"S": "SENT"}, "version": {"N": "1"},
        "salary": {"N": "350000"}, "currency": {"S": "ZAR"}, "start_date": {"S": ids["startDate"]}, "expiry_date": {"S": "2030-01-15"},
        "drafted_by": {"S": "seed-drafter"}, "drafted_by_name": {"S": "Thandi Demo-HR"}, "created_at": {"S": now}, "updated_at": {"S": now}, "sent_at": {"S": now},
        "approval_history": {"L": []}, "history": {"L": []}, "GSI2PK": {"S": f"TENANT#{tenant_id}#OFFER"}, "GSI2SK": {"S": f"{now}#{oid}"}, "seed": {"S": SEED_TAG},
    })
    ddb.put_item(TableName=STATE_TABLE, Item={"PK": {"S": f"TENANT#{tenant_id}#OFFER_LIVE#{cid}"}, "SK": {"S": "LOCK"},
                                               "tenant_id": {"S": tenant_id}, "live_offer_id": {"S": oid}})
    return 3


def seed_rec06_1(ddb, tenant_id: str) -> int:
    """REC-06.1: two candidates of the company with one shared robot address, one SENT offer each (cards/rec-06.1.md). The winner of
    the dev test's two accepts is not known, so both possible employees (uuid5 of each offer) are deleted, the EMAIL_LOCK row of the
    shared address (sha256) and both candidates' STAGE# history rows (begins_with on the table key), each on condition of the company.
    Known keys only."""
    ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "rec-06.1" / "dev-ids.json").read_text())
    now = "2026-11-26T08:00:00.000Z"
    namespace = uuid.UUID("6b7dcfde-d603-4673-9949-d5d39ac59e17")
    written = 0
    for n, cid, oid in ((1, ids["candidate1"], ids["offer1"]), (2, ids["candidate2"], ids["offer2"])):
        eid = str(uuid.uuid5(namespace, f"{tenant_id}:{oid}"))
        try:
            ddb.delete_item(TableName="employees", Key={"employee_id": {"S": eid}}, ConditionExpression="tenant_id = :t",
                            ExpressionAttributeValues={":t": {"S": tenant_id}})
        except ClientError as e:
            if e.response["Error"]["Code"] != "ConditionalCheckFailedException":
                raise
        clear_offer_record(ddb, tenant_id, eid, oid)
        clear_hire_leftovers(ddb, tenant_id, cid, ids["email"])
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": f"CANDIDATE#{cid}"}, "SK": {"S": "SAGA"}, "GSI1PK": {"S": f"TENANT#{tenant_id}"}, "GSI1SK": {"S": f"SAGA#2026-12-31T00:00:00.000Z#{cid}"},
            "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id}, "firstName": {"S": "Rec061"}, "lastName": {"S": f"Seed-Twin{n}"}, "email": {"S": ids["email"]},
            "phone": {"S": "0800000000"}, "positionTitle": {"S": "Demo role"}, "positionLevel": {"S": "MID"}, "department": {"S": "Operations"},
            "currentStage": {"S": "OFFER"}, "stageEnteredAt": {"S": now}, "status": {"S": "ACTIVE"}, "slaStatus": {"S": "ON_TRACK"}, "createdAt": {"S": now},
            "hiringManagerId": {"S": OTHER_HIRING_MANAGER}, "seed": {"S": SEED_TAG},
        })
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": f"OFFER#{oid}"}, "SK": {"S": "OFFER"}, "offer_id": {"S": oid}, "tenant_id": {"S": tenant_id}, "candidate_id": {"S": cid},
            "candidate_name": {"S": f"Rec061 Seed-Twin{n}"}, "role_title": {"S": "Demo role"}, "department": {"S": "Operations"}, "state": {"S": "SENT"}, "version": {"N": "1"},
            "salary": {"N": "350000"}, "currency": {"S": "ZAR"}, "start_date": {"S": ids["startDate"]}, "expiry_date": {"S": "2030-01-15"},
            "drafted_by": {"S": "seed-drafter"}, "drafted_by_name": {"S": "Thandi Demo-HR"}, "created_at": {"S": now}, "updated_at": {"S": now}, "sent_at": {"S": now},
            "approval_history": {"L": []}, "history": {"L": []}, "GSI2PK": {"S": f"TENANT#{tenant_id}#OFFER"}, "GSI2SK": {"S": f"{now}#{oid}"}, "seed": {"S": SEED_TAG},
        })
        ddb.put_item(TableName=STATE_TABLE, Item={"PK": {"S": f"TENANT#{tenant_id}#OFFER_LIVE#{cid}"}, "SK": {"S": "LOCK"},
                                                   "tenant_id": {"S": tenant_id}, "live_offer_id": {"S": oid}})
        written += 3
    return written


def seed_rec06_2(ddb, tenant_id: str) -> int:
    """REC-06.2: one INVITED recruitment hire (a from_recruitment map, no user_sub) for the dev test of resendInvite (cards/rec-06.2.md).
    A closed Step Functions run keeps its name for 90 days, so the id is new on every workflow run and every attempt (uuid5 of the company, the
    run id and the attempt). The earlier runs' rows of the address are found with a Query on email-index (no scan) and deleted on condition
    of the company."""
    ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "rec-06.2" / "dev-ids.json").read_text())
    namespace = uuid.UUID(ids["namespace"])
    run = f"{os.environ.get('GITHUB_RUN_ID', 'local')}:{os.environ.get('GITHUB_RUN_ATTEMPT', '1')}"
    eid = str(uuid.uuid5(namespace, f"{tenant_id}:{run}"))
    old: list[str] = []
    start_key = None
    while True:
        args = {"TableName": "employees", "IndexName": "email-index", "KeyConditionExpression": "email = :e",
                "ExpressionAttributeValues": {":e": {"S": ids["email"]}}}
        if start_key:
            args["ExclusiveStartKey"] = start_key
        page = ddb.query(**args)
        old += [i["employee_id"]["S"] for i in page.get("Items", []) if i.get("tenant_id", {}).get("S") == tenant_id]
        start_key = page.get("LastEvaluatedKey")
        if not start_key:
            break
    for old_id in old:
        try:
            ddb.delete_item(TableName="employees", Key={"employee_id": {"S": old_id}}, ConditionExpression="tenant_id = :t",
                            ExpressionAttributeValues={":t": {"S": tenant_id}})
        except ClientError as e:
            if e.response["Error"]["Code"] != "ConditionalCheckFailedException":
                raise
    ddb.put_item(TableName="employees", Item={
        "employee_id": {"S": eid}, "tenant_id": {"S": tenant_id}, "first_name": {"S": ids["firstName"]}, "last_name": {"S": ids["lastName"]},
        "email": {"S": ids["email"]}, "phone": {"S": "0800000000"}, "department": {"S": "Operations"}, "job_title": {"S": "New Starter"},
        "stage": {"S": "INVITED"}, "created_at": {"S": "2026-11-26T08:00:00.000Z"}, "created_by": {"S": "seed"},
        "from_recruitment": {"M": {"candidate_id": {"S": ids["candidate"]}, "offer_id": {"S": ids["offer"]}}},
    })
    return 1


def seed_nh289(ddb, tenant_id: str) -> int:
    """NH-289: one INVITED recruitment hire (a from_recruitment map, no user_sub) for the dev test where the person uploads with their own
    token (cards/nh-289.md). The invite writes the owner. The id is new on every workflow run and every attempt (uuid5 of the company, the
    run id and the attempt), as seed_rec06_2's. The earlier runs' rows of the address are found with a Query on email-index (no scan) and
    deleted on condition of the company."""
    ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "nh-289" / "dev-ids.json").read_text())
    namespace = uuid.UUID(ids["namespace"])
    run = f"{os.environ.get('GITHUB_RUN_ID', 'local')}:{os.environ.get('GITHUB_RUN_ATTEMPT', '1')}"
    eid = str(uuid.uuid5(namespace, f"{tenant_id}:{run}"))
    old: list[str] = []
    start_key = None
    while True:
        args = {"TableName": "employees", "IndexName": "email-index", "KeyConditionExpression": "email = :e",
                "ExpressionAttributeValues": {":e": {"S": ids["email"]}}}
        if start_key:
            args["ExclusiveStartKey"] = start_key
        page = ddb.query(**args)
        old += [i["employee_id"]["S"] for i in page.get("Items", []) if i.get("tenant_id", {}).get("S") == tenant_id]
        start_key = page.get("LastEvaluatedKey")
        if not start_key:
            break
    for old_id in old:
        try:
            ddb.delete_item(TableName="employees", Key={"employee_id": {"S": old_id}}, ConditionExpression="tenant_id = :t",
                            ExpressionAttributeValues={":t": {"S": tenant_id}})
        except ClientError as e:
            if e.response["Error"]["Code"] != "ConditionalCheckFailedException":
                raise
    ddb.put_item(TableName="employees", Item={
        "employee_id": {"S": eid}, "tenant_id": {"S": tenant_id}, "first_name": {"S": ids["firstName"]}, "last_name": {"S": ids["lastName"]},
        "email": {"S": ids["email"]}, "phone": {"S": "0800000000"}, "department": {"S": "Operations"}, "job_title": {"S": "New Starter"},
        "stage": {"S": "INVITED"}, "created_at": {"S": "2026-12-08T08:00:00.000Z"}, "created_by": {"S": "seed"},
        "from_recruitment": {"M": {"candidate_id": {"S": ids["candidate"]}, "offer_id": {"S": ids["offer"]}}},
    })
    return 1

def seed_nh376(ddb, tenant_id: str) -> int:
    """NH-376 (AC-A16, T-376A.9): one company-A test person, Active, no sign-in, one open employment and its first job line, put back
    exactly like this before every dev run (test data). A failed run therefore leaves no notice, no end date and no due key behind. Rows the
    earlier runs added to the person (history lines) are deleted on condition of the company; the three rows are rewritten whole."""
    person_id = "01940376-0000-7000-8000-000000000376"
    pk = f"TENANT#{tenant_id}#PERSON#{person_id}"
    keep = ("PROFILE", "EMP#2025-03-01", "JOB#2025-03-01#1")
    start_key = None
    while True:
        args = {"TableName": CORE_PEOPLE_TABLE, "KeyConditionExpression": "pk = :pk", "ExpressionAttributeValues": {":pk": {"S": pk}}, "ConsistentRead": True}
        if start_key:
            args["ExclusiveStartKey"] = start_key
        page = ddb.query(**args)
        for item in page.get("Items", []):
            if item["sk"]["S"] not in keep and item.get("tenant_id", {}).get("S") == tenant_id:
                ddb.delete_item(TableName=CORE_PEOPLE_TABLE, Key={"pk": item["pk"], "sk": item["sk"]}, ConditionExpression="tenant_id = :t",
                                ExpressionAttributeValues={":t": {"S": tenant_id}})
        start_key = page.get("LastEvaluatedKey")
        if not start_key:
            break
    now = time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime())
    stamp = {"tenant_id": {"S": tenant_id}, "person_id": {"S": person_id}, "origin": {"S": "e2e"}, "changed_by": {"S": "seed-dev"}, "changed_at": {"S": now}}
    ddb.put_item(TableName=CORE_PEOPLE_TABLE, Item={
        "pk": {"S": pk}, "sk": {"S": "PROFILE"}, "kind": {"S": "PROFILE"}, **stamp, "first_name": {"S": "Notice"}, "last_name": {"S": "Seed-Leaving"},
        "status": {"S": "ACTIVE"}, "start_date": {"S": "2025-03-01"}, "job_title": {"S": "Baker"}, "department": {"S": "Kitchen"},
        "work_type": {"S": "Permanent"}, "version": {"N": "1"}, "list_key": {"S": "ACTIVE#seed-leaving#notice"}, "open_employment": {"S": "EMP#2025-03-01"}})
    ddb.put_item(TableName=CORE_PEOPLE_TABLE, Item={
        "pk": {"S": pk}, "sk": {"S": "EMP#2025-03-01"}, "kind": {"S": "EMP"}, **stamp, "start_date": {"S": "2025-03-01"}, "source": {"S": "hr"}})
    ddb.put_item(TableName=CORE_PEOPLE_TABLE, Item={
        "pk": {"S": pk}, "sk": {"S": "JOB#2025-03-01#1"}, "kind": {"S": "JOB"}, **stamp, "effective_from": {"S": "2025-03-01"},
        "job_title": {"S": "Baker"}, "department": {"S": "Kitchen"}, "work_type": {"S": "Permanent"}})
    return 3

def seed_nh380(ddb, tenant_a: str, tenant_b: str, manager_sub: str, manager_b_sub: str) -> int:
    """NH-380 (ER-16, AC-9): a manager with a team, in each of two companies, put back whole before every dev run (test data).

    Company A: the E2E_MANAGER login's own record (user_sub), two reports (Active and On notice), one Left report, one person of another
    manager, and that other manager. Company B: the E2E_MANAGER_B login's own record and one report. The two managers have different person
    ids (support/nh-380/dev-ids.json). Every row is written whole with PutItem, so a run that changed one leaves nothing behind. Idempotent.
    """
    ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "nh-380" / "dev-ids.json").read_text())
    now = time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime())
    written = 0

    def put(tenant: str, p: dict, status: str, manager_id: str | None, sub: str | None = None) -> None:
        nonlocal written
        slug = lambda x: "".join(c if c.isalnum() else "-" for c in x.lower())
        item = {
            "pk": {"S": f"TENANT#{tenant}#PERSON#{p['id']}"}, "sk": {"S": "PROFILE"}, "kind": {"S": "PROFILE"}, "tenant_id": {"S": tenant}, "person_id": {"S": p["id"]},
            "origin": {"S": "e2e"}, "changed_by": {"S": "seed-dev"}, "changed_at": {"S": now}, "first_name": {"S": p["first"]}, "last_name": {"S": p["last"]},
            "status": {"S": status}, "version": {"N": "1"}, "list_key": {"S": f"{status}#{slug(p['last'])}#{slug(p['first'])}"},
        }
        if p.get("preferred"):
            item["preferred_name"] = {"S": p["preferred"]}
        for key, field in (("title", "job_title"), ("email", "work_email"), ("start", "start_date")):
            if p.get(key):
                item[field] = {"S": p[key]}
        if manager_id:
            item["manager_id"] = {"S": manager_id}
            item["mgr_key"] = {"S": f"TENANT#{tenant}#MGR#{manager_id}"}
        if sub:
            item["user_sub"] = {"S": sub}
        if p.get("email"):
            item["email_key"] = {"S": email_key(tenant, p["email"])}
        ddb.put_item(TableName=CORE_PEOPLE_TABLE, Item=item)
        written += 1

    a = ids["managerA"]
    put(tenant_a, ids["bossA"], "ACTIVE", None)
    put(tenant_a, {**a, "title": "Operations Manager", "email": "mpho.seedmanager@e2e-nh380.example", "start": "2022-05-02"}, "ACTIVE", ids["bossA"]["id"], manager_sub or None)
    for r in ids["reportsA"]:
        put(tenant_a, r, r["status"], a["id"])
    put(tenant_a, ids["leftA"], ids["leftA"]["status"], a["id"])
    put(tenant_a, ids["otherA"], ids["otherA"]["status"], ids["bossA"]["id"])
    b = ids["managerB"]
    put(tenant_b, {**b, "title": "Depot Manager", "email": "bhekisisa.seedmanagerb@e2e-nh380.example", "start": "2022-08-01"}, "ACTIVE", None, manager_b_sub or None)
    for r in ids["reportsB"]:
        put(tenant_b, r, r["status"], b["id"])
    return written


def seed_nh449(ddb, tenant_id: str) -> int:
    """NH-449 (AC-12): two uploaded managers in company A, with no sign-in and no `employees` row, put back whole before every dev run
    (test data). The first one's work email is the hm-it login's address, so that login's next sign-in is tied to them; they have one
    report. The second one's address is nobody's login."""
    ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "nh-449-link" / "dev-ids.json").read_text())
    now = time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime())
    manager = ids["manager"]
    people = (({**manager, "email": login("hm-it")}, None), (ids["report"], manager["id"]), (ids["other"], None))
    for p, manager_id in people:
        item = {
            "pk": {"S": f"TENANT#{tenant_id}#PERSON#{p['id']}"}, "sk": {"S": "PROFILE"}, "kind": {"S": "PROFILE"}, "tenant_id": {"S": tenant_id},
            "person_id": {"S": p["id"]}, "origin": {"S": "e2e"}, "changed_by": {"S": "seed-dev"}, "changed_at": {"S": now},
            "first_name": {"S": p["first"]}, "last_name": {"S": p["last"]}, "job_title": {"S": p["title"]}, "work_email": {"S": p["email"]},
            "email_key": {"S": email_key(tenant_id, p["email"])}, "start_date": {"S": p["start"]}, "status": {"S": "ACTIVE"},
            "version": {"N": "1"}, "list_key": {"S": f"ACTIVE#{p['last'].lower()}#{p['first'].lower()}"},
        }
        if manager_id:
            item["manager_id"] = {"S": manager_id}
            item["mgr_key"] = {"S": f"TENANT#{tenant_id}#MGR#{manager_id}"}
        ddb.put_item(TableName=CORE_PEOPLE_TABLE, Item=item)
    return len(people)


HELP_DESK_TABLE = "naleko-people-dev-help-desk"


def seed_nh459(ddb, subs: dict) -> int:
    """NH-459 (HD-02): two made-up companies with the help desk on: a shop (12 people, closed to staff) and a factory (150, open).

    Everything has a fixed id (support/nh-459/dev-ids.json), so a second run writes the same rows. People go in batches of 25.
    """
    ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "nh-459" / "dev-ids.json").read_text())
    now = time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime())
    written = 0
    for key in ("shop", "factory"):
        co = ids[key]
        tid = co["tenant"]
        ddb.update_item(TableName=TENANTS_TABLE, Key={"pk": {"S": f"TENANT#{tid}"}, "sk": {"S": "PROFILE"}},
                        UpdateExpression="SET tenant_id = :t, #n = :n, #s = :a, country = :c, #m = :m, created_at = if_not_exists(created_at, :at)",
                        ExpressionAttributeNames={"#n": "name", "#s": "status", "#m": "modules"},
                        ExpressionAttributeValues={":t": {"S": tid}, ":n": {"S": co["name"]}, ":a": {"S": "ACTIVE"}, ":c": {"S": "ZA"},
                                                   ":m": {"SS": co["modules"]}, ":at": {"S": now}})
        rows = []
        for p in co["people"]:
            sub = subs.get(p.get("login")) if p.get("login") else None
            if p.get("login") and not sub:
                print(f"warning: the {p['login']} login has no sub; it was not linked")
            if sub:
                ddb.put_item(TableName=TENANTS_TABLE, Item={"pk": {"S": f"USER#{sub}"}, "sk": {"S": f"TENANT#{tid}"}, "tenant_id": {"S": tid},
                                                            "created_at": {"S": "2026-12-27T00:00:00Z"}})
            rows.append({
                "pk": {"S": f"TENANT#{tid}#PERSON#{p['id']}"}, "sk": {"S": "PROFILE"}, "kind": {"S": "PROFILE"}, "tenant_id": {"S": tid},
                "person_id": {"S": p["id"]}, "origin": {"S": "e2e"}, "changed_by": {"S": "seed-dev"}, "changed_at": {"S": now},
                "first_name": {"S": p["first"]}, "last_name": {"S": p["last"]}, "status": {"S": "ACTIVE"}, "version": {"N": "1"},
                "start_date": {"S": "2025-03-03"}, "job_title": {"S": p["title"]}, "department": {"S": p["dept"]},
                "list_key": {"S": f"ACTIVE#{p['last'].lower()}#{p['first'].lower()}"},
                **({"work_email": {"S": p["email"]}} if p["email"] else {}), **({"user_sub": {"S": sub}} if sub else {}),
            })
        try:
            for i in range(0, len(rows), 25):
                todo = {CORE_PEOPLE_TABLE: [{"PutRequest": {"Item": r}} for r in rows[i:i + 25]]}
                for wait in range(8):
                    todo = ddb.batch_write_item(RequestItems=todo).get("UnprocessedItems") or {}
                    if not todo:
                        break
                    time.sleep(0.05 * 2 ** wait)
                if todo:
                    sys.exit("::error::the help desk companies' people were not all written")
            written += len(rows)
        except ddb.exceptions.ResourceNotFoundException:
            print("warning: the core-people table is not there; the help desk companies' people were not seeded")
        if co["open"]:
            try:
                # NH-470: only when nobody opened or closed it yet; a reset version would refuse the next save (the old version rows stay).
                for sk in ("OPEN#ACTIVE", "OPEN#V#000001"):
                    ddb.put_item(TableName=HELP_DESK_TABLE, ConditionExpression="attribute_not_exists(pk)", Item={
                        "pk": {"S": f"TENANT#{tid}#SETTINGS"}, "sk": {"S": sk}, "tenant_id": {"S": tid}, "version": {"N": "1"},
                        "saved_by": {"S": "seed-dev"}, "saved_at": {"S": now}, "value": {"M": {"open": {"BOOL": True}}}})
            except ddb.exceptions.ConditionalCheckFailedException:
                print("the factory's help desk was opened or closed before; left as it is")
            except ddb.exceptions.ResourceNotFoundException:
                print("warning: the help desk table is not there; the factory was not opened to staff")
            # NH-470 (HD-13): the factory's private people are no longer written here. NH-465 wrote them because the settings screen could not save
            # people yet; now the Administrator saves and confirms them (AC-21), and a seeded row would refuse that first save. Rows already there stay.
    # NH-505: each file checked by a made-up sign-in counts towards the day's limit, and the same sign-ins run every test. Their counts of today and yesterday
    # (South African days) are deleted, by exact key, so that a run never starts at the limit. No other row is touched. The same result on a second run.
    today = time.strftime("%Y-%m-%d", time.gmtime(time.time() + 7200))
    yesterday = time.strftime("%Y-%m-%d", time.gmtime(time.time() + 7200 - 86400))
    try:
        for key in ("shop", "factory"):
            tid = ids[key]["tenant"]
            for p in ids[key]["people"]:
                sub = subs.get(p.get("login")) if p.get("login") else None
                for day in (today, yesterday):
                    for kind in ("files-own", "files-hr"):
                        if sub:
                            ddb.delete_item(TableName=HELP_DESK_TABLE, Key={"pk": {"S": f"TENANT#{tid}#UPLOADS"}, "sk": {"S": f"COUNT#{day}#{sub}#{kind}"}})
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: the help desk table is not there; the made-up sign-ins' file counts were not cleared")
    return written


def seed_recui04(ddb, tenant_id: str) -> int:
    """REC-UI-04.2: put back the candidate the offer screens' dev walk drafts an offer for (cards/rec-ui-04.2.md, "REC-UI-04.2 dev seed").

    One company A candidate in Offer with no role (a REC-04 role would be cleared by reset-dev-rec04.py and add to REC-04 AC-10's count),
    the other hiring manager, and the seed tag. Its live-offer lock and every offer row of this candidate are from earlier runs, so they
    are deleted, and the Offers list does not grow by a row per run. The offer rows are found with a filtered Scan, not the GSI2 index:
    the seed-run fakes of the locked rec-04 and rec-14 tests refuse any index read. Not on reset-dev-rec04.py's list. Idempotent.
    """
    ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "rec-ui-04" / "dev-ids.json").read_text())
    cid = ids["candidate"]
    now = "2026-11-26T08:00:00.000Z"
    old = []
    for page in ddb.get_paginator("scan").paginate(
            TableName=STATE_TABLE, FilterExpression="begins_with(PK, :p) AND candidate_id = :c AND tenant_id = :t",
            ExpressionAttributeValues={":p": {"S": "OFFER#"}, ":c": {"S": cid}, ":t": {"S": tenant_id}}, ProjectionExpression="PK, SK, candidate_id, tenant_id"):
        old += [it for it in page.get("Items", []) if it.get("PK", {}).get("S", "").startswith("OFFER#")
                and it.get("candidate_id", {}).get("S") == cid and it.get("tenant_id", {}).get("S") == tenant_id]
    for it in old:
        ddb.delete_item(TableName=STATE_TABLE, Key={"PK": it["PK"], "SK": it["SK"]})
    ddb.delete_item(TableName=STATE_TABLE, Key={"PK": {"S": f"TENANT#{tenant_id}#OFFER_LIVE#{cid}"}, "SK": {"S": "LOCK"}})
    ddb.put_item(TableName=STATE_TABLE, Item={
        "PK": {"S": f"CANDIDATE#{cid}"}, "SK": {"S": "SAGA"}, "GSI1PK": {"S": f"TENANT#{tenant_id}"}, "GSI1SK": {"S": f"SAGA#{now}#{cid}"},
        "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id}, "firstName": {"S": ids["firstName"]}, "lastName": {"S": ids["lastName"]},
        "positionTitle": {"S": "Demo role"}, "positionLevel": {"S": "MID"}, "currentStage": {"S": "OFFER"}, "stageEnteredAt": {"S": now},
        "status": {"S": "ACTIVE"}, "slaStatus": {"S": "ON_TRACK"}, "createdAt": {"S": now}, "hiringManagerId": {"S": OTHER_HIRING_MANAGER}, "seed": {"S": SEED_TAG},
    })
    return 1 + len(old)


def seed_recui01_6(ddb, tenant_id: str) -> int:
    """REC-UI-01.6 AC-19: one role of its own and one candidate on it, in Interview, with a Not hired decision waiting for any HR person,
    recorded by a seed id that is no test login. Written whole with PutItem every run (the HR login's confirm on the last run removed
    the decision and wrote history and settingVersions), and the candidate's STAGE# history rows are deleted. The role is not a REC-04
    role, so reset-dev-rec04.py leaves it alone. Company A's settings are not touched. Ids in support/rec-ui-01.6/dev-ids.json. Idempotent.
    """
    ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "rec-ui-01.6" / "dev-ids.json").read_text())
    now = "2026-11-27T08:00:00.000Z"
    cid, rid = ids["candidate"], ids["role"]
    ddb.put_item(TableName=ROLES_TABLE, Item={
        "pk": {"S": f"TENANT#{tenant_id}"}, "sk": {"S": f"ROLE#{rid}"}, "tenant_id": {"S": tenant_id}, "role_id": {"S": rid},
        "job_title": {"S": ids["roleTitle"]}, "department": {"S": "Operations"}, "level": {"S": "MID"},
        "hiring_manager_id": {"S": OTHER_HIRING_MANAGER},
        "criteria": {"L": [{"M": {"key": {"S": k}, "label": {"S": l}}} for k, l in REC04_CRITERIA]},
        "panel_size": {"N": str(REC04_PANEL["MID"])}, "status": {"S": "OPEN"}, "opened_at": {"S": now},
        "opened_by": {"S": "seed-dev"}, "legacy": {"BOOL": False}, "seed": {"S": SEED_TAG},
    })
    pk = f"CANDIDATE#{cid}"
    stale = ddb.query(TableName=STATE_TABLE, KeyConditionExpression="PK = :pk AND begins_with(SK, :p)",
                      ExpressionAttributeValues={":pk": {"S": pk}, ":p": {"S": "STAGE#"}}, ProjectionExpression="PK, SK")
    for item in stale.get("Items", []):
        ddb.delete_item(TableName=STATE_TABLE, Key={"PK": item["PK"], "SK": item["SK"]})
    ddb.put_item(TableName=STATE_TABLE, Item={
        "PK": {"S": pk}, "SK": {"S": "SAGA"}, "GSI1PK": {"S": f"TENANT#{tenant_id}"}, "GSI1SK": {"S": f"SAGA#{now}#{cid}"},
        "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id}, "role_id": {"S": rid},
        "firstName": {"S": ids["firstName"]}, "lastName": {"S": ids["lastName"]},
        "email": {"S": f"pepla-demo-recui016.waiting@{MAIL_DOMAIN}"},
        "positionTitle": {"S": ids["roleTitle"]}, "positionLevel": {"S": "MID"}, "department": {"S": "Operations"},
        "currentStage": {"S": "INTERVIEW"}, "stageEnteredAt": {"S": now}, "status": {"S": "ACTIVE"},
        "slaStatus": {"S": "ON_TRACK"}, "createdAt": {"S": now}, "appliedDate": {"S": now}, "seed": {"S": SEED_TAG},
        "not_hired_pending": {"M": {
            "by": {"S": ids["recorder"]}, "reason_code": {"S": ids["reasonCode"]}, "at": {"S": now},
            "awaiting": {"M": {"kind": {"S": "HR"}}}, "note": {"S": ids["note"]},
        }},
    })
    return 2 + len(stale.get("Items", []))


def seed_nh298(ddb, tenant_id: str) -> int:
    """NH-298 AC-13: one role of its own in company A with two candidates on it. One at Interview (MID, no hiring manager, no settingVersions)
    with one COMPLETED interview of the type dev-ids.json names and no votes; one at Offer with a SENT offer drafted by a seed id that is no
    test login, expiring 60 days from the run and starting after that, and that offer's live-offer lock. Every row is written whole with
    PutItem every run, so a stray change by hand is put back. The role is not a REC-04 role, so reset-dev-rec04.py leaves it alone. Company
    A's settings are not touched. Nothing is sent: no route runs. The test only reads. Ids in support/nh-298/dev-ids.json. Idempotent."""
    ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "nh-298" / "dev-ids.json").read_text())
    now = "2026-12-09T08:00:00.000Z"
    rid = ids["role"]
    ddb.put_item(TableName=ROLES_TABLE, Item={
        "pk": {"S": f"TENANT#{tenant_id}"}, "sk": {"S": f"ROLE#{rid}"}, "tenant_id": {"S": tenant_id}, "role_id": {"S": rid},
        "job_title": {"S": ids["roleTitle"]}, "department": {"S": "Operations"}, "level": {"S": "MID"},
        "hiring_manager_id": {"S": OTHER_HIRING_MANAGER},
        "criteria": {"L": [{"M": {"key": {"S": k}, "label": {"S": l}}} for k, l in REC04_CRITERIA]},
        "panel_size": {"N": str(REC04_PANEL["MID"])}, "status": {"S": "OPEN"}, "opened_at": {"S": now},
        "opened_by": {"S": "seed-dev"}, "legacy": {"BOOL": False}, "seed": {"S": SEED_TAG},
    })
    def saga(cid, first, last, stage, mail):
        return {
            "PK": {"S": f"CANDIDATE#{cid}"}, "SK": {"S": "SAGA"}, "GSI1PK": {"S": f"TENANT#{tenant_id}"}, "GSI1SK": {"S": f"SAGA#{now}#{cid}"},
            "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id}, "role_id": {"S": rid},
            "firstName": {"S": first}, "lastName": {"S": last}, "email": {"S": f"pepla-demo-nh298.{mail}@{MAIL_DOMAIN}"},
            "positionTitle": {"S": ids["roleTitle"]}, "positionLevel": {"S": "MID"}, "department": {"S": "Operations"},
            "currentStage": {"S": stage}, "stageEnteredAt": {"S": now}, "status": {"S": "ACTIVE"},
            "slaStatus": {"S": "ON_TRACK"}, "createdAt": {"S": now}, "appliedDate": {"S": now}, "seed": {"S": SEED_TAG},
        }
    icid = ids["interviewCandidate"]
    ddb.put_item(TableName=STATE_TABLE, Item=saga(icid, ids["interviewFirst"], ids["interviewLast"], "INTERVIEW", "interview"))
    ddb.put_item(TableName=STATE_TABLE, Item={
        "PK": {"S": f"CANDIDATE#{icid}"}, "SK": {"S": f"INTERVIEW#{ids['interview']}"},
        "interviewId": {"S": ids["interview"]}, "candidateId": {"S": icid}, "tenant_id": {"S": tenant_id},
        "interviewType": {"S": ids["interviewType"]}, "status": {"S": "COMPLETED"}, "scheduledAt": {"S": "2026-12-08T09:00:00.000Z"},
        "votesRequired": {"N": "0"}, "votesSubmitted": {"N": "0"}, "panelMemberIds": {"L": []},
        "createdAt": {"S": now}, "seed": {"S": SEED_TAG},
    })
    ocid, oid = ids["offerCandidate"], ids["offer"]
    ddb.put_item(TableName=STATE_TABLE, Item=saga(ocid, ids["offerFirst"], ids["offerLast"], "OFFER", "offer"))
    ddb.put_item(TableName=STATE_TABLE, Item={
        "PK": {"S": f"OFFER#{oid}"}, "SK": {"S": "OFFER"}, "GSI2PK": {"S": f"TENANT#{tenant_id}#OFFER"}, "GSI2SK": {"S": f"{now}#{oid}"},
        "offer_id": {"S": oid}, "candidate_id": {"S": ocid}, "tenant_id": {"S": tenant_id}, "candidate_name": {"S": f"{ids['offerFirst']} {ids['offerLast']}"},
        "role_id": {"S": rid}, "role_title": {"S": ids["roleTitle"]}, "department": {"S": "Operations"}, "state": {"S": "SENT"}, "version": {"N": "4"},
        "salary": {"N": "650000"}, "currency": {"S": "ZAR"},
        "start_date": {"S": time.strftime("%Y-%m-%d", time.gmtime(time.time() + 75 * 86400))},
        "expiry_date": {"S": time.strftime("%Y-%m-%d", time.gmtime(time.time() + 60 * 86400))},
        "drafted_by": {"S": ids["drafter"]}, "drafted_by_name": {"S": ids["drafterName"]}, "created_at": {"S": now}, "updated_at": {"S": now},
        "submitted_at": {"S": now}, "sent_at": {"S": now}, "approval_history": {"L": []},
        "history": {"L": [
            {"M": {"from": {"NULL": True}, "to": {"S": "DRAFT"}, "by_kind": {"S": "person"}, "by_name": {"S": ids["drafterName"]}, "at": {"S": now}}},
            {"M": {"from": {"S": "DRAFT"}, "to": {"S": "WAITING_APPROVAL"}, "by_kind": {"S": "person"}, "by_name": {"S": ids["drafterName"]}, "at": {"S": now}}},
            {"M": {"from": {"S": "WAITING_APPROVAL"}, "to": {"S": "APPROVED"}, "by_kind": {"S": "person"}, "by_name": {"S": ids["drafterName"]}, "at": {"S": now}}},
            {"M": {"from": {"S": "APPROVED"}, "to": {"S": "SENT"}, "by_kind": {"S": "person"}, "by_name": {"S": ids["drafterName"]}, "at": {"S": now}}},
        ]},
        "seed": {"S": SEED_TAG},
    })
    ddb.put_item(TableName=STATE_TABLE, Item={
        "PK": {"S": f"TENANT#{tenant_id}#OFFER_LIVE#{ocid}"}, "SK": {"S": "LOCK"}, "live_offer_id": {"S": oid}, "tenant_id": {"S": tenant_id},
    })
    return 6


def seed_recui04_1(ddb, tenant_id: str) -> int:
    """REC-UI-04.1 AC-13 (NH-230 step B): one role of its own in company A (open, no hiring manager), one candidate in Offer on it and one
    Sent offer that looks real (approval record, full history Draft, Waiting for approval, Approved, Sent, names and times), plus the offer's
    live-offer lock. Each run first deletes what the last run's accept made (the employee, uuid5 of the company and offer; the candidate's
    stage history rows; the email lock), then writes every row whole, so the offer is Sent, the candidate in Offer and the role open again.
    Robot address, so nothing can email a real person. Own ids in support/rec-ui-04.1/dev-ids.json, so it never races REC-06 AC-10 and
    the REC-04 roles are left alone. Idempotent."""
    ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "rec-ui-04.1" / "dev-ids.json").read_text())
    now = "2026-12-09T08:00:00.000Z"
    rid, cid, oid, email = ids["role"], ids["candidate"], ids["offer"], ids["email"]
    eid = str(uuid.uuid5(uuid.UUID(ids["employeeIdNamespace"]), f"{tenant_id}:{oid}"))
    try:
        ddb.delete_item(TableName="employees", Key={"employee_id": {"S": eid}}, ConditionExpression="tenant_id = :t",
                        ExpressionAttributeValues={":t": {"S": tenant_id}})
    except ClientError as e:
        if e.response["Error"]["Code"] != "ConditionalCheckFailedException":
            raise
    clear_offer_record(ddb, tenant_id, eid, oid)  # NH-367: the accept also wrote the person's record; the next run's accept would meet it (409)
    clear_hire_leftovers(ddb, tenant_id, cid, email)
    ddb.put_item(TableName=ROLES_TABLE, Item={
        "pk": {"S": f"TENANT#{tenant_id}"}, "sk": {"S": f"ROLE#{rid}"}, "tenant_id": {"S": tenant_id}, "role_id": {"S": rid},
        "job_title": {"S": ids["roleTitle"]}, "department": {"S": ids["department"]}, "level": {"S": ids["level"]},
        "criteria": {"L": [{"M": {"key": {"S": k}, "label": {"S": l}}} for k, l in REC04_CRITERIA]},
        "panel_size": {"N": str(REC04_PANEL[ids["level"]])}, "status": {"S": "OPEN"}, "opened_at": {"S": now},
        "opened_by": {"S": "seed-dev"}, "legacy": {"BOOL": False}, "seed": {"S": SEED_TAG},
    })
    ddb.put_item(TableName=STATE_TABLE, Item={
        "PK": {"S": f"CANDIDATE#{cid}"}, "SK": {"S": "SAGA"}, "GSI1PK": {"S": f"TENANT#{tenant_id}"}, "GSI1SK": {"S": f"SAGA#{now}#{cid}"},
        "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id}, "role_id": {"S": rid},
        "firstName": {"S": ids["firstName"]}, "lastName": {"S": ids["lastName"]}, "email": {"S": email}, "phone": {"S": ids["phone"]},
        "positionTitle": {"S": ids["roleTitle"]}, "positionLevel": {"S": ids["level"]}, "department": {"S": ids["department"]},
        "currentStage": {"S": "OFFER"}, "stageEnteredAt": {"S": now}, "status": {"S": "ACTIVE"},
        "slaStatus": {"S": "ON_TRACK"}, "createdAt": {"S": now}, "appliedDate": {"S": now}, "seed": {"S": SEED_TAG},
    })
    drafter, approver = ids["draftedByName"], ids["approverName"]
    def step(frm, to, name):
        return {"M": {"from": {"S": frm} if frm else {"NULL": True}, "to": {"S": to}, "by_kind": {"S": "person"}, "by_name": {"S": name}, "at": {"S": now}}}
    ddb.put_item(TableName=STATE_TABLE, Item={
        "PK": {"S": f"OFFER#{oid}"}, "SK": {"S": "OFFER"}, "GSI2PK": {"S": f"TENANT#{tenant_id}#OFFER"}, "GSI2SK": {"S": f"{now}#{oid}"},
        "offer_id": {"S": oid}, "candidate_id": {"S": cid}, "tenant_id": {"S": tenant_id}, "candidate_name": {"S": f"{ids['firstName']} {ids['lastName']}"},
        "role_id": {"S": rid}, "role_title": {"S": ids["roleTitle"]}, "department": {"S": ids["department"]}, "state": {"S": "SENT"}, "version": {"N": "4"},
        "salary": {"N": str(ids["salary"])}, "currency": {"S": ids["currency"]}, "start_date": {"S": ids["startDate"]}, "expiry_date": {"S": ids["expiryDate"]},
        "drafted_by": {"S": "seed-drafter"}, "drafted_by_name": {"S": drafter}, "created_at": {"S": now}, "updated_at": {"S": now},
        "submitted_at": {"S": now}, "sent_at": {"S": now}, "approval_history": {"L": []},
        "approval": {"M": {"approver_id": {"S": "seed-approver"}, "approver_name": {"S": approver}, "at": {"S": now}, "mode": {"S": "ONE_APPROVER"}}},
        "history": {"L": [step(None, "DRAFT", drafter), step("DRAFT", "WAITING_APPROVAL", drafter),
                          step("WAITING_APPROVAL", "APPROVED", approver), step("APPROVED", "SENT", drafter)]},
        "seed": {"S": SEED_TAG},
    })
    ddb.put_item(TableName=STATE_TABLE, Item={
        "PK": {"S": f"TENANT#{tenant_id}#OFFER_LIVE#{cid}"}, "SK": {"S": "LOCK"}, "live_offer_id": {"S": oid}, "tenant_id": {"S": tenant_id},
    })
    return 4


def seed_rec_ui_01_8(ddb, tenant_id: str) -> int:
    """NH-320 (REC-UI-01.8) AC-B6: one role of its own and one candidate per width on it, at Applied, in company A. The dev run seeds
    once and runs at 1280 and 390, so each width opens its own candidate (the test only reads). Written whole with PutItem every run.
    The role is not a REC-04 role, so reset-dev-rec04.py leaves it alone. Ids in support/rec-ui-01.8/dev-ids.json. Idempotent."""
    ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "rec-ui-01.8" / "dev-ids.json").read_text())
    now = "2026-11-29T08:00:00.000Z"
    rid = ids["role"]
    ddb.put_item(TableName=ROLES_TABLE, Item={
        "pk": {"S": f"TENANT#{tenant_id}"}, "sk": {"S": f"ROLE#{rid}"}, "tenant_id": {"S": tenant_id}, "role_id": {"S": rid},
        "job_title": {"S": ids["roleTitle"]}, "department": {"S": "Operations"}, "level": {"S": "MID"},
        "hiring_manager_id": {"S": OTHER_HIRING_MANAGER},
        "criteria": {"L": [{"M": {"key": {"S": k}, "label": {"S": l}}} for k, l in REC04_CRITERIA]},
        "panel_size": {"N": str(REC04_PANEL["MID"])}, "status": {"S": "OPEN"}, "opened_at": {"S": now},
        "opened_by": {"S": "seed-dev"}, "legacy": {"BOOL": False}, "seed": {"S": SEED_TAG},
    })
    for width in ("desk", "phone"):
        x = ids[width]
        cid = x["candidate"]
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": f"CANDIDATE#{cid}"}, "SK": {"S": "SAGA"}, "GSI1PK": {"S": f"TENANT#{tenant_id}"}, "GSI1SK": {"S": f"SAGA#{now}#{cid}"},
            "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id}, "role_id": {"S": rid},
            "firstName": {"S": x["firstName"]}, "lastName": {"S": x["lastName"]},
            "email": {"S": f"pepla-demo-recui018.link-{width}@{MAIL_DOMAIN}"},
            "positionTitle": {"S": ids["roleTitle"]}, "positionLevel": {"S": "MID"}, "department": {"S": "Operations"},
            "currentStage": {"S": "APPLIED"}, "stageEnteredAt": {"S": now}, "status": {"S": "ACTIVE"},
            "slaStatus": {"S": "ON_TRACK"}, "createdAt": {"S": now}, "appliedDate": {"S": now}, "seed": {"S": SEED_TAG},
        })
    return 3


def seed_rec13b_walk_legacy(ddb) -> int:
    """REC-13 step B (rec-13b) AC-13: four legacy candidates of the walk company C, written whole every run with no role_id, so the
    workflow's attach step (company C only) gives them roles again each run. Ids and values in support/rec-13b/dev-ids.json."""
    ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "rec-13b" / "dev-ids.json").read_text())
    tid = ids["tenant"]
    for c in ids["candidates"].values():
        item = {
            "PK": {"S": f"CANDIDATE#{c['id']}"}, "SK": {"S": "SAGA"}, "GSI1PK": {"S": f"TENANT#{tid}"}, "GSI1SK": {"S": f"SAGA#{c['applied']}#{c['id']}"},
            "candidateId": {"S": c["id"]}, "tenant_id": {"S": tid}, "firstName": {"S": c["firstName"]}, "lastName": {"S": c["lastName"]},
            "email": {"S": c["email"]}, "positionTitle": {"S": c["title"]}, "positionLevel": {"S": c["level"]}, "department": {"S": c["department"]},
            "currentStage": {"S": c["stage"]}, "stageEnteredAt": {"S": c["applied"]}, "status": {"S": "ACTIVE"}, "slaStatus": {"S": "ON_TRACK"},
            "createdAt": {"S": c["applied"]}, "appliedDate": {"S": c["applied"]},
        }
        if c["hm"]:
            item["hiringManagerId"] = {"S": c["hm"]}
        ddb.put_item(TableName=STATE_TABLE, Item=item)
    return len(ids["candidates"])


def _active_config(ddb, tenant_id: str, config_type: str):
    r = ddb.query(TableName="talent-flow-config", IndexName="GSI1-active-configs", KeyConditionExpression="GSI1PK = :pk AND GSI1SK = :sk",
                  ExpressionAttributeValues={":pk": {"S": f"TENANT#{tenant_id}#ACTIVE"}, ":sk": {"S": f"CONFIG#{config_type}"}}, Limit=1)
    items = r.get("Items", [])
    if not items:
        return None
    got = ddb.get_item(TableName="talent-flow-config", Key={"PK": items[0]["PK"], "SK": items[0]["SK"]}, ConsistentRead=True).get("Item")
    return got


def _new_config_version(ddb, tenant_id: str, config_type: str, active, data_av: dict, now: str) -> int:
    """Version N+1 of one setting, active, with N turned off, in one transaction (the shape the settings screen writes)."""
    n = int(active["version"]["N"]) if active else 0
    nxt = n + 1
    items = [{"Put": {"TableName": "talent-flow-config", "ConditionExpression": "attribute_not_exists(SK)", "Item": {
        "PK": {"S": f"TENANT#{tenant_id}"}, "SK": {"S": f"CONFIG#{config_type}#v{nxt}"},
        "GSI1PK": {"S": f"TENANT#{tenant_id}#ACTIVE"}, "GSI1SK": {"S": f"CONFIG#{config_type}"},
        "tenant_id": {"S": tenant_id}, "configType": {"S": config_type}, "version": {"N": str(nxt)}, "isActive": {"BOOL": True},
        "data": {"M": data_av}, "createdAt": {"S": now}, "createdBy": {"S": "seed-dev"}}}}]
    if active:
        items.append({"Update": {"TableName": "talent-flow-config", "Key": {"PK": active["PK"], "SK": active["SK"]},
                                 "ConditionExpression": "isActive = :on", "UpdateExpression": "SET isActive = :off REMOVE GSI1PK, GSI1SK",
                                 "ExpressionAttributeValues": {":on": {"BOOL": True}, ":off": {"BOOL": False}}}})
    ddb.transact_write_items(TransactItems=items)
    return nxt


def _av(v):
    if isinstance(v, bool):
        return {"BOOL": v}
    if isinstance(v, (int, float)):
        return {"N": str(v)}
    if isinstance(v, str):
        return {"S": v}
    if isinstance(v, list):
        return {"L": [_av(x) for x in v]}
    if isinstance(v, dict):
        return {"M": {k: _av(x) for k, x in v.items()}}
    return {"NULL": True}


# REC-03.3: the eight old stage names of the removed seed, written into company C's time limits on every run so the workflow's fold step
# always has input. Old names live in the stage file only in the app; this is test data for the fold.
REC033_OLD_LIMITS = {"APPLICATION_REVIEW": 24, "PHONE_SCREENING": 48, "TECHNICAL_INTERVIEW": 72, "PANEL_INTERVIEW": 96,
                     "EVALUATION": 48, "OFFER_PREPARATION": 24, "OFFER_APPROVAL": 72, "OFFER_DELIVERY": 24}
REC033_OPEN_CODES = ("APPLIED", "SCREENING", "INTERVIEW", "OFFER")


def seed_rec033(ddb) -> int:
    """REC-03.3 (NH-257) AC-7, walk company C only (support/rec-03.3/dev-ids.json). (1) A new active SLA_THRESHOLDS version holding the
    eight old names and C's other keys as they were, with no open-stage code key, the previous version turned off: the workflow's fold
    step then folds it. (2) One Interview candidate with a split panel (a STRONG_YES and a STRONG_NO vote, written before the candidate
    row so the rule engine sees them), locked to a rules version of C that holds RULE-PANEL-001 as the dev ids give it (a new version
    only when the active one does not already hold it). Every row under the candidate is removed first. Company A is not touched."""
    ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "rec-03.3" / "dev-ids.json").read_text())
    tid = ids["tenant"]
    now = time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime())
    written = 0
    sla = _active_config(ddb, tid, "SLA_THRESHOLDS")
    kept = {k: v for k, v in (sla or {}).get("data", {}).get("M", {}).items() if k not in REC033_OPEN_CODES and k not in REC033_OLD_LIMITS}
    _new_config_version(ddb, tid, "SLA_THRESHOLDS", sla, {**kept, **{k: {"N": str(v)} for k, v in REC033_OLD_LIMITS.items()}}, now)
    written += 1
    rules = _active_config(ddb, tid, "INTELLIGENCE_RULES")
    want = _av(ids["rule"])
    have = (rules or {}).get("data", {}).get("M", {}).get("rules", {}).get("L", [])
    if rules and want in have:
        rules_version = int(rules["version"]["N"])
    else:
        others = [r for r in have if r.get("M", {}).get("id", {}).get("S") != ids["rule"]["id"]]
        rules_version = _new_config_version(ddb, tid, "INTELLIGENCE_RULES", rules, {"rules": {"L": others + [want]}}, now)
        written += 1
    c = ids["candidate"]
    pk = f"CANDIDATE#{c['id']}"
    for page in ddb.get_paginator("query").paginate(TableName=STATE_TABLE, KeyConditionExpression="PK = :pk",
                                                     ExpressionAttributeValues={":pk": {"S": pk}}, ProjectionExpression="PK, SK"):
        for item in page.get("Items", []):
            ddb.delete_item(TableName=STATE_TABLE, Key={"PK": item["PK"], "SK": item["SK"]})
    for n, rating in enumerate(("STRONG_YES", "STRONG_NO")):
        voter = f"seed-rec033-voter-{n + 1}"
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": pk}, "SK": {"S": f"VOTE#{voter}#iv-rec033-split"}, "voterId": {"S": voter}, "interviewId": {"S": "iv-rec033-split"},
            "candidateId": {"S": c["id"]}, "tenant_id": {"S": tid}, "rating": {"S": rating}, "createdAt": {"S": now}, "seed": {"S": SEED_TAG},
        })
        written += 1
    ddb.put_item(TableName=STATE_TABLE, Item={
        "PK": {"S": pk}, "SK": {"S": "SAGA"}, "GSI1PK": {"S": f"TENANT#{tid}"}, "GSI1SK": {"S": f"SAGA#{now}#{c['id']}"},
        "candidateId": {"S": c["id"]}, "tenant_id": {"S": tid}, "role_id": {"S": c["role_id"]}, "firstName": {"S": c["firstName"]},
        "lastName": {"S": c["lastName"]}, "email": {"S": c["email"]}, "positionTitle": {"S": c["title"]}, "positionLevel": {"S": c["level"]},
        "department": {"S": "Operations"}, "currentStage": {"S": c["stage"]}, "stageEnteredAt": {"S": now}, "status": {"S": "ACTIVE"},
        "slaStatus": {"S": "ON_TRACK"}, "createdAt": {"S": now}, "appliedDate": {"S": now}, "seed": {"S": SEED_TAG},
        "settingVersions": {"M": {"INTELLIGENCE_RULES": {"N": str(rules_version)}}},
    })
    return written + 1


def seed_rec_ui_02_6(ddb, tenant_id: str) -> int:
    """REC-UI-02 step 5 (rec-ui-02.6) AC-H9: one hired candidate per width (the dev run opens each at 1280 and 390), each with an
    employee_id, and that employee row, in company A. Written whole with PutItem every run; nothing the tests do changes them (the test
    only reads). The employee rows use robot addresses (blackhole.postmarkapp.com) and stage INVITED, so nothing is ever sent. Ids in
    support/rec-ui-02/hired-dev-ids.json. No role row: role_id stays empty, as an old candidate's. Idempotent."""
    ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "rec-ui-02" / "hired-dev-ids.json").read_text())
    now = "2026-11-25T08:00:00.000Z"
    written = 0
    for width in ("desk", "phone"):
        x = ids[width]
        cid, eid = x["candidate"], x["employee"]
        email = f"pepla-demo-recui026.hired-{width}@{MAIL_DOMAIN}"
        ddb.put_item(TableName="employees", Item=employee_item(eid, x["firstName"], x["lastName"], email, "Operations", "Demo role", "INVITED", tenant_id=tenant_id))
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": f"CANDIDATE#{cid}"}, "SK": {"S": "SAGA"}, "GSI1PK": {"S": f"TENANT#{tenant_id}"}, "GSI1SK": {"S": f"SAGA#{now}#{cid}"},
            "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id}, "firstName": {"S": x["firstName"]}, "lastName": {"S": x["lastName"]},
            "email": {"S": email}, "positionTitle": {"S": "Demo role"}, "positionLevel": {"S": "MID"}, "department": {"S": "Operations"},
            "currentStage": {"S": "HIRED"}, "stageEnteredAt": {"S": now}, "hired_at": {"S": now}, "status": {"S": "ACTIVE"},
            "slaStatus": {"S": "ON_TRACK"}, "createdAt": {"S": now}, "appliedDate": {"S": now}, "employee_id": {"S": eid}, "seed": {"S": SEED_TAG},
        })
        written += 2
    return written


def seed_rec_ui_02_9(ddb, tenant_id: str) -> int:
    """REC-UI-02 step 9 (rec-ui-02.9) AC-RO11: one candidate per test width (reopen-dev-ids.json is keyed by Playwright project; the
    dev step runs each width once and this seed once). The dev test records Not hired on it and reopens it, so every row under each
    candidate is removed first and the SAGA row is written back at the file's open stage: a half-failed run never leaves one Not hired.
    The level is the first of JUNIOR, MID, SENIOR whose second confirmation is off in the company's ACTIVE REJECTION_RULES (read, never
    changed; the defaults have it off everywhere), so the HR login decides alone. No role, no offer row, no hiring manager. Idempotent."""
    ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "rec-ui-02" / "reopen-dev-ids.json").read_text())
    stages = {"Applied": "APPLIED", "Screening": "SCREENING", "Interview": "INTERVIEW", "Offer": "OFFER"}
    try:
        r = ddb.query(TableName="talent-flow-config", IndexName="GSI1-active-configs", KeyConditionExpression="GSI1PK = :pk AND GSI1SK = :sk",
                      ExpressionAttributeValues={":pk": {"S": f"TENANT#{tenant_id}#ACTIVE"}, ":sk": {"S": "CONFIG#REJECTION_RULES"}}, Limit=1)
        items = r.get("Items", [])
    except ddb.exceptions.ResourceNotFoundException:
        items = []
    second = items[0].get("data", {}).get("M", {}).get("secondConfirmation", {}).get("M", {}) if items else {}
    level = next((name for name in ("JUNIOR", "MID", "SENIOR") if not second.get(name, {}).get("BOOL", False)), None)
    if level is None:
        print("warning: every level needs a second confirmation; the REC-UI-02.9 candidates were not written")
        return 0
    now = time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 86400))
    written = 0
    for key, x in ids.items():
        if not isinstance(x, dict):
            continue
        cid = x["candidate"]
        pk = f"CANDIDATE#{cid}"
        for page in ddb.get_paginator("query").paginate(TableName=STATE_TABLE, KeyConditionExpression="PK = :pk",
                                                         ExpressionAttributeValues={":pk": {"S": pk}}, ProjectionExpression="PK, SK"):
            for item in page.get("Items", []):
                ddb.delete_item(TableName=STATE_TABLE, Key={"PK": item["PK"], "SK": item["SK"]})
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": pk}, "SK": {"S": "SAGA"}, "GSI1PK": {"S": f"TENANT#{tenant_id}"}, "GSI1SK": {"S": f"SAGA#{now}#{cid}"},
            "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id}, "firstName": {"S": x["firstName"]}, "lastName": {"S": x["lastName"]},
            "email": {"S": f"pepla-demo-recui029.reopen-{key}@{MAIL_DOMAIN}"}, "positionTitle": {"S": "Demo role"}, "positionLevel": {"S": level},
            "department": {"S": "Operations"}, "currentStage": {"S": stages[x["stage"]]}, "stageEnteredAt": {"S": now}, "status": {"S": "ACTIVE"},
            "slaStatus": {"S": "ON_TRACK"}, "createdAt": {"S": now}, "appliedDate": {"S": now}, "seed": {"S": SEED_TAG},
        })
        written += 1
    return written


def seed_rec09(ddb, tenant_id: str, panel_sub: str, hr_sub: str) -> int:
    """REC-09 dev seed (cards/rec-09.md): four candidates of company A, put back every run (support/rec-09/dev-ids.json). `overdue` entered
    Applied 30 days ago (Over time flag); `missed` has an interview 26 hours past with no vote (Missed interview); `strongNo` has a Strong
    no count of 1 at Interview (Strong no flag); `draftOffer` is at Offer with a SENT offer that expires tomorrow. Rows under each
    candidate and the flag, draft and reminder guard rows of earlier runs are removed first, by key (nothing is scanned). The candidate
    rows carry no role_id, so reset-dev-rec04.py leaves them alone. The overdue candidate is written as BREACHED (slaStatus and slaBreachedAt), so
    the rule engine fires on the write and does not wait for the hourly job. The HR test login's flag rows for these four candidates are removed
    first (a query on that person's own key, no scan), so a flag the check finds is today's firing, not a row inside the 24 hour cooldown. Idempotent."""
    ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "rec-09" / "dev-ids.json").read_text())
    now_s = time.time()
    iso = lambda t: time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(t))
    written = 0
    if hr_sub:
        for page in ddb.get_paginator("query").paginate(TableName="talent-flow-notifications", KeyConditionExpression="PK = :pk AND begins_with(SK, :p)",
                                                         ExpressionAttributeValues={":pk": {"S": f"USER#{hr_sub}"}, ":p": {"S": "NOTIF#"}}, ProjectionExpression="PK, SK, candidateId"):
            for item in page.get("Items", []):
                if item.get("candidateId", {}).get("S") in ids.values():
                    ddb.delete_item(TableName="talent-flow-notifications", Key={"PK": item["PK"], "SK": item["SK"]})
                    written += 1
    for name, cid in ids.items():
        pk = f"CANDIDATE#{cid}"
        for page in ddb.get_paginator("query").paginate(TableName=STATE_TABLE, KeyConditionExpression="PK = :pk",
                                                         ExpressionAttributeValues={":pk": {"S": pk}}, ProjectionExpression="PK, SK"):
            for item in page.get("Items", []):
                ddb.delete_item(TableName=STATE_TABLE, Key={"PK": item["PK"], "SK": item["SK"]})
        # Drafts of earlier runs sit under the company's DRAFT# index; they are found by the candidate's own draft key.
        ddb.delete_item(TableName=STATE_TABLE, Key={"PK": {"S": pk}, "SK": {"S": "DRAFT#offer-expiry"}})
        ddb.delete_item(TableName=STATE_TABLE, Key={"PK": {"S": f"OFFER#offer-{cid.lower()}"}, "SK": {"S": "OFFER"}})
        stage = {"overdue": "APPLIED", "missed": "INTERVIEW", "strongNo": "INTERVIEW", "draftOffer": "OFFER"}[name]
        entered = iso(now_s - (30 * 86400 if name == "overdue" else 2 * 86400))
        item = {
            "PK": {"S": pk}, "SK": {"S": "SAGA"}, "GSI1PK": {"S": f"TENANT#{tenant_id}"}, "GSI1SK": {"S": f"SAGA#{entered}#{cid}"},
            "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id}, "firstName": {"S": "Rec09"}, "lastName": {"S": f"Seed-{name}"},
            "email": {"S": f"pepla-demo-rec09.{name.lower()}@{MAIL_DOMAIN}"}, "positionTitle": {"S": "Demo role"}, "positionLevel": {"S": "MID"},
            "department": {"S": "Operations"}, "currentStage": {"S": stage}, "stageEnteredAt": {"S": entered}, "status": {"S": "ACTIVE"},
            "slaStatus": {"S": "ON_TRACK"}, "createdAt": {"S": entered}, "appliedDate": {"S": entered}, "hiringManagerId": {"S": OTHER_HIRING_MANAGER}, "seed": {"S": SEED_TAG},
        }
        if name == "overdue":
            item["slaStatus"] = {"S": "BREACHED"}
            item["slaBreachedAt"] = {"S": iso(now_s - 86400)}
        if name == "strongNo":
            item["strong_no_count"] = {"N": "1"}
        ddb.put_item(TableName=STATE_TABLE, Item=item)
        written += 1
        if name == "missed":
            iv_id = f"iv-rec09dev-{cid[-6:].lower()}"
            ddb.put_item(TableName=STATE_TABLE, Item={
                "PK": {"S": pk}, "SK": {"S": f"INTERVIEW#{iv_id}"}, "interviewId": {"S": iv_id}, "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id},
                "interviewType": {"S": "TECHNICAL"}, "status": {"S": "SCHEDULED"}, "scheduledAt": {"S": iso(now_s - 26 * 3600)}, "length_minutes": {"N": "60"},
                "where": {"S": "IN_PERSON"}, "place": {"S": "Durban depot"}, "sequence": {"N": "1"}, "votesSubmitted": {"N": "0"},
                "panelMemberIds": {"L": [{"S": panel_sub}]}, "createdAt": {"S": entered}, "seed": {"S": SEED_TAG},
            })
            for day_back in (0, 1):
                day = time.strftime("%Y-%m-%d", time.gmtime(now_s + 7200 - day_back * 86400))
                ddb.delete_item(TableName="talent-flow-notifications", Key={"PK": {"S": f"INTERVIEWER_REMINDER#{iv_id}#{panel_sub}#{day}"}, "SK": {"S": "REMINDER"}})
            written += 1
        if name == "draftOffer":
            offer_id = f"offer-{cid.lower()}"
            ddb.put_item(TableName=STATE_TABLE, Item={
                "PK": {"S": f"OFFER#{offer_id}"}, "SK": {"S": "OFFER"}, "offer_id": {"S": offer_id}, "candidate_id": {"S": cid}, "tenant_id": {"S": tenant_id},
                "state": {"S": "SENT"}, "expiry_date": {"S": time.strftime("%Y-%m-%d", time.gmtime(now_s + 86400 + 7200))}, "start_date": {"S": "2027-02-01"},
                "salary": {"N": "100000"}, "currency": {"S": "ZAR"}, "version": {"N": "3"}, "seed": {"S": SEED_TAG},
                "GSI2PK": {"S": f"TENANT#{tenant_id}#OFFER"}, "GSI2SK": {"S": f"{iso(now_s)}#{offer_id}"},
            })
            written += 1
    return written


def seed_rec_ui_02_7(ddb, tenant_id: str) -> int:
    """REC-UI-02 step 6 (rec-ui-02.7) AC-P8: one role of its own and one candidate per width on it (pending-dev-ids.json is keyed by
    Playwright project; the dev step runs each width once and this seed once), company A, in Interview, with a Not hired waiting for any
    HR person, recorded by a seed id that is no test login (the REC-UI-01.6 pattern). The test lets its own decision go, so every row
    under each candidate is removed first and the SAGA row is written back whole every run. The role is not a REC-04 role, so
    reset-dev-rec04.py leaves it alone. Company A's settings are not touched. Idempotent."""
    ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "rec-ui-02" / "pending-dev-ids.json").read_text())
    now = "2026-11-28T08:00:00.000Z"
    rid = ids["role"]
    ddb.put_item(TableName=ROLES_TABLE, Item={
        "pk": {"S": f"TENANT#{tenant_id}"}, "sk": {"S": f"ROLE#{rid}"}, "tenant_id": {"S": tenant_id}, "role_id": {"S": rid},
        "job_title": {"S": ids["roleTitle"]}, "department": {"S": "Operations"}, "level": {"S": "MID"},
        "hiring_manager_id": {"S": OTHER_HIRING_MANAGER},
        "criteria": {"L": [{"M": {"key": {"S": k}, "label": {"S": l}}} for k, l in REC04_CRITERIA]},
        "panel_size": {"N": str(REC04_PANEL["MID"])}, "status": {"S": "OPEN"}, "opened_at": {"S": now},
        "opened_by": {"S": "seed-dev"}, "legacy": {"BOOL": False}, "seed": {"S": SEED_TAG},
    })
    written = 1
    for key, x in ids.items():
        if not isinstance(x, dict):
            continue
        cid = x["candidate"]
        pk = f"CANDIDATE#{cid}"
        for page in ddb.get_paginator("query").paginate(TableName=STATE_TABLE, KeyConditionExpression="PK = :pk",
                                                         ExpressionAttributeValues={":pk": {"S": pk}}, ProjectionExpression="PK, SK"):
            for item in page.get("Items", []):
                ddb.delete_item(TableName=STATE_TABLE, Key={"PK": item["PK"], "SK": item["SK"]})
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": pk}, "SK": {"S": "SAGA"}, "GSI1PK": {"S": f"TENANT#{tenant_id}"}, "GSI1SK": {"S": f"SAGA#{now}#{cid}"},
            "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id}, "role_id": {"S": rid},
            "firstName": {"S": x["firstName"]}, "lastName": {"S": x["lastName"]},
            "email": {"S": f"pepla-demo-recui027.pending-{key}@{MAIL_DOMAIN}"},
            "positionTitle": {"S": ids["roleTitle"]}, "positionLevel": {"S": "MID"}, "department": {"S": "Operations"},
            "currentStage": {"S": "INTERVIEW"}, "stageEnteredAt": {"S": now}, "status": {"S": "ACTIVE"},
            "slaStatus": {"S": "ON_TRACK"}, "createdAt": {"S": now}, "appliedDate": {"S": now}, "seed": {"S": SEED_TAG},
            "not_hired_pending": {"M": {
                "by": {"S": ids["recorder"]}, "reason_code": {"S": ids["reasonCode"]}, "at": {"S": now},
                "awaiting": {"M": {"kind": {"S": "HR"}}}, "note": {"S": ids["seedNote"]},
            }},
        })
        written += 1
    return written


def seed_rec_ui_07(ddb, tenant_id: str) -> int:
    """REC-UI-07 AC-10 (NH-308, acceptance-lock/rec-ui-07): one Interview candidate per test width (support/rec-ui-07/dev-ids.json is keyed by
    Playwright project; the dev step runs each width once and this seed once), company A, last heard from 3 days before the run with source
    APPLIED, in the format the real routes write (last_heard_from_at, last_heard_from_source; lambda/shared/last-heard.mjs). 3 days, not 8:
    under the default quietAfterDays of 5, so the hourly job raises no gone-quiet flag or draft for them and no other dev test that counts
    company A's flags moves (REC-17 AC-14). The press writes, so every row under each candidate is removed first and the SAGA row is written
    whole every run: a run that already pressed starts at 3 days again. Tagged as seed rows, so cleanup leaves them. Idempotent."""
    all_ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "rec-ui-07" / "dev-ids.json").read_text())
    now_s = time.time()
    iso = lambda t: time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(t))
    stamp = iso(now_s - 20 * 86400)
    written = 0
    for key, x in all_ids.items():
        if not isinstance(x, dict):
            continue
        cid = x["candidate"]
        pk = f"CANDIDATE#{cid}"
        for page in ddb.get_paginator("query").paginate(TableName=STATE_TABLE, KeyConditionExpression="PK = :pk",
                                                         ExpressionAttributeValues={":pk": {"S": pk}}, ProjectionExpression="PK, SK"):
            for item in page.get("Items", []):
                ddb.delete_item(TableName=STATE_TABLE, Key={"PK": item["PK"], "SK": item["SK"]})
        ddb.delete_item(TableName=STATE_TABLE, Key={"PK": {"S": f"TENANT#{tenant_id}#SNAP"}, "SK": {"S": f"CAND#{cid}"}})
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": pk}, "SK": {"S": "SAGA"}, "GSI1PK": {"S": f"TENANT#{tenant_id}"}, "GSI1SK": {"S": f"SAGA#{stamp}#{cid}"},
            "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id},
            "firstName": {"S": x["firstName"]}, "lastName": {"S": x["lastName"]},
            "email": {"S": f"pepla-demo-recui07.heard-{key}@{MAIL_DOMAIN}"},
            "positionTitle": {"S": "Demo role"}, "positionLevel": {"S": "MID"}, "department": {"S": "Operations"},
            "currentStage": {"S": "INTERVIEW"}, "stageEnteredAt": {"S": stamp}, "status": {"S": "ACTIVE"},
            "slaStatus": {"S": "ON_TRACK"}, "createdAt": {"S": stamp}, "appliedDate": {"S": stamp}, "hiringManagerId": {"S": OTHER_HIRING_MANAGER},
            "last_heard_from_at": {"S": iso(now_s - 3 * 86400)}, "last_heard_from_source": {"S": "APPLIED"},
            "seed": {"S": SEED_TAG},
        })
        written += 1
    return written


def seed_rec_ui_02_8(ddb, tenant_id: str) -> int:
    """REC-UI-02 step 7 (rec-ui-02.8) AC-O11: one candidate per width (offer-tab-dev-ids.json, keyed by Playwright project), company A,
    in Offer, each with one offer waiting for approval drafted by a seed id that is no test login, and that offer's live-offer lock. The
    test only reads. Every row under each candidate, its lock and its offer row are written whole every run, so a stray change by hand
    is put back. Candidate ids fit ^CAND-[0-9A-Z]{26}$ (the offers list's candidate_id check). No role. Idempotent."""
    ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "rec-ui-02" / "offer-tab-dev-ids.json").read_text())
    now = "2026-11-28T08:00:00.000Z"
    written = 0
    for key, x in ids.items():
        if not isinstance(x, dict):
            continue
        cid, oid = x["candidate"], x["offer"]
        name = f"{x['firstName']} {x['lastName']}"
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": f"CANDIDATE#{cid}"}, "SK": {"S": "SAGA"}, "GSI1PK": {"S": f"TENANT#{tenant_id}"}, "GSI1SK": {"S": f"SAGA#{now}#{cid}"},
            "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id}, "firstName": {"S": x["firstName"]}, "lastName": {"S": x["lastName"]},
            "email": {"S": f"pepla-demo-recui028.offer-{key}@{MAIL_DOMAIN}"}, "positionTitle": {"S": ids["roleTitle"]}, "positionLevel": {"S": "MID"},
            "department": {"S": "Operations"}, "currentStage": {"S": "OFFER"}, "stageEnteredAt": {"S": now}, "status": {"S": "ACTIVE"},
            "slaStatus": {"S": "ON_TRACK"}, "createdAt": {"S": now}, "appliedDate": {"S": now}, "seed": {"S": SEED_TAG},
        })
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": f"OFFER#{oid}"}, "SK": {"S": "OFFER"}, "GSI2PK": {"S": f"TENANT#{tenant_id}#OFFER"}, "GSI2SK": {"S": f"{now}#{oid}"},
            "offer_id": {"S": oid}, "candidate_id": {"S": cid}, "tenant_id": {"S": tenant_id}, "candidate_name": {"S": name},
            "role_title": {"S": ids["roleTitle"]}, "department": {"S": "Operations"}, "state": {"S": "WAITING_APPROVAL"}, "version": {"N": "2"},
            "salary": {"N": "650000"}, "currency": {"S": "ZAR"}, "start_date": {"S": time.strftime("%Y-%m-%d", time.gmtime(time.time() + 75 * 86400))}, "expiry_date": {"S": time.strftime("%Y-%m-%d", time.gmtime(time.time() + 60 * 86400))},
            "drafted_by": {"S": ids["drafter"]}, "drafted_by_name": {"S": ids["drafterName"]}, "created_at": {"S": now}, "updated_at": {"S": now},
            "submitted_at": {"S": now}, "approval_history": {"L": []},
            "history": {"L": [
                {"M": {"from": {"NULL": True}, "to": {"S": "DRAFT"}, "by_kind": {"S": "person"}, "by_name": {"S": ids["drafterName"]}, "at": {"S": now}}},
                {"M": {"from": {"S": "DRAFT"}, "to": {"S": "WAITING_APPROVAL"}, "by_kind": {"S": "person"}, "by_name": {"S": ids["drafterName"]}, "at": {"S": now}}},
            ]},
            "seed": {"S": SEED_TAG},
        })
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": f"TENANT#{tenant_id}#OFFER_LIVE#{cid}"}, "SK": {"S": "LOCK"}, "live_offer_id": {"S": oid}, "tenant_id": {"S": tenant_id},
        })
        written += 3
    return written


def seed_int04(ddb, tenant_id: str) -> int:
    """INT-04: turn company A's interview emails on and put the INT-04 dev candidate back every run (INT-04.md, "Dev seed").

    Company A's active PANEL_CONFIG row gets interview_emails ON in place (same version); candidate emails stay unset, so OFF. When the
    company has no PANEL_CONFIG row yet, version 1 is written with the defaults and the switch. The candidate's interview rows and
    the guard rows of those interviews are removed first, so each run starts clean. The sender's mode stays TEST_ADDRESS. Idempotent.
    """
    ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "int-04" / "dev-ids.json").read_text())
    cid = ids["candidate"]
    pk = f"CANDIDATE#{cid}"
    now = "2026-11-26T08:00:00.000Z"
    version = active_config_version(ddb, tenant_id, "PANEL_CONFIG")
    key = {"PK": {"S": f"TENANT#{tenant_id}"}, "SK": {"S": f"CONFIG#PANEL_CONFIG#v{version}"}}
    if ddb.get_item(TableName="talent-flow-config", Key=key).get("Item"):
        ddb.update_item(TableName="talent-flow-config", Key=key, UpdateExpression="SET #d.#e = :on",
                        ExpressionAttributeNames={"#d": "data", "#e": "interview_emails"}, ExpressionAttributeValues={":on": {"S": "ON"}})
    else:
        ddb.put_item(TableName="talent-flow-config", Item={**key,
            "GSI1PK": {"S": f"TENANT#{tenant_id}#ACTIVE"}, "GSI1SK": {"S": "CONFIG#PANEL_CONFIG"}, "tenant_id": {"S": tenant_id},
            "configType": {"S": "PANEL_CONFIG"}, "version": {"N": "1"}, "isActive": {"BOOL": True}, "createdAt": {"S": now},
            "data": {"M": {"panelSize": {"M": {"JUNIOR": {"N": "2"}, "MID": {"N": "3"}, "SENIOR": {"N": "4"}}}, "guestAllowed": {"BOOL": True},
                           "hrMayEnterForMember": {"BOOL": True}, "interview_emails": {"S": "ON"}}}})
    old = ddb.query(TableName=STATE_TABLE, KeyConditionExpression="PK = :pk", ExpressionAttributeValues={":pk": {"S": pk}}, ProjectionExpression="PK, SK")
    removed = 0
    for item in old.get("Items", []):
        sk = item["SK"]["S"]
        if sk.startswith("INTERVIEW#"):
            iv_id = sk[len("INTERVIEW#"):]
            for page in ddb.get_paginator("scan").paginate(TableName="talent-flow-notifications", FilterExpression="begins_with(PK, :p)",
                                                            ExpressionAttributeValues={":p": {"S": f"INTERVIEW_EMAIL#{iv_id}#"}}, ProjectionExpression="PK, SK"):
                for g in page.get("Items", []):
                    ddb.delete_item(TableName="talent-flow-notifications", Key={"PK": g["PK"], "SK": g["SK"]})
                    removed += 1
        ddb.delete_item(TableName=STATE_TABLE, Key={"PK": item["PK"], "SK": item["SK"]})
    ddb.put_item(TableName=STATE_TABLE, Item={
        "PK": {"S": pk}, "SK": {"S": "SAGA"}, "GSI1PK": {"S": f"TENANT#{tenant_id}"}, "GSI1SK": {"S": f"SAGA#{now}#{cid}"},
        "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id}, "firstName": {"S": "Int04"}, "lastName": {"S": "Seed-Emails"},
        "email": {"S": f"pepla-demo-int04.seed-emails@{MAIL_DOMAIN}"}, "positionTitle": {"S": "Demo role"}, "positionLevel": {"S": "MID"},
        "department": {"S": "Operations"}, "currentStage": {"S": "INTERVIEW"}, "stageEnteredAt": {"S": now}, "status": {"S": "ACTIVE"},
        "slaStatus": {"S": "ON_TRACK"}, "createdAt": {"S": now}, "appliedDate": {"S": now}, "hiringManagerId": {"S": OTHER_HIRING_MANAGER}, "seed": {"S": SEED_TAG},
    })
    return 1 + removed


def seed_int03(ddb, tenant_id: str) -> int:
    """INT-03: put the old-path scoring link the dev check votes through back every run (INT-03.md AC-4).

    One throwaway candidate with a fixed id: its SAGA row (with the active SCORING_WEIGHTS version), one interview that needs 99 votes
    (so one vote never reaches a quorum and nothing publishes VotingCompleted), and the old-path link rows, unused. The votes the last
    run left are deleted. Not on reset-dev-rec04.py's list (it runs before the main run). Idempotent.
    """
    ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "int-03" / "dev-ids.json").read_text())
    cid, iv_id, token, pm = ids["candidate"], ids["interview"], ids["token"], ids["panelMember"]
    now = "2026-11-10T08:00:00.000Z"
    ttl = int(time.time()) + 7 * 86400
    expires = time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(ttl))
    pk = f"CANDIDATE#{cid}"
    for prefix in ("VOTE#", "VOTED#"):  # INT-01: the scores and the one-vote guard row both go
        stale = ddb.query(TableName=STATE_TABLE, KeyConditionExpression="PK = :pk AND begins_with(SK, :p)",
                          ExpressionAttributeValues={":pk": {"S": pk}, ":p": {"S": prefix}}, ProjectionExpression="PK, SK")
        for item in stale.get("Items", []):
            ddb.delete_item(TableName=STATE_TABLE, Key={"PK": item["PK"], "SK": item["SK"]})
    ddb.put_item(TableName=STATE_TABLE, Item={
        "PK": {"S": pk}, "SK": {"S": "SAGA"},
        "GSI1PK": {"S": f"TENANT#{tenant_id}"}, "GSI1SK": {"S": f"SAGA#{now}#{cid}"},
        "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id},
        "firstName": {"S": "Int"}, "lastName": {"S": "Seed-Token"},
        "email": {"S": f"pepla-demo-int.seed-token@{MAIL_DOMAIN}"},
        "positionTitle": {"S": "Demo role"}, "positionLevel": {"S": "MID"}, "department": {"S": "Operations"},
        "currentStage": {"S": "INTERVIEW"}, "stageEnteredAt": {"S": now}, "status": {"S": "ACTIVE"},
        "slaStatus": {"S": "ON_TRACK"}, "createdAt": {"S": now}, "appliedDate": {"S": now},
        "configVersion": {"S": active_config_version(ddb, tenant_id, "SCORING_WEIGHTS")},
        "votesSubmitted": {"N": "0"},
        "hiringManagerId": {"S": OTHER_HIRING_MANAGER}, "seed": {"S": SEED_TAG},
    })
    ddb.put_item(TableName=STATE_TABLE, Item={
        "PK": {"S": pk}, "SK": {"S": f"INTERVIEW#{iv_id}"},
        "interviewId": {"S": iv_id}, "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id},
        "interviewType": {"S": "HR_SCREEN"}, "status": {"S": "SCHEDULED"}, "scheduledAt": {"S": "2026-11-20T09:00:00.000Z"},
        "votesRequired": {"N": "99"}, "votesSubmitted": {"N": "0"},
        "createdAt": {"S": now}, "seed": {"S": SEED_TAG},
    })
    link = {
        "token": {"S": token}, "candidateId": {"S": cid}, "tenantId": {"S": tenant_id}, "tenant_id": {"S": tenant_id},
        "panelMemberId": {"S": pm}, "panelMemberEmail": {"S": f"pepla-demo-guest@{MAIL_DOMAIN}"},
        "panelMemberName": {"S": "Int Seed Guest"}, "panelMemberRole": {"S": "Guest"}, "interviewId": {"S": iv_id},
        "createdBy": {"S": "seed-dev"}, "createdAt": {"S": now}, "expiresAt": {"S": expires}, "ttl": {"N": str(ttl)},
        "used": {"BOOL": False}, "seed": {"S": SEED_TAG},
    }
    ddb.put_item(TableName=STATE_TABLE, Item={"PK": {"S": f"SCORING_LINK#{token}"}, "SK": {"S": "META"}, **link})
    ddb.put_item(TableName=STATE_TABLE, Item={"PK": {"S": pk}, "SK": {"S": f"SCORING_LINK#{token}"}, **link})
    return 4


def seed_rec10(ddb, tenant_id: str, robot_person: str) -> int:
    """REC-10 (NH-244) AC-12 dev seed (cards/rec-10.md): per test width one candidate of company A in Screening and two waiting
    proposals in naleko-pending-actions: a MOVE_STAGE to Interview asked for by a seed person (the robot may approve it) and one asked
    for by the Recruiter robot itself (the robot may not: 403). The ids are in support/rec-10/dev-ids.json. Put back every run: the rows
    under each candidate are removed by key first (nothing is scanned), then the candidate and both proposals are written again.
    The seed runs once and the dev test runs at two widths, so each width has its own set. Idempotent."""
    ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "rec-10" / "dev-ids.json").read_text())
    now_s = time.time()
    iso = lambda t: time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(t))
    expires = int(now_s) + 14 * 24 * 3600
    written = 0
    for width, first in (("desktop", "Seed-Rec10-Desk"), ("phone", "Seed-Rec10-Phone")):
        mine = ids[width]
        cid = mine["candidate"]
        pk = f"CANDIDATE#{cid}"
        for page in ddb.get_paginator("query").paginate(TableName=STATE_TABLE, KeyConditionExpression="PK = :pk",
                                                         ExpressionAttributeValues={":pk": {"S": pk}}, ProjectionExpression="PK, SK"):
            for item in page.get("Items", []):
                ddb.delete_item(TableName=STATE_TABLE, Key={"PK": item["PK"], "SK": item["SK"]})
        entered = iso(now_s - 2 * 86400)
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": pk}, "SK": {"S": "SAGA"}, "GSI1PK": {"S": f"TENANT#{tenant_id}"}, "GSI1SK": {"S": f"SAGA#{entered}#{cid}"},
            "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id}, "firstName": {"S": first}, "lastName": {"S": "Proposal-Test"},
            "email": {"S": f"pepla-demo-rec10.{width}@{MAIL_DOMAIN}"}, "positionTitle": {"S": "Demo role"}, "positionLevel": {"S": "MID"},
            "department": {"S": "Operations"}, "currentStage": {"S": "SCREENING"}, "stageEnteredAt": {"S": entered}, "status": {"S": "ACTIVE"},
            "slaStatus": {"S": "ON_TRACK"}, "createdAt": {"S": entered}, "appliedDate": {"S": entered}, "hiringManagerId": {"S": OTHER_HIRING_MANAGER},
            "seed": {"S": SEED_TAG},
        })
        written += 1
        for action_id, by in ((mine["action"], "person-seed-rec10"), (mine["ownAction"], robot_person)):
            ddb.put_item(TableName="naleko-pending-actions", Item={
                "actionId": {"S": action_id}, "type": {"S": "MOVE_STAGE"},
                "params": {"M": {"candidate_id": {"S": cid}, "to": {"S": "INTERVIEW"}, "reason": {"S": "Strong phone call"}}},
                "candidate_id": {"S": cid}, "candidate_name": {"S": f"{first} Proposal-Test"}, "expected": {"S": "SCREENING"},
                "tenant_id": {"S": tenant_id}, "proposed_by_kind": {"S": "BATSI"}, "proposed_by_id": {"S": "ask-batsi"},
                "proposed_by_person": {"S": by}, "status": {"S": "PENDING_APPROVAL"}, "createdAt": {"S": iso(now_s)},
                "expiresAt": {"N": str(expires)}, "seed": {"S": SEED_TAG},
            })
            written += 1
    return written


def seed_rec_ui053(ddb, tenant_id: str, robot_person: str) -> int:
    """REC-UI-05 step B (NH-324) AC-14 dev seed (cards/rec-ui-05.3.md): per test width one candidate of company A in Screening and two
    open Batsi MOVE_STAGE proposals in naleko-pending-actions, one asked for by a seed person and one by the Recruiter robot itself
    (support/rec-ui-05.3/dev-ids.json), apart from REC-10's rows. Put back every run: the rows under each candidate are removed by key
    first (nothing is scanned), then the candidate and both proposals are written again. The dev test only reads them. Idempotent."""
    ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "rec-ui-05.3" / "dev-ids.json").read_text())
    now_s = time.time()
    iso = lambda t: time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(t))
    expires = int(now_s) + 14 * 24 * 3600
    written = 0
    for width in ("desktop", "phone"):
        mine = ids[width]
        cid = mine["candidate"]
        pk = f"CANDIDATE#{cid}"
        for page in ddb.get_paginator("query").paginate(TableName=STATE_TABLE, KeyConditionExpression="PK = :pk",
                                                         ExpressionAttributeValues={":pk": {"S": pk}}, ProjectionExpression="PK, SK"):
            for item in page.get("Items", []):
                ddb.delete_item(TableName=STATE_TABLE, Key={"PK": item["PK"], "SK": item["SK"]})
        entered = iso(now_s - 2 * 86400)
        name = f"{ids['firstName']} {mine['lastName']}"
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": pk}, "SK": {"S": "SAGA"}, "GSI1PK": {"S": f"TENANT#{tenant_id}"}, "GSI1SK": {"S": f"SAGA#{entered}#{cid}"},
            "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id}, "firstName": {"S": ids["firstName"]}, "lastName": {"S": mine["lastName"]},
            "email": {"S": f"pepla-demo-recui053.{width}@{MAIL_DOMAIN}"}, "positionTitle": {"S": "Demo role"}, "positionLevel": {"S": "MID"},
            "department": {"S": "Operations"}, "currentStage": {"S": "SCREENING"}, "stageEnteredAt": {"S": entered}, "status": {"S": "ACTIVE"},
            "slaStatus": {"S": "ON_TRACK"}, "createdAt": {"S": entered}, "appliedDate": {"S": entered}, "hiringManagerId": {"S": OTHER_HIRING_MANAGER},
            "seed": {"S": SEED_TAG},
        })
        written += 1
        for action_id, by, reason in ((mine["action"], "person-seed-recui053", ids["colleagueReason"]), (mine["ownAction"], robot_person, ids["ownReason"])):
            ddb.put_item(TableName="naleko-pending-actions", Item={
                "actionId": {"S": action_id}, "type": {"S": "MOVE_STAGE"},
                "params": {"M": {"candidate_id": {"S": cid}, "to": {"S": "INTERVIEW"}, "reason": {"S": reason}}},
                "candidate_id": {"S": cid}, "candidate_name": {"S": name}, "expected": {"S": "SCREENING"},
                "tenant_id": {"S": tenant_id}, "proposed_by_kind": {"S": "BATSI"}, "proposed_by_id": {"S": "ask-batsi"},
                "proposed_by_person": {"S": by}, "status": {"S": "PENDING_APPROVAL"}, "createdAt": {"S": iso(now_s)},
                "expiresAt": {"N": str(expires)}, "seed": {"S": SEED_TAG},
            })
            written += 1
    return written


def seed_rec_ui05(ddb, tenant_id: str) -> int:
    """REC-UI-05 dev seed (cards/rec-ui-05.md): one candidate of company A per test width, each with one open check-in draft
    (support/rec-ui-05/dev-ids.json). Put back every run: the rows under each candidate are removed first, by key (nothing is scanned),
    then the candidate and its draft are written again. The draft carries the seed tag, so the test-data cleanup leaves it. Idempotent."""
    ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "rec-ui-05" / "dev-ids.json").read_text())
    now_s = time.time()
    iso = lambda t: time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(t))
    written = 0
    for key, last, body_key in (("draftDesktop", ids["draftLastNameDesktop"], "draftBodyDesktop"), ("draftPhone", ids["draftLastNamePhone"], "draftBodyPhone")):
        cid = ids[key]
        pk = f"CANDIDATE#{cid}"
        for page in ddb.get_paginator("query").paginate(TableName=STATE_TABLE, KeyConditionExpression="PK = :pk",
                                                         ExpressionAttributeValues={":pk": {"S": pk}}, ProjectionExpression="PK, SK"):
            for item in page.get("Items", []):
                ddb.delete_item(TableName=STATE_TABLE, Key={"PK": item["PK"], "SK": item["SK"]})
        entered = iso(now_s - 3 * 86400)
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": pk}, "SK": {"S": "SAGA"}, "GSI1PK": {"S": f"TENANT#{tenant_id}"}, "GSI1SK": {"S": f"SAGA#{entered}#{cid}"},
            "candidateId": {"S": cid}, "tenant_id": {"S": tenant_id}, "firstName": {"S": ids["draftFirstName"]}, "lastName": {"S": last},
            "email": {"S": f"pepla-demo-recui05.{key.lower()}@{MAIL_DOMAIN}"}, "positionTitle": {"S": "Demo role"}, "positionLevel": {"S": "MID"},
            "department": {"S": "Operations"}, "currentStage": {"S": "APPLIED"}, "stageEnteredAt": {"S": entered}, "status": {"S": "ACTIVE"},
            "slaStatus": {"S": "ON_TRACK"}, "createdAt": {"S": entered}, "appliedDate": {"S": entered}, "hiringManagerId": {"S": OTHER_HIRING_MANAGER}, "seed": {"S": SEED_TAG},
        })
        at = iso(now_s)
        draft_id = f"drf_recui05{key.lower()}"
        ddb.put_item(TableName=STATE_TABLE, Item={
            "PK": {"S": pk}, "SK": {"S": f"DRAFT#{draft_id}"}, "GSI1PK": {"S": f"TENANT#{tenant_id}"}, "GSI1SK": {"S": f"DRAFT#{at}#{draft_id}"},
            "draft_id": {"S": draft_id}, "tenant_id": {"S": tenant_id}, "candidate_id": {"S": cid}, "candidate_name": {"S": f"{ids['draftFirstName']} {last}"},
            "to_email": {"S": f"pepla-demo-recui05.{key.lower()}@{MAIL_DOMAIN}"}, "kind": {"S": "candidate_check_in"}, "rule_id": {"S": "RULE-QUIET-001"},
            "body": {"S": ids[body_key]}, "status": {"S": "DRAFT"}, "created_at": {"S": at}, "seed": {"S": SEED_TAG},
        })
        written += 2
    return written


# NH-373 (D-373.32): one waiting bank account change request on the linked company A employee (E2E_EMP), so a bank request from that login
# answers 409 REQUEST_OPEN on dev and HR's pages have a request to show. Made only when none is open (reruns do not stack). The new value is
# a fixed fake: base64 that is not a real ciphertext and last4 "0000". This script makes no KMS call. Show on it is never tested.
NH373_SEED_PROOF = "prf_seedseedseedseedseedseedse"
NH373_SEED_CT = "bmgzNzMtc2VlZC1ub3QtYS1yZWFsLWNpcGhlcnRleHQ="
NH374_SEED_HASH = "v1:" + "0" * 64
TINY_PNG = bytes.fromhex("89504e470d0a1a0a0000000d4948445200000001000000010806000000" "1f15c4890000000d49444154789c6360000002000001e221bc330000000049454e44ae426082")


def seed_nh373(ddb, s3, tenant_id: str, employee_sub: str) -> int:
    found = ddb.query(TableName=CORE_PEOPLE_TABLE, IndexName="by_signin", KeyConditionExpression="user_sub = :s AND tenant_id = :t",
                      ExpressionAttributeValues={":s": {"S": employee_sub}, ":t": {"S": tenant_id}}, Limit=2).get("Items", [])
    if len(found) != 1 or found[0].get("sk", {}).get("S") != "PROFILE":
        print(f"warning: NH-373 seed: the employee login is linked to {len(found)} records; no request seeded")
        return 0
    pk = found[0]["pk"]["S"]
    person_id = pk.split("#PERSON#", 1)[1]
    # NH-374 (AC-A11): GET /v1/me/requests answers only the newest 10 rows, and every dev run of nh-373 AC-12 leaves two decided ones
    # behind, so the seeded waiting request aged out of the list. Remove this one person's decided request rows (never a waiting one).
    start = None
    while True:
        page = ddb.query(TableName=CORE_PEOPLE_TABLE, KeyConditionExpression="pk = :pk AND begins_with(sk, :p)", ConsistentRead=True,
                         FilterExpression="request_status <> :open AND tenant_id = :t", ProjectionExpression="pk, sk",
                         ExpressionAttributeValues={":pk": {"S": pk}, ":p": {"S": "REQ#"}, ":open": {"S": "OPEN"}, ":t": {"S": tenant_id}},
                         **({"ExclusiveStartKey": start} if start else {}))
        for row in page.get("Items", []):
            ddb.delete_item(TableName=CORE_PEOPLE_TABLE, Key={"pk": row["pk"], "sk": row["sk"]},
                            ConditionExpression="tenant_id = :t AND request_status <> :open",
                            ExpressionAttributeValues={":t": {"S": tenant_id}, ":open": {"S": "OPEN"}})
        start = page.get("LastEvaluatedKey")
        if not start:
            break
    prof = ddb.get_item(TableName=CORE_PEOPLE_TABLE, Key={"pk": {"S": pk}, "sk": {"S": "PROFILE"}}, ConsistentRead=True,
                        ProjectionExpression="open_bank_request, preferred_name, first_name, last_name").get("Item", {})
    if "open_bank_request" in prof:
        # NH-374 (D-374.14a): the seeded request made before the bank guard gets its fixed fake hash once (it matches no one: made with no key).
        request_id = prof["open_bank_request"]["S"]
        held = ddb.query(TableName=CORE_PEOPLE_TABLE, KeyConditionExpression="pk = :pk AND begins_with(sk, :p)", ConsistentRead=True,
                         ExpressionAttributeValues={":pk": {"S": pk}, ":p": {"S": "REQ#"}}).get("Items", [])
        seeded = [r for r in held if r.get("request_id", {}).get("S") == request_id and "new_bank_hash" not in r]
        if seeded:
            try:
                ddb.update_item(TableName=CORE_PEOPLE_TABLE, Key={"pk": {"S": pk}, "sk": seeded[0]["sk"]},
                                ConditionExpression="request_id = :rid AND proof_document_id = :pf AND request_status = :open AND attribute_not_exists(new_bank_hash)",
                                UpdateExpression="SET new_bank_hash = :h",
                                ExpressionAttributeValues={":rid": {"S": request_id}, ":pf": {"S": NH373_SEED_PROOF}, ":open": {"S": "OPEN"}, ":h": {"S": NH374_SEED_HASH}})
            except ddb.exceptions.ConditionalCheckFailedException:
                print("warning: NH-374 seed: the open bank request is not the seeded one; its hash was left alone")
        return 0
    now = time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime())
    request_id = "req_" + str(uuid.uuid4())
    display = prof.get("preferred_name", {}).get("S") or " ".join(x for x in (prof.get("first_name", {}).get("S"), prof.get("last_name", {}).get("S")) if x)
    stamp = {"origin": {"S": "e2e"}, "changed_by": {"S": "seed-dev"}, "changed_at": {"S": now}}
    if s3 is not None:
        s3.put_object(Bucket=UPLOAD_BUCKET, Key=f"person-requests/{tenant_id}/{person_id}/{NH373_SEED_PROOF}", Body=TINY_PNG, ContentType="image/png")
    ddb.transact_write_items(TransactItems=[
        {"Put": {"TableName": CORE_PEOPLE_TABLE, "ConditionExpression": "attribute_not_exists(pk)", "Item": {
            "pk": {"S": pk}, "sk": {"S": f"REQ#{now}#{request_id}"}, "kind": {"S": "REQ"}, "tenant_id": {"S": tenant_id}, "person_id": {"S": person_id}, **stamp,
            "request_id": {"S": request_id}, "request_type": {"S": "bank_account"}, "created_at": {"S": now}, "request_status": {"S": "OPEN"}, "req_open": {"S": now},
            "new_value": {"M": {"ct": {"S": NH373_SEED_CT}, "last4": {"S": "0000"}}}, "display_name": {"S": display or "E2E"},
            "proof_document_id": {"S": NH373_SEED_PROOF}, "proof_file_name": {"S": "seed-bank-letter.png"}, "new_bank_hash": {"S": NH374_SEED_HASH}}}},
        {"Update": {"TableName": CORE_PEOPLE_TABLE, "Key": {"pk": {"S": pk}, "sk": {"S": "PROFILE"}},
                    "ConditionExpression": "tenant_id = :t AND attribute_not_exists(open_bank_request)",
                    "UpdateExpression": "SET open_bank_request = :r, origin = :o, changed_by = :cb, changed_at = :ca",
                    "ExpressionAttributeValues": {":t": {"S": tenant_id}, ":r": {"S": request_id}, ":o": {"S": "e2e"}, ":cb": {"S": "seed-dev"}, ":ca": {"S": now}}}},
    ])
    return 1


def seed_rec08(ddb, s3, tenant_id: str, b_tenant_id: str) -> int:
    """REC-08 seed. Per width: due, notDue, hired, removeNow in company A, bKeep in company B with a
    stray history row in A's index, an offer and its letter object. Surname Seed-Removal. Ids in support/rec-08/dev-ids.json."""
    ids = json.loads((pathlib.Path(__file__).resolve().parents[2] / "pepla-web" / "e2e" / "acceptance" / "support" / "rec-08" / "dev-ids.json").read_text())
    now_s = time.time()
    iso = lambda t: time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(t))
    day = lambda t: time.strftime("%Y-%m-%d", time.gmtime(t))
    written = 0
    for width in ("desktop", "phone"):
        mine = ids[width]
        for key, tid, stage, remove_on in (("due", tenant_id, "NOT_HIRED", day(now_s - 86400)), ("notDue", tenant_id, "NOT_HIRED", day(now_s + 30 * 86400)),
                                           ("hired", tenant_id, "HIRED", None), ("removeNow", tenant_id, "NOT_HIRED", day(now_s + 30 * 86400)), ("bKeep", b_tenant_id, "SCREENING", None)):
            cid = mine[key]
            item = {"PK": {"S": f"CANDIDATE#{cid}"}, "SK": {"S": "SAGA"}, "candidateId": {"S": cid}, "tenant_id": {"S": tid}, "GSI1PK": {"S": f"TENANT#{tid}"},
                    "GSI1SK": {"S": f"SAGA#{iso(now_s)}#{cid}"}, "firstName": {"S": "Rec"}, "lastName": {"S": "Seed-Removal"}, "currentStage": {"S": stage},
                    "status": {"S": "ACTIVE"}, "seed": {"S": SEED_TAG}}
            if stage == "NOT_HIRED":
                item["not_hired_at"] = {"S": iso(now_s - 200 * 86400)}
            if remove_on:
                item["remove_on"] = {"S": remove_on}
            ddb.put_item(TableName=STATE_TABLE, Item=item)
            written += 1
        due = mine["due"]
        ddb.put_item(TableName=STATE_TABLE, Item={"PK": {"S": f"CANDIDATE#{due}"}, "SK": {"S": "STAGE#2026-01-01T08:00:00.000Z#seed"}, "tenant_id": {"S": tenant_id}})
        ddb.put_item(TableName=STATE_TABLE, Item={"PK": {"S": f"CANDIDATE#{due}"}, "SK": {"S": "INTERVIEW#iv-seed-rec08"}, "tenant_id": {"S": tenant_id}, "guest_link_hash": {"S": "0" * 64}})
        ddb.put_item(TableName=STATE_TABLE, Item={"PK": {"S": f"OFFER#{mine['offer']}"}, "SK": {"S": "OFFER"}, "offer_id": {"S": mine["offer"]}, "candidate_id": {"S": due},
                                                  "tenant_id": {"S": tenant_id}, "GSI2PK": {"S": f"TENANT#{tenant_id}#OFFER"}, "GSI2SK": {"S": f"{iso(now_s)}#{mine['offer']}"}, "state": {"S": "DECLINED"}})
        if s3 is not None:
            s3.put_object(Bucket=ids["bucket"], Key=f"recruitment/{tenant_id}/offers/{mine['offer']}/01SEEDLETTERAAAAAAAAAAAAAA", Body=b"seed letter")
        ddb.put_item(TableName=STATE_TABLE, Item={"PK": {"S": f"CANDIDATE#{mine['bKeep']}"}, "SK": {"S": "STAGE#2026-02-01T08:00:00.000Z#stray"}, "tenant_id": {"S": tenant_id}, "remove_on": {"S": day(now_s - 86400)}})
        written += 4
    return written


# NH-406 (D-406.11): the AC-9 dev test makes this one person through POST /v1/admin/users on every run. Remove that person
# before the tests, in the dev pool only: find the sub (the sign-in, else the users table's EmailIndex), delete the users row and
# the Member row(s) by key, then the sign-in. Nothing else is deleted.
NH406_EMAIL = f"pepla-e2e-nh406@{MAIL_DOMAIN}"
TF_USERS_TABLE = "talent-flow-users"


def remove_nh406_person(cognito, ddb, pool: str) -> int:
    subs = set()
    signed_in = False
    try:
        attrs = cognito.admin_get_user(UserPoolId=pool, Username=NH406_EMAIL)["UserAttributes"]
        signed_in = True
        sub = next((a["Value"] for a in attrs if a["Name"] == "sub"), "")
        if sub:
            subs.add(sub)
    except cognito.exceptions.UserNotFoundException:
        pass
    try:
        for page in ddb.get_paginator("query").paginate(
                TableName=TF_USERS_TABLE, IndexName="EmailIndex", KeyConditionExpression="GSI1PK = :e",
                ExpressionAttributeValues={":e": {"S": f"EMAIL#{NH406_EMAIL}"}}):
            for item in page.get("Items", []):
                uid = item.get("userId", {}).get("S") or item.get("PK", {}).get("S", "").replace("USER#", "", 1)
                if uid:
                    subs.add(uid)
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: the TalentFlow users table is not there; the NH-406 person's users row was not looked for")
    removed = 0
    for sub in sorted(subs):
        try:
            ddb.delete_item(TableName=TF_USERS_TABLE, Key={"PK": {"S": f"USER#{sub}"}, "SK": {"S": "PROFILE"}})
            removed += 1
        except ddb.exceptions.ResourceNotFoundException:
            pass
        for page in ddb.get_paginator("query").paginate(
                TableName=TENANTS_TABLE, KeyConditionExpression="pk = :p AND begins_with(sk, :t)",
                ExpressionAttributeValues={":p": {"S": f"USER#{sub}"}, ":t": {"S": "TENANT#"}}):
            for item in page.get("Items", []):
                if item.get("pk", {}).get("S") == f"USER#{sub}" and item.get("sk", {}).get("S", "").startswith("TENANT#"):
                    ddb.delete_item(TableName=TENANTS_TABLE, Key={"pk": item["pk"], "sk": item["sk"]})
                    removed += 1
    if signed_in:
        cognito.admin_delete_user(UserPoolId=pool, Username=NH406_EMAIL)
        removed += 1
    return removed


def main() -> None:
    account = boto3.client("sts", region_name=REGION).get_caller_identity()["Account"]
    if account != DEV_ACCOUNT:
        sys.exit("::error::seed-dev only runs in pepla-dev")

    cognito = boto3.client("cognito-idp", region_name=REGION)
    sm = boto3.client("secretsmanager", region_name=REGION)
    ddb = boto3.client("dynamodb", region_name=REGION)

    naleko = pool_id(cognito, NALEKO_POOL)
    tf = pool_id(cognito, TF_POOL)
    nh406_removed = remove_nh406_person(cognito, ddb, naleko)
    if nh406_removed:
        print(f"removed the NH-406 test person ({nh406_removed} items)")
    wanted = {g for p in NALEKO_PERSONAS.values() for g in p["groups"]} | {ROBOT_GROUP}
    have = {g["GroupName"] for page in cognito.get_paginator("list_groups").paginate(UserPoolId=naleko)
            for g in page["Groups"]}
    not_yet = sorted((wanted & TEN05_GROUPS) - have)
    if not_yet:
        print(f"warning: pepla-dev does not have {', '.join(not_yet)} yet (Terraform adds them); logins are seeded without them")
    require_groups(cognito, naleko, sorted(wanted - set(not_yet)))
    made_groups = ensure_groups(cognito, tf, [ROBOT_GROUP])

    for role, p in NALEKO_PERSONAS.items():
        ensure_user(cognito, naleko, role, secret_password(sm, role), p["attrs"],
                    [g for g in p["groups"] if g not in not_yet] + [ROBOT_GROUP])
    for group in TF_GROUPS:
        role = f"tf-{group.lower()}"
        ensure_user(cognito, tf, role, secret_password(sm, role), {}, [group, ROBOT_GROUP])

    try:
        tf_only_written = seed_tf_only(cognito, sm, ddb, naleko, tf, founding_tenant_id())
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: the TalentFlow state table is not there; the tf-only candidates were not written")
        tf_only_written = 0

    founding_written = ensure_founding_company(ddb)
    manager_member_sub = user_sub(cognito, naleko, "manager")
    if manager_member_sub:
        founding_written += ensure_founding_member(ddb, manager_member_sub)
    hm_it_sub = user_sub(cognito, naleko, "hm-it")
    if hm_it_sub:
        founding_written += ensure_founding_member(ddb, hm_it_sub)
    approver_member_sub = user_sub(cognito, naleko, "approver")
    if approver_member_sub:
        founding_written += ensure_founding_member(ddb, approver_member_sub)
    else:
        print("warning: the approver login has no sub; its Member row was not written")
    offer_tick_sub = user_sub(cognito, naleko, "offer-tick")
    if offer_tick_sub:
        founding_written += ensure_founding_member(ddb, offer_tick_sub)
        # NH-326 AC-16: the dev line gives this login the tick through the screen; start every run without it.
        try:
            cognito.admin_remove_user_from_group(UserPoolId=naleko, Username=login("offer-tick"), GroupName="perm-approve-offers")
        except cognito.exceptions.ResourceNotFoundException:
            print("warning: perm-approve-offers is not in the pool yet; nothing to take from the offer-tick login")
    else:
        print("warning: the offer-tick login has no sub; its Member row was not written")
    # NH-390 step B: the safety net is off on dev, so every company A login needs its own Member row (written once).
    for member_role in ("hr", "it", "guest", "employee", "victim", "hr-notick", "tf"):
        member_sub = user_sub(cognito, naleko, member_role)
        if member_sub:
            founding_written += ensure_founding_member(ddb, member_sub)
        else:
            print(f"warning: the {member_role} login has no sub; its Member row was not written")
    hr_b_sub = user_sub(cognito, naleko, "hr-b")
    if not hr_b_sub:
        print("warning: the company B login has no sub; its Member row was not written")
    second_written = ensure_second_company(ddb, hr_b_sub) if hr_b_sub else 0
    for b_role in ("admin-b", "manager-b"):
        b_sub = user_sub(cognito, naleko, b_role)
        if b_sub:
            second_written += ensure_second_member(ddb, b_sub)
        else:
            print(f"warning: the {b_role} login has no sub; its Member row was not written")
    walk_subs = tuple(sub for sub in (user_sub(cognito, naleko, r) for r in ("hr-c", "tf-b", "it-b")) if sub)
    walk_written = ensure_walk_company(ddb, walk_subs)
    clear_walk_reply_address(ddb)
    paused_subs = tuple(sub for sub in (user_sub(cognito, naleko, r) for r in ("hr-paused", "employee-paused")) if sub)
    paused_written = ensure_paused_company(ddb, paused_subs)
    limited_subs = tuple(sub for sub in (user_sub(cognito, naleko, r) for r in ("hr-limited", "employee-limited")) if sub)
    limited_written = ensure_limited_company(ddb, limited_subs)
    help_subs = tuple(sub for sub in (user_sub(cognito, naleko, r) for r in ("hr-help", "admin-help", "employee-help")) if sub)
    try:
        help_written = ensure_help_desk_company(ddb, help_subs, user_sub(cognito, naleko, "employee-help"))
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: the help desk table is not there yet; company F was not finished")
        help_written = 0
    modules_set = set_dev_modules(ddb)
    first_opened = open_founding_help_desk(ddb)
    departments_written = seed_departments(ddb)
    ten04_written = seed_ten04_rows(ddb, founding_tenant_id(), user_sub(cognito, naleko, "tf"))
    try:
        foreign_bundles_removed = remove_foreign_bundles(ddb, founding_tenant_id())
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: the provisioning bundles table is not there; stale bundles were not looked for")
        foreign_bundles_removed = 0

    tid = founding_tenant_id()
    employee_sub = user_sub(cognito, naleko, "employee")
    ns = NS
    seeded_documents = 0
    for first, last, dept, title, stage in DEMO_PEOPLE:
        email = f"pepla-demo-{first.lower()}.{last.lower().replace(' ', '')}@{MAIL_DOMAIN}"
        eid = str(uuid.uuid5(ns, email))
        ddb.put_item(TableName="employees",
                     Item=employee_item(eid, first, last, email, dept, title, stage, tenant_id=tid,
                                        start_date=START_DATES.get((first, last), "2026-12-01")))
        if (first, last) == ("Naledi", "Dlamini"):
            seeded_documents = seed_documents(ddb, ns, eid, tid)

    onb22_written = seed_onb22(ddb, tid)
    onb22_written += seed_company_b_people(ddb)

    try:
        seeded_candidates = seed_candidates(ddb, tid, user_sub(cognito, naleko, "manager"), employee_sub)
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: the TalentFlow state table is not there; the seeded candidates were not written")
        seeded_candidates = 0

    try:
        rec02_written = seed_rec02(ddb, tid, user_sub(cognito, naleko, "manager"), employee_sub)
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: the TalentFlow state table is not there; the REC-02 candidate was not written")
        rec02_written = 0

    try:
        seed_nh255(ddb, tid, user_sub(cognito, naleko, "hr"), employee_sub)
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: the TalentFlow state table is not there; the NH-255 candidate was not written")

    try:
        rec03_written = seed_rec03(ddb, tid, user_sub(cognito, naleko, "manager"))
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: the TalentFlow state table is not there; the REC-03 candidates were not written")
        rec03_written = 0

    try:
        rec04_written = seed_rec04(ddb, tid, user_sub(cognito, naleko, "manager"))
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: the TalentFlow roles table is not there yet; the REC-04 roles were not written")
        rec04_written = 0

    try:
        rec07_written = seed_rec07(ddb, tid, (employee_sub, user_sub(cognito, naleko, "it")), user_sub(cognito, naleko, "manager"))
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: the TalentFlow state table is not there; the REC-07 rows were not written")
        rec07_written = 0

    try:
        seed_int_ui04(ddb, tid, SECOND_TENANT_ID)
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: the TalentFlow state table is not there; the INT-UI-04 rows were not written")

    try:
        seed_rec_ui_03(ddb, tid, employee_sub)
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: the TalentFlow state table is not there; the REC-UI-03 rows were not written")

    try:
        seed_int01(ddb, tid, (employee_sub, user_sub(cognito, naleko, "it")))
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: the TalentFlow state table is not there; the INT-01 rows were not written")

    try:
        seed_rec17(ddb, tid, "")
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: the TalentFlow state table is not there; the REC-17 rows were not written")

    try:
        seed_int_ui01(ddb, tid, (employee_sub, user_sub(cognito, naleko, "it")), user_sub(cognito, naleko, "hr"))
        seed_int_ui02(ddb, tid, employee_sub, user_sub(cognito, naleko, "hr"))
        seed_int_ui03(ddb, tid, employee_sub, user_sub(cognito, naleko, "hr"))
        seed_rec_ui_03_2(ddb, tid, employee_sub, user_sub(cognito, naleko, "hr"))
        seed_rec_ui_03_4(ddb, tid, employee_sub, user_sub(cognito, naleko, "hr"))
        seed_int_ui05(ddb, tid, (employee_sub, user_sub(cognito, naleko, "it")), user_sub(cognito, naleko, "hr"))
        seed_int_ui06(ddb, tid, (employee_sub, user_sub(cognito, naleko, "it")), user_sub(cognito, naleko, "hr"))
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: the TalentFlow state table is not there; the INT-UI-01 rows were not written")

    try:
        seed_feedback_due(ddb, tid, employee_sub, user_sub(cognito, naleko, "hr"))
        run_feedback_due_backfill(ddb)
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: the TalentFlow state table is not there; the REC-UI-03 tasks rows were not written")

    try:
        seed_int03(ddb, tid)
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: the TalentFlow state table is not there; the INT-03 rows were not written")

    try:
        seed_int04(ddb, tid)
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: a TalentFlow table is not there; the INT-04 rows were not written")

    try:
        seed_rec09(ddb, tid, user_sub(cognito, naleko, "it"), user_sub(cognito, naleko, "hr"))
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: a TalentFlow table is not there; the REC-09 rows were not written")

    try:
        seed_rec_ui05(ddb, tid)
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: the TalentFlow state table is not there; the REC-UI-05 rows were not written")

    try:
        try:
            s3_client = boto3.client("s3", region_name=REGION)
        except Exception as exc:  # be-16's fake has no S3; the letter object is then not written
            print(f"warning: no S3 client ({type(exc).__name__}); the REC-08 letter objects were not written")
            s3_client = None
        seed_rec08(ddb, s3_client, tid, WALK_TENANT_ID)
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: the TalentFlow state table is not there; the REC-08 rows were not written")

    try:
        seed_nh373(ddb, s3_client, tid, employee_sub)
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: the core-people table is not there; the NH-373 request was not seeded")

    try:
        seed_rec10(ddb, tid, user_sub(cognito, naleko, "hr"))
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: a TalentFlow table or the proposals table is not there; the REC-10 rows were not written")

    try:
        seed_rec_ui053(ddb, tid, user_sub(cognito, naleko, "hr"))
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: a TalentFlow table or the proposals table is not there; the REC-UI-05 step B rows were not written")

    try:
        rec05_written = seed_rec05(ddb, tid, user_sub(cognito, naleko, "hr"))
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: the TalentFlow state table is not there; the REC-05 rows were not written")
        rec05_written = 0

    try:
        seed_rec06(ddb, tid)
        seed_rec06_1(ddb, tid)
        seed_nh367(ddb, tid)
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: the TalentFlow state table is not there; the REC-06 rows were not written")

    seed_rec06_2(ddb, tid)
    seed_nh289(ddb, tid)

    try:
        seed_nh376(ddb, tid)
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: the core-people table is not there; the NH-376 test person was not seeded")

    try:
        seed_nh380(ddb, tid, SECOND_TENANT_ID, user_sub(cognito, naleko, "manager"), user_sub(cognito, naleko, "manager-b"))
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: the core-people table is not there; the NH-380 manager teams were not seeded")

    seed_nh459(ddb, {r: user_sub(cognito, naleko, r) for r in ("hr-shop", "employee-shop", "hr-factory", "admin-factory", "manager-factory", "employee-factory")})

    try:
        seed_nh449(ddb, tid)
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: the core-people table is not there; the NH-449 uploaded managers were not seeded")

    try:
        if hm_it_sub:
            seed_rec16(ddb, tid, hm_it_sub)
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: the TalentFlow state table is not there; the REC-16 rows were not written")

    try:
        seed_nh302(ddb, tid, employee_sub, hm_it_sub)
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: the TalentFlow state table is not there; the NH-302 rows were not written")

    try:
        seed_recui04(ddb, tid)
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: the TalentFlow state table is not there; the REC-UI-04.2 candidate was not written")

    try:
        seed_recui04_1(ddb, tid)
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: the TalentFlow state table is not there; the REC-UI-04.1 rows were not written")

    try:
        seed_recui01_6(ddb, tid)
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: a TalentFlow table is not there; the REC-UI-01.6 rows were not written")

    try:
        seed_rec_ui_01_8(ddb, tid)
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: a TalentFlow table is not there; the REC-UI-01.8 rows were not written")

    try:
        seed_nh298(ddb, tid)
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: a TalentFlow table is not there; the NH-298 rows were not written")

    try:
        seed_rec13b_walk_legacy(ddb)
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: the TalentFlow state table is not there; the REC-13 step B walk rows were not written")

    try:
        seed_rec033(ddb)
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: a TalentFlow table is not there; the REC-03.3 rows of company C were not written")

    try:
        seed_rec_ui_02_6(ddb, tid)
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: a TalentFlow table is not there; the REC-UI-02.6 hired candidates were not written")

    try:
        seed_rec_ui_02_9(ddb, tid)
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: a TalentFlow table is not there; the REC-UI-02.9 candidates were not written")

    try:
        seed_rec_ui_02_7(ddb, tid)
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: a TalentFlow table is not there; the REC-UI-02.7 rows were not written")

    try:
        seed_rec_ui_02_8(ddb, tid)
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: a TalentFlow table is not there; the REC-UI-02.8 rows were not written")

    try:
        seed_rec_ui_07(ddb, tid)
    except ddb.exceptions.ResourceNotFoundException:
        print("warning: a TalentFlow table is not there; the REC-UI-07 rows were not written")

    docs_removed, consents_removed = reset_persona(ddb, tid, employee_sub)

    print(f"seed-dev: groups created {made_groups}; "
          f"logins {len(NALEKO_PERSONAS) + len(TF_GROUPS) + 1}; tf-only candidates {tf_only_written}; "
          f"demo people {len(DEMO_PEOPLE) + 1}; persona documents reset {docs_removed}; "
          f"persona consents reset {consents_removed}; "
          f"demo documents {seeded_documents}; founding company row written {founding_written}; "
          f"second company rows written {second_written}; company modules set {modules_set}; "
          f"walk company rows written {walk_written}; paused company rows written {paused_written}; limited company rows written {limited_written}; help desk company rows written {help_written}; department lists changed {departments_written}; TEN-04 walk rows written {ten04_written}; "
          f"agent walk rows written {onb22_written}; "
          f"stale bundles of another company removed {foreign_bundles_removed}; "
          f"recruitment rows seeded {seeded_candidates}; REC-02 rows seeded {rec02_written}; REC-03 rows seeded {rec03_written}; REC-04 rows seeded {rec04_written}; REC-07 rows seeded {rec07_written}")


if __name__ == "__main__":
    main()
