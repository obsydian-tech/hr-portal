# NH-380 (ER-16): a manager reads their own direct team. getMyTeam (GET /v1/me/team) on the employees API. Reads the by_signin and by_manager indexes only: the table ARN is not in its policy.

resource "aws_lambda_function" "get_my_team" {
  function_name = "getMyTeam"
  role          = aws_iam_role.get_my_team.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 256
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
    log_group  = "/aws/lambda/getMyTeam"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = { Component = "EmployeeRecord", Ticket = "NH-380" }
}

resource "aws_iam_role" "get_my_team" {
  name        = "naleko-getMyTeam-role"
  description = "Execution role for getMyTeam Lambda (NH-380)"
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

resource "aws_iam_role_policy" "get_my_team" {
  name = "naleko-getMyTeam-policy"
  role = aws_iam_role.get_my_team.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/getMyTeam:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "ReadMyTeam"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = ["${aws_dynamodb_table.core_people.arn}/index/by_signin", "${aws_dynamodb_table.core_people.arn}/index/by_manager"]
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

resource "aws_apigatewayv2_integration" "get_my_team" {
  api_id                 = aws_apigatewayv2_api.employees_api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.get_my_team.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "get_my_team" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "GET /v1/me/team"
  target             = "integrations/${aws_apigatewayv2_integration.get_my_team.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_lambda_permission" "get_my_team" {
  statement_id  = "AllowEmployeesAPIInvokeGetMyTeam"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.get_my_team.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.employees_api.execution_arn}/*/*"
}
