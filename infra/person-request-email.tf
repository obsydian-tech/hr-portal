# NH-373 (ER-09) step B: the three change request emails. The people stream puts request.created, request.approved and request.declined
# on the onboarding bus; this rule hands each to sendPersonRequestEmail, which sends one Postmark email (to the blackhole test address
# while person_request_email_mode is TEST_ADDRESS, the default). Spec: onboarding-cards/specs/NH-373.md D-373.22 to D-373.25.

resource "aws_sqs_queue" "person_request_email_failed" {
  name                      = "naleko-person-request-email-failed"
  message_retention_seconds = 1209600 # 14 days
  sqs_managed_sse_enabled   = true

  tags = { Ticket = "NH-373" }
}

resource "aws_iam_role" "send_person_request_email" {
  name        = "naleko-sendPersonRequestEmail-role"
  description = "Execution role for sendPersonRequestEmail Lambda (NH-373)"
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

resource "aws_iam_role_policy" "send_person_request_email" {
  name = "naleko-sendPersonRequestEmail-policy"
  role = aws_iam_role.send_person_request_email.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/sendPersonRequestEmail:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        # NH-436 D-436.1: the request and the person are read, on a person's own partition only.
        Sid      = "ReadRequestAndPerson"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:Query"]
        Resource = aws_dynamodb_table.core_people.arn
        Condition = {
          "ForAllValues:StringLike" = {
            "dynamodb:LeadingKeys" = ["TENANT#*#PERSON#*"]
          }
        }
      },
      {
        # NH-436 D-436.1: the request's message markers are claimed and marked; no other attribute, no other partition, nothing returned.
        Sid      = "MarkTheRequest"
        Effect   = "Allow"
        Action   = ["dynamodb:UpdateItem"]
        Resource = aws_dynamodb_table.core_people.arn
        Condition = {
          "ForAllValues:StringEquals" = {
            "dynamodb:Attributes" = ["pk", "sk", "tenant_id", "msg_created", "msg_created_at", "msg_created_id", "msg_decided", "msg_decided_at", "msg_decided_id"]
          }
          "ForAllValues:StringLike" = {
            "dynamodb:LeadingKeys" = ["TENANT#*#PERSON#*"]
          }
          StringEqualsIfExists = {
            "dynamodb:ReturnValues" = ["NONE"]
          }
          Null = {
            "dynamodb:Attributes" = "false"
          }
        }
      },
      {
        Sid      = "KmsCorePeople"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:DescribeKey", "kms:GenerateDataKey"]
        Resource = module.kms_pii.key_arn
        Condition = {
          StringEquals = {
            "kms:ViaService"                               = "dynamodb.${var.aws_region}.amazonaws.com"
            "kms:EncryptionContext:aws:dynamodb:tableName" = aws_dynamodb_table.core_people.name
          }
        }
      },
      {
        # NH-403: the company card, for its name (the sender of the email).
        Sid      = "ReadCompanyName"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = aws_dynamodb_table.tenants.arn
        Condition = {
          "ForAllValues:StringLike" = {
            "dynamodb:LeadingKeys" = ["TENANT#*"]
          }
        }
      },
      {
        Sid      = "FailureQueue"
        Effect   = "Allow"
        Action   = ["sqs:SendMessage"]
        Resource = aws_sqs_queue.person_request_email_failed.arn
      },
    ]
  })
}

resource "aws_lambda_function" "send_person_request_email" {
  function_name = "sendPersonRequestEmail"
  role          = aws_iam_role.send_person_request_email.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 256
  timeout       = 30
  architectures = ["x86_64"]

  environment {
    variables = {
      CORE_PEOPLE_TABLE         = aws_dynamodb_table.core_people.name
      PERSON_REQUEST_EMAIL_MODE = var.person_request_email_mode
      PERSON_REQUEST_TEST_EMAIL = "person-requests@blackhole.postmarkapp.com"
      POSTMARK_API_TOKEN        = data.aws_ssm_parameter.postmark_token.value
      POSTMARK_SENDER_EMAIL     = var.sender_email
      TENANTS_TABLE             = aws_dynamodb_table.tenants.name
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/sendPersonRequestEmail"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = { Component = "EmployeeRecord", Ticket = "NH-373" }
}

# Lambda retries a failed run twice, then hands the event to the failure queue instead of dropping it.
resource "aws_lambda_function_event_invoke_config" "send_person_request_email" {
  function_name          = aws_lambda_function.send_person_request_email.function_name
  maximum_retry_attempts = 2

  destination_config {
    on_failure {
      destination = aws_sqs_queue.person_request_email_failed.arn
    }
  }
}

resource "aws_cloudwatch_event_rule" "send_person_request_email" {
  name           = "naleko-send-person-request-email"
  description    = "request.created, request.approved and request.declined from the people stream: email the person (NH-373)"
  event_bus_name = aws_cloudwatch_event_bus.naleko_onboarding.name

  event_pattern = jsonencode({
    source        = ["naleko.people"]
    "detail-type" = ["request.created", "request.approved", "request.declined"]
  })

  state = "ENABLED"

  tags = { Ticket = "NH-373", Component = "EmployeeRecord" }
}

resource "aws_cloudwatch_event_target" "send_person_request_email" {
  rule           = aws_cloudwatch_event_rule.send_person_request_email.name
  event_bus_name = aws_cloudwatch_event_bus.naleko_onboarding.name
  target_id      = "sendPersonRequestEmail"
  arn            = aws_lambda_function.send_person_request_email.arn
}

resource "aws_lambda_permission" "send_person_request_email" {
  statement_id  = "AllowOnboardingBusInvokeSendPersonRequestEmail"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.send_person_request_email.function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.send_person_request_email.arn
}

# ---------------------------------------------------------------- alarms

# SEND_FAILED (Postmark refused it) and SEND_UNKNOWN (no answer: the email may or may not have gone). Someone must look at either.
resource "aws_cloudwatch_log_metric_filter" "person_request_email_trouble" {
  name           = "NalekoPersonRequestEmailTrouble"
  log_group_name = "/aws/lambda/sendPersonRequestEmail"
  pattern        = "?SEND_FAILED ?SEND_UNKNOWN"

  metric_transformation {
    name          = "PersonRequestEmailTrouble"
    namespace     = "Naleko/People"
    value         = "1"
    default_value = 0
    unit          = "Count"
  }

  depends_on = [aws_cloudwatch_log_group.lambda]
}

resource "aws_cloudwatch_metric_alarm" "person_request_email_trouble" {
  alarm_name          = "naleko-person-request-email-trouble"
  alarm_description   = "A change request email was refused by Postmark or got no answer from it (NH-373)"
  namespace           = "Naleko/People"
  metric_name         = "PersonRequestEmailTrouble"
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"

  alarm_actions = module.alarms[*].sns_topic_arn
  ok_actions    = module.alarms[*].sns_topic_arn
}

resource "aws_cloudwatch_metric_alarm" "person_request_email_failed" {
  alarm_name          = "naleko-person-request-email-failed"
  alarm_description   = "A change request email event failed every retry: it is in the failure queue (NH-373)"
  namespace           = "AWS/SQS"
  metric_name         = "ApproximateNumberOfMessagesVisible"
  dimensions          = { QueueName = aws_sqs_queue.person_request_email_failed.name }
  statistic           = "Maximum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"

  alarm_actions = module.alarms[*].sns_topic_arn
  ok_actions    = module.alarms[*].sns_topic_arn
}
