# REC-08 (NH-242)
# recruitmentPrivacy: the CandidateCreated notice, the daily removal job and four routes.

resource "aws_dynamodb_table" "recruitment_removals" {
  name                        = "recruitment-removals"
  deletion_protection_enabled = true

  lifecycle {
    prevent_destroy = true
  }
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "PK"
  range_key    = "SK"

  attribute {
    name = "PK"
    type = "S"
  }

  attribute {
    name = "SK"
    type = "S"
  }

  server_side_encryption {
    enabled     = true
    kms_key_arn = aws_kms_key.talent_flow_state.arn
  }

  point_in_time_recovery {
    enabled = true
  }

  tags = merge(local.tf_tags, { Ticket = "NH-242" })
}

resource "aws_cloudwatch_log_group" "recruitment_privacy" {
  name              = "/aws/lambda/recruitmentPrivacy"
  retention_in_days = 30
  tags              = merge(local.tf_tags, { Ticket = "NH-242" })
}

resource "aws_iam_role" "recruitment_privacy" {
  name               = "${local.tf_iam_role_prefix}recruitmentPrivacy"
  path               = "/talent-flow/"
  assume_role_policy = local.tf_lambda_assume_role_policy
  tags               = merge(local.tf_tags, { Ticket = "NH-242" })
}

resource "aws_iam_role_policy" "recruitment_privacy" {
  name = "${local.tf_iam_role_prefix}recruitmentPrivacy-policy"
  role = aws_iam_role.recruitment_privacy.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:af-south-1:${var.aws_account_id}:log-group:/aws/lambda/recruitmentPrivacy:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid    = "State"
        Effect = "Allow"
        Action = ["dynamodb:GetItem", "dynamodb:Query", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem"]
        Resource = [
          "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_state}",
        ]
      },
      {
        Sid    = "StateIndexes"
        Effect = "Allow"
        Action = ["dynamodb:Query"]
        Resource = [
          "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_state}/index/remove-on-index",
          "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_state}/index/GSI2",
        ]
      },
      {
        Sid      = "Events"
        Effect   = "Allow"
        Action   = ["dynamodb:Query", "dynamodb:DeleteItem"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/talent-flow-events"
      },
      {
        Sid      = "Removals"
        Effect   = "Allow"
        Action   = ["dynamodb:PutItem", "dynamodb:Query"]
        Resource = aws_dynamodb_table.recruitment_removals.arn
      },
      {
        Sid      = "RepeatRequests"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:PutItem"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_idempotency}"
      },
      {
        Sid    = "Reads"
        Effect = "Allow"
        Action = ["dynamodb:GetItem"]
        Resource = [
          "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_roles}",
          "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_config}",
        ]
      },
      {
        Sid      = "SettingsIndex"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_table_config}/index/GSI1-active-configs"
      },
      {
        Sid      = "Companies"
        Effect   = "Allow"
        Action   = ["dynamodb:Scan", "dynamodb:GetItem", "dynamodb:Query"]
        Resource = "arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_tenants_table}"
      },
      {
        Sid      = "ReplyTo"
        Effect   = "Allow"
        Action   = ["cognito-idp:AdminGetUser"]
        Resource = "arn:aws:cognito-idp:af-south-1:${var.aws_account_id}:userpool/${local.tf_naleko_pool_id}"
      },
      {
        Sid       = "LetterVersions"
        Effect    = "Allow"
        Action    = ["s3:ListBucketVersions"]
        Resource  = "arn:aws:s3:::${local.tf_offer_upload_bucket}"
        Condition = { StringLike = { "s3:prefix" = ["recruitment/*"] } }
      },
      {
        Sid      = "LetterDeletes"
        Effect   = "Allow"
        Action   = ["s3:DeleteObject", "s3:DeleteObjectVersion"]
        Resource = "arn:aws:s3:::${local.tf_offer_upload_bucket}/recruitment/*"
      },
      {
        Sid      = "Queue"
        Effect   = "Allow"
        Action   = ["sqs:SendMessage"]
        Resource = aws_sqs_queue.talent_flow_notification.arn
      },
      {
        Sid      = "QueueKey"
        Effect   = "Allow"
        Action   = ["kms:GenerateDataKey", "kms:Decrypt"]
        Resource = aws_kms_key.talent_flow_agent_audit.arn
      },
      {
        Sid      = "TalentFlowKey"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:GenerateDataKey", "kms:DescribeKey"]
        Resource = aws_kms_key.talent_flow_state.arn
      },
    ]
  })
}

