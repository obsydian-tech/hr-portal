# NH-391 (MT-05): the company details page's server.
#  - manageCompany: GET and PATCH /v1/admin/company/details on the employees API (Cognito JWT). Administrators only;
#    the company comes from the sign-in. A save updates the company card and adds one HISTORY# line in one transaction.
# It lives in this stack, next to the PII key, so its role and its line on the key's read list land in one apply.

variable "rename_notice_mode" {
  description = "NH-494: where the rename notice goes. TEST_ADDRESS (default) or NALEKO."
  type        = string
  default     = "TEST_ADDRESS"

  validation {
    condition     = contains(["TEST_ADDRESS", "NALEKO"], var.rename_notice_mode)
    error_message = "rename_notice_mode must be TEST_ADDRESS or NALEKO."
  }
}

resource "aws_iam_role" "manage_company" {
  name        = "naleko-manageCompany-role"
  description = "Execution role for manageCompany Lambda (NH-391)"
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

resource "aws_iam_role_policy" "manage_company" {
  name = "naleko-manageCompany-policy"
  role = aws_iam_role.manage_company.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/manageCompany:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        # The company card and its HISTORY# lines. Member rows start USER#, so they are out of reach here.
        Sid      = "CompanyCard"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem"]
        Resource = aws_dynamodb_table.tenants.arn
        Condition = {
          "ForAllValues:StringLike" = { "dynamodb:LeadingKeys" = ["TENANT#*"] }
        }
      },
      {
        # The history (TENANT#<id> / HISTORY#...) and the Member rows namesOf reads (USER#<sub>). The table only, no index.
        Sid      = "CompanyHistoryAndMembers"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = aws_dynamodb_table.tenants.arn
        Condition = {
          "ForAllValues:StringLike" = { "dynamodb:LeadingKeys" = ["TENANT#*", "USER#*"] }
        }
      },
      {
        # The name of the Administrator on each history line (namesOf).
        Sid      = "PoolNames"
        Effect   = "Allow"
        Action   = ["cognito-idp:AdminGetUser"]
        Resource = aws_cognito_user_pool.naleko_dev.arn
      },
    ]
  })
}

resource "aws_lambda_function" "manage_company" {
  function_name = "manageCompany"
  role          = aws_iam_role.manage_company.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 128
  timeout       = 10
  architectures = ["x86_64"]

  environment {
    variables = {
      TENANTS_TABLE         = aws_dynamodb_table.tenants.name
      COGNITO_POOL_ID       = aws_cognito_user_pool.naleko_dev.id
      LEGACY_TENANT_ID      = var.legacy_tenant_id
      POSTMARK_API_TOKEN    = data.aws_ssm_parameter.postmark_token.value
      POSTMARK_SENDER_EMAIL = var.sender_email
      RENAME_NOTICE_MODE    = var.rename_notice_mode
      SIGN_UP_NOTICE_EMAIL  = var.sign_up_notice_email
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/manageCompany"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = {
    Component = "Company"
    Ticket    = "NH-391"
  }
}

resource "aws_apigatewayv2_integration" "manage_company" {
  api_id                 = aws_apigatewayv2_api.employees_api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.manage_company.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "read_company_details" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "GET /v1/admin/company/details"
  target             = "integrations/${aws_apigatewayv2_integration.manage_company.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "save_company_details" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "PATCH /v1/admin/company/details"
  target             = "integrations/${aws_apigatewayv2_integration.manage_company.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_lambda_permission" "manage_company" {
  statement_id  = "AllowEmployeesAPIInvokeManageCompany"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.manage_company.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.employees_api.execution_arn}/*/*"
}
