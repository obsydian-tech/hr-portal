# NH-326 (REC-05.4).
# adminOfferApprovers: an Admin gives or takes away the Approve offers tick (employees API, Cognito JWT).

resource "aws_iam_role" "admin_offer_approvers" {
  name        = "naleko-adminOfferApprovers-role"
  description = "Execution role for adminOfferApprovers Lambda (NH-326)"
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

resource "aws_iam_role_policy" "admin_offer_approvers" {
  name = "naleko-adminOfferApprovers-policy"
  role = aws_iam_role.admin_offer_approvers.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/adminOfferApprovers:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "PoolGroups"
        Effect   = "Allow"
        Action   = ["cognito-idp:ListUsersInGroup", "cognito-idp:AdminGetUser", "cognito-idp:AdminListGroupsForUser", "cognito-idp:AdminAddUserToGroup", "cognito-idp:AdminRemoveUserFromGroup"]
        Resource = aws_cognito_user_pool.naleko_dev.arn
      },
      {
        Sid      = "CompanyList"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:Query", "dynamodb:PutItem"]
        Resource = aws_dynamodb_table.tenants.arn
      },
    ]
  })
}

resource "aws_lambda_function" "admin_offer_approvers" {
  function_name = "adminOfferApprovers"
  role          = aws_iam_role.admin_offer_approvers.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 128
  timeout       = 10
  architectures = ["x86_64"]

  environment {
    variables = {
      TENANTS_TABLE    = aws_dynamodb_table.tenants.name
      COGNITO_POOL_ID  = aws_cognito_user_pool.naleko_dev.id
      LEGACY_TENANT_ID = var.legacy_tenant_id
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/adminOfferApprovers"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = {
    Component = "Recruitment"
    Ticket    = "NH-326"
  }
}

resource "aws_apigatewayv2_integration" "admin_offer_approvers" {
  api_id                 = aws_apigatewayv2_api.employees_api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.admin_offer_approvers.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "admin_offer_approvers_list" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "GET /v1/admin/company/offer-approvers"
  target             = "integrations/${aws_apigatewayv2_integration.admin_offer_approvers.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "admin_offer_approvers_set" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "PUT /v1/admin/company/offer-approvers/{personId}"
  target             = "integrations/${aws_apigatewayv2_integration.admin_offer_approvers.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_lambda_permission" "admin_offer_approvers" {
  statement_id  = "AllowEmployeesAPIInvokeAdminOfferApprovers"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.admin_offer_approvers.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.employees_api.execution_arn}/*/*/v1/admin/company/offer-approvers*"
}
