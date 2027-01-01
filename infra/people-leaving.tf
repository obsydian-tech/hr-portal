# NH-376 (ER-12) step A: leaving and rehire.
# personLeaving: POST /v1/people/{id}/notice, /notice/withdraw and /rehire on the employees API (HR only, one Lambda for the three routes).
# personLeftSignIn: on person.left (from the people stream, naleko-onboarding bus) switches the person's sign-in off and signs them out,
# only when the sign-in belongs to that company alone. Its own failure queue keeps an event the function could not finish (Lambda drops it
# after its own retries otherwise), and alarms watch both queues, the function's errors and the log words that leave a sign-in on.

# ---------------------------------------------------------------- personLeaving

resource "aws_iam_role" "person_leaving" {
  name        = "naleko-personLeaving-role"
  description = "Execution role for personLeaving Lambda (NH-376)"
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

resource "aws_iam_role_policy" "person_leaving" {
  name = "naleko-personLeaving-policy"
  role = aws_iam_role.person_leaving.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/personLeaving:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "WritePerson"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:Query", "dynamodb:UpdateItem", "dynamodb:PutItem", "dynamodb:ConditionCheckItem"]
        Resource = aws_dynamodb_table.core_people.arn
      },
      {
        Sid      = "ReadOnboardingStage"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = aws_dynamodb_table.employees.arn
      },
      {
        Sid      = "KmsCorePeople"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:GenerateDataKey", "kms:DescribeKey"]
        Resource = module.kms_pii.key_arn
        Condition = {
          StringEquals = {
            "kms:ViaService" = "dynamodb.${var.aws_region}.amazonaws.com"
          }
        }
      },
      {
        Sid      = "ReadSignInGroups"
        Effect   = "Allow"
        Action   = ["cognito-idp:AdminGetUser", "cognito-idp:AdminListGroupsForUser"]
        Resource = aws_cognito_user_pool.naleko_dev.arn
      },
    ]
  })
}

