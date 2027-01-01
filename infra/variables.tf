variable "aws_region" {
  description = "AWS region for all Naleko resources. Must remain af-south-1 for POPIA compliance."
  type        = string
  default     = "af-south-1"

  validation {
    condition     = var.aws_region == "af-south-1"
    error_message = "POPIA requires all resources to stay in af-south-1 (Cape Town). Do not change this."
  }
}

variable "aws_account_id" {
  description = "Naleko production AWS account ID. Used as a safety guard in the provider block."
  type        = string
  default     = "937137806477"
}

variable "environment" {
  description = "Deployment environment label applied to all resource tags."
  type        = string
  default     = "prod"

  validation {
    condition     = contains(["prod", "staging", "dev"], var.environment)
    error_message = "environment must be one of: prod, staging, dev"
  }
}

variable "project" {
  description = "Project name used as a prefix on resource names."
  type        = string
  default     = "naleko"
}

variable "ops_email" {
  description = "Email address subscribed to the naleko-ops-alerts SNS topic for CloudWatch alarm notifications."
  type        = string
  default     = "ignecious@obsydiantechnologies.com"
}

variable "alert_email" {
  description = "Email address subscribed to the naleko-cost-alerts SNS topic for cost anomaly notifications."
  type        = string
  default     = "ignecious@obsydiantechnologies.com"
}

variable "enable_prod_monitoring" {
  description = "AWS Config, CloudWatch dashboards and alarms. These cost a fixed amount each month, so they are on in prod and off in pepla-dev."
  type        = bool
  default     = true
}

# ── IDs of resources owned by talent-flow-infra/ ─────────────────────────────
# Defaults are prod. A new account (pepla-dev) sets them in env/<env>.tfvars
# after talent-flow-infra/ has been applied there.

variable "talent_flow_api_id" {
  description = "API Gateway ID of talent-flow-api (created by talent-flow-infra/)."
  type        = string
  default     = "57l0w7kk9h"
}

variable "talent_flow_cognito_authorizer_id" {
  description = "ID of the cognito-jwt authorizer on talent-flow-api."
  type        = string
  default     = "ko4zam"
}

variable "talent_flow_kms_key_id" {
  description = "Key ID of the TalentFlow KMS key used for the talent-flow-events table."
  type        = string
  default     = "87842eae-1ee4-43d1-8bf8-9dd92415ea68"
}

variable "login_url" {
  description = "Sign-in address that welcome and notification emails link to (LOGIN_URL on createEmployee and sendNotificationEmail). Defaults to prod; env/dev.tfvars overrides."
  type        = string
  default     = "https://hr-portal-beryl-three.vercel.app/login"
}

variable "app_url" {
  description = "ONB-04: the address invite links start with (no trailing slash). Defaults to prod; env/dev.tfvars overrides."
  type        = string
  default     = "https://hr-portal-beryl-three.vercel.app"
}

variable "onboarding_chat_on_one_program" {
  description = "NH-306 step B: whether POST /agent/v1/ai-chat goes to talentFlowAiChat (true) or to nalekoAiChat (false). Off by default (prod stays off until the owner says so); env/dev.tfvars turns it on."
  type        = bool
  default     = false
}

variable "founding_tenant_id" {
  description = "TEN-01: the first company's id. Prod by default; env/dev.tfvars overrides."
  type        = string
  default     = "ten_xta08fsk9r8dyww1qd9rwhyy0k"

  validation {
    condition     = can(regex("^ten_[0-9a-z]{26}$", var.founding_tenant_id))
    error_message = "founding_tenant_id must be ten_ followed by 26 lower-case letters or digits."
  }
}

variable "legacy_tenant_id" {
  description = "TEN-02: rows with no company belong to this company (the legacy rule). Empty turns the rule off. Prod by default; env/dev.tfvars overrides."
  type        = string
  default     = "ten_xta08fsk9r8dyww1qd9rwhyy0k"

  validation {
    condition     = var.legacy_tenant_id == "" || can(regex("^ten_[0-9a-z]{26}$", var.legacy_tenant_id))
    error_message = "legacy_tenant_id must be empty or ten_ followed by 26 lower-case letters or digits."
  }
}

