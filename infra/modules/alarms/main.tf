# ---------------------------------------------------------------------------
# CloudWatch Alarms + SNS — NH-35
# SNS topic: naleko-ops-alerts
# 7 metric alarms + 1 composite critical alarm
# ---------------------------------------------------------------------------

# ── SNS Topic ────────────────────────────────────────────────────────────────

resource "aws_sns_topic" "naleko_ops" {
  name = "naleko-ops-alerts"

  tags = {
    Environment = var.environment
    Project     = "naleko"
  }
}

resource "aws_sns_topic_subscription" "ops_email" {
  topic_arn = aws_sns_topic.naleko_ops.arn
  protocol  = "email"
  endpoint  = var.ops_email
}

# ── Alarm 1: Lambda Error Rate (sum all functions) ────────────────────────────

resource "aws_cloudwatch_metric_alarm" "lambda_error_rate_high" {
  alarm_name          = "naleko-lambda-error-rate-high"
  alarm_description   = "Total Lambda errors across all Naleko functions exceeded 5 in a 5-minute window. Investigate CloudWatch Logs and X-Ray traces."
  comparison_operator = "GreaterThanThreshold"
  evaluation_periods  = 1
  threshold           = 5
  treat_missing_data  = "notBreaching"

  alarm_actions = [aws_sns_topic.naleko_ops.arn]
  ok_actions    = [aws_sns_topic.naleko_ops.arn]

  # Metric math: sum all individual Lambda error counts into one M_TOTAL
  metric_query {
    id          = "e1"
    expression  = join("+", [for i, name in var.lambda_names : "m${i + 1}"])
    label       = "Total Lambda Errors"
    return_data = true
  }

  dynamic "metric_query" {
    for_each = var.lambda_names
    content {
      id = "m${metric_query.key + 1}"
      metric {
        namespace   = "AWS/Lambda"
        metric_name = "Errors"
        period      = 300
        stat        = "Sum"
        dimensions = {
          FunctionName = metric_query.value
          Resource     = metric_query.value
        }
      }
    }
  }

  tags = {
    Environment = var.environment
    Severity    = "high"
  }
}

# ── Alarm 2: API Gateway 5xx (sum both APIs) ─────────────────────────────────

resource "aws_cloudwatch_metric_alarm" "api_5xx_high" {
  alarm_name          = "naleko-api-5xx-high"
  alarm_description   = "API Gateway 5xx errors exceeded 10 in 1 minute. Check Lambda logs for unhandled exceptions."
  comparison_operator = "GreaterThanThreshold"
  evaluation_periods  = 1
  threshold           = 10
  treat_missing_data  = "notBreaching"

  alarm_actions = [aws_sns_topic.naleko_ops.arn]
  ok_actions    = [aws_sns_topic.naleko_ops.arn]

  metric_query {
    id          = "e1"
    expression  = "m1 + m2"
    label       = "Total 5xx Errors"
    return_data = true
  }

  metric_query {
    id = "m1"
    metric {
      namespace   = "AWS/ApiGateway"
      metric_name = "5XXError"
      period      = 60
      stat        = "Sum"
      dimensions  = { ApiId = var.employees_api_id }
    }
  }

  metric_query {
    id = "m2"
    metric {
      namespace   = "AWS/ApiGateway"
      metric_name = "5XXError"
      period      = 60
      stat        = "Sum"
      dimensions  = { ApiId = var.document_api_id }
    }
  }

  tags = {
    Environment = var.environment
    Severity    = "high"
  }
}

# ── Alarm 3: API Gateway 4xx spike (sum both APIs) ────────────────────────────