resource "aws_lambda_function" "person_leaving" {
  function_name = "personLeaving"
  role          = aws_iam_role.person_leaving.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 512
  timeout       = 30
  architectures = ["x86_64"]

  environment {
    variables = {
      CORE_PEOPLE_TABLE = aws_dynamodb_table.core_people.name
      EMPLOYEES_TABLE   = aws_dynamodb_table.employees.name
      COGNITO_POOL_ID   = aws_cognito_user_pool.naleko_dev.id
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/personLeaving"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = { Component = "EmployeeRecord", Ticket = "NH-376" }
}

resource "aws_apigatewayv2_integration" "person_leaving" {
  api_id                 = aws_apigatewayv2_api.employees_api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.person_leaving.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "person_notice" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "POST /v1/people/{id}/notice"
  target             = "integrations/${aws_apigatewayv2_integration.person_leaving.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "person_notice_withdraw" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "POST /v1/people/{id}/notice/withdraw"
  target             = "integrations/${aws_apigatewayv2_integration.person_leaving.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "person_rehire" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "POST /v1/people/{id}/rehire"
  target             = "integrations/${aws_apigatewayv2_integration.person_leaving.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_lambda_permission" "person_leaving" {
  statement_id  = "AllowEmployeesAPIInvokePersonLeaving"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.person_leaving.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.employees_api.execution_arn}/*/*"
}

# ---------------------------------------------------------------- personLeftSignIn

resource "aws_sqs_queue" "person_left_sign_in_failed" {
  name                      = "naleko-person-left-sign-in-failed"
  message_retention_seconds = 1209600 # 14 days
  sqs_managed_sse_enabled   = true

  tags = { Ticket = "NH-376" }
}

# EventBridge cannot use the PII key (ONB-14), so the queue of events it could not hand over uses SQS-managed encryption.
resource "aws_sqs_queue" "person_left_dead_letter" {
  name                      = "naleko-person-left-dead-letter"
  message_retention_seconds = 1209600 # 14 days
  sqs_managed_sse_enabled   = true

  tags = { Ticket = "NH-376" }
}

resource "aws_sqs_queue_policy" "person_left_dead_letter" {
  queue_url = aws_sqs_queue.person_left_dead_letter.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "EventBridgeSendsFailedEvents"
      Effect    = "Allow"
      Principal = { Service = "events.amazonaws.com" }
      Action    = "sqs:SendMessage"
      Resource  = aws_sqs_queue.person_left_dead_letter.arn
      Condition = { ArnEquals = { "aws:SourceArn" = aws_cloudwatch_event_rule.person_left_sign_in.arn } }
    }]
  })
}

resource "aws_iam_role" "person_left_sign_in" {
  name        = "naleko-personLeftSignIn-role"
  description = "Execution role for personLeftSignIn Lambda (NH-376)"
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

resource "aws_iam_role_policy" "person_left_sign_in" {
  name = "naleko-personLeftSignIn-policy"
  role = aws_iam_role.person_left_sign_in.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/personLeftSignIn:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "ReadPerson"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = aws_dynamodb_table.core_people.arn
      },
      {
        Sid      = "ReadSignInLinks"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "${aws_dynamodb_table.core_people.arn}/index/by_signin"
      },
      {
        Sid      = "ReadMembers"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = aws_dynamodb_table.tenants.arn
      },
      {
        Sid      = "KmsRead"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:DescribeKey"]
        Resource = module.kms_pii.key_arn
        Condition = {
          StringEquals = {
            "kms:ViaService" = "dynamodb.${var.aws_region}.amazonaws.com"
          }
        }
      },
      {
        Sid      = "SignInOff"
        Effect   = "Allow"
        Action   = ["cognito-idp:AdminGetUser", "cognito-idp:AdminDisableUser", "cognito-idp:AdminUserGlobalSignOut"]
        Resource = aws_cognito_user_pool.naleko_dev.arn
      },
      {
        Sid      = "FailureQueue"
        Effect   = "Allow"
        Action   = ["sqs:SendMessage"]
        Resource = aws_sqs_queue.person_left_sign_in_failed.arn
      },
    ]
  })
}

resource "aws_lambda_function" "person_left_sign_in" {
  function_name = "personLeftSignIn"
  role          = aws_iam_role.person_left_sign_in.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 256
  timeout       = 30
  architectures = ["x86_64"]

  environment {
    variables = {
      CORE_PEOPLE_TABLE          = aws_dynamodb_table.core_people.name
      TENANTS_TABLE              = aws_dynamodb_table.tenants.name
      COGNITO_POOL_ID            = aws_cognito_user_pool.naleko_dev.id
      SIGN_IN_FALLBACK_TENANT_ID = var.sign_in_fallback_tenant_id
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/personLeftSignIn"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = { Component = "EmployeeRecord", Ticket = "NH-376" }
}

# Lambda retries a failed run twice, then hands the event to the failure queue instead of dropping it.
resource "aws_lambda_function_event_invoke_config" "person_left_sign_in" {
  function_name          = aws_lambda_function.person_left_sign_in.function_name
  maximum_retry_attempts = 2

  destination_config {
    on_failure {
      destination = aws_sqs_queue.person_left_sign_in_failed.arn
    }
  }
}

resource "aws_cloudwatch_event_rule" "person_left_sign_in" {
  name           = "naleko-person-left-sign-in"
  description    = "person.left from the people stream: switch the person's sign-in off (NH-376)"
  event_bus_name = aws_cloudwatch_event_bus.naleko_onboarding.name

  event_pattern = jsonencode({
    source        = ["naleko.people"]
    "detail-type" = ["person.left"]
  })

  state = "ENABLED"

  tags = { Ticket = "NH-376", Component = "EmployeeRecord" }
}

resource "aws_cloudwatch_event_target" "person_left_sign_in" {
  rule           = aws_cloudwatch_event_rule.person_left_sign_in.name
  event_bus_name = aws_cloudwatch_event_bus.naleko_onboarding.name
  target_id      = "personLeftSignIn"
  arn            = aws_lambda_function.person_left_sign_in.arn

  retry_policy {
    maximum_event_age_in_seconds = 86400
    maximum_retry_attempts       = 185
  }

  dead_letter_config {
    arn = aws_sqs_queue.person_left_dead_letter.arn
  }
}

resource "aws_lambda_permission" "person_left_sign_in" {
  statement_id  = "AllowOnboardingBusInvokePersonLeftSignIn"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.person_left_sign_in.function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.person_left_sign_in.arn
}

# ---------------------------------------------------------------- alarms

resource "aws_cloudwatch_metric_alarm" "person_left_sign_in_failed" {
  alarm_name          = "naleko-person-left-sign-in-failed"
  alarm_description   = "A leaver's sign-in was not switched off after Lambda's retries: the event is in the failure queue (NH-376)"
  namespace           = "AWS/SQS"
  metric_name         = "ApproximateNumberOfMessagesVisible"
  dimensions          = { QueueName = aws_sqs_queue.person_left_sign_in_failed.name }
  statistic           = "Maximum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"

  alarm_actions = module.alarms[*].sns_topic_arn
  ok_actions    = module.alarms[*].sns_topic_arn
}

resource "aws_cloudwatch_metric_alarm" "person_left_dead_letter" {
  alarm_name          = "naleko-person-left-dead-letter-not-empty"
  alarm_description   = "A person.left event was not handed to personLeftSignIn (NH-376)"
  namespace           = "AWS/SQS"
  metric_name         = "ApproximateNumberOfMessagesVisible"
  dimensions          = { QueueName = aws_sqs_queue.person_left_dead_letter.name }
  statistic           = "Maximum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"

  alarm_actions = module.alarms[*].sns_topic_arn
  ok_actions    = module.alarms[*].sns_topic_arn
}

resource "aws_cloudwatch_metric_alarm" "person_left_sign_in_errors" {
  alarm_name          = "naleko-person-left-sign-in-errors"
  alarm_description   = "personLeftSignIn failed (NH-376); Lambda retries twice, then the failure queue keeps the event"
  namespace           = "AWS/Lambda"
  metric_name         = "Errors"
  dimensions          = { FunctionName = aws_lambda_function.person_left_sign_in.function_name }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"

  alarm_actions = module.alarms[*].sns_topic_arn
  ok_actions    = module.alarms[*].sns_topic_arn
}

# The four words that mean a leaver's sign-in was left on (shared with another company, another company's, no Member row, linked to
# another person). Someone must look.
resource "aws_cloudwatch_log_metric_filter" "person_left_sign_in_left_on" {
  name           = "NalekoLeaverSignInLeftOn"
  log_group_name = "/aws/lambda/personLeftSignIn"
  pattern        = "{ ($.message = \"LEFT_SIGNIN_SHARED\") || ($.message = \"LEFT_SIGNIN_OTHER_COMPANY\") || ($.message = \"LEFT_SIGNIN_NO_MEMBER\") || ($.message = \"LEFT_SIGNIN_CONFLICT\") }"

  metric_transformation {
    name          = "LeaverSignInLeftOn"
    namespace     = "Naleko/People"
    value         = "1"
    default_value = 0
    unit          = "Count"
  }

  depends_on = [aws_cloudwatch_log_group.lambda]
}

resource "aws_cloudwatch_metric_alarm" "person_left_sign_in_left_on" {
  alarm_name          = "naleko-person-left-sign-in-left-on"
  alarm_description   = "A leaver's sign-in was left on (shared, another company's, no Member row, or linked to another person) (NH-376)"
  namespace           = "Naleko/People"
  metric_name         = "LeaverSignInLeftOn"
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"

  alarm_actions = module.alarms[*].sns_topic_arn
  ok_actions    = module.alarms[*].sns_topic_arn
}
