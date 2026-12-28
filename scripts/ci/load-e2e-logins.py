#!/usr/bin/env python3
"""
Hand the pepla-dev test logins to the Playwright run, masked.

Reads pepla-dev/e2e/<role> from Secrets Manager (made by seed-dev.py) and
appends E2E_<PREFIX>_EMAIL / _PASSWORD to $GITHUB_ENV, after telling Actions
to mask every password and address. Refuses to run outside pepla-dev. Prints nothing else.
"""
import json
import os
import sys

import boto3

DEV_ACCOUNT = "424556617428"
REGION = "af-south-1"
LOGINS = {"hr": "E2E_HR", "hr-b": "E2E_HR_B", "employee": "E2E_EMP", "it": "E2E_IT", "guest": "E2E_GUEST", "tf": "E2E_TF", "hr-c": "E2E_HR_C", "tf-b": "E2E_TF_B", "it-b": "E2E_IT_B", "victim": "E2E_VICTIM",
          "manager": "E2E_MANAGER", "hr-notick": "E2E_HR_NOTICK", "approver": "E2E_APPROVER", "hm-it": "E2E_HM_IT",
          "offer-tick": "E2E_OFFER_TICK", "tf-only": "E2E_TF_ONLY",
          "admin-b": "E2E_ADMIN_B", "manager-b": "E2E_MANAGER_B", "no-company": "E2E_NO_COMPANY",
          "hr-paused": "E2E_HR_PAUSED", "employee-paused": "E2E_EMP_PAUSED",
          "hr-limited": "E2E_HR_LIMITED", "employee-limited": "E2E_EMP_LIMITED",
          "hr-help": "E2E_HR_HELP", "admin-help": "E2E_ADMIN_HELP", "employee-help": "E2E_EMP_HELP",
          "hr-shop": "E2E_HR_SHOP", "employee-shop": "E2E_EMP_SHOP", "hr-factory": "E2E_HR_FACTORY",
          "admin-factory": "E2E_ADMIN_FACTORY", "manager-factory": "E2E_MANAGER_FACTORY", "employee-factory": "E2E_EMP_FACTORY"}


def main() -> None:
    if boto3.client("sts", region_name=REGION).get_caller_identity()["Account"] != DEV_ACCOUNT:
        sys.exit("::error::load-e2e-logins only runs in pepla-dev")
    sm = boto3.client("secretsmanager", region_name=REGION)
    lines = []
    for role, prefix in LOGINS.items():
        cred = json.loads(sm.get_secret_value(SecretId=f"pepla-dev/e2e/{role}")["SecretString"])
        print(f"::add-mask::{cred['password']}")
        print(f"::add-mask::{cred['username']}")
        lines += [f"{prefix}_EMAIL={cred['username']}", f"{prefix}_PASSWORD={cred['password']}"]
    with open(os.environ["GITHUB_ENV"], "a", encoding="utf-8") as env:
        env.write("\n".join(lines) + "\n")


if __name__ == "__main__":
    main()