variable "sign_in_fallback_tenant_id" {
  description = "NH-390: a sign-in with no Member row gets this company. Empty: no company claim (the safety net is off). Prod by default; env/dev.tfvars switches it off."
  type        = string
  default     = "ten_xta08fsk9r8dyww1qd9rwhyy0k"

  validation {
    condition     = var.sign_in_fallback_tenant_id == "" || can(regex("^ten_[0-9a-z]{26}$", var.sign_in_fallback_tenant_id))
    error_message = "sign_in_fallback_tenant_id must be empty or ten_ followed by 26 lower-case letters or digits."
  }
}

variable "talent_flow_user_pool_id" {
  description = "TEN-06: the TalentFlow pool people move from (talent-flow-infra output)."
  type        = string
  default     = ""
}

variable "talent_flow_server_client_id" {
  description = "TEN-06: the TalentFlow pool's server-only client (talent-flow-infra output)."
  type        = string
  default     = ""
}

variable "document_reminders_enabled" {
  description = "ONB-21: whether the daily document reminder rule is ENABLED. Off by default (prod stays off until go-live, OPS-04); env/dev.tfvars turns it on."
  type        = bool
  default     = false
}

variable "people_daily_enabled" {
  description = "NH-371: whether the nightly peopleDaily rule is ENABLED. Off by default (prod stays off until the release step); env/dev.tfvars turns it on."
  type        = bool
  default     = false
}

variable "person_request_email_mode" {
  description = "NH-373 step B (D-373.24): who gets the change request emails. TEST_ADDRESS (the default, on dev and prod) sends only to the blackhole test address; EMPLOYEE emails the person's work email (Iggie's yes to W-373.1 and W-373.2 first)."
  type        = string
  default     = "TEST_ADDRESS"

  validation {
    condition     = contains(["TEST_ADDRESS", "EMPLOYEE"], var.person_request_email_mode)
    error_message = "person_request_email_mode must be TEST_ADDRESS or EMPLOYEE."
  }
}

variable "hm_it_email_mode" {
  description = "REC-16 (AC-7): who gets the hiring manager IT-bundle email. TEST_ADDRESS (the default) sends only to the blackhole test address; HIRING_MANAGER emails the real hiring manager (prod, Iggie's choice at release, P-19)."
  type        = string
  default     = "TEST_ADDRESS"

  validation {
    condition     = contains(["TEST_ADDRESS", "HIRING_MANAGER"], var.hm_it_email_mode)
    error_message = "hm_it_email_mode must be TEST_ADDRESS or HIRING_MANAGER."
  }
}

variable "self_sign_up" {
  description = "NH-396: the door of self sign-up. CLOSED (the default, everywhere) makes both sign-up routes answer 404 and do nothing; env/dev.tfvars opens it on pepla-dev only."
  type        = string
  default     = "CLOSED"

  validation {
    condition     = contains(["OPEN", "CLOSED"], var.self_sign_up)
    error_message = "self_sign_up must be OPEN or CLOSED."
  }
}

variable "proof_reader_ai_enabled" {
  description = "NH-379 (D-379.3): lets readRequestProof call Textract and the model. Off (false) until Iggie says yes in step C. Terraform passes the text \"false\" to AI_CALLS_ENABLED, because a missing value means AI is on."
  type        = bool
  default     = false
}

variable "sender_email" {
  description = "NH-403: the address every email is sent from (the sender name is set by the code). The same default as talent-flow-infra/variables.tf; both change together."
  type        = string
  default     = "ignecious@obsydiantechnologies.com"
}

variable "help_desk_email_mode" {
  description = "NH-458 (HD-01): who gets the help desk emails. TEST_ADDRESS (the default, on dev and prod) sends only to the test address; PEOPLE emails the real people (Iggie's yes first)."
  type        = string
  default     = "TEST_ADDRESS"

  validation {
    condition     = contains(["TEST_ADDRESS", "PEOPLE"], var.help_desk_email_mode)
    error_message = "help_desk_email_mode must be TEST_ADDRESS or PEOPLE."
  }
}

variable "help_desk_test_email" {
  description = "NH-458 (HD-01): the test address of the help desk emails."
  type        = string
  default     = "help-desk@blackhole.postmarkapp.com"
}

variable "google_project" {
  description = "NH-553: the Google project that delivers alerts to Android phones, as <project id>/<number>. Empty (the default) means Android alerts are off."
  type        = string
  default     = ""
}
