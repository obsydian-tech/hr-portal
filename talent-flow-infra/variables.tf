# ---------------------------------------------------------------------------
# TalentFlow MVP1 - Input Variables (NH-104 / TF-001)
# ---------------------------------------------------------------------------

variable "aws_account_id" {
  description = "AWS account ID - used in allowed_account_ids guard to prevent accidental cross-account applies."
  type        = string

  validation {
    condition     = can(regex("^[0-9]{12}$", var.aws_account_id))
    error_message = "aws_account_id must be a 12-digit AWS account number."
  }
}

variable "environment" {
  description = "Deployment environment label applied to all resource tags."
  type        = string
  default     = "prod"
}

variable "project" {
  description = "Project name prefix used on all TalentFlow resource names."
  type        = string
  default     = "talent-flow"

  validation {
    condition     = var.project == "talent-flow"
    error_message = "project must be 'talent-flow' - all resource names depend on this prefix."
  }
}

# ── IDs of resources owned by infra/ (Naleko onboarding stack) ───────────────
# Defaults are prod. A new account (pepla-dev) sets them in env/<env>.tfvars;
# see bootstrap/dev/README.md for the first-time apply order.

variable "naleko_pool_id" {
  description = "Cognito user pool ID of the shared Naleko pool (infra/cognito.tf)."
  type        = string
  default     = "af-south-1_2LdAGFnw2"
}

variable "naleko_client_id" {
  description = "Cognito app client ID used by the Angular app."
  type        = string
  default     = "1pk5rd58glsohfplnlr63tg0qb"
}

variable "naleko_agent_api_id" {
  description = "API Gateway ID of naleko-agent-api (infra/agent_api.tf)."
  type        = string
  default     = "fou21cj8tj"
}

variable "naleko_agent_jwt_authorizer_id" {
  description = "ID of the Cognito JWT authorizer on naleko-agent-api."
  type        = string
  default     = "uhi317"
}

variable "frontend_url" {
  description = "Base web address used to build scoring links (FRONTEND_URL on generateScoringLink). Defaults to prod; env/dev.tfvars overrides."
  type        = string
  default     = "https://hr-portal-beryl-three.vercel.app"
}

variable "legacy_tenant_id" {
  description = "TEN-03: the founding company, given to a TalentFlow sign-in that has no Member row yet. Empty turns the rule off."
  type        = string
  default     = ""

  validation {
    condition     = var.legacy_tenant_id == "" || can(regex("^ten_[0-9a-z]{26}$", var.legacy_tenant_id))
    error_message = "legacy_tenant_id must be empty or ten_ followed by 26 lower-case letters or digits."
  }
}

variable "sign_in_fallback_tenant_id" {
  description = "NH-390: a sign-in with no Member row gets this company. Empty: no company claim (the safety net is off). Off by default."
  type        = string
  default     = ""

  validation {
    condition     = var.sign_in_fallback_tenant_id == "" || can(regex("^ten_[0-9a-z]{26}$", var.sign_in_fallback_tenant_id))
    error_message = "sign_in_fallback_tenant_id must be empty or ten_ followed by 26 lower-case letters or digits."
  }
}

variable "roles_legacy_tenant_id" {
  description = "REC-04: the founding company, for manageRoles only, so a hiring manager with no Member row counts as in that company. Same value as legacy_tenant_id in infra/env. Empty turns the rule off."
  type        = string
  default     = ""

  validation {
    condition     = var.roles_legacy_tenant_id == "" || can(regex("^ten_[0-9a-z]{26}$", var.roles_legacy_tenant_id))
    error_message = "roles_legacy_tenant_id must be empty or ten_ followed by 26 lower-case letters or digits."
  }
}

variable "agent_tenant_id" {
  description = "TEN-03: the one company the TalentFlow agent key (x-api-key) acts for. Empty: the authorizer authorizes nothing."
  type        = string
  default     = ""

  validation {
    condition     = var.agent_tenant_id == "" || can(regex("^ten_[0-9a-z]{26}$", var.agent_tenant_id))
    error_message = "agent_tenant_id must be empty or ten_ followed by 26 lower-case letters or digits."
  }
}

variable "delete_leaver_chats_enabled" {
  description = "CHAT-15: whether the hourly rule that deletes a leaver's Ask Batsi chats is ENABLED. Off by default (prod gets it in the release that gives prod Ask Batsi); env/dev.tfvars turns it on."
  type        = bool
  default     = false
}

variable "interview_email_mode" {
  description = "INT-04: TEST_ADDRESS sends every interview email to the blackhole test address; REAL sends to the person. Iggie switches it at release (P-21)."
  type        = string
  default     = "TEST_ADDRESS"
  validation {
    condition     = contains(["TEST_ADDRESS", "REAL"], var.interview_email_mode)
    error_message = "interview_email_mode must be TEST_ADDRESS or REAL."
  }
}

variable "last_heard_counts_from" {
  description = "REC-17: the day (YYYY-MM-DD) from which a candidate's silence is counted for rows with no last-heard date. Empty means a row reads from its createdAt only. Each environment sets the day the card goes live there."
  type        = string
  default     = ""
}

variable "candidate_notice_enabled" {
  description = "REC-08: whether a new candidate is sent the notice. Off until Iggie records the POPIA check."
  type        = bool
  default     = false
}

variable "candidate_notice_mode" {
  description = "REC-08: TEST_ADDRESS sends the notice to the blackhole test address; REAL sends to the candidate."
  type        = string
  default     = "TEST_ADDRESS"
  validation {
    condition     = contains(["TEST_ADDRESS", "REAL"], var.candidate_notice_mode)
    error_message = "candidate_notice_mode must be TEST_ADDRESS or REAL."
  }
}

variable "remove_expired_candidates_enabled" {
  description = "REC-08: whether the daily removal job is ENABLED. Off by default; env/dev.tfvars turns it on."
  type        = bool
  default     = false
}

variable "founding_tenant_id" {
  description = "NH-306: the founding company, the one company the onboarding Agent API key acts for (as infra/variables.tf). Prod by default; env/dev.tfvars overrides."
  type        = string
  default     = "ten_xta08fsk9r8dyww1qd9rwhyy0k"

  validation {
    condition     = can(regex("^ten_[0-9a-z]{26}$", var.founding_tenant_id))
    error_message = "founding_tenant_id must be ten_ followed by 26 lower-case letters or digits."
  }
}

variable "sender_email" {
  description = "NH-403: the address every email is sent from (the sender name is set by the code). The same default as infra/variables.tf; both change together."
  type        = string
  default     = "ignecious@obsydiantechnologies.com"
}
