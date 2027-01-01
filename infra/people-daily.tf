# NH-371 (ER-07) step B: the daily job. peopleDaily reads the one cross-company "due" list (index due_dates) each night and moves
# what is due: New to Active, a planned job line onto the record, On notice to Left. Prod stays off until the release step: the rule's
# state comes from var.people_daily_enabled (env/dev.tfvars turns it on for dev).

resource "aws_iam_role" "people_daily" {
  name        = "naleko-peopleDaily-role"
  description = "Execution role for peopleDaily Lambda (NH-371)"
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

resource "aws_iam_role_policy" "people_daily" {
  name = "naleko-peopleDaily-policy"
  role = aws_iam_role.people_daily.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/peopleDaily:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "MovePeople"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:Query", "dynamodb:UpdateItem", "dynamodb:ConditionCheckItem", "dynamodb:PutItem"]
        Resource = aws_dynamodb_table.core_people.arn
      },
      {
        Sid      = "ReadDueList"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "${aws_dynamodb_table.core_people.arn}/index/due_dates"
      },
      {
        Sid      = "ReadOnboardingStage"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = aws_dynamodb_table.employees.arn
      },
      {
        Sid      = "KmsPeople"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:GenerateDataKey", "kms:DescribeKey"]
        Resource = module.kms_pii.key_arn
        Condition = {
          StringEquals = {
            "kms:ViaService" = "dynamodb.${var.aws_region}.amazonaws.com"
          }
        }
      },
    ]
  })
}

resource "aws_lambda_function" "people_daily" {
  function_name = "peopleDaily"
  role          = aws_iam_role.people_daily.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 256
  timeout       = 120
  architectures = ["x86_64"]

  environment {
    variables = {
      CORE_PEOPLE_TABLE = aws_dynamodb_table.core_people.name
      EMPLOYEES_TABLE   = aws_dynamodb_table.employees.name
      LEGACY_TENANT_ID  = var.legacy_tenant_id
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/peopleDaily"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = { Component = "EmployeeRecord", Ticket = "NH-371" }
}

# 22:10 UTC is 00:10 in South Africa, just after the date turns. A schedule is on the default bus.
resource "aws_cloudwatch_event_rule" "people_daily" {
  name                = "people-daily"
  description         = "Every night: move New employees to Active, planned job lines onto the record, last days to Left (NH-371)"
  schedule_expression = "cron(10 22 * * ? *)"
  state               = var.people_daily_enabled ? "ENABLED" : "DISABLED"
}

resource "aws_cloudwatch_event_target" "people_daily" {
  rule      = aws_cloudwatch_event_rule.people_daily.name
  target_id = "peopleDaily"
  arn       = aws_lambda_function.people_daily.arn
}

resource "aws_lambda_permission" "people_daily" {
  statement_id  = "AllowEventBridgeSchedule"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.people_daily.function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.people_daily.arn
}

resource "aws_cloudwatch_metric_alarm" "people_daily_slow" {
  alarm_name          = "naleko-people-daily-slow"
  alarm_description   = "peopleDaily took more than 60 seconds (NH-371); its timeout is 120"
  namespace           = "AWS/Lambda"
  metric_name         = "Duration"
  dimensions          = { FunctionName = aws_lambda_function.people_daily.function_name }
  statistic           = "Maximum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 60000
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"

  alarm_actions = module.alarms[*].sns_topic_arn
  ok_actions    = module.alarms[*].sns_topic_arn
}

resource "aws_cloudwatch_metric_alarm" "people_daily_errors" {
  alarm_name          = "naleko-people-daily-errors"
  alarm_description   = "peopleDaily failed (NH-371); the next night reads everything up to its day"
  namespace           = "AWS/Lambda"
  metric_name         = "Errors"
  dimensions          = { FunctionName = aws_lambda_function.people_daily.function_name }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"

  alarm_actions = module.alarms[*].sns_topic_arn
  ok_actions    = module.alarms[*].sns_topic_arn
}

resource "aws_cloudwatch_log_metric_filter" "people_daily_capped" {
  name           = "NalekoPeopleDailyCapped"
  log_group_name = "/aws/lambda/peopleDaily"
  pattern        = "{ $.message = \"PEOPLE_DAILY_CAPPED\" }"

  metric_transformation {
    name          = "PeopleDailyCapped"
    namespace     = "Naleko/People"
    value         = "1"
    default_value = 0
  }

  depends_on = [aws_cloudwatch_log_group.lambda]
}

resource "aws_cloudwatch_metric_alarm" "people_daily_capped" {
  alarm_name          = "naleko-people-daily-capped"
  alarm_description   = "peopleDaily stopped before the end of the due list (NH-371); the rest is read the next night"
  namespace           = "Naleko/People"
  metric_name         = "PeopleDailyCapped"
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"

  alarm_actions = module.alarms[*].sns_topic_arn
  ok_actions    = module.alarms[*].sns_topic_arn
}
