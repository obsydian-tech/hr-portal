# NH-527 (PH-07): the server remembers each signed-in phone for alerts. One table, one function, two calls on the employees API, one error alarm.
# The function may only put and delete rows of the table, never read one (NH-528 reads it with a role of its own). Nothing here contacts Apple.

resource "aws_dynamodb_table" "phones" {
  name                        = "naleko-people-${var.environment}-phones"
  billing_mode                = "PAY_PER_REQUEST"
  hash_key                    = "pk"
  deletion_protection_enabled = true

  attribute {
    name = "pk"
    type = "S"
  }
  attribute {
    name = "person_key"
    type = "S"
  }
  attribute {
    name = "registered_at"
    type = "S"
  }

  global_secondary_index {
    name            = "by_person"
    hash_key        = "person_key"
    range_key       = "registered_at"
    projection_type = "ALL"
  }

  ttl {
    attribute_name = "expires_at"
    enabled        = true
  }

  point_in_time_recovery {
    enabled = true
  }

  server_side_encryption {
    enabled     = true
    kms_key_arn = module.kms_pii.key_arn
  }

  lifecycle {
    prevent_destroy = true
  }

  tags = { Component = "Phones", Ticket = "NH-527" }
}

resource "aws_cloudwatch_log_group" "my_phones" {
  name              = "/aws/lambda/myPhones"
  retention_in_days = 30
}

resource "aws_iam_role" "my_phones" {
  name        = "naleko-myPhones-role"
  description = "Execution role for myPhones Lambda (NH-527)"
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

resource "aws_iam_role_policy" "my_phones" {
  name = "naleko-myPhones-policy"
  role = aws_iam_role.my_phones.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/myPhones:*"
      },
      {
        Sid      = "KmsPhones"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:DescribeKey", "kms:GenerateDataKey"]
        Resource = module.kms_pii.key_arn
        Condition = {
          StringEquals = {
            "kms:ViaService"                               = "dynamodb.${var.aws_region}.amazonaws.com"
            "kms:EncryptionContext:aws:dynamodb:tableName" = aws_dynamodb_table.phones.name
          }
        }
      },
      {
        # No read of any kind: a fault in this function cannot give a phone out. Only rows whose key starts with PHONE#, never the old row back.
        Sid      = "PhonesWrite"
        Effect   = "Allow"
        Action   = ["dynamodb:PutItem", "dynamodb:DeleteItem"]
        Resource = aws_dynamodb_table.phones.arn
        Condition = {
          "ForAllValues:StringLike" = { "dynamodb:LeadingKeys" = ["PHONE#*"] }
          "StringEqualsIfExists"    = { "dynamodb:ReturnValues" = "NONE" }
        }
      },
    ]
  })
}

resource "aws_lambda_function" "my_phones" {
  function_name = "myPhones"
  role          = aws_iam_role.my_phones.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 256
  timeout       = 10
  architectures = ["x86_64"]

  environment {
    variables = {
      PHONES_TABLE = aws_dynamodb_table.phones.name
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = "PassThrough" }

  logging_config {
    log_format = "JSON"
    log_group  = aws_cloudwatch_log_group.my_phones.name
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = { Component = "Phones", Ticket = "NH-527" }
}

resource "aws_apigatewayv2_integration" "my_phones" {
  api_id                 = aws_apigatewayv2_api.employees_api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.my_phones.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_lambda_permission" "my_phones" {
  statement_id  = "AllowEmployeesAPIInvokeMyPhones"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.my_phones.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.employees_api.execution_arn}/*/*/v1/me/phones*"
}

resource "aws_apigatewayv2_route" "my_phones_put" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "PUT /v1/me/phones"
  target             = "integrations/${aws_apigatewayv2_integration.my_phones.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "my_phones_remove" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "POST /v1/me/phones/remove"
  target             = "integrations/${aws_apigatewayv2_integration.my_phones.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_cloudwatch_metric_alarm" "my_phones_errors" {
  alarm_name          = "naleko-myPhones-errors"
  alarm_description   = "myPhones failed (NH-527)"
  namespace           = "AWS/Lambda"
  metric_name         = "Errors"
  dimensions          = { FunctionName = aws_lambda_function.my_phones.function_name }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"

  alarm_actions = module.alarms[*].sns_topic_arn
  ok_actions    = module.alarms[*].sns_topic_arn
}
