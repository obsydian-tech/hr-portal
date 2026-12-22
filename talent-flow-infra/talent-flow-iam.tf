# ---------------------------------------------------------------------------
# TalentFlow - Per-Lambda IAM Roles (NH-111 / TF-008)
#
# 13 least-privilege roles - one aws_iam_role + aws_iam_role_policy pair
# per Lambda function. All ARNs are scoped to talent-flow-* resources only.
#
# Pattern: mirrors Naleko infra/iam_per_lambda.tf (NH-8)
#   - Inline policy (aws_iam_role_policy) - no managed policies
#   - Sids: Logs, XRay, then service-specific
#   - Path: /talent-flow/
#
# Role naming: local.tf_iam_role_prefix + function_name
# = "talent-flow-role-<functionName>"
#
# preTokenTrigger role is excluded - created in TF-003 / talent-flow-cognito.tf
# ---------------------------------------------------------------------------

locals {
  # Shared assume-role policy for all Lambda execution roles
  tf_lambda_assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Action    = "sts:AssumeRole"
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })

  # Shared KMS actions needed for DynamoDB SSE reads/writes
  tf_kms_actions = [
    "kms:Decrypt",
    "kms:GenerateDataKey",
    "kms:GenerateDataKeyWithoutPlaintext",
    "kms:DescribeKey",
  ]
}

# ── 1. createCandidate ────────────────────────────────────────────────────────
# Triggered by: POST /candidates (HTTP API)
# Needs: DynamoDB state (PutItem), idempotency (GetItem+PutItem),
#        EventBridge PutEvents, KMS state CMK

resource "aws_iam_role" "create_candidate" {
  name               = "${local.tf_iam_role_prefix}${local.tf_lambda_create_candidate}"
  description        = "Execution role for createCandidate Lambda"
  path               = "/talent-flow/"
  assume_role_policy = local.tf_lambda_assume_role_policy
  tags               = merge(local.tf_tags, { Ticket = "NH-111" })
}

resource "aws_iam_role_policy" "create_candidate" {
  name = "${local.tf_iam_role_prefix}${local.tf_lambda_create_candidate}-policy"
  role = aws_iam_role.create_candidate.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:af-south-1:${var.aws_account_id}:log-group:/aws/lambda/${local.tf_lambda_create_candidate}:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "StateTableWrite"
        Effect   = "Allow"
        Action   = ["dynamodb:PutItem"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_state}"
      },
      {
        Sid      = "IdempotencyTable"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:PutItem"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_idempotency}"
      },
      {
        Sid      = "EventBridgePublish"
        Effect   = "Allow"
        Action   = ["events:PutEvents"]
        Resource = aws_cloudwatch_event_bus.talent_flow.arn
      },
      {
        # REC-12: a new candidate is locked to the active version of every setting (one Query per type on the active-configs index).
        Sid      = "ConfigActiveRead"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_config}/index/GSI1-active-configs"
      },
      {
        Sid      = "RoleRead"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_roles}"
      },
      {
        Sid      = "KMSStateKey"
        Effect   = "Allow"
        Action   = local.tf_kms_actions
        Resource = aws_kms_key.talent_flow_state.arn
      },
    ]
  })
}

# ── 2. orchestrateTalentFlowWorkflow ──────────────────────────────────────────
# Triggered by: EventBridge CandidateCreated
# Needs: DynamoDB state (UpdateItem), config (GetItem),
#        EventBridge PutEvents, KMS state CMK

resource "aws_iam_role" "orchestrate_workflow" {
  name               = "${local.tf_iam_role_prefix}${local.tf_lambda_orchestrate_workflow}"
  description        = "Execution role for orchestrateTalentFlowWorkflow Lambda"
  path               = "/talent-flow/"
  assume_role_policy = local.tf_lambda_assume_role_policy
  tags               = merge(local.tf_tags, { Ticket = "NH-111" })
}

resource "aws_iam_role_policy" "orchestrate_workflow" {
  name = "${local.tf_iam_role_prefix}${local.tf_lambda_orchestrate_workflow}-policy"
  role = aws_iam_role.orchestrate_workflow.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:af-south-1:${var.aws_account_id}:log-group:/aws/lambda/${local.tf_lambda_orchestrate_workflow}:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "StateTableUpdate"
        Effect   = "Allow"
        Action   = ["dynamodb:UpdateItem", "dynamodb:GetItem"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_state}"
      },
      {
        Sid      = "ConfigTableRead"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_config}"
      },
      {
        Sid      = "EventBridgePublish"
        Effect   = "Allow"
        Action   = ["events:PutEvents"]
        Resource = aws_cloudwatch_event_bus.talent_flow.arn
      },
      {
        Sid      = "KMSStateKey"
        Effect   = "Allow"
        Action   = local.tf_kms_actions
        Resource = aws_kms_key.talent_flow_state.arn
      },
    ]
  })
}

# ── 3. scheduleInterview ──────────────────────────────────────────────────────
# Triggered by: EventBridge InterviewScheduled
# Needs: DynamoDB state (UpdateItem), config (GetItem),
#        EventBridge PutEvents, SQS notification queue (SendMessage),
#        KMS state + agent-audit CMKs

resource "aws_iam_role" "schedule_interview" {
  name               = "${local.tf_iam_role_prefix}${local.tf_lambda_schedule_interview}"
  description        = "Execution role for scheduleInterview Lambda"
  path               = "/talent-flow/"
  assume_role_policy = local.tf_lambda_assume_role_policy
  tags               = merge(local.tf_tags, { Ticket = "NH-111" })
}

resource "aws_iam_role_policy" "schedule_interview" {
  name = "${local.tf_iam_role_prefix}${local.tf_lambda_schedule_interview}-policy"
  role = aws_iam_role.schedule_interview.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:af-south-1:${var.aws_account_id}:log-group:/aws/lambda/${local.tf_lambda_schedule_interview}:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "StateTableUpdate"
        Effect   = "Allow"
        Action   = ["dynamodb:UpdateItem", "dynamodb:GetItem"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_state}"
      },
      {
        Sid      = "Int01RequestKeys"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:PutItem"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_idempotency}"
      },
      {
        Sid      = "Rec07RoleCriteria"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_roles}"
      },
      {
        Sid      = "ConfigTableRead"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_config}"
      },
      {
        # REC-12: the active setting is read through the active-configs index. The Query was missing, so the read failed and the
        # built-in defaults were used without anyone seeing it.
        Sid      = "ConfigActiveRead"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_config}/index/GSI1-active-configs"
      },
      {
        # REC-15 step D rule 24: names of panel members, read only after the company check on their Member rows.
        Sid      = "Rec15dPeopleNames"
        Effect   = "Allow"
        Action   = ["cognito-idp:AdminGetUser"]
        Resource = "arn:aws:cognito-idp:af-south-1:${var.aws_account_id}:userpool/${local.tf_naleko_pool_id}"
      },
      {
        Sid      = "Rec15dMemberRows"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_tenants_table}"
      },
      {
        Sid      = "EventBridgePublish"
        Effect   = "Allow"
        Action   = ["events:PutEvents"]
        Resource = aws_cloudwatch_event_bus.talent_flow.arn
      },
      {
        Sid      = "NotificationQueueSend"
        Effect   = "Allow"
        Action   = ["sqs:SendMessage"]
        Resource = aws_sqs_queue.talent_flow_notification.arn
      },
      {
        Sid      = "KMSStateKey"
        Effect   = "Allow"
        Action   = local.tf_kms_actions
        Resource = aws_kms_key.talent_flow_state.arn
      },
      {
        Sid      = "KMSAgentAuditKey"
        Effect   = "Allow"
        Action   = local.tf_kms_actions
        Resource = aws_kms_key.talent_flow_agent_audit.arn
      },
    ]
  })
}