resource "aws_cloudwatch_metric_alarm" "api_4xx_spike" {
  alarm_name          = "naleko-api-4xx-spike"
  alarm_description   = "API Gateway 4xx errors exceeded 50 in 1 minute. Possible auth/credential attack or client bug."
  comparison_operator = "GreaterThanThreshold"
  evaluation_periods  = 1
  threshold           = 50
  treat_missing_data  = "notBreaching"

  alarm_actions = [aws_sns_topic.naleko_ops.arn]
  ok_actions    = [aws_sns_topic.naleko_ops.arn]

  metric_query {
    id          = "e1"
    expression  = "m1 + m2"
    label       = "Total 4xx Errors"
    return_data = true
  }

  metric_query {
    id = "m1"
    metric {
      namespace   = "AWS/ApiGateway"
      metric_name = "4XXError"
      period      = 60
      stat        = "Sum"
      dimensions  = { ApiId = var.employees_api_id }
    }
  }

  metric_query {
    id = "m2"
    metric {
      namespace   = "AWS/ApiGateway"
      metric_name = "4XXError"
      period      = 60
      stat        = "Sum"
      dimensions  = { ApiId = var.document_api_id }
    }
  }

  tags = {
    Environment = var.environment
    Severity    = "medium"
  }
}

# ── Alarm 4: DynamoDB throttles (any table) ───────────────────────────────────

resource "aws_cloudwatch_metric_alarm" "dynamodb_throttles" {
  alarm_name          = "naleko-dynamodb-throttles"
  alarm_description   = "DynamoDB ThrottledRequests detected on one or more Naleko tables. PAY_PER_REQUEST should not throttle — investigate table-level burst limits."
  comparison_operator = "GreaterThanThreshold"
  evaluation_periods  = 1
  threshold           = 0
  treat_missing_data  = "notBreaching"

  alarm_actions = [aws_sns_topic.naleko_ops.arn]
  ok_actions    = [aws_sns_topic.naleko_ops.arn]

  metric_query {
    id          = "e1"
    expression  = join("+", [for i, tbl in var.dynamodb_tables : "m${i + 1}"])
    label       = "Total DynamoDB Throttles"
    return_data = true
  }

  dynamic "metric_query" {
    for_each = var.dynamodb_tables
    content {
      id = "m${metric_query.key + 1}"
      metric {
        namespace   = "AWS/DynamoDB"
        metric_name = "ThrottledRequests"
        period      = 60
        stat        = "Sum"
        dimensions  = { TableName = metric_query.value }
      }
    }
  }

  tags = {
    Environment = var.environment
    Severity    = "high"
  }
}

# ── Alarm 5: Lambda Duration p99 (max across all functions) ──────────────────

resource "aws_cloudwatch_metric_alarm" "lambda_duration_p99" {
  alarm_name          = "naleko-lambda-duration-p99"
  alarm_description   = "p99 Lambda duration exceeded 10,000 ms. Bottleneck detected — check X-Ray traces for the slow function."
  comparison_operator = "GreaterThanThreshold"
  evaluation_periods  = 1
  threshold           = 10000
  treat_missing_data  = "notBreaching"

  alarm_actions = [aws_sns_topic.naleko_ops.arn]
  ok_actions    = [aws_sns_topic.naleko_ops.arn]

  # MAX of p99 across all functions
  metric_query {
    id          = "e1"
    expression  = "MAX([${join(",", [for i, name in var.lambda_names : "m${i + 1}"])}])"
    label       = "Max p99 Duration (ms)"
    return_data = true
  }

  dynamic "metric_query" {
    for_each = var.lambda_names
    content {
      id = "m${metric_query.key + 1}"
      metric {
        namespace   = "AWS/Lambda"
        metric_name = "Duration"
        period      = 300
        stat        = "p99"
        dimensions = {
          FunctionName = metric_query.value
          Resource     = metric_query.value
        }
      }
    }
  }

  tags = {
    Environment = var.environment
    Severity    = "medium"
  }
}

# ── Alarm 6: Audit events stopped (custom metric — starts once NH-27 publishes) ──

