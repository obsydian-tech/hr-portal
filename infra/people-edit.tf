# NH-371 (ER-07): HR's edits and job changes. personUpdate (PATCH /v1/people/{id}) and personChangeJob (POST /v1/people/{id}/job-changes) on the employees API.

resource "aws_lambda_function" "person_update" {
  function_name = "personUpdate"
  role          = aws_iam_role.person_update.arn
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
    log_group  = "/aws/lambda/personUpdate"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = { Component = "EmployeeRecord", Ticket = "NH-371" }
}

resource "aws_iam_role" "person_update" {
  name        = "naleko-personUpdate-role"
  description = "Execution role for personUpdate Lambda (NH-371)"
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

resource "aws_iam_role_policy" "person_update" {
  name = "naleko-personUpdate-policy"
  role = aws_iam_role.person_update.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/personUpdate:*"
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
        Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem", "dynamodb:PutItem", "dynamodb:ConditionCheckItem"]
        Resource = aws_dynamodb_table.core_people.arn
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
    ]
  })
}

resource "aws_apigatewayv2_integration" "person_update" {
  api_id                 = aws_apigatewayv2_api.employees_api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.person_update.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "person_update" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "PATCH /v1/people/{id}"
  target             = "integrations/${aws_apigatewayv2_integration.person_update.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_lambda_permission" "person_update" {
  statement_id  = "AllowEmployeesAPIInvokePersonUpdate"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.person_update.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.employees_api.execution_arn}/*/*"
}

resource "aws_lambda_function" "person_change_job" {
  function_name = "personChangeJob"
  role          = aws_iam_role.person_change_job.arn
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
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/personChangeJob"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = { Component = "EmployeeRecord", Ticket = "NH-371" }
}

resource "aws_iam_role" "person_change_job" {
  name        = "naleko-personChangeJob-role"
  description = "Execution role for personChangeJob Lambda (NH-371)"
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

resource "aws_iam_role_policy" "person_change_job" {
  name = "naleko-personChangeJob-policy"
  role = aws_iam_role.person_change_job.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/personChangeJob:*"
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
        Sid      = "EncryptPay"
        Effect   = "Allow"
        Action   = ["kms:Encrypt"]
        Resource = module.kms_pii.key_arn
      },
    ]
  })
}

resource "aws_apigatewayv2_integration" "person_change_job" {
  api_id                 = aws_apigatewayv2_api.employees_api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.person_change_job.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "person_change_job" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "POST /v1/people/{id}/job-changes"
  target             = "integrations/${aws_apigatewayv2_integration.person_change_job.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_lambda_permission" "person_change_job" {
  statement_id  = "AllowEmployeesAPIInvokePersonChangeJob"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.person_change_job.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.employees_api.execution_arn}/*/*"
}