# ── 4. submitVote ─────────────────────────────────────────────────────────────
# Triggered by: EventBridge VoteSubmitted
# Needs: DynamoDB state (GetItem+PutItem+UpdateItem+Query), config (GetItem),
#        EventBridge PutEvents, KMS state CMK

resource "aws_iam_role" "submit_vote" {
  name               = "${local.tf_iam_role_prefix}${local.tf_lambda_submit_vote}"
  description        = "Execution role for submitVote Lambda"
  path               = "/talent-flow/"
  assume_role_policy = local.tf_lambda_assume_role_policy
  tags               = merge(local.tf_tags, { Ticket = "NH-111" })
}

resource "aws_iam_role_policy" "submit_vote" {
  name = "${local.tf_iam_role_prefix}${local.tf_lambda_submit_vote}-policy"
  role = aws_iam_role.submit_vote.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:af-south-1:${var.aws_account_id}:log-group:/aws/lambda/${local.tf_lambda_submit_vote}:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid    = "StateTableReadWrite"
        Effect = "Allow"
        # NH-FIX: PutItem (vote record) + Query (quorum check) added — were missing
        Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:Query"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_state}"
      },
      {
        Sid      = "Rec07InterviewIndex"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_state}/index/interview-id-index"
      },
      {
        Sid      = "ConfigTableRead"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_config}"
      },
      {
        # REC-02: the handler reads REJECTION_RULES (shared/recruitment-settings.mjs) through the active-configs index.
        Sid      = "ConfigActiveRead"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_config}/index/GSI1-active-configs"
      },
      {
        Sid      = "EventBridgePublish"
        Effect   = "Allow"
        Action   = ["events:PutEvents"]
        Resource = aws_cloudwatch_event_bus.talent_flow.arn
      },
      {
        Sid      = "KMSStateKey"
        Effect   = "Allow"
        Action   = local.tf_kms_actions
        Resource = aws_kms_key.talent_flow_state.arn
      },
      {
        # NH-302 rule A2: the decider's name (people-names.mjs), read only after the company check on the Member rows.
        Sid      = "Nh302PeopleNames"
        Effect   = "Allow"
        Action   = ["cognito-idp:AdminGetUser"]
        Resource = "arn:aws:cognito-idp:af-south-1:${var.aws_account_id}:userpool/${local.tf_naleko_pool_id}"
      },
      {
        Sid      = "Nh302MemberRows"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_tenants_table}"
      },
    ]
  })
}

# ── 5. completeEvaluation ─────────────────────────────────────────────────────
# Triggered by: EventBridge VotingCompleted
# Needs: DynamoDB state (UpdateItem), config (GetItem),
#        EventBridge PutEvents, KMS state CMK

resource "aws_iam_role" "complete_evaluation" {
  name               = "${local.tf_iam_role_prefix}${local.tf_lambda_complete_evaluation}"
  description        = "Execution role for completeEvaluation Lambda"
  path               = "/talent-flow/"
  assume_role_policy = local.tf_lambda_assume_role_policy
  tags               = merge(local.tf_tags, { Ticket = "NH-111" })
}

resource "aws_iam_role_policy" "complete_evaluation" {
  name = "${local.tf_iam_role_prefix}${local.tf_lambda_complete_evaluation}-policy"
  role = aws_iam_role.complete_evaluation.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:af-south-1:${var.aws_account_id}:log-group:/aws/lambda/${local.tf_lambda_complete_evaluation}:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "StateTableUpdate"
        Effect   = "Allow"
        Action   = ["dynamodb:UpdateItem", "dynamodb:GetItem"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_state}"
      },
      {
        Sid      = "ConfigTableRead"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_config}"
      },
      {
        # REC-02: the handler reads REJECTION_RULES (shared/recruitment-settings.mjs) through the active-configs index.
        Sid      = "ConfigActiveRead"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_config}/index/GSI1-active-configs"
      },
      {
        Sid      = "EventBridgePublish"
        Effect   = "Allow"
        Action   = ["events:PutEvents"]
        Resource = aws_cloudwatch_event_bus.talent_flow.arn
      },
      {
        Sid      = "KMSStateKey"
        Effect   = "Allow"
        Action   = local.tf_kms_actions
        Resource = aws_kms_key.talent_flow_state.arn
      },
    ]
  })
}

# ── 6. manageTalentFlowConfig ─────────────────────────────────────────────────
# Triggered by: POST/PUT/GET /config (HTTP API, admin-only)
# Needs: DynamoDB config (GetItem+PutItem+UpdateItem+Query), KMS state CMK

resource "aws_iam_role" "manage_config" {
  name               = "${local.tf_iam_role_prefix}${local.tf_lambda_manage_config}"
  description        = "Execution role for manageTalentFlowConfig Lambda"
  path               = "/talent-flow/"
  assume_role_policy = local.tf_lambda_assume_role_policy
  tags               = merge(local.tf_tags, { Ticket = "NH-111" })
}

resource "aws_iam_role_policy" "manage_config" {
  name = "${local.tf_iam_role_prefix}${local.tf_lambda_manage_config}-policy"
  role = aws_iam_role.manage_config.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:af-south-1:${var.aws_account_id}:log-group:/aws/lambda/${local.tf_lambda_manage_config}:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "ConfigTableCRUD"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:Query"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_config}"
      },
      {
        # NH-252: the one index the settings API queries (was index/*).
        Sid      = "ConfigIndexQuery"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_config}/index/GSI1-active-configs"
      },
      {
        Sid      = "KMSStateKey"
        Effect   = "Allow"
        Action   = local.tf_kms_actions
        Resource = aws_kms_key.talent_flow_state.arn
      },
    ]
  })
}

# ── 7. sendTalentFlowNotification ─────────────────────────────────────────────
# Triggered by: SQS talent-flow-notification-queue
# Needs: SQS (ReceiveMessage+DeleteMessage+GetQueueAttributes),
#        DynamoDB config (GetItem), SES (SendEmail),
#        KMS state + agent-audit CMKs

