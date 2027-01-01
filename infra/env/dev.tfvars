# pepla-dev (424556617428). Usage: terraform plan -var-file=env/dev.tfvars
aws_account_id         = "424556617428"
environment            = "dev"
enable_prod_monitoring = false # Config, dashboards, alarms: prod only

# IDs from talent-flow-infra/ in pepla-dev (first applied 2026-11-11).
talent_flow_api_id                = "qoftdyvp76"
talent_flow_cognito_authorizer_id = "lda7mq"
talent_flow_kms_key_id            = "68d7f1a9-2f46-452b-bda4-c0e319b48e15" # alias/talent-flow/state

# BE-15: pepla-web has no address on AWS yet (OPS-01 parked), so dev emails
# link to the local app instead of the live prod site.
login_url = "http://localhost:4300/sign-in"

# ONB-04: invite links point at the local app; the email names the help-picture company.
app_url = "http://localhost:4300"

# TEN-01: the first company in pepla-dev.
founding_tenant_id = "ten_hyyt49drh9efwb79h2a0cjee0s"

# TEN-02 step 1: rows written before TEN-02 belong to the dev first company until the backfill stamps them.
# Step 2 (a later PR) sets this to "" once the dev backfill check passes.
legacy_tenant_id = "ten_hyyt49drh9efwb79h2a0cjee0s"

# TEN-06: the TalentFlow pool people move from, and its server-only migration client (output cognito_migration_client_id of
# talent-flow-infra). Both read from pepla-dev. If either is empty, userMigration refuses every call, so nobody is
# moved and nobody is locked out.
talent_flow_user_pool_id     = "af-south-1_6e1ez9OXG"
talent_flow_server_client_id = "4orkjvpjfr4rgf7h75uf1fuk1b"

# ONB-21: every seeded person on pepla-dev is a test login, so the daily reminder sends nothing real here.
document_reminders_enabled = true
people_daily_enabled       = true

# REC-16 AC-7: on pepla-dev the hiring manager IT-bundle email only ever goes to the blackhole test address.
hm_it_email_mode = "TEST_ADDRESS"

# NH-373 step B: the change request emails only ever go to the blackhole test address (Iggie has not said yes to the words yet).
person_request_email_mode = "TEST_ADDRESS"

# NH-390: the first Administrator's email only ever goes to the blackhole test address; dev answers carry the link for the operator run.
company_admin_email_mode = "TEST_ADDRESS"
company_admin_test_link  = true

# NH-390 step B: a sign-in with no Member row gets no company on pepla-dev (the safety net is off).
sign_in_fallback_tenant_id = ""

# NH-396: self sign-up is open on pepla-dev only, with the test person check and the test code in the answer (the dev tests).
self_sign_up      = "OPEN"
person_check_mode = "TEST"
sign_up_test_code = true

# NH-306 step B: the onboarding chat door goes to the one chat program on pepla-dev.
onboarding_chat_on_one_program = true

# NH-553: the Google project for Android alerts, as <project id>/<number> (names, not secrets). Empty until it has been made: Android is off.
google_project = ""