resource "aws_cloudwatch_metric_alarm" "audit_events_stopped" {
  alarm_name          = "naleko-audit-events-stopped"
  alarm_description   = "No audit events recorded in the last 60 minutes during business hours. Possible audit pipeline failure."
  comparison_operator = "LessThanThreshold"
  evaluation_periods  = 1
  threshold           = 1
  # IMPORTANT: treat missing data as breaching during business hours so silence is visible
  treat_missing_data = "breaching"

  alarm_actions = [aws_sns_topic.naleko_ops.arn]
  ok_actions    = [aws_sns_topic.naleko_ops.arn]

  namespace   = "Naleko/Onboarding"
  metric_name = "AuditEventsPerHour"
  statistic   = "Sum"
  period      = 3600
  dimensions = {
    Environment = var.environment
  }

  tags = {
    Environment = var.environment
    Severity    = "medium"
  }
}

# ── Alarm 7: KMS Decrypt spike (future-ready — stays INSUFFICIENT_DATA until KMS key is added) ──

resource "aws_cloudwatch_metric_alarm" "kms_decrypt_spike" {
  alarm_name          = "naleko-kms-decrypt-spike"
  alarm_description   = "KMS Decrypt calls exceeded 100 in 5 minutes. Possible anomalous data access — review CloudTrail."
  comparison_operator = "GreaterThanThreshold"
  evaluation_periods  = 1
  threshold           = 100
  treat_missing_data  = "notBreaching"

  alarm_actions = [aws_sns_topic.naleko_ops.arn]
  ok_actions    = [aws_sns_topic.naleko_ops.arn]

  namespace   = "AWS/KMS"
  metric_name = "DecryptCount"
  statistic   = "Sum"
  period      = 300

  tags = {
    Environment = var.environment
    Severity    = "high"
  }
}

# ── Composite Critical Alarm ──────────────────────────────────────────────────
# Fires if Lambda errors OR API 5xx are in ALARM — PagerDuty-style critical page

resource "aws_cloudwatch_composite_alarm" "naleko_critical" {
  alarm_name        = "naleko-production-critical"
  alarm_description = "CRITICAL: One or more core Naleko production alarms are firing. Immediate action required."

  alarm_rule = "ALARM(\"${aws_cloudwatch_metric_alarm.lambda_error_rate_high.alarm_name}\") OR ALARM(\"${aws_cloudwatch_metric_alarm.api_5xx_high.alarm_name}\")"

  alarm_actions = [aws_sns_topic.naleko_ops.arn]
  ok_actions    = [aws_sns_topic.naleko_ops.arn]

  tags = {
    Environment = var.environment
    Severity    = "critical"
  }
}

# ONB-04: createEmployee could not make an invite (Cognito or the invite table failed).
resource "aws_cloudwatch_log_metric_filter" "invite_failed" {
  name           = "InviteFailed"
  log_group_name = "/aws/lambda/createEmployee"
  pattern        = "{ $.message = \"Invite failed\" }"

  metric_transformation {
    name          = "InviteFailed"
    namespace     = "Naleko/Onboarding"
    value         = "1"
    default_value = 0
  }
}

# ONB-18: resendInvite could not send a new link; counted by the same alarm.
resource "aws_cloudwatch_log_metric_filter" "invite_failed_resend" {
  name           = "InviteFailedResend"
  log_group_name = "/aws/lambda/resendInvite"
  pattern        = "{ $.message = \"Invite failed\" }"

  metric_transformation {
    name          = "InviteFailed"
    namespace     = "Naleko/Onboarding"
    value         = "1"
    default_value = 0
  }
}

resource "aws_cloudwatch_metric_alarm" "invite_failed" {
  alarm_name          = "naleko-createEmployee-InviteFailed"
  namespace           = "Naleko/Onboarding"
  metric_name         = "InviteFailed"
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.naleko_ops.arn]
}

# NH-366: the copy of a new or approved person into the record failed (createEmployee or reviewDocumentVerification); the next run of
# the copy script repairs it. One metric, two log groups, one alarm.
resource "aws_cloudwatch_log_metric_filter" "people_mirror_failed_create" {
  name           = "PeopleMirrorFailedCreate"
  log_group_name = "/aws/lambda/createEmployee"
  pattern        = "{ $.message = \"PEOPLE_MIRROR_FAILED\" }"

  metric_transformation {
    name          = "PeopleMirrorFailed"
    namespace     = "Naleko/Onboarding"
    value         = "1"
    default_value = 0
  }
}

