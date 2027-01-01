# NH-369 (ER-05): HR's People list. One Lambda for GET /v1/people and GET /v1/people/export on the employees API.
# Reads the company's by_company index of core-people only; nothing is written.

resource "aws_lambda_function" "people_list" {
  function_name = "peopleList"
  role          = aws_iam_role.people_list.arn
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
    log_group  = "/aws/lambda/peopleList"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = { Component = "EmployeeRecord", Ticket = "NH-369" }
}

resource "aws_iam_role" "people_list" {
  name        = "naleko-peopleList-role"
  description = "Execution role for peopleList Lambda (NH-369)"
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

resource "aws_iam_role_policy" "people_list" {
  name = "naleko-peopleList-policy"
  role = aws_iam_role.people_list.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/peopleList:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "QueryByCompany"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "${aws_dynamodb_table.core_people.arn}/index/by_company"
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

# GET /v1/people
resource "aws_apigatewayv2_integration" "people_list" {
  api_id                 = aws_apigatewayv2_api.employees_api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.people_list.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "people_list" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "GET /v1/people"
  target             = "integrations/${aws_apigatewayv2_integration.people_list.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

# GET /v1/people/export
resource "aws_apigatewayv2_route" "people_export" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "GET /v1/people/export"
  target             = "integrations/${aws_apigatewayv2_integration.people_list.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_lambda_permission" "people_list" {
  statement_id  = "AllowEmployeesAPIInvokePeopleList"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.people_list.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.employees_api.execution_arn}/*/*"
}
