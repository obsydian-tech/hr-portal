# NH-370 (ER-06): HR's record page. personGet (GET /v1/people/{id}) and revealPersonField (POST /v1/people/{id}/reveal) on the employees API.

resource "aws_lambda_function" "person_get" {
  function_name = "personGet"
  role          = aws_iam_role.person_get.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 512
  timeout       = 30
  architectures = ["x86_64"]

  environment {
    variables = {
      CORE_PEOPLE_TABLE = aws_dynamodb_table.core_people.name
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/personGet"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = { Component = "EmployeeRecord", Ticket = "NH-370" }
}

resource "aws_iam_role" "person_get" {
  name        = "naleko-personGet-role"
  description = "Execution role for personGet Lambda (NH-370)"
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

resource "aws_iam_role_policy" "person_get" {
  name = "naleko-personGet-policy"
  role = aws_iam_role.person_get.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/personGet:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "QueryPerson"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = aws_dynamodb_table.core_people.arn
      },
      {
        Sid      = "KmsDecryptCorePeople"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:DescribeKey"]
        Resource = module.kms_pii.key_arn
        Condition = {
          StringEquals = {
            "kms:ViaService"                               = "dynamodb.${var.aws_region}.amazonaws.com"
            "kms:EncryptionContext:aws:dynamodb:tableName" = aws_dynamodb_table.core_people.name
          }
        }
      },
    ]
  })
}

resource "aws_apigatewayv2_integration" "person_get" {
  api_id                 = aws_apigatewayv2_api.employees_api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.person_get.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "person_get" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "GET /v1/people/{id}"
  target             = "integrations/${aws_apigatewayv2_integration.person_get.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_lambda_permission" "person_get" {
  statement_id  = "AllowEmployeesAPIInvokePersonGet"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.person_get.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.employees_api.execution_arn}/*/*"
}

resource "aws_lambda_function" "reveal_person_field" {
  function_name = "revealPersonField"
  role          = aws_iam_role.reveal_person_field.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 512
  timeout       = 30
  architectures = ["x86_64"]

  environment {
    variables = {
      CORE_PEOPLE_TABLE = aws_dynamodb_table.core_people.name
      KMS_KEY_ARN       = module.kms_pii.key_arn
      EVENT_BUS_NAME    = aws_cloudwatch_event_bus.naleko_onboarding.name
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/revealPersonField"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = { Component = "EmployeeRecord", Ticket = "NH-370" }
}

resource "aws_iam_role" "reveal_person_field" {
  name        = "naleko-revealPersonField-role"
  description = "Execution role for revealPersonField Lambda (NH-370)"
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

resource "aws_iam_role_policy" "reveal_person_field" {
  name = "naleko-revealPersonField-policy"
  role = aws_iam_role.reveal_person_field.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/revealPersonField:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "RecordShow"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:Query", "dynamodb:ConditionCheckItem", "dynamodb:PutItem"]
        Resource = aws_dynamodb_table.core_people.arn
      },
      {
        Sid      = "KmsDecryptValue"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:DescribeKey"]
        Resource = module.kms_pii.key_arn
      },
      {
        Sid      = "AuditBus"
        Effect   = "Allow"
        Action   = ["events:PutEvents"]
        Resource = aws_cloudwatch_event_bus.naleko_onboarding.arn
      },
    ]
  })
}

resource "aws_apigatewayv2_integration" "reveal_person_field" {
  api_id                 = aws_apigatewayv2_api.employees_api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.reveal_person_field.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "reveal_person_field" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "POST /v1/people/{id}/reveal"
  target             = "integrations/${aws_apigatewayv2_integration.reveal_person_field.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_lambda_permission" "reveal_person_field" {
  statement_id  = "AllowEmployeesAPIInvokeRevealPersonField"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.reveal_person_field.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.employees_api.execution_arn}/*/*"
}