resource "aws_iam_role" "send_notification" {
  name               = "${local.tf_iam_role_prefix}${local.tf_lambda_send_notification}"
  description        = "Execution role for sendTalentFlowNotification Lambda"
  path               = "/talent-flow/"
  assume_role_policy = local.tf_lambda_assume_role_policy
  tags               = merge(local.tf_tags, { Ticket = "NH-111" })
}

resource "aws_iam_role_policy" "send_notification" {
  name = "${local.tf_iam_role_prefix}${local.tf_lambda_send_notification}-policy"
  role = aws_iam_role.send_notification.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:af-south-1:${var.aws_account_id}:log-group:/aws/lambda/${local.tf_lambda_send_notification}:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "NotificationQueueConsume"
        Effect   = "Allow"
        Action   = ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:GetQueueAttributes"]
        Resource = aws_sqs_queue.talent_flow_notification.arn
      },
      {
        Sid      = "ConfigTableRead"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_config}"
      },
      {
        Sid      = "NotificationsTableWrite"
        Effect   = "Allow"
        Action   = ["dynamodb:PutItem"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_notifications}"
      },
      {
        Sid      = "SESSendEmail"
        Effect   = "Allow"
        Action   = ["ses:SendEmail", "ses:SendRawEmail"]
        Resource = "arn:aws:ses:af-south-1:${var.aws_account_id}:identity/*"
      },
      {
        Sid      = "KMSStateKey"
        Effect   = "Allow"
        Action   = local.tf_kms_actions
        Resource = aws_kms_key.talent_flow_state.arn
      },
      {
        Sid      = "KMSAgentAuditKey"
        Effect   = "Allow"
        Action   = local.tf_kms_actions
        Resource = aws_kms_key.talent_flow_agent_audit.arn
      },
    ]
  })
}

# ── 8. monitorTalentFlowSLAs ──────────────────────────────────────────────────
# Triggered by: EventBridge hourly cron
# Needs: DynamoDB state (Query+Scan+UpdateItem), config (GetItem),
#        EventBridge PutEvents, KMS state CMK

resource "aws_iam_role" "monitor_slas" {
  name               = "${local.tf_iam_role_prefix}${local.tf_lambda_monitor_slas}"
  description        = "Execution role for monitorTalentFlowSLAs Lambda"
  path               = "/talent-flow/"
  assume_role_policy = local.tf_lambda_assume_role_policy
  tags               = merge(local.tf_tags, { Ticket = "NH-111" })
}

resource "aws_iam_role_policy" "monitor_slas" {
  name = "${local.tf_iam_role_prefix}${local.tf_lambda_monitor_slas}-policy"
  role = aws_iam_role.monitor_slas.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:af-south-1:${var.aws_account_id}:log-group:/aws/lambda/${local.tf_lambda_monitor_slas}:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid    = "StateTableScan"
        Effect = "Allow"
        Action = ["dynamodb:Query", "dynamodb:Scan"]
        Resource = [
          "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_state}",
          "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_state}/index/*",
        ]
      },
      {
        Sid      = "StateTableUpdate"
        Effect   = "Allow"
        Action   = ["dynamodb:UpdateItem"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_state}"
      },
      {
        # REC-05: the offer expiry skips a company with Recruitment off (lambda/shared/modules.mjs).
        Sid      = "ReadCompanyModules"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_tenants_table}"
      },
      {
        Sid    = "ConfigTableRead"
        Effect = "Allow"
        Action = ["dynamodb:GetItem", "dynamodb:Query"]
        Resource = [
          "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_config}",
          "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_config}/index/*",
        ]
      },
      {
        Sid      = "EventBridgePublish"
        Effect   = "Allow"
        Action   = ["events:PutEvents"]
        Resource = aws_cloudwatch_event_bus.talent_flow.arn
      },
      {
        Sid      = "KMSStateKey"
        Effect   = "Allow"
        Action   = local.tf_kms_actions
        Resource = aws_kms_key.talent_flow_state.arn
      },
    ]
  })
}

# ── 9. talentFlowAiChat ───────────────────────────────────────────────────────
# Triggered by: POST /ai/chat (Agent API Gateway)
# Needs: DynamoDB state (GetItem+Query), config (GetItem),
#        agent-audit (PutItem), rate-limit (GetItem+UpdateItem),
#        Bedrock InvokeModel (Haiku + Sonnet), KMS both CMKs

resource "aws_iam_role" "ai_chat" {
  name               = "${local.tf_iam_role_prefix}${local.tf_lambda_ai_chat}"
  description        = "Execution role for talentFlowAiChat Lambda"
  path               = "/talent-flow/"
  assume_role_policy = local.tf_lambda_assume_role_policy
  tags               = merge(local.tf_tags, { Ticket = "NH-111" })
}

resource "aws_iam_role_policy" "ai_chat" {
  name = "${local.tf_iam_role_prefix}${local.tf_lambda_ai_chat}-policy"
  role = aws_iam_role.ai_chat.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:af-south-1:${var.aws_account_id}:log-group:/aws/lambda/${local.tf_lambda_ai_chat}:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid    = "StateTableRead"
        Effect = "Allow"
        Action = ["dynamodb:GetItem", "dynamodb:Query"]
        Resource = [
          "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_state}",
          "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_state}/index/*",
        ]
      },
      {
        Sid      = "ConfigTableRead"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_config}"
      },
      {
        # tool-resolver.mjs reads the active config through this one index
        Sid      = "ConfigActiveIndexQuery"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_config}/index/GSI1-active-configs"
      },
      {
        Sid      = "AgentAuditTableWrite"
        Effect   = "Allow"
        Action   = ["dynamodb:PutItem"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_agent_audit}"
      },
      {
        Sid      = "RateLimitTableReadWrite"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_rate_limit}"
      },
      {
        Sid    = "BedrockInvokeModel"
        Effect = "Allow"
        Action = ["bedrock:InvokeModel", "bedrock:InvokeModelWithResponseStream"]
        Resource = [
          "arn:aws:bedrock:*::foundation-model/${local.tf_model_fast}",
          "arn:aws:bedrock:*::foundation-model/${local.tf_model_smart}",
        ]
      },
      {
        # HITL: write pending action for write-tool calls, read back after approval
        Sid      = "PendingActionsTable"
        Effect   = "Allow"
        Action   = ["dynamodb:PutItem", "dynamodb:GetItem"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_pending_actions}"
      },
      {
        Sid      = "PromptCacheTableReadWrite"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:PutItem"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_prompt_cache}"
      },
      {
        # CHAT-02: stored Ask Batsi chats (table in the infra/ stack). KMS decrypt comes through kms_pii dynamodb_read_role_arns.
        Sid      = "ChatsTable"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:Query", "dynamodb:PutItem", "dynamodb:UpdateItem"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/ask-batsi-chats"
      },
      {
        Sid      = "KMSStateKey"
        Effect   = "Allow"
        Action   = local.tf_kms_actions
        Resource = aws_kms_key.talent_flow_state.arn
      },
      {
        Sid      = "KMSAgentAuditKey"
        Effect   = "Allow"
        Action   = local.tf_kms_actions
        Resource = aws_kms_key.talent_flow_agent_audit.arn
      },
    ]
  })
}

