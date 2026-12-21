# pepla-dev (424556617428). Usage: terraform plan -var-file=env/dev.tfvars
aws_account_id = "424556617428"
environment    = "dev"

# IDs from infra/ in pepla-dev (first applied 2026-11-11).
naleko_pool_id                 = "af-south-1_gUjFTe9bn"
naleko_client_id               = "5mki8rhp1cujgk53ro4r219bnr"
naleko_agent_api_id            = "k0832ravif"
naleko_agent_jwt_authorizer_id = "4aeqy7"

# BE-15: scoring links from pepla-dev point at the local app, not prod.
frontend_url = "https://df2hrxausiknc.cloudfront.net"

# CHAT-15: the hourly job that deletes a leaver's Ask Batsi chats runs on pepla-dev.
delete_leaver_chats_enabled = true

# REC-04: the founding company on pepla-dev, as in infra/env/dev.tfvars, so manageRoles counts the test manager as a hiring manager.
roles_legacy_tenant_id = "ten_hyyt49drh9efwb79h2a0cjee0s"

# INT-04 AC-9: interview emails on pepla-dev go only to the blackhole test address.
interview_email_mode = "TEST_ADDRESS"

# REC-17: silence on pepla-dev is counted from the day this card merges. Set to the day the pull request was opened; change it to the real merge day if that differs.
last_heard_counts_from = "2026-11-29"

# REC-08: the daily removal job runs on pepla-dev.
remove_expired_candidates_enabled = true

# NH-306: the founding company on pepla-dev, as in infra/env/dev.tfvars (the onboarding door of talentFlowAiChat serves only it).
founding_tenant_id = "ten_hyyt49drh9efwb79h2a0cjee0s"