resource "aws_lambda_function" "recruitment_privacy" {
  function_name = "recruitmentPrivacy"
  role          = aws_iam_role.recruitment_privacy.arn
  runtime       = "nodejs22.x"
  architectures = ["arm64"]
  handler       = "index.handler"
  memory_size   = 256
  timeout       = 300

  filename         = local.tf_placeholder_zip
  source_code_hash = filebase64sha256(local.tf_placeholder_zip)

  environment {
    variables = {
      TENANTS_TABLE            = local.tf_tenants_table
      STATE_TABLE_NAME         = local.tf_table_state
      CONFIG_TABLE_NAME        = local.tf_table_config
      ROLES_TABLE_NAME         = local.tf_table_roles
      IDEMPOTENCY_TABLE_NAME   = local.tf_table_idempotency
      TALENT_FLOW_EVENTS_TABLE = "talent-flow-events"
      REMOVALS_TABLE_NAME      = aws_dynamodb_table.recruitment_removals.name
      UPLOAD_BUCKET            = local.tf_offer_upload_bucket
      NOTIFICATION_QUEUE_URL   = aws_sqs_queue.talent_flow_notification.url
      COGNITO_POOL_ID          = local.tf_naleko_pool_id
      CANDIDATE_NOTICE_ENABLED = var.candidate_notice_enabled
      ENVIRONMENT              = var.environment
    }
  }

  logging_config {
    log_format            = "JSON"
    application_log_level = "INFO"
    system_log_level      = "INFO"
    log_group             = aws_cloudwatch_log_group.recruitment_privacy.name
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = merge(local.tf_tags, { Ticket = "NH-242" })
}

resource "aws_cloudwatch_event_rule" "remove_expired_candidates" {
  name                = "remove-expired-candidates"
  description         = "REC-08: every day at 01:00 UTC, remove Not hired candidates whose date has come"
  schedule_expression = "cron(0 1 * * ? *)"
  state               = var.remove_expired_candidates_enabled ? "ENABLED" : "DISABLED"
}

resource "aws_cloudwatch_event_target" "remove_expired_candidates" {
  rule      = aws_cloudwatch_event_rule.remove_expired_candidates.name
  target_id = "recruitmentPrivacy"
  arn       = aws_lambda_function.recruitment_privacy.arn
}

resource "aws_lambda_permission" "remove_expired_candidates" {
  statement_id  = "AllowEventBridgeSchedule"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.recruitment_privacy.function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.remove_expired_candidates.arn
}

resource "aws_cloudwatch_event_rule" "recruitment_privacy_candidate_created" {
  name           = "recruitment-privacy-candidate-created"
  description    = "REC-08: CandidateCreated to recruitmentPrivacy (the notice)"
  event_bus_name = aws_cloudwatch_event_bus.talent_flow.name
  state          = "ENABLED"
  event_pattern = jsonencode({
    source      = ["talent-flow.candidates"]
    detail-type = ["CandidateCreated"]
  })
}

resource "aws_cloudwatch_event_target" "recruitment_privacy_candidate_created" {
  rule           = aws_cloudwatch_event_rule.recruitment_privacy_candidate_created.name
  event_bus_name = aws_cloudwatch_event_bus.talent_flow.name
  target_id      = "recruitmentPrivacy"
  arn            = aws_lambda_function.recruitment_privacy.arn
}

resource "aws_lambda_permission" "recruitment_privacy_candidate_created" {
  statement_id  = "AllowEventBridgeCandidateCreated"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.recruitment_privacy.function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.recruitment_privacy_candidate_created.arn
}

resource "aws_apigatewayv2_integration" "recruitment_privacy" {
  api_id                 = aws_apigatewayv2_api.talent_flow_api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.recruitment_privacy.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "recruitment_privacy_resend" {
  api_id             = aws_apigatewayv2_api.talent_flow_api.id
  route_key          = "POST /v1/candidates/{id}/notice/resend"
  target             = "integrations/${aws_apigatewayv2_integration.recruitment_privacy.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.talent_flow_api_cognito.id
}

resource "aws_apigatewayv2_route" "recruitment_privacy_remove_now" {
  api_id             = aws_apigatewayv2_api.talent_flow_api.id
  route_key          = "POST /v1/candidates/{id}/remove-now"
  target             = "integrations/${aws_apigatewayv2_integration.recruitment_privacy.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.talent_flow_api_cognito.id
}

resource "aws_apigatewayv2_route" "recruitment_privacy_removals" {
  api_id             = aws_apigatewayv2_api.talent_flow_api.id
  route_key          = "GET /v1/recruitment/removals"
  target             = "integrations/${aws_apigatewayv2_integration.recruitment_privacy.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.talent_flow_api_cognito.id
}

resource "aws_apigatewayv2_route" "recruitment_privacy_views" {
  api_id             = aws_apigatewayv2_api.talent_flow_api.id
  route_key          = "GET /v1/candidates/{id}/views"
  target             = "integrations/${aws_apigatewayv2_integration.recruitment_privacy.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.talent_flow_api_cognito.id
}

resource "aws_lambda_permission" "recruitment_privacy_api" {
  statement_id  = "AllowTalentFlowAPIInvokeRecruitmentPrivacy"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.recruitment_privacy.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.talent_flow_api.execution_arn}/*/*"
}

# Removal failures and view-log failures, each counted and alarmed.
resource "aws_cloudwatch_log_metric_filter" "recruitment_privacy_removal_failed" {
  name           = "RecruitmentRemovalFailed"
  log_group_name = aws_cloudwatch_log_group.recruitment_privacy.name
  pattern        = "{ $.message = \"Removal failed\" }"
  metric_transformation {
    name          = "RemovalFailed"
    namespace     = "Naleko/Recruitment"
    value         = "1"
    default_value = 0
  }
}

resource "aws_cloudwatch_metric_alarm" "recruitment_privacy_removal_failed" {
  alarm_name          = "recruitment-removal-failed"
  namespace           = "Naleko/Recruitment"
  metric_name         = "RemovalFailed"
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
}

resource "aws_cloudwatch_log_metric_filter" "rec08_view_log_get_candidate" {
  name           = "ViewLogNotWrittenGetCandidate"
  log_group_name = "/aws/lambda/getCandidate"
  pattern        = "\"View log not written\""
  metric_transformation {
    name          = "ViewLogNotWritten"
    namespace     = "Naleko/Recruitment"
    value         = "1"
    default_value = 0
  }
}

resource "aws_cloudwatch_log_metric_filter" "rec08_view_log_submit_vote" {
  name           = "ViewLogNotWrittenSubmitVote"
  log_group_name = "/aws/lambda/submitVote"
  pattern        = "\"View log not written\""
  metric_transformation {
    name          = "ViewLogNotWritten"
    namespace     = "Naleko/Recruitment"
    value         = "1"
    default_value = 0
  }
}

resource "aws_cloudwatch_log_metric_filter" "rec08_view_log_manage_offers" {
  name           = "ViewLogNotWrittenManageOffers"
  log_group_name = "/aws/lambda/manageOffers"
  pattern        = "\"View log not written\""
  metric_transformation {
    name          = "ViewLogNotWritten"
    namespace     = "Naleko/Recruitment"
    value         = "1"
    default_value = 0
  }
}

resource "aws_cloudwatch_metric_alarm" "rec08_view_log_not_written" {
  alarm_name          = "recruitment-view-log-not-written"
  namespace           = "Naleko/Recruitment"
  metric_name         = "ViewLogNotWritten"
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
}
