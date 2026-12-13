# NH-390 (MT-04): createCompany. A function with NO web address (no API Gateway route, no function URL): it is started only by someone
# granted lambda:InvokeFunction on it (Naleko's guided script today, MT-10's sign-up function later). Its role deletes no row anywhere.
# Spec: onboarding-cards/specs/NH-390.md step A.

variable "company_admin_email_mode" {
  description = "NH-390: who gets the first Administrator's email. TEST_ADDRESS (the default, everywhere) sends only to the blackhole test address; ADMIN emails the real person (prod, Iggie's choice after he agrees the words and the sender)."
  type        = string
  default     = "TEST_ADDRESS"

  validation {
    condition     = contains(["TEST_ADDRESS", "ADMIN"], var.company_admin_email_mode)
    error_message = "company_admin_email_mode must be TEST_ADDRESS or ADMIN."
  }
}

variable "company_admin_test_email" {
  description = "NH-390: the blackhole address the first Administrator's email goes to while the mode is TEST_ADDRESS (the same mailbox the hiring manager IT email uses on dev)."
  type        = string
  default     = "hm-it-bundle@blackhole.postmarkapp.com"

  validation {
    condition     = endswith(var.company_admin_test_email, "@blackhole.postmarkapp.com")
    error_message = "company_admin_test_email must be a @blackhole.postmarkapp.com address."
  }
}

variable "company_admin_test_link" {
  description = "NH-390: whether createCompany's answer carries the one-time link (for the dev operator run, so no mailbox is needed). Never true in prod."
  type        = bool
  default     = false
}

resource "aws_iam_role" "create_company" {
  name        = "naleko-createCompany-role"
  description = "Execution role for createCompany Lambda (NH-390)"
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

resource "aws_iam_role_policy" "create_company" {
  name = "naleko-createCompany-policy"
  role = aws_iam_role.create_company.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "CompanyListWrite"
        Effect   = "Allow"
        Action   = ["dynamodb:PutItem", "dynamodb:GetItem", "dynamodb:Query"]
        Resource = aws_dynamodb_table.tenants.arn
      },
      {
        Sid      = "InviteWrite"
        Effect   = "Allow"
        Action   = ["dynamodb:PutItem", "dynamodb:UpdateItem"]
        Resource = aws_dynamodb_table.employee_invites.arn
      },
      {
        Sid      = "InviteIndexQuery"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "${aws_dynamodb_table.employee_invites.arn}/index/employee-index"
      },
      {
        Sid      = "Cognito"
        Effect   = "Allow"
        Action   = ["cognito-idp:AdminCreateUser", "cognito-idp:AdminAddUserToGroup", "cognito-idp:AdminDeleteUser", "cognito-idp:AdminGetUser", "cognito-idp:AdminListGroupsForUser"]
        Resource = aws_cognito_user_pool.naleko_dev.arn
      },
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/createCompany:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
    ]
  })
}

resource "aws_lambda_function" "create_company" {
  function_name = "createCompany"
  role          = aws_iam_role.create_company.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 256
  timeout       = 60
  architectures = ["x86_64"]

  environment {
    variables = {
      TENANTS_TABLE            = aws_dynamodb_table.tenants.name
      COGNITO_POOL_ID          = aws_cognito_user_pool.naleko_dev.id
      APP_URL                  = var.app_url
      INVITES_TABLE            = aws_dynamodb_table.employee_invites.name
      POSTMARK_API_TOKEN       = data.aws_ssm_parameter.postmark_token.value
      POSTMARK_SENDER_EMAIL    = "ignecious@obsydiantechnologies.com"
      COMPANY_ADMIN_EMAIL_MODE = var.company_admin_email_mode
      COMPANY_ADMIN_TEST_EMAIL = var.company_admin_test_email
      COMPANY_ADMIN_TEST_LINK  = var.company_admin_test_link ? "true" : "false"
    }
  }

  tracing_config { mode = "Active" }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/createCompany"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}
