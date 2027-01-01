# ─── REC-10 (NH-244): proposals that run ─────────────────────────────────────────────────────────────────────────────────────────────
# An Ask Batsi proposal for one of four Recruitment actions is approved on approveAgentAction's existing route, which invokes
# runApprovedAction with a copy of the approver's own claims. Spec: onboarding-cards/specs/REC-10.md.
#
#   - new role and function runApprovedAction (no API route, no EventBridge rule: only approveAgentAction may invoke it)
#   - approveAgentAction gets one more policy, the invoke of that function only; its existing policies stay as they are
#   - nalekoAiChat gets one more policy, reads only, for the two Recruitment read tools and the candidate/role read a proposal makes
#   - the run role is on the PII key's read list in kms.tf (it reads the proposal row and the company row)
# Only additions: no delete, no table item, no change to any table.

resource "aws_iam_role" "run_approved_action" {
  name        = "naleko-runApprovedAction-role"
  description = "Execution role for runApprovedAction Lambda (REC-10)"
  path        = "/naleko/"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Action    = "sts:AssumeRole"
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

# What the four cores, requireModule and the role checks read and write, and nothing more. No write on the proposal table: the
# approve Lambda owns that row.
resource "aws_iam_role_policy" "run_approved_action" {
  name = "naleko-runApprovedAction-policy"
  role = aws_iam_role.run_approved_action.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/runApprovedAction:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "ReadTheProposal"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = aws_dynamodb_table.pending_actions.arn
      },
      {
        Sid      = "ReadTheCompanyRow"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = aws_dynamodb_table.tenants.arn
      },
      {
        Sid      = "CandidatesOffersAndTheirHistory"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:Query", "dynamodb:PutItem", "dynamodb:UpdateItem"]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/talent-flow-state"
      },
      {
        Sid      = "ActiveSettings"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:Query"]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/talent-flow-config"
      },
      {
        Sid      = "ActiveSettingsIndex"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/talent-flow-config/index/GSI1-active-configs"
      },
      {
        Sid      = "ReadTheRole"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/talent-flow-roles"
      },
      {
        Sid      = "RequestKeys"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:PutItem"]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/talent-flow-idempotency-keys"
      },
      {
        Sid      = "PublishWhatTheCoresPublish"
        Effect   = "Allow"
        Action   = ["events:PutEvents"]
        Resource = data.aws_cloudwatch_event_bus.talent_flow_bus.arn
      },
      {
        Sid      = "StateTableKey"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:DescribeKey", "kms:GenerateDataKey"]
        Resource = data.aws_kms_key.talent_flow.arn
      },
    ]
  })
}

resource "aws_lambda_function" "run_approved_action" {
  function_name = "runApprovedAction"
  role          = aws_iam_role.run_approved_action.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 256
  # Below approveAgentAction's 30 seconds, so the approve never times out while this one is still running.
  timeout       = 20
  architectures = ["x86_64"]

  environment {
    variables = {
      LEGACY_TENANT_ID       = var.legacy_tenant_id
      PENDING_ACTIONS_TABLE  = aws_dynamodb_table.pending_actions.name
      STATE_TABLE_NAME       = "talent-flow-state"
      CONFIG_TABLE_NAME      = "talent-flow-config"
      ROLES_TABLE_NAME       = "talent-flow-roles"
      IDEMPOTENCY_TABLE_NAME = "talent-flow-idempotency-keys"
      TENANTS_TABLE          = aws_dynamodb_table.tenants.name
      EVENTBRIDGE_BUS_NAME   = data.aws_cloudwatch_event_bus.talent_flow_bus.name
    }
  }

  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/runApprovedAction"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = { Component = "HITLGate", Ticket = "REC-10" }

  depends_on = [aws_cloudwatch_log_group.lambda]
}

# approveAgentAction may invoke the run function and nothing else new. Its existing policies are not touched.
resource "aws_iam_role_policy" "approve_agent_action_rec10" {
  name = "naleko-approveAgentAction-rec10-policy"
  role = aws_iam_role.approve_agent_action.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "RunTheApprovedAction"
        Effect   = "Allow"
        Action   = ["lambda:InvokeFunction"]
        Resource = aws_lambda_function.run_approved_action.arn
      },
    ]
  })
}

# Ask Batsi reads the Recruitment tables for list_candidates and list_roles, and for the candidate or role a proposal names. Reads only.
resource "aws_iam_role_policy" "naleko_ai_chat_rec10" {
  name = "naleko-nalekoAiChat-rec10-policy"
  role = aws_iam_role.naleko_ai_chat.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "RecruitmentReads"
        Effect = "Allow"
        Action = ["dynamodb:GetItem", "dynamodb:Query"]
        Resource = [
          "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/talent-flow-state",
          "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/talent-flow-config",
          "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/talent-flow-roles",
        ]
      },
      {
        Sid    = "RecruitmentIndexReads"
        Effect = "Allow"
        Action = ["dynamodb:Query"]
        Resource = [
          "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/talent-flow-state/index/GSI1",
          "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/talent-flow-state/index/role-id-index",
          "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/talent-flow-config/index/GSI1-active-configs",
        ]
      },
      {
        Sid      = "StateTableKey"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:DescribeKey"]
        Resource = data.aws_kms_key.talent_flow.arn
      },
    ]
  })
}