resource "aws_cloudwatch_log_metric_filter" "people_mirror_failed_review" {
  name           = "PeopleMirrorFailedReview"
  log_group_name = "/aws/lambda/reviewDocumentVerification"
  pattern        = "{ $.message = \"PEOPLE_MIRROR_FAILED\" }"

  metric_transformation {
    name          = "PeopleMirrorFailed"
    namespace     = "Naleko/Onboarding"
    value         = "1"
    default_value = 0
  }
}

resource "aws_cloudwatch_metric_alarm" "people_mirror_failed" {
  alarm_name          = "naleko-people-mirror-failed"
  namespace           = "Naleko/Onboarding"
  metric_name         = "PeopleMirrorFailed"
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.naleko_ops.arn]
}

# ONB-24: the reset code email and the sign-out after a reset.
resource "aws_cloudwatch_log_metric_filter" "reset_email_failed" {
  name           = "ResetEmailFailed"
  log_group_name = "/aws/lambda/cognitoEmailSender"
  pattern        = "{ $.message = \"Reset email failed\" }"
  metric_transformation {
    name          = "ResetEmailFailed"
    namespace     = "Naleko/Onboarding"
    value         = "1"
    default_value = 0
  }
}

resource "aws_cloudwatch_metric_alarm" "reset_email_failed" {
  alarm_name          = "naleko-cognitoEmailSender-ResetEmailFailed"
  namespace           = "Naleko/Onboarding"
  metric_name         = "ResetEmailFailed"
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.naleko_ops.arn]
}

resource "aws_cloudwatch_log_metric_filter" "reset_sign_out_failed" {
  name           = "ResetSignOutFailed"
  log_group_name = "/aws/lambda/cognitoPostConfirmation"
  pattern        = "{ $.message = \"Reset sign-out failed\" }"
  metric_transformation {
    name          = "ResetSignOutFailed"
    namespace     = "Naleko/Onboarding"
    value         = "1"
    default_value = 0
  }
}

resource "aws_cloudwatch_metric_alarm" "reset_sign_out_failed" {
  alarm_name          = "naleko-cognitoPostConfirmation-ResetSignOutFailed"
  namespace           = "Naleko/Onboarding"
  metric_name         = "ResetSignOutFailed"
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.naleko_ops.arn]
}

resource "aws_cloudwatch_metric_alarm" "reset_emails_high" {
  alarm_name          = "naleko-cognitoEmailSender-ResetEmailsHigh"
  namespace           = "AWS/Lambda"
  metric_name         = "Invocations"
  dimensions          = { FunctionName = "cognitoEmailSender" }
  statistic           = "Sum"
  period              = 3600
  evaluation_periods  = 1
  threshold           = 100
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.naleko_ops.arn]
}

# NH-294: a hiring manager IT-bundle email that got no answer from Postmark (SEND_UNKNOWN). Prod only, like the module.
# The group is made here, not in cloudwatch.tf: on dev it already exists and cloudwatch.tf has no import for it.
resource "aws_cloudwatch_log_group" "hm_it_send_unknown" {
  name              = "/aws/lambda/notifyHiringManagerOnHire"
  retention_in_days = 30
}

resource "aws_cloudwatch_log_metric_filter" "hm_it_send_unknown" {
  name           = "HmItSendUnknown"
  log_group_name = aws_cloudwatch_log_group.hm_it_send_unknown.name
  pattern        = "\"SEND_UNKNOWN\""

  metric_transformation {
    name          = "HmItSendUnknown"
    namespace     = "Naleko/Recruitment"
    value         = "1"
    default_value = 0
  }
}

resource "aws_cloudwatch_metric_alarm" "hm_it_send_unknown" {
  alarm_name          = "naleko-notifyHiringManagerOnHire-SendUnknown"
  namespace           = "Naleko/Recruitment"
  metric_name         = "HmItSendUnknown"
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.naleko_ops.arn]
}

