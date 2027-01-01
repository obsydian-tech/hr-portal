# NH-397 (MT-11) step A: the set-up list's read.
#  - companySetUp: GET /v1/admin/company/set-up on the employees API (Cognito JWT). Administrators only; the company
#    comes from the sign-in. Read only: the company card, the core people index by_company, the hr_staff group.
# It lives in this stack, next to the PII key, so its role and its line on the key's read list land in one apply.

resource "aws_iam_role" "company_set_up" {
  name        = "naleko-companySetUp-role"
  description = "Execution role for companySetUp Lambda (NH-397)"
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

resource "aws_iam_role_policy" "company_set_up" {
  name = "naleko-companySetUp-policy"
  role = aws_iam_role.company_set_up.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/companySetUp:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        # The company card and the Member rows (companiesOf).
        Sid      = "CompanyList"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:Query"]
        Resource = aws_dynamodb_table.tenants.arn
      },
      {
        # Is there at least one person of this company (the People list's own index).
        Sid      = "PeopleIndex"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "${aws_dynamodb_table.core_people.arn}/index/by_company"
      },
      {
        # Who holds HR (the hr_staff group).
        Sid      = "PoolHr"
        Effect   = "Allow"
        Action   = ["cognito-idp:ListUsersInGroup"]
        Resource = aws_cognito_user_pool.naleko_dev.arn
      },
    ]
  })
}

resource "aws_lambda_function" "company_set_up" {
  function_name = "companySetUp"
  role          = aws_iam_role.company_set_up.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 128
  timeout       = 10
  architectures = ["x86_64"]

  environment {
    variables = {
      TENANTS_TABLE     = aws_dynamodb_table.tenants.name
      CORE_PEOPLE_TABLE = aws_dynamodb_table.core_people.name
      COGNITO_POOL_ID   = aws_cognito_user_pool.naleko_dev.id
      LEGACY_TENANT_ID  = var.legacy_tenant_id
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/companySetUp"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = {
    Component = "Company"
    Ticket    = "NH-397"
  }
}

resource "aws_apigatewayv2_integration" "company_set_up" {
  api_id                 = aws_apigatewayv2_api.employees_api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.company_set_up.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "company_set_up" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "GET /v1/admin/company/set-up"
  target             = "integrations/${aws_apigatewayv2_integration.company_set_up.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_lambda_permission" "company_set_up" {
  statement_id  = "AllowEmployeesAPIInvokeCompanySetUp"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.company_set_up.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.employees_api.execution_arn}/*/*/v1/admin/company/set-up"
}
