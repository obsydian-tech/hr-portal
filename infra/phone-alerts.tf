resource "aws_cloudwatch_log_group" "send_phone_alert" {
  name              = "/aws/lambda/sendPhoneAlert"
  retention_in_days = 30
}

resource "aws_iam_role" "send_phone_alert" {
  name        = "naleko-sendPhoneAlert-role"
  description = "Execution role for sendPhoneAlert Lambda (NH-528)"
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

resource "aws_iam_role_policy" "send_phone_alert" {
  name = "naleko-sendPhoneAlert-policy"
  role = aws_iam_role.send_phone_alert.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Sid = "Logs", Effect = "Allow", Action = ["logs:CreateLogStream", "logs:PutLogEvents"], Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/sendPhoneAlert:*" },
      { Sid = "KmsRead", Effect = "Allow", Action = ["kms:Decrypt", "kms:DescribeKey"], Resource = module.kms_pii.key_arn, Condition = { StringEquals = { "kms:ViaService" = "dynamodb.${var.aws_region}.amazonaws.com", "kms:EncryptionContext:aws:dynamodb:tableName" = [aws_dynamodb_table.employees.name, aws_dynamodb_table.documents.name, aws_dynamodb_table.tenants.name] } } },
      { Sid = "KmsPhones", Effect = "Allow", Action = ["kms:Decrypt", "kms:DescribeKey", "kms:GenerateDataKey"], Resource = module.kms_pii.key_arn, Condition = { StringEquals = { "kms:ViaService" = "dynamodb.${var.aws_region}.amazonaws.com", "kms:EncryptionContext:aws:dynamodb:tableName" = aws_dynamodb_table.phones.name } } },
      { Sid = "Employee", Effect = "Allow", Action = ["dynamodb:GetItem"], Resource = aws_dynamodb_table.employees.arn, Condition = { "ForAllValues:StringEquals" = { "dynamodb:Attributes" = ["employee_id", "tenant_id", "email", "user_sub", "hr_staff_email"] }, StringEqualsIfExists = { "dynamodb:Select" = "SPECIFIC_ATTRIBUTES" } } },
      { Sid = "Document", Effect = "Allow", Action = ["dynamodb:GetItem"], Resource = aws_dynamodb_table.documents.arn, Condition = { "ForAllValues:StringEquals" = { "dynamodb:Attributes" = ["employee_id", "document_id", "tenant_id", "document_type", "ocr_status", "hr_reviewed_at"] }, StringEqualsIfExists = { "dynamodb:Select" = "SPECIFIC_ATTRIBUTES" } } },
      { Sid = "CompanyCard", Effect = "Allow", Action = ["dynamodb:GetItem"], Resource = aws_dynamodb_table.tenants.arn, Condition = { "ForAllValues:StringLike" = { "dynamodb:LeadingKeys" = ["TENANT#*"] } } },
      { Sid = "Member", Effect = "Allow", Action = ["dynamodb:Query"], Resource = aws_dynamodb_table.tenants.arn, Condition = { "ForAllValues:StringLike" = { "dynamodb:LeadingKeys" = ["USER#*"] } } },
      { Sid = "SignIn", Effect = "Allow", Action = ["cognito-idp:AdminGetUser"], Resource = aws_cognito_user_pool.naleko_dev.arn },
      { Sid = "FindPhones", Effect = "Allow", Action = ["dynamodb:Query"], Resource = "${aws_dynamodb_table.phones.arn}/index/by_person", Condition = { "ForAllValues:StringLike" = { "dynamodb:LeadingKeys" = ["TENANT#*#SIGNIN#*"] } } },
      { Sid = "Phone", Effect = "Allow", Action = ["dynamodb:GetItem", "dynamodb:DeleteItem"], Resource = aws_dynamodb_table.phones.arn, Condition = { "ForAllValues:StringLike" = { "dynamodb:LeadingKeys" = ["PHONE#*"] }, "StringEqualsIfExists" = { "dynamodb:ReturnValues" = "NONE" } } },
      { Sid = "SentOnce", Effect = "Allow", Action = ["dynamodb:PutItem"], Resource = aws_dynamodb_table.phones.arn, Condition = { "ForAllValues:StringLike" = { "dynamodb:LeadingKeys" = ["ALERT#*"] }, "StringEqualsIfExists" = { "dynamodb:ReturnValues" = "NONE" } } },
      { Sid = "PushKey", Effect = "Allow", Action = ["secretsmanager:GetSecretValue"], Resource = "arn:aws:secretsmanager:${var.aws_region}:${var.aws_account_id}:secret:naleko/phones/apple-push-key-??????" },
    ]
  })
}

resource "aws_lambda_function" "send_phone_alert" {
  function_name = "sendPhoneAlert"
  role          = aws_iam_role.send_phone_alert.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 256
  timeout       = 30
  architectures = ["x86_64"]

  environment {
    variables = {
      EMPLOYEES_TABLE  = aws_dynamodb_table.employees.name
      DOCUMENTS_TABLE  = aws_dynamodb_table.documents.name
      COGNITO_POOL_ID  = aws_cognito_user_pool.naleko_dev.id
      PHONES_TABLE     = aws_dynamodb_table.phones.name
      TENANTS_TABLE    = aws_dynamodb_table.tenants.name
      PUSH_KEY_SECRET  = "naleko/phones/apple-push-key"
      LEGACY_TENANT_ID = var.legacy_tenant_id
      GOOGLE_PROJECT   = var.google_project
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = "PassThrough" }

  logging_config {
    log_format = "JSON"
    log_group  = aws_cloudwatch_log_group.send_phone_alert.name
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = { Component = "Phones", Ticket = "NH-528" }
}

resource "aws_cloudwatch_event_rule" "phone_alert" {
  name           = "naleko-phone-alert"
  description    = "Wake sendPhoneAlert when an ID waits or has been decided (NH-528)"
  event_bus_name = aws_cloudwatch_event_bus.naleko_onboarding.name

  event_pattern = jsonencode({
    source      = ["naleko.onboarding"]
    detail-type = ["document.waiting", "document.reviewed"]
  })

  state = "ENABLED"
}

resource "aws_cloudwatch_event_target" "phone_alert" {
  rule           = aws_cloudwatch_event_rule.phone_alert.name
  event_bus_name = aws_cloudwatch_event_bus.naleko_onboarding.name
  target_id      = "sendPhoneAlert"
  arn            = aws_lambda_function.send_phone_alert.arn

  retry_policy {
    maximum_retry_attempts       = 5
    maximum_event_age_in_seconds = 3600
  }
}

resource "aws_lambda_permission" "phone_alert" {
  statement_id  = "AllowEventBridgePhoneAlert"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.send_phone_alert.function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.phone_alert.arn
}

resource "aws_lambda_function_event_invoke_config" "send_phone_alert" {
  function_name                = aws_lambda_function.send_phone_alert.function_name
  maximum_retry_attempts       = 2
  maximum_event_age_in_seconds = 3600
}

resource "aws_cloudwatch_metric_alarm" "send_phone_alert_errors" {
  alarm_name          = "naleko-sendPhoneAlert-errors"
  alarm_description   = "sendPhoneAlert failed (NH-528)"
  namespace           = "AWS/Lambda"
  metric_name         = "Errors"
  dimensions          = { FunctionName = aws_lambda_function.send_phone_alert.function_name }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"

  alarm_actions = module.alarms[*].sns_topic_arn
  ok_actions    = module.alarms[*].sns_topic_arn
}
