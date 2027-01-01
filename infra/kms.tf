# ---------------------------------------------------------------------------
# KMS CMK — naleko-onboarding-pii  (NH-10)
# Single customer-managed key for PII at rest across DynamoDB, S3, and
# Lambda envelope encryption (NH-11).
# ---------------------------------------------------------------------------

module "kms_pii" {
  source = "./modules/kms"

  alias_name     = "naleko-onboarding-pii"
  description    = "Naleko HR Portal — CMK for PII at rest (DynamoDB, S3, Lambda envelope encryption)"
  aws_account_id = var.aws_account_id
  aws_region     = var.aws_region

  # All 10 per-Lambda execution roles are granted encrypt/decrypt rights so
  # they can read/write KMS-encrypted DynamoDB items and S3 objects, and
  # perform envelope encryption in NH-11.
  allowed_role_arns = [
    aws_iam_role.create_employee.arn,
    aws_iam_role.get_employees.arn,
    aws_iam_role.upload_document_to_s3.arn,
    aws_iam_role.process_document_ocr.arn,
    aws_iam_role.get_document_verifications.arn,
    aws_iam_role.get_single_document_verification.arn,
    aws_iam_role.get_employee_document_verifications.arn,
    aws_iam_role.review_document_verification.arn,
    aws_iam_role.get_document_presigned_url.arn,
    # NH-390: createCompany writes the encrypted company list (card, Member row, history, departments).
    aws_iam_role.create_company.arn,
    # NH-396: selfSignUpCompany makes the company, as createCompany does.
    aws_iam_role.self_sign_up_company.arn,
    # REC-05: manageOffers signs uploads into the bucket this key encrypts, so it needs encrypt rights. Its role lives in talent-flow-infra and already exists, so it is named by ARN.
    "arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-manageOffers",
  ]

