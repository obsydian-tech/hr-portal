# NH-372 (ER-08): an employee's own record. getMyDetails (GET /v1/me/details), updateMyDetails (PATCH /v1/me/details) and revealMyField (POST /v1/me/details/reveal) on the employees API.

resource "aws_lambda_function" "get_my_details" {
  function_name = "getMyDetails"
  role          = aws_iam_role.get_my_details.arn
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
    log_group  = "/aws/lambda/getMyDetails"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = { Component = "EmployeeRecord", Ticket = "NH-372" }
}

resource "aws_iam_role" "get_my_details" {
  name        = "naleko-getMyDetails-role"
  description = "Execution role for getMyDetails Lambda (NH-372)"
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

resource "aws_iam_role_policy" "get_my_details" {
  name = "naleko-getMyDetails-policy"
  role = aws_iam_role.get_my_details.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/getMyDetails:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "FindMe"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = [aws_dynamodb_table.core_people.arn, "${aws_dynamodb_table.core_people.arn}/index/by_signin"]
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

resource "aws_apigatewayv2_integration" "get_my_details" {
  api_id                 = aws_apigatewayv2_api.employees_api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.get_my_details.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "get_my_details" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "GET /v1/me/details"
  target             = "integrations/${aws_apigatewayv2_integration.get_my_details.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_lambda_permission" "get_my_details" {
  statement_id  = "AllowEmployeesAPIInvokeGetMyDetails"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.get_my_details.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.employees_api.execution_arn}/*/*"
}

resource "aws_lambda_function" "update_my_details" {
  function_name = "updateMyDetails"
  role          = aws_iam_role.update_my_details.arn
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
    log_group  = "/aws/lambda/updateMyDetails"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = { Component = "EmployeeRecord", Ticket = "NH-372" }
}

resource "aws_iam_role" "update_my_details" {
  name        = "naleko-updateMyDetails-role"
  description = "Execution role for updateMyDetails Lambda (NH-372)"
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

resource "aws_iam_role_policy" "update_my_details" {
  name = "naleko-updateMyDetails-policy"
  role = aws_iam_role.update_my_details.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/updateMyDetails:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "FindMe"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = [aws_dynamodb_table.core_people.arn, "${aws_dynamodb_table.core_people.arn}/index/by_signin"]
      },
      {
        Sid      = "SaveMe"
        Effect   = "Allow"
        Action   = ["dynamodb:UpdateItem", "dynamodb:PutItem"]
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

resource "aws_apigatewayv2_integration" "update_my_details" {
  api_id                 = aws_apigatewayv2_api.employees_api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.update_my_details.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "update_my_details" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "PATCH /v1/me/details"
  target             = "integrations/${aws_apigatewayv2_integration.update_my_details.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_lambda_permission" "update_my_details" {
  statement_id  = "AllowEmployeesAPIInvokeUpdateMyDetails"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.update_my_details.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.employees_api.execution_arn}/*/*"
}

resource "aws_lambda_function" "reveal_my_field" {
  function_name = "revealMyField"
  role          = aws_iam_role.reveal_my_field.arn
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
    log_group  = "/aws/lambda/revealMyField"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = { Component = "EmployeeRecord", Ticket = "NH-372" }
}

resource "aws_iam_role" "reveal_my_field" {
  name        = "naleko-revealMyField-role"
  description = "Execution role for revealMyField Lambda (NH-372)"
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

resource "aws_iam_role_policy" "reveal_my_field" {
  name = "naleko-revealMyField-policy"
  role = aws_iam_role.reveal_my_field.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/revealMyField:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "FindMe"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = [aws_dynamodb_table.core_people.arn, "${aws_dynamodb_table.core_people.arn}/index/by_signin"]
      },
      {
        Sid      = "ReadMyValue"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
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

resource "aws_apigatewayv2_integration" "reveal_my_field" {
  api_id                 = aws_apigatewayv2_api.employees_api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.reveal_my_field.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "reveal_my_field" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "POST /v1/me/details/reveal"
  target             = "integrations/${aws_apigatewayv2_integration.reveal_my_field.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_lambda_permission" "reveal_my_field" {
  statement_id  = "AllowEmployeesAPIInvokeRevealMyField"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.reveal_my_field.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.employees_api.execution_arn}/*/*"
}