# ── 10. talentFlowAuthorizer ──────────────────────────────────────────────────
# Triggered by: API Gateway Lambda authorizer
# Needs: Secrets Manager GetSecretValue for talent-flow/agent/api-key,
#        KMS agent-audit CMK (secret encrypted with it)

resource "aws_iam_role" "authorizer" {
  name               = "${local.tf_iam_role_prefix}${local.tf_lambda_authorizer}"
  description        = "Execution role for talentFlowAuthorizer Lambda"
  path               = "/talent-flow/"
  assume_role_policy = local.tf_lambda_assume_role_policy
  tags               = merge(local.tf_tags, { Ticket = "NH-111" })
}

resource "aws_iam_role_policy" "authorizer" {
  name = "${local.tf_iam_role_prefix}${local.tf_lambda_authorizer}-policy"
  role = aws_iam_role.authorizer.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:af-south-1:${var.aws_account_id}:log-group:/aws/lambda/${local.tf_lambda_authorizer}:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "SecretsManagerRead"
        Effect   = "Allow"
        Action   = ["secretsmanager:GetSecretValue"]
        Resource = "arn:aws:secretsmanager:af-south-1:${var.aws_account_id}:secret:${local.tf_secret_agent_api_key}*"
      },
      {
        Sid      = "KMSAgentAuditKey"
        Effect   = "Allow"
        Action   = local.tf_kms_actions
        Resource = aws_kms_key.talent_flow_agent_audit.arn
      },
    ]
  })
}

# ── 11. talentFlowApproveAction ───────────────────────────────────────────────
# Triggered by: POST /ai/approve (Agent API Gateway)
# Needs: DynamoDB pending-actions (GetItem+UpdateItem),
#        EventBridge PutEvents (to resume talentFlowAiChat), KMS state CMK

resource "aws_iam_role" "approve_action" {
  name               = "${local.tf_iam_role_prefix}${local.tf_lambda_approve_action}"
  description        = "Execution role for talentFlowApproveAction Lambda"
  path               = "/talent-flow/"
  assume_role_policy = local.tf_lambda_assume_role_policy
  tags               = merge(local.tf_tags, { Ticket = "NH-111" })
}

resource "aws_iam_role_policy" "approve_action" {
  name = "${local.tf_iam_role_prefix}${local.tf_lambda_approve_action}-policy"
  role = aws_iam_role.approve_action.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:af-south-1:${var.aws_account_id}:log-group:/aws/lambda/${local.tf_lambda_approve_action}:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "PendingActionsReadWrite"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem", "dynamodb:Scan"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_pending_actions}"
      },
      {
        Sid      = "EventBridgePublish"
        Effect   = "Allow"
        Action   = ["events:PutEvents"]
        Resource = aws_cloudwatch_event_bus.talent_flow.arn
      },
      {
        Sid      = "KMSStateKey"
        Effect   = "Allow"
        Action   = local.tf_kms_actions
        Resource = aws_kms_key.talent_flow_state.arn
      },
    ]
  })
}

# ── 12. talentFlowArchiveAuditLog ─────────────────────────────────────────────
# Triggered by: DynamoDB Stream on talent-flow-agent-audit
# Needs: DynamoDB Streams read on agent-audit table,
#        S3 PutObject on audit-archive bucket, KMS agent-audit CMK

resource "aws_iam_role" "archive_audit_log" {
  name               = "${local.tf_iam_role_prefix}${local.tf_lambda_archive_audit}"
  description        = "Execution role for talentFlowArchiveAuditLog Lambda"
  path               = "/talent-flow/"
  assume_role_policy = local.tf_lambda_assume_role_policy
  tags               = merge(local.tf_tags, { Ticket = "NH-111" })
}