  # NH-169: checkEmployeeEmail queries the encrypted employees table. Its role
  # may hold no KMS IAM statement (locked AC-12), so the key policy grants
  # Decrypt/DescribeKey only, and only via DynamoDB.
  dynamodb_read_role_arns = [
    # NH-545: what needs HR, and search, on the phone (decrypt only, through DynamoDB).
    aws_iam_role.phone_hr.arn,
    aws_iam_role.check_employee_email.arn,
    # ONB-22: the proposal Lambdas and the two agent reads open the encrypted rows through DynamoDB.
    aws_iam_role.create_proposal.arn,
    aws_iam_role.approve_agent_action.arn,
    # REC-10: runApprovedAction reads the proposal row and the company row (decrypt only, through DynamoDB).
    aws_iam_role.run_approved_action.arn,
    aws_iam_role.summarise_verification.arn,
    aws_iam_role.lookup_invite.arn,
    aws_iam_role.redeem_invite.arn,
    aws_iam_role.get_invite.arn,
    aws_iam_role.resend_invite.arn,
    # ONB-05: both routes read the encrypted employees table (email-index) and employee_consents.
    # BE-18: recordConsent also writes employee_consents. DynamoDB does that with the table key, so the
    # role needs no Encrypt or data-key right of its own and is not in allowed_role_arns.
    aws_iam_role.get_my_start.arn,
    aws_iam_role.record_consent.arn,
    # ONB-06: both read the encrypted employees table (email-index).
    aws_iam_role.get_my_documents.arn,
    aws_iam_role.create_my_upload_link.arn,
    aws_iam_role.tenant_pre_token.arn,
    # TEN-06: writes pending rows in the encrypted tenants table.
    aws_iam_role.user_migration.arn,
    # TEN-02: read Member rows in the tenants table.
    aws_iam_role.cognito_post_auth.arn,
    aws_iam_role.get_hr_partners.arn,
    # TEN-03: the TalentFlow pre-token trigger reads Member rows in the tenants table. Its role lives in the
    # talent-flow-infra stack, so it is named by ARN: that stack applies first (the role must exist), then this one.
    "arn:aws:iam::${var.aws_account_id}:role/talent-flow-role-talentFlowPreTokenTrigger",
    # MOD-01: getCompanyModules and every Lambda that asks modules.mjs read the company row in the tenants table.
    # The TalentFlow roles live in talent-flow-infra, named by ARN (their path /talent-flow/ is part of it).
    aws_iam_role.get_company_modules.arn,
    # CHAT-02: both read the encrypted tenants table (the company switch) and the chats table; writes need no key right (BE-18).
    aws_iam_role.ask_batsi_chats.arn,
    aws_iam_role.admin_set_ask_batsi.arn,
    # NH-326: adminOfferApprovers reads Member rows and the company row in the encrypted tenants table.
    aws_iam_role.admin_offer_approvers.arn,
    # REC-14: manageDepartments reads and writes its own rows in the encrypted tenants table (decrypt only, through DynamoDB).
    aws_iam_role.manage_departments.arn,
    # NH-391: manageCompany reads and writes the company card and its history in the encrypted tenants table (decrypt only, through DynamoDB).
    aws_iam_role.manage_company.arn,
    # NH-393: companyLogo reads and writes the company card's logo and its history line in the encrypted tenants table (decrypt only, through DynamoDB).
    aws_iam_role.company_logo.arn,
    # NH-397: companySetUp reads the company card, Member rows and the core people index (decrypt only, through DynamoDB).
    aws_iam_role.company_set_up.arn,
    # NH-394: companyReplyAddress reads and writes the company card's reply address, its link rows and history rows (decrypt only, through DynamoDB).
    aws_iam_role.company_reply_address.arn,
    # NH-394: confirmReplyAddress reads the link row and the company card and confirms the address (decrypt only, through DynamoDB).
    aws_iam_role.confirm_reply_address.arn,
    # NH-396: signUpStart and signUpConfirm read and write the waiting notes and counts in the encrypted tenants table (decrypt only, through DynamoDB).
    aws_iam_role.sign_up_start.arn,
    aws_iam_role.sign_up_confirm.arn,
    aws_iam_role.get_candidate_events.arn,
    aws_iam_role.get_hiring_managers.arn,
    # ONB-21: the daily reminder reads the tenants and employees tables (decrypt only, through DynamoDB).
    aws_iam_role.send_document_reminders.arn,
    # NH-395: sendNotificationEmail reads the event's company card in the encrypted tenants table (decrypt only, through DynamoDB).
    aws_iam_role.send_notification_email.arn,
    # NH-403: the password code email and the change request emails read the company's name in the encrypted tenants table (decrypt only, through DynamoDB).
    aws_iam_role.cognito_email_sender.arn,
    aws_iam_role.send_person_request_email.arn,
    # Walk fix: queryAuditLog Queries/Scans the onboarding-events table, which this key encrypts (AccessDeniedException in its log).
    aws_iam_role.query_audit_log.arn,
    # Dev E2E (ONB-11 AC-11): the onboarding state machine's WaitForDocumentUpload state stores a task token on the
    # employees row with UpdateItem. Without this it gets AccessDenied on the PII key, and the invite then fails.
    aws_iam_role.sfn_onboarding.arn,
    # CHAT-15: deleteLeaverChats reads and deletes in the encrypted chats table and writes the audit table (decrypt only, through DynamoDB). Its role lives in talent-flow-infra.
    "arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-deleteLeaverChats",
    "arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-getCandidate",
    "arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-updateCandidate",
    "arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-advanceCandidateStage",
    "arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-scheduleInterview",
    "arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-submitVote",
    "arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-captureSentiment",
    "arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-generateScoringLink",
    "arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-getOffer",
    "arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-createOffer",
    "arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-advanceOfferState",
    "arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-dismissTile",
    "arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-snoozeTile",
    "arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-acknowledgeTile",
    "arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-getCandidates",
    "arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-createCandidate",
    "arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-getIntelligenceTiles",
    "arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-manageTalentFlowConfig",
    "arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-getUserNotifications",
    "arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-markNotificationRead",
    "arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-getPanelMembers",
    "arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-talentFlowApproveAction",
    "arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-talentFlowAiChat",
    "arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-submitVoteByToken",
    "arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-evaluateIntelligenceRules",
    "arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-sendTalentFlowNotification",
    "arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-orchestrateTalentFlowWorkflow",
    # REC-02: recordNotHired asks lambda/shared/modules.mjs whether Recruitment is on (one GetItem on the tenants table; decrypt only, through DynamoDB). Its role is created in talent-flow-infra, so it is named here one merge later.
    "arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-recordNotHired",
    # REC-04: manageRoles asks lambda/shared/modules.mjs whether Recruitment is on and looks up a hiring manager's company (reads on the tenants table; decrypt only, through DynamoDB). Its role is created in talent-flow-infra, so it is named here one merge later.
    "arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-manageRoles",
    # REC-05: manageOffers asks lambda/shared/modules.mjs whether Recruitment is on, and the hourly offer expiry (monitorTalentFlowSLAs) does the same (reads on the tenants table; decrypt only, through DynamoDB). Both roles already exist in talent-flow-infra.
    "arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-manageOffers",
    "arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-monitorTalentFlowSLAs",
    # REC-09: manageDrafts asks lambda/shared/modules.mjs whether Recruitment is on (one GetItem on the tenants table; decrypt only, through DynamoDB). Its role is created in talent-flow-infra by the REC-09 merge, so it is named here one merge later.
    "arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-manageDrafts",
    # REC-08: recruitmentPrivacy reads the company rows in the encrypted tenants table (decrypt only, through DynamoDB). Its role is created in talent-flow-infra by the REC-08 merge, so it is named here one merge later.
    "arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-recruitmentPrivacy",
    # NH-406: adminCreateUser writes the new sign-in's Member row in the encrypted tenants table (no Encrypt right needed, BE-18).
    "arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-adminCreateUser",
    # NH-433: adminUpdateUser counts the company's other HR holders (Query on Member rows in the encrypted tenants table; decrypt only, through DynamoDB).
    "arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-adminUpdateUser",
  ]

  # ONB-24: Cognito encrypts reset codes under a grant the deploy role makes (RootFullAdmin covers it).
  # Only the sender may decrypt them, only for this pool. The pool id comes from a lookup by name, not
  # from aws_cognito_user_pool.naleko_dev: the pool needs this key, so that would be a cycle.
  cognito_sender_decrypt_role_arns = [aws_iam_role.cognito_email_sender.arn]
  cognito_pool_id                  = one(data.aws_cognito_user_pools.naleko.ids)

  deletion_window_in_days = 30
}

# ONB-24: the pool's id for the sender's decrypt condition, looked up by name (no link to the resource).
data "aws_cognito_user_pools" "naleko" {
  name = "naleko-dev-user-pool"
}

# ONB-24: fails the plan if the pool is ever renamed without this lookup, so the decrypt condition
# can never point at another pool. (A check block, not a reference in the data source: that would be a cycle.)
check "cognito_lookup_matches_pool" {
  assert {
    condition     = data.aws_cognito_user_pools.naleko.name == aws_cognito_user_pool.naleko_dev.name
    error_message = "The KMS key policy looks up a different user pool name than the pool's own name."
  }
}