# NH-404: making a company failed (createCompany), or the function itself crashed.
resource "aws_cloudwatch_log_metric_filter" "create_company_failed" {
  name           = "CreateCompanyFailed"
  log_group_name = "/aws/lambda/createCompany"
  pattern        = "\"Create company failed\""

  metric_transformation {
    name          = "CreateCompanyFailed"
    namespace     = "Naleko/Onboarding"
    value         = "1"
    default_value = 0
  }
}

resource "aws_cloudwatch_metric_alarm" "create_company_failed" {
  alarm_name          = "naleko-createCompany-CreateCompanyFailed"
  namespace           = "Naleko/Onboarding"
  metric_name         = "CreateCompanyFailed"
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.naleko_ops.arn]
}

resource "aws_cloudwatch_metric_alarm" "create_company_errors" {
  alarm_name          = "naleko-createCompany-Errors"
  namespace           = "AWS/Lambda"
  metric_name         = "Errors"
  dimensions          = { FunctionName = "createCompany" }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.naleko_ops.arn]
}

# NH-396: self sign-up. A daily cap was reached (companies or sign-up emails), a notice to Naleko failed, or selfSignUpCompany crashed.
resource "aws_cloudwatch_log_metric_filter" "self_sign_up_cap_reached" {
  name           = "SelfSignUpCapReached"
  log_group_name = "/aws/lambda/signUpStart"
  pattern        = "\"Sign-up cap reached\""

  metric_transformation {
    name          = "SelfSignUpCapReached"
    namespace     = "Naleko/Onboarding"
    value         = "1"
    default_value = 0
  }
}

resource "aws_cloudwatch_log_metric_filter" "self_sign_up_company_cap_reached" {
  name           = "SelfSignUpCompanyCapReached"
  log_group_name = "/aws/lambda/selfSignUpCompany"
  pattern        = "\"Sign-up cap reached\""

  metric_transformation {
    name          = "SelfSignUpCapReached"
    namespace     = "Naleko/Onboarding"
    value         = "1"
    default_value = 0
  }
}

resource "aws_cloudwatch_metric_alarm" "self_sign_up_cap_reached" {
  alarm_name          = "naleko-selfSignUp-SelfSignUpCapReached"
  namespace           = "Naleko/Onboarding"
  metric_name         = "SelfSignUpCapReached"
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.naleko_ops.arn]
}

resource "aws_cloudwatch_log_metric_filter" "sign_up_notice_failed" {
  name           = "SignUpNoticeFailed"
  log_group_name = "/aws/lambda/selfSignUpCompany"
  pattern        = "\"Sign-up notice failed\""

  metric_transformation {
    name          = "SignUpNoticeFailed"
    namespace     = "Naleko/Onboarding"
    value         = "1"
    default_value = 0
  }
}

resource "aws_cloudwatch_metric_alarm" "sign_up_notice_failed" {
  alarm_name          = "naleko-selfSignUpCompany-SignUpNoticeFailed"
  namespace           = "Naleko/Onboarding"
  metric_name         = "SignUpNoticeFailed"
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.naleko_ops.arn]
}

resource "aws_cloudwatch_log_metric_filter" "rename_notice_failed" {
  name           = "RenameNoticeFailed"
  log_group_name = "/aws/lambda/manageCompany"
  pattern        = "\"Rename notice failed\""

  metric_transformation {
    name          = "RenameNoticeFailed"
    namespace     = "Naleko/Onboarding"
    value         = "1"
    default_value = 0
  }
}

resource "aws_cloudwatch_metric_alarm" "rename_notice_failed" {
  alarm_name          = "naleko-manageCompany-RenameNoticeFailed"
  namespace           = "Naleko/Onboarding"
  metric_name         = "RenameNoticeFailed"
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.naleko_ops.arn]
}

resource "aws_cloudwatch_metric_alarm" "self_sign_up_company_errors" {
  alarm_name          = "naleko-selfSignUpCompany-Errors"
  namespace           = "AWS/Lambda"
  metric_name         = "Errors"
  dimensions          = { FunctionName = "selfSignUpCompany" }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.naleko_ops.arn]
}