resource "aws_iam_role_policy" "archive_audit_log" {
  name = "${local.tf_iam_role_prefix}${local.tf_lambda_archive_audit}-policy"
  role = aws_iam_role.archive_audit_log.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:af-south-1:${var.aws_account_id}:log-group:/aws/lambda/${local.tf_lambda_archive_audit}:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid    = "DynamoDBStreamRead"
        Effect = "Allow"
        Action = [
          "dynamodb:GetRecords",
          "dynamodb:GetShardIterator",
          "dynamodb:DescribeStream",
          "dynamodb:ListStreams",
        ]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_agent_audit}/stream/*"
      },
      {
        Sid      = "S3AuditArchiveWrite"
        Effect   = "Allow"
        Action   = ["s3:PutObject"]
        Resource = "${aws_s3_bucket.talent_flow_audit_archive.arn}/*"
      },
      {
        Sid      = "KMSAgentAuditKey"
        Effect   = "Allow"
        Action   = local.tf_kms_actions
        Resource = aws_kms_key.talent_flow_agent_audit.arn
      },
      {
        Sid      = "DLQSend"
        Effect   = "Allow"
        Action   = ["sqs:SendMessage"]
        Resource = aws_sqs_queue.archive_audit_log_dlq.arn
      },
    ]
  })
}

# ── 14. getCandidates ────────────────────────────────────────────────────────
# Triggered by: API GW GET /v1/candidates
# Needs: DynamoDB state table Query (GSI1), Logs, XRay

resource "aws_iam_role" "get_candidates" {
  name               = "${local.tf_iam_role_prefix}${local.tf_lambda_get_candidates}"
  description        = "Execution role for getCandidates Lambda"
  path               = "/talent-flow/"
  assume_role_policy = local.tf_lambda_assume_role_policy
  tags               = merge(local.tf_tags, { Ticket = "NH-113" })
}

resource "aws_iam_role_policy" "get_candidates" {
  name = "${local.tf_iam_role_prefix}${local.tf_lambda_get_candidates}-policy"
  role = aws_iam_role.get_candidates.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:af-south-1:${var.aws_account_id}:log-group:/aws/lambda/${local.tf_lambda_get_candidates}:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid    = "DynamoDBQuery"
        Effect = "Allow"
        Action = ["dynamodb:Query"]
        Resource = [
          "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_state}",
          "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_state}/index/GSI1",
        ]
      },
      {
        # REC-04: the candidates of one role (GET /v1/candidates?role_id=).
        Sid      = "RoleIndexQuery"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_state}/index/role-id-index"
      },
      {
        # REC-04: read the one role row, to know the role is the caller's company's.
        Sid      = "RoleRead"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_roles}"
      },
      {
        # REC-15: the company's active SLA_THRESHOLDS, for the stage clock of the list and the role counts.
        Sid      = "ConfigActiveRead"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_config}/index/GSI1-active-configs"
      },
      {
        # NH-298: the live offer of an Offer row (live-offer.mjs openOfferOf).
        Sid      = "StateGetItem"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_state}"
      },
      {
        # NH-298: an older settings version a candidate is held to (settingsForRead).
        Sid      = "ConfigGetItem"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_config}"
      },
      {
        Sid      = "KMSStateKey"
        Effect   = "Allow"
        Action   = local.tf_kms_actions
        Resource = aws_kms_key.talent_flow_state.arn
      },
    ]
  })
}

# ── 15. getCandidate ─────────────────────────────────────────────────────────
# Triggered by: API GW GET /v1/candidates/{id}
# Needs: DynamoDB state table GetItem + Query (interviews of the candidate), Logs, XRay

resource "aws_iam_role" "get_candidate" {
  name               = "${local.tf_iam_role_prefix}${local.tf_lambda_get_candidate}"
  description        = "Execution role for getCandidate Lambda"
  path               = "/talent-flow/"
  assume_role_policy = local.tf_lambda_assume_role_policy
  tags               = merge(local.tf_tags, { Ticket = "NH-113" })
}

resource "aws_iam_role_policy" "get_candidate" {
  name = "${local.tf_iam_role_prefix}${local.tf_lambda_get_candidate}-policy"
  role = aws_iam_role.get_candidate.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:af-south-1:${var.aws_account_id}:log-group:/aws/lambda/${local.tf_lambda_get_candidate}:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "DynamoDBRead"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:Query"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_state}"
      },
      {
        # REC-08: one view row per read.
        Sid      = "ViewLog"
        Effect   = "Allow"
        Action   = ["dynamodb:PutItem"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_state}"
      },
      {
        # REC-15 step C: the record reads the role's title and the candidate's settings (never writes them).
        Sid    = "RecordReads"
        Effect = "Allow"
        Action = ["dynamodb:GetItem"]
        Resource = [
          "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_roles}",
          "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_config}",
        ]
      },
      {
        Sid      = "RecordSettingsIndex"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_config}/index/GSI1-active-configs"
      },
      {
        Sid      = "KMSStateKey"
        Effect   = "Allow"
        Action   = local.tf_kms_actions
        Resource = aws_kms_key.talent_flow_state.arn
      },
    ]
  })
}

# ── 13. talentFlowRotateApiKey ────────────────────────────────────────────────
# Triggered by: EventBridge 90-day cron (defined in talent-flow-ai-chat.tf / TF-012)
# Needs: Secrets Manager (GetSecretValue+PutSecretValue) for agent API key,
#        KMS agent-audit CMK

resource "aws_iam_role" "rotate_api_key" {
  name               = "${local.tf_iam_role_prefix}${local.tf_lambda_rotate_api_key}"
  description        = "Execution role for talentFlowRotateApiKey Lambda"
  path               = "/talent-flow/"
  assume_role_policy = local.tf_lambda_assume_role_policy
  tags               = merge(local.tf_tags, { Ticket = "NH-111" })
}

resource "aws_iam_role_policy" "rotate_api_key" {
  name = "${local.tf_iam_role_prefix}${local.tf_lambda_rotate_api_key}-policy"
  role = aws_iam_role.rotate_api_key.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:af-south-1:${var.aws_account_id}:log-group:/aws/lambda/${local.tf_lambda_rotate_api_key}:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "SecretsManagerReadWrite"
        Effect   = "Allow"
        Action   = ["secretsmanager:GetSecretValue", "secretsmanager:PutSecretValue"]
        Resource = "arn:aws:secretsmanager:af-south-1:${var.aws_account_id}:secret:${local.tf_secret_agent_api_key}*"
      },
      {
        Sid      = "KMSAgentAuditKey"
        Effect   = "Allow"
        Action   = local.tf_kms_actions
        Resource = aws_kms_key.talent_flow_agent_audit.arn
      },
    ]
  })
}

# ── 14. captureSentiment ─────────────────────────────────────────────────────
# Triggered by: POST /v1/candidates/{id}/sentiment (HTTP API JWT-secured)
# Needs: DynamoDB state (UpdateItem), EventBridge PutEvents, KMS state CMK

resource "aws_iam_role" "capture_sentiment" {
  name               = "${local.tf_iam_role_prefix}${local.tf_lambda_capture_sentiment}"
  description        = "Execution role for captureSentiment Lambda"
  path               = "/talent-flow/"
  assume_role_policy = local.tf_lambda_assume_role_policy
  tags               = merge(local.tf_tags, { Ticket = "NH-123" })
}

resource "aws_iam_role_policy" "capture_sentiment" {
  name = "${local.tf_iam_role_prefix}${local.tf_lambda_capture_sentiment}-policy"
  role = aws_iam_role.capture_sentiment.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:af-south-1:${var.aws_account_id}:log-group:/aws/lambda/${local.tf_lambda_capture_sentiment}:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "StateTableUpdate"
        Effect   = "Allow"
        Action   = ["dynamodb:UpdateItem"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_state}"
      },
      {
        Sid      = "EventBridgePutEvents"
        Effect   = "Allow"
        Action   = ["events:PutEvents"]
        Resource = "arn:aws:events:af-south-1:${var.aws_account_id}:event-bus/${local.tf_event_bus_name}"
      },
      {
        # REC-12: captureSentiment reads SENTIMENT_SCALE at the version the candidate is locked to (the active-configs index, then the version row).
        Sid      = "ConfigActiveRead"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_config}/index/GSI1-active-configs"
      },
      {
        Sid      = "ConfigVersionRead"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_config}"
      },
      {
        Sid      = "KMSStateKey"
        Effect   = "Allow"
        Action   = local.tf_kms_actions
        Resource = aws_kms_key.talent_flow_state.arn
      },
    ]
  })
}

# ── 15. getUserNotifications ──────────────────────────────────────────────────
# Triggered by: GET /v1/notifications (HTTP API JWT-secured)
# Needs: DynamoDB notifications (Query), KMS state CMK

resource "aws_iam_role" "get_notifications" {
  name               = "${local.tf_iam_role_prefix}${local.tf_lambda_get_notifications}"
  description        = "Execution role for getUserNotifications Lambda"
  path               = "/talent-flow/"
  assume_role_policy = local.tf_lambda_assume_role_policy
  tags               = merge(local.tf_tags, { Ticket = "NH-123" })
}

resource "aws_iam_role_policy" "get_notifications" {
  name = "${local.tf_iam_role_prefix}${local.tf_lambda_get_notifications}-policy"
  role = aws_iam_role.get_notifications.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:af-south-1:${var.aws_account_id}:log-group:/aws/lambda/${local.tf_lambda_get_notifications}:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid    = "NotificationsTableQuery"
        Effect = "Allow"
        Action = ["dynamodb:Query"]
        Resource = [
          "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_notifications}",
          "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_notifications}/index/UnreadIndex",
        ]
      },
      {
        Sid      = "KMSStateKey"
        Effect   = "Allow"
        Action   = local.tf_kms_actions
        Resource = aws_kms_key.talent_flow_state.arn
      },
    ]
  })
}

# ── 16. getPanelMembers ───────────────────────────────────────────────────────
# Triggered by: GET /v1/panel-members (JWT-secured HTTP API)
# Needs: cognito-idp:ListUsersInGroup on Naleko pool (D005 internal directory)

resource "aws_iam_role" "get_panel_members" {
  name               = "${local.tf_iam_role_prefix}${local.tf_lambda_get_panel_members}"
  description        = "Execution role for getPanelMembers Lambda"
  path               = "/talent-flow/"
  assume_role_policy = local.tf_lambda_assume_role_policy
  tags               = merge(local.tf_tags, { Ticket = "NH-114" })
}

resource "aws_iam_role_policy" "get_panel_members" {
  name = "${local.tf_iam_role_prefix}${local.tf_lambda_get_panel_members}-policy"
  role = aws_iam_role.get_panel_members.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:af-south-1:${var.aws_account_id}:log-group:/aws/lambda/${local.tf_lambda_get_panel_members}:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "CognitoDirectoryRead"
        Effect   = "Allow"
        Action   = ["cognito-idp:ListUsersInGroup"]
        Resource = "arn:aws:cognito-idp:af-south-1:${var.aws_account_id}:userpool/${local.tf_naleko_pool_id}"
      },
      # Phase E: query SCORING_LINK# records when candidateId param is provided
      {
        Sid    = "StateTableQueryScoringLinks"
        Effect = "Allow"
        Action = ["dynamodb:Query"]
        Resource = [
          "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_state}",
          "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_state}/index/*",
        ]
      },
      {
        Sid      = "KMSStateKey"
        Effect   = "Allow"
        Action   = local.tf_kms_actions
        Resource = aws_kms_key.talent_flow_state.arn
      },
    ]
  })
}

# ── 15. markNotificationRead ──────────────────────────────────────────────────
# Triggered by: PATCH /v1/notifications/{id}/read (HTTP API JWT-secured)
# Needs: DynamoDB notifications (UpdateItem), KMS state CMK

resource "aws_iam_role" "mark_notif_read" {
  name               = "${local.tf_iam_role_prefix}${local.tf_lambda_mark_notif_read}"
  description        = "Execution role for markNotificationRead Lambda"
  path               = "/talent-flow/"
  assume_role_policy = local.tf_lambda_assume_role_policy
  tags               = merge(local.tf_tags, { Ticket = "NH-123" })
}

resource "aws_iam_role_policy" "mark_notif_read" {
  name = "${local.tf_iam_role_prefix}${local.tf_lambda_mark_notif_read}-policy"
  role = aws_iam_role.mark_notif_read.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:af-south-1:${var.aws_account_id}:log-group:/aws/lambda/${local.tf_lambda_mark_notif_read}:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "NotificationsTableUpdate"
        Effect   = "Allow"
        Action   = ["dynamodb:UpdateItem"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_notifications}"
      },
      {
        Sid      = "KMSStateKey"
        Effect   = "Allow"
        Action   = local.tf_kms_actions
        Resource = aws_kms_key.talent_flow_state.arn
      },
    ]
  })
}

# ── Phase D: createOffer ──────────────────────────────────────────────────────
# Needs: DynamoDB state (GetItem + PutItem), DynamoDB config (GetItem),
#        EventBridge (PutEvents), Step Functions (StartExecution), KMS state CMK

resource "aws_iam_role" "create_offer" {
  name               = "${local.tf_iam_role_prefix}${local.tf_lambda_create_offer}"
  description        = "Execution role for createOffer Lambda"
  path               = "/talent-flow/"
  assume_role_policy = local.tf_lambda_assume_role_policy
  tags               = merge(local.tf_tags, { Ticket = "NH-130" })
}

resource "aws_iam_role_policy" "create_offer" {
  name = "${local.tf_iam_role_prefix}${local.tf_lambda_create_offer}-policy"
  role = aws_iam_role.create_offer.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:af-south-1:${var.aws_account_id}:log-group:/aws/lambda/${local.tf_lambda_create_offer}:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "StateTableReadWrite"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:PutItem"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_state}"
      },
      {
        Sid    = "ConfigTableRead"
        Effect = "Allow"
        Action = ["dynamodb:GetItem", "dynamodb:Query"]
        Resource = [
          "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_config}",
          "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_config}/index/*",
        ]
      },
      {
        Sid      = "EventBridgePutEvents"
        Effect   = "Allow"
        Action   = ["events:PutEvents"]
        Resource = "arn:aws:events:af-south-1:${var.aws_account_id}:event-bus/${local.tf_event_bus_name}"
      },
      {
        Sid      = "StepFunctionsStart"
        Effect   = "Allow"
        Action   = ["states:StartExecution"]
        Resource = aws_sfn_state_machine.offer_approval.arn
      },
      {
        Sid      = "KMSStateKey"
        Effect   = "Allow"
        Action   = local.tf_kms_actions
        Resource = aws_kms_key.talent_flow_state.arn
      },
    ]
  })
}

# ── Phase D: getOffer ─────────────────────────────────────────────────────────
# Needs: DynamoDB state (GetItem), KMS state CMK

resource "aws_iam_role" "get_offer" {
  name               = "${local.tf_iam_role_prefix}${local.tf_lambda_get_offer}"
  description        = "Execution role for getOffer Lambda"
  path               = "/talent-flow/"
  assume_role_policy = local.tf_lambda_assume_role_policy
  tags               = merge(local.tf_tags, { Ticket = "NH-131" })
}

resource "aws_iam_role_policy" "get_offer" {
  name = "${local.tf_iam_role_prefix}${local.tf_lambda_get_offer}-policy"
  role = aws_iam_role.get_offer.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:af-south-1:${var.aws_account_id}:log-group:/aws/lambda/${local.tf_lambda_get_offer}:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "StateTableRead"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_state}"
      },
      {
        Sid      = "KMSStateKey"
        Effect   = "Allow"
        Action   = local.tf_kms_actions
        Resource = aws_kms_key.talent_flow_state.arn
      },
    ]
  })
}

# ── Phase D: updateCandidate ──────────────────────────────────────────────────
# Needs: DynamoDB state (GetItem + UpdateItem), EventBridge (PutEvents), KMS state CMK

resource "aws_iam_role" "update_candidate" {
  name               = "${local.tf_iam_role_prefix}${local.tf_lambda_update_candidate}"
  description        = "Execution role for updateCandidate Lambda"
  path               = "/talent-flow/"
  assume_role_policy = local.tf_lambda_assume_role_policy
  tags               = merge(local.tf_tags, { Ticket = "NH-133" })
}

resource "aws_iam_role_policy" "update_candidate" {
  name = "${local.tf_iam_role_prefix}${local.tf_lambda_update_candidate}-policy"
  role = aws_iam_role.update_candidate.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:af-south-1:${var.aws_account_id}:log-group:/aws/lambda/${local.tf_lambda_update_candidate}:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "StateTableReadWrite"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem", "dynamodb:Query"] # Query: the level lock reads the candidate's interview rows (REC-03)
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_state}"
      },
      {
        Sid      = "EventBridgePutEvents"
        Effect   = "Allow"
        Action   = ["events:PutEvents"]
        Resource = "arn:aws:events:af-south-1:${var.aws_account_id}:event-bus/${local.tf_event_bus_name}"
      },
      {
        Sid      = "KMSStateKey"
        Effect   = "Allow"
        Action   = local.tf_kms_actions
        Resource = aws_kms_key.talent_flow_state.arn
      },
    ]
  })
}

# ── Phase D: advanceOfferState ────────────────────────────────────────────────
# Needs: DynamoDB state (GetItem + UpdateItem), EventBridge (PutEvents), KMS state CMK

resource "aws_iam_role" "advance_offer_state" {
  name               = "${local.tf_iam_role_prefix}${local.tf_lambda_advance_offer_state}"
  description        = "Execution role for advanceOfferState Lambda"
  path               = "/talent-flow/"
  assume_role_policy = local.tf_lambda_assume_role_policy
  tags               = merge(local.tf_tags, { Ticket = "NH-132" })
}

resource "aws_iam_role_policy" "advance_offer_state" {
  name = "${local.tf_iam_role_prefix}${local.tf_lambda_advance_offer_state}-policy"
  role = aws_iam_role.advance_offer_state.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:af-south-1:${var.aws_account_id}:log-group:/aws/lambda/${local.tf_lambda_advance_offer_state}:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "StateTableReadWrite"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_state}"
      },
      {
        Sid      = "EventBridgePutEvents"
        Effect   = "Allow"
        Action   = ["events:PutEvents"]
        Resource = "arn:aws:events:af-south-1:${var.aws_account_id}:event-bus/${local.tf_event_bus_name}"
      },
      {
        Sid      = "KMSStateKey"
        Effect   = "Allow"
        Action   = local.tf_kms_actions
        Resource = aws_kms_key.talent_flow_state.arn
      },
    ]
  })
}

# ── Phase E: generateScoringLink ──────────────────────────────────────────────
# Needs: DynamoDB state (GetItem + Query + PutItem), KMS state CMK

resource "aws_iam_role" "generate_scoring_link" {
  name               = "${local.tf_iam_role_prefix}${local.tf_lambda_generate_scoring_link}"
  description        = "Execution role for generateScoringLink Lambda"
  path               = "/talent-flow/"
  assume_role_policy = local.tf_lambda_assume_role_policy
  tags               = merge(local.tf_tags, { Ticket = "NH-138", Phase = "E" })
}

resource "aws_iam_role_policy" "generate_scoring_link" {
  name = "${local.tf_iam_role_prefix}${local.tf_lambda_generate_scoring_link}-policy"
  role = aws_iam_role.generate_scoring_link.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:af-south-1:${var.aws_account_id}:log-group:/aws/lambda/${local.tf_lambda_generate_scoring_link}:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid    = "StateTableReadWrite"
        Effect = "Allow"
        Action = ["dynamodb:GetItem", "dynamodb:Query", "dynamodb:PutItem"]
        Resource = [
          "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_state}",
          "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_state}/index/*",
        ]
      },
      {
        Sid      = "KMSStateKey"
        Effect   = "Allow"
        Action   = local.tf_kms_actions
        Resource = aws_kms_key.talent_flow_state.arn
      },
    ]
  })
}

# ── Phase E: submitVoteByToken ────────────────────────────────────────────────
# Needs: DynamoDB state (GetItem + Query + PutItem + UpdateItem),
#        config (GetItem), EventBridge (PutEvents), KMS state CMK

resource "aws_iam_role" "submit_vote_by_token" {
  name               = "${local.tf_iam_role_prefix}${local.tf_lambda_submit_vote_by_token}"
  description        = "Execution role for submitVoteByToken Lambda"
  path               = "/talent-flow/"
  assume_role_policy = local.tf_lambda_assume_role_policy
  tags               = merge(local.tf_tags, { Ticket = "NH-138", Phase = "E" })
}

resource "aws_iam_role_policy" "submit_vote_by_token" {
  name = "${local.tf_iam_role_prefix}${local.tf_lambda_submit_vote_by_token}-policy"
  role = aws_iam_role.submit_vote_by_token.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:af-south-1:${var.aws_account_id}:log-group:/aws/lambda/${local.tf_lambda_submit_vote_by_token}:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid    = "StateTableReadWrite"
        Effect = "Allow"
        Action = ["dynamodb:GetItem", "dynamodb:Query", "dynamodb:PutItem", "dynamodb:UpdateItem"]
        Resource = [
          "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_state}",
          "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_state}/index/*",
        ]
      },
      {
        Sid      = "ConfigTableRead"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_config}"
      },
      {
        # REC-02: the handler reads REJECTION_RULES (shared/recruitment-settings.mjs) through the active-configs index.
        Sid      = "ConfigActiveRead"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_config}/index/GSI1-active-configs"
      },
      {
        Sid      = "EventBridgePutEvents"
        Effect   = "Allow"
        Action   = ["events:PutEvents"]
        Resource = "arn:aws:events:af-south-1:${var.aws_account_id}:event-bus/${local.tf_event_bus_name}"
      },
      {
        Sid      = "KMSStateKey"
        Effect   = "Allow"
        Action   = local.tf_kms_actions
        Resource = aws_kms_key.talent_flow_state.arn
      },
    ]
  })
}

# ===========================================================================
# Admin Workspace IAM Roles (Admin-S1)
# One least-privilege role per Lambda. All admin Lambdas share a common
# pattern: Logs + XRay + scoped DynamoDB/Cognito permissions.
# Cognito operations target the Naleko pool (post pool-consolidation auth).
# ===========================================================================

# ── adminGetDashboard ─────────────────────────────────────────────────────────

resource "aws_iam_role" "admin_get_dashboard" {
  name               = "${local.tf_iam_role_prefix}${local.tf_lambda_admin_get_dashboard}"
  description        = "Execution role for adminGetDashboard Lambda"
  path               = "/talent-flow/"
  assume_role_policy = local.tf_lambda_assume_role_policy
  tags               = merge(local.tf_tags, { Ticket = "Admin-S1" })
}

resource "aws_iam_role_policy" "admin_get_dashboard" {
  name = "${local.tf_iam_role_prefix}${local.tf_lambda_admin_get_dashboard}-policy"
  role = aws_iam_role.admin_get_dashboard.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:af-south-1:${var.aws_account_id}:log-group:/aws/lambda/${local.tf_lambda_admin_get_dashboard}:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid    = "StateTableRead"
        Effect = "Allow"
        Action = ["dynamodb:Query", "dynamodb:Scan"]
        Resource = [
          "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_state}",
          "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_state}/index/*",
        ]
      },
      {
        Sid    = "UsersTableRead"
        Effect = "Allow"
        Action = ["dynamodb:Query", "dynamodb:Scan"]
        Resource = [
          "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_users}",
          "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_users}/index/*",
        ]
      },
      {
        Sid      = "KMSStateKey"
        Effect   = "Allow"
        Action   = local.tf_kms_actions
        Resource = aws_kms_key.talent_flow_state.arn
      },
    ]
  })
}

# ── adminGetUsers ─────────────────────────────────────────────────────────────

resource "aws_iam_role" "admin_get_users" {
  name               = "${local.tf_iam_role_prefix}${local.tf_lambda_admin_get_users}"
  description        = "Execution role for adminGetUsers Lambda"
  path               = "/talent-flow/"
  assume_role_policy = local.tf_lambda_assume_role_policy
  tags               = merge(local.tf_tags, { Ticket = "Admin-S1" })
}

resource "aws_iam_role_policy" "admin_get_users" {
  name = "${local.tf_iam_role_prefix}${local.tf_lambda_admin_get_users}-policy"
  role = aws_iam_role.admin_get_users.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:af-south-1:${var.aws_account_id}:log-group:/aws/lambda/${local.tf_lambda_admin_get_users}:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid    = "UsersTableRead"
        Effect = "Allow"
        Action = ["dynamodb:Query", "dynamodb:Scan", "dynamodb:GetItem"]
        Resource = [
          "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_users}",
          "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_users}/index/*",
        ]
      },
      {
        Sid      = "KMSStateKey"
        Effect   = "Allow"
        Action   = local.tf_kms_actions
        Resource = aws_kms_key.talent_flow_state.arn
      },
    ]
  })
}

# ── adminCreateUser ───────────────────────────────────────────────────────────

resource "aws_iam_role" "admin_create_user" {
  name               = "${local.tf_iam_role_prefix}${local.tf_lambda_admin_create_user}"
  description        = "Execution role for adminCreateUser Lambda"
  path               = "/talent-flow/"
  assume_role_policy = local.tf_lambda_assume_role_policy
  tags               = merge(local.tf_tags, { Ticket = "Admin-S1" })
}

resource "aws_iam_role_policy" "admin_create_user" {
  name = "${local.tf_iam_role_prefix}${local.tf_lambda_admin_create_user}-policy"
  role = aws_iam_role.admin_create_user.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:af-south-1:${var.aws_account_id}:log-group:/aws/lambda/${local.tf_lambda_admin_create_user}:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid    = "UsersTableWrite"
        Effect = "Allow"
        Action = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:Query"]
        Resource = [
          "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_users}",
          "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_users}/index/*",
        ]
      },
      {
        Sid    = "CognitoUserAdmin"
        Effect = "Allow"
        Action = [
          "cognito-idp:AdminCreateUser",
          "cognito-idp:AdminAddUserToGroup",
          "cognito-idp:AdminGetUser",
          "cognito-idp:AdminDeleteUser",
        ]
        Resource = "arn:aws:cognito-idp:af-south-1:${var.aws_account_id}:userpool/${local.tf_naleko_pool_id}"
      },
      {
        Sid      = "TenantsMemberWrite"
        Effect   = "Allow"
        Action   = ["dynamodb:PutItem"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_tenants_table}"
      },
      {
        Sid      = "KMSStateKey"
        Effect   = "Allow"
        Action   = local.tf_kms_actions
        Resource = aws_kms_key.talent_flow_state.arn
      },
    ]
  })
}

# ── adminUpdateUser ───────────────────────────────────────────────────────────

resource "aws_iam_role" "admin_update_user" {
  name               = "${local.tf_iam_role_prefix}${local.tf_lambda_admin_update_user}"
  description        = "Execution role for adminUpdateUser Lambda"
  path               = "/talent-flow/"
  assume_role_policy = local.tf_lambda_assume_role_policy
  tags               = merge(local.tf_tags, { Ticket = "Admin-S1" })
}

resource "aws_iam_role_policy" "admin_update_user" {
  name = "${local.tf_iam_role_prefix}${local.tf_lambda_admin_update_user}-policy"
  role = aws_iam_role.admin_update_user.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:af-south-1:${var.aws_account_id}:log-group:/aws/lambda/${local.tf_lambda_admin_update_user}:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "UsersTableWrite"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_users}"
      },
      {
        Sid    = "CognitoGroupSync"
        Effect = "Allow"
        Action = [
          "cognito-idp:AdminAddUserToGroup",
          "cognito-idp:AdminRemoveUserFromGroup",
          "cognito-idp:AdminListGroupsForUser",
          "cognito-idp:ListUsersInGroup",
        ]
        Resource = "arn:aws:cognito-idp:af-south-1:${var.aws_account_id}:userpool/${local.tf_naleko_pool_id}"
      },
      {
        Sid      = "KMSStateKey"
        Effect   = "Allow"
        Action   = local.tf_kms_actions
        Resource = aws_kms_key.talent_flow_state.arn
      },
      {
        # NH-433: count the company's other HR holders (Member rows) before a role move takes hr_staff away.
        Sid      = "CompanyList"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_tenants_table}"
      },
    ]
  })
}

# ── adminDeactivateUser ───────────────────────────────────────────────────────

resource "aws_iam_role" "admin_deactivate_user" {
  name               = "${local.tf_iam_role_prefix}${local.tf_lambda_admin_deactivate}"
  description        = "Execution role for adminDeactivateUser Lambda"
  path               = "/talent-flow/"
  assume_role_policy = local.tf_lambda_assume_role_policy
  tags               = merge(local.tf_tags, { Ticket = "Admin-S1" })
}

resource "aws_iam_role_policy" "admin_deactivate_user" {
  name = "${local.tf_iam_role_prefix}${local.tf_lambda_admin_deactivate}-policy"
  role = aws_iam_role.admin_deactivate_user.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:af-south-1:${var.aws_account_id}:log-group:/aws/lambda/${local.tf_lambda_admin_deactivate}:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "UsersTableWrite"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_users}"
      },
      {
        Sid      = "CognitoDisableUser"
        Effect   = "Allow"
        Action   = ["cognito-idp:AdminDisableUser"]
        Resource = "arn:aws:cognito-idp:af-south-1:${var.aws_account_id}:userpool/${local.tf_naleko_pool_id}"
      },
      {
        Sid      = "KMSStateKey"
        Effect   = "Allow"
        Action   = local.tf_kms_actions
        Resource = aws_kms_key.talent_flow_state.arn
      },
    ]
  })
}
