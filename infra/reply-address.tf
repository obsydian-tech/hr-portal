# NH-394 (MT-08) step A: the company's reply address and its one-time confirmation link.
#  - companyReplyAddress: GET, PUT, DELETE /v1/admin/company/reply-address on the employees API (Cognito JWT). Administrators only;
#    the company comes from the sign-in. PUT emails a link (test addresses only while the mode is TEST_ADDRESS).
#  - confirmReplyAddress: POST /v1/reply-address/check and /confirm, public, with the invite routes' throttles (apigateway.tf).
#    The company comes from the stored link row. It sends no email.
# Both roles touch only the company card (TENANT#*) and the link rows (REPLYLINK#*) of the encrypted company list.

variable "reply_confirm_email_mode" {
  description = "NH-394: TEST_ADDRESS (the default, everywhere) sends the reply address link only to @blackhole.postmarkapp.com addresses; REAL sends it to the typed address (Iggie's switch, after he agrees the words)."
  type        = string
  default     = "TEST_ADDRESS"

  validation {
    condition     = contains(["TEST_ADDRESS", "REAL"], var.reply_confirm_email_mode)
    error_message = "reply_confirm_email_mode must be TEST_ADDRESS or REAL."
  }
}

resource "aws_iam_role" "company_reply_address" {
  name        = "naleko-companyReplyAddress-role"
  description = "Execution role for companyReplyAddress Lambda (NH-394)"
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

resource "aws_iam_role_policy" "company_reply_address" {
  name = "naleko-companyReplyAddress-policy"
  role = aws_iam_role.company_reply_address.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/companyReplyAddress:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        # The company card, its history rows and the link rows.
        Sid      = "CompanyCardAndLinks"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem"]
        Resource = aws_dynamodb_table.tenants.arn
        Condition = {
          "ForAllValues:StringLike" = { "dynamodb:LeadingKeys" = ["TENANT#*", "REPLYLINK#*"] }
        }
      },
    ]
  })
}

resource "aws_lambda_function" "company_reply_address" {
  function_name = "companyReplyAddress"
  role          = aws_iam_role.company_reply_address.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 256
  timeout       = 20
  architectures = ["x86_64"]

  environment {
    variables = {
      TENANTS_TABLE            = aws_dynamodb_table.tenants.name
      APP_URL                  = var.app_url
      POSTMARK_API_TOKEN       = data.aws_ssm_parameter.postmark_token.value
      POSTMARK_SENDER_EMAIL    = var.sender_email
      REPLY_CONFIRM_EMAIL_MODE = var.reply_confirm_email_mode
    }
  }

  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/companyReplyAddress"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = {
    Component = "Company"
    Ticket    = "NH-394"
  }
}

resource "aws_iam_role" "confirm_reply_address" {
  name        = "naleko-confirmReplyAddress-role"
  description = "Execution role for confirmReplyAddress Lambda (NH-394)"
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

resource "aws_iam_role_policy" "confirm_reply_address" {
  name = "naleko-confirmReplyAddress-policy"
  role = aws_iam_role.confirm_reply_address.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/confirmReplyAddress:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        # The link row, the company card (its look and the confirm), and the history row, in one transaction.
        Sid      = "CompanyCardAndLinks"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem"]
        Resource = aws_dynamodb_table.tenants.arn
        Condition = {
          "ForAllValues:StringLike" = { "dynamodb:LeadingKeys" = ["TENANT#*", "REPLYLINK#*"] }
        }
      },
    ]
  })
}

resource "aws_lambda_function" "confirm_reply_address" {
  function_name = "confirmReplyAddress"
  role          = aws_iam_role.confirm_reply_address.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 128
  timeout       = 10
  architectures = ["x86_64"]

  environment {
    variables = {
      TENANTS_TABLE = aws_dynamodb_table.tenants.name
      LOGO_BASE_URL = "https://${aws_cloudfront_distribution.company_logos.domain_name}"
    }
  }

  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/confirmReplyAddress"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = {
    Component = "Company"
    Ticket    = "NH-394"
  }
}

resource "aws_apigatewayv2_integration" "company_reply_address" {
  api_id                 = aws_apigatewayv2_api.employees_api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.company_reply_address.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "company_reply_address_get" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "GET /v1/admin/company/reply-address"
  target             = "integrations/${aws_apigatewayv2_integration.company_reply_address.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "company_reply_address_put" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "PUT /v1/admin/company/reply-address"
  target             = "integrations/${aws_apigatewayv2_integration.company_reply_address.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "company_reply_address_delete" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "DELETE /v1/admin/company/reply-address"
  target             = "integrations/${aws_apigatewayv2_integration.company_reply_address.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_lambda_permission" "company_reply_address" {
  statement_id  = "AllowEmployeesAPIInvokeCompanyReplyAddress"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.company_reply_address.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.employees_api.execution_arn}/*/*/v1/admin/company/reply-address"
}

resource "aws_apigatewayv2_integration" "confirm_reply_address" {
  api_id                 = aws_apigatewayv2_api.employees_api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.confirm_reply_address.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "reply_address_check" {
  api_id    = aws_apigatewayv2_api.employees_api.id
  route_key = "POST /v1/reply-address/check"
  target    = "integrations/${aws_apigatewayv2_integration.confirm_reply_address.id}"
}

resource "aws_apigatewayv2_route" "reply_address_confirm" {
  api_id    = aws_apigatewayv2_api.employees_api.id
  route_key = "POST /v1/reply-address/confirm"
  target    = "integrations/${aws_apigatewayv2_integration.confirm_reply_address.id}"
}

resource "aws_lambda_permission" "confirm_reply_address" {
  statement_id  = "AllowEmployeesAPIInvokeConfirmReplyAddress"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.confirm_reply_address.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.employees_api.execution_arn}/*/*/v1/reply-address/*"
}
