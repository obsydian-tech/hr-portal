# NH-396 (MT-10) step A: self sign-up on the server. Spec: onboarding-cards/specs/NH-396.md, step A and section 5.
#  - signUpStart: POST /v1/sign-up/start (public). The person check first, then the waiting note and the code email.
#  - signUpConfirm: POST /v1/sign-up/confirm (public). A right code marks the note CONFIRMED and asks selfSignUpCompany.
#  - selfSignUpCompany: NO web address (no route, no function URL). Started only by signUpConfirm, with the note key and nothing else.
# The two public functions touch only the SIGNUP#, SIGNUPIP# and SIGNUPDAY# rows of the encrypted company list and read the sign-in pool
# with AdminGetUser. selfSignUpCompany has the rights of createCompany plus UpdateItem on the note and the day count.

variable "sign_up_email_mode" {
  description = "NH-396: TEST_ADDRESS (the default, everywhere) sends the sign-up code and the already-have-an-account email only to @blackhole.postmarkapp.com addresses; REAL sends to the typed address (Iggie's switch at release)."
  type        = string
  default     = "TEST_ADDRESS"

  validation {
    condition     = contains(["TEST_ADDRESS", "REAL"], var.sign_up_email_mode)
    error_message = "sign_up_email_mode must be TEST_ADDRESS or REAL."
  }
}

variable "sign_up_notice_mode" {
  description = "NH-396: where Naleko's 'a company signed up' notice goes. TEST_ADDRESS (the default) sends it only to a blackhole test address; NALEKO sends it to sign_up_notice_email."
  type        = string
  default     = "TEST_ADDRESS"

  validation {
    condition     = contains(["TEST_ADDRESS", "NALEKO"], var.sign_up_notice_mode)
    error_message = "sign_up_notice_mode must be TEST_ADDRESS or NALEKO."
  }
}

variable "sign_up_notice_email" {
  description = "NH-396: Naleko's own address for the notice, used only when sign_up_notice_mode is NALEKO."
  type        = string
  default     = ""
}

variable "person_check_mode" {
  description = "NH-396: TURNSTILE (the default) asks the real provider; TEST accepts only the word test-pass and is refused by the function when ENVIRONMENT is prod."
  type        = string
  default     = "TURNSTILE"

  validation {
    condition     = contains(["TURNSTILE", "TEST"], var.person_check_mode)
    error_message = "person_check_mode must be TURNSTILE or TEST."
  }
}

variable "turnstile_secret_arn" {
  description = "NH-396: the Secrets Manager secret holding the person check provider's key (production). The default names a secret that does not exist, so nothing can be read until prod sets it."
  type        = string
  default     = "arn:aws:secretsmanager:af-south-1:000000000000:secret:naleko-turnstile-not-set"
}

variable "sign_up_test_code" {
  description = "NH-396: whether signUpStart's answer carries the code for a new blackhole address (the dev tests). Never true in prod."
  type        = bool
  default     = false
}

variable "sign_up_daily_companies" {
  description = "NH-396: companies made by self sign-up in one South African day."
  type        = number
  default     = 20
}

variable "sign_up_daily_emails" {
  description = "NH-396: sign-up emails (codes and already-have-an-account) sent in one South African day."
  type        = number
  default     = 200
}

variable "sign_up_terms_version" {
  description = "NH-396: the version of the terms the sign-up form shows; stored on the company card and its history."
  type        = string
  default     = "2026-12-a"
}

# The secret that makes the stored connection hash a keyed one. Made by Terraform; never in the repository.
resource "random_password" "sign_up_ip_secret" {
  length  = 48
  special = false
}

# ---------------------------------------------------------------------------------------------------- signUpStart
resource "aws_iam_role" "sign_up_start" {
  name        = "naleko-signUpStart-role"
  description = "Execution role for signUpStart Lambda (NH-396)"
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

resource "aws_iam_role_policy" "sign_up_start" {
  name = "naleko-signUpStart-policy"
  role = aws_iam_role.sign_up_start.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/signUpStart:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        # The waiting note, the connection count and the day's count: nothing else in the company list.
        Sid      = "SignUpRows"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem"]
        Resource = aws_dynamodb_table.tenants.arn
        Condition = {
          "ForAllValues:StringLike" = { "dynamodb:LeadingKeys" = ["SIGNUP#*", "SIGNUPIP#*", "SIGNUPDAY#*"] }
        }
      },
      {
        Sid      = "KnownAddress"
        Effect   = "Allow"
        Action   = ["cognito-idp:AdminGetUser"]
        Resource = aws_cognito_user_pool.naleko_dev.arn
      },
      {
        Sid      = "PersonCheckSecret"
        Effect   = "Allow"
        Action   = ["secretsmanager:GetSecretValue"]
        Resource = var.turnstile_secret_arn
      },
    ]
  })
}

resource "aws_lambda_function" "sign_up_start" {
  function_name = "signUpStart"
  role          = aws_iam_role.sign_up_start.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 256
  timeout       = 20
  architectures = ["x86_64"]

  environment {
    variables = {
      TENANTS_TABLE           = aws_dynamodb_table.tenants.name
      COGNITO_POOL_ID         = aws_cognito_user_pool.naleko_dev.id
      APP_URL                 = var.app_url
      POSTMARK_API_TOKEN      = data.aws_ssm_parameter.postmark_token.value
      POSTMARK_SENDER_EMAIL   = var.sender_email
      ENVIRONMENT             = var.environment
      SELF_SIGN_UP            = var.self_sign_up
      SIGN_UP_EMAIL_MODE      = var.sign_up_email_mode
      SIGN_UP_TEST_CODE       = var.sign_up_test_code ? "true" : "false"
      PERSON_CHECK_MODE       = var.person_check_mode
      TURNSTILE_SECRET_ARN    = var.turnstile_secret_arn
      SIGN_UP_DAILY_EMAILS    = tostring(var.sign_up_daily_emails)
      SIGN_UP_DAILY_COMPANIES = tostring(var.sign_up_daily_companies)
      SIGN_UP_TERMS_VERSION   = var.sign_up_terms_version
      SIGN_UP_IP_SECRET       = random_password.sign_up_ip_secret.result
    }
  }

  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/signUpStart"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = {
    Component = "Company"
    Ticket    = "NH-396"
  }
}

# ---------------------------------------------------------------------------------------------------- signUpConfirm
resource "aws_iam_role" "sign_up_confirm" {
  name        = "naleko-signUpConfirm-role"
  description = "Execution role for signUpConfirm Lambda (NH-396)"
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

resource "aws_iam_role_policy" "sign_up_confirm" {
  name = "naleko-signUpConfirm-policy"
  role = aws_iam_role.sign_up_confirm.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/signUpConfirm:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "SignUpRows"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem"]
        Resource = aws_dynamodb_table.tenants.arn
        Condition = {
          "ForAllValues:StringLike" = { "dynamodb:LeadingKeys" = ["SIGNUP#*", "SIGNUPDAY#*"] }
        }
      },
      {
        Sid      = "AskCompanyFunction"
        Effect   = "Allow"
        Action   = ["lambda:InvokeFunction"]
        Resource = aws_lambda_function.self_sign_up_company.arn
      },
    ]
  })
}

resource "aws_lambda_function" "sign_up_confirm" {
  function_name = "signUpConfirm"
  role          = aws_iam_role.sign_up_confirm.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 256
  timeout       = 29
  architectures = ["x86_64"]

  environment {
    variables = {
      TENANTS_TABLE           = aws_dynamodb_table.tenants.name
      ENVIRONMENT             = var.environment
      SELF_SIGN_UP            = var.self_sign_up
      SIGN_UP_DAILY_EMAILS    = tostring(var.sign_up_daily_emails)
      SIGN_UP_DAILY_COMPANIES = tostring(var.sign_up_daily_companies)
      SELF_SIGN_UP_FUNCTION   = aws_lambda_function.self_sign_up_company.function_name
    }
  }

  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/signUpConfirm"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = {
    Component = "Company"
    Ticket    = "NH-396"
  }
}

# ---------------------------------------------------------------------------------------------------- selfSignUpCompany (no web address)
resource "aws_iam_role" "self_sign_up_company" {
  name        = "naleko-selfSignUpCompany-role"
  description = "Execution role for selfSignUpCompany Lambda (NH-396)"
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

resource "aws_iam_role_policy" "self_sign_up_company" {
  name = "naleko-selfSignUpCompany-policy"
  role = aws_iam_role.self_sign_up_company.name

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
        # The waiting note (claimed once) and the day's company count.
        Sid      = "SignUpRows"
        Effect   = "Allow"
        Action   = ["dynamodb:UpdateItem"]
        Resource = aws_dynamodb_table.tenants.arn
        Condition = {
          "ForAllValues:StringLike" = { "dynamodb:LeadingKeys" = ["SIGNUP#*", "SIGNUPDAY#*"] }
        }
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
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/selfSignUpCompany:*"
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

resource "aws_lambda_function" "self_sign_up_company" {
  function_name = "selfSignUpCompany"
  role          = aws_iam_role.self_sign_up_company.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 256
  timeout       = 25
  architectures = ["x86_64"]

  environment {
    variables = {
      TENANTS_TABLE           = aws_dynamodb_table.tenants.name
      COGNITO_POOL_ID         = aws_cognito_user_pool.naleko_dev.id
      APP_URL                 = var.app_url
      INVITES_TABLE           = aws_dynamodb_table.employee_invites.name
      POSTMARK_API_TOKEN      = data.aws_ssm_parameter.postmark_token.value
      POSTMARK_SENDER_EMAIL   = var.sender_email
      ENVIRONMENT             = var.environment
      SELF_SIGN_UP            = var.self_sign_up
      SIGN_UP_NOTICE_MODE     = var.sign_up_notice_mode
      SIGN_UP_NOTICE_EMAIL    = var.sign_up_notice_email
      SIGN_UP_DAILY_COMPANIES = tostring(var.sign_up_daily_companies)
    }
  }

  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/selfSignUpCompany"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = {
    Component = "Company"
    Ticket    = "NH-396"
  }
}

# ---------------------------------------------------------------------------------------------------- the two public routes (not selfSignUpCompany)
resource "aws_apigatewayv2_integration" "sign_up_start" {
  api_id                 = aws_apigatewayv2_api.employees_api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.sign_up_start.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "sign_up_start" {
  api_id    = aws_apigatewayv2_api.employees_api.id
  route_key = "POST /v1/sign-up/start"
  target    = "integrations/${aws_apigatewayv2_integration.sign_up_start.id}"
}

resource "aws_lambda_permission" "sign_up_start" {
  statement_id  = "AllowEmployeesAPIInvokeSignUpStart"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.sign_up_start.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.employees_api.execution_arn}/*/*/v1/sign-up/start"
}

resource "aws_apigatewayv2_integration" "sign_up_confirm" {
  api_id                 = aws_apigatewayv2_api.employees_api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.sign_up_confirm.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "sign_up_confirm" {
  api_id    = aws_apigatewayv2_api.employees_api.id
  route_key = "POST /v1/sign-up/confirm"
  target    = "integrations/${aws_apigatewayv2_integration.sign_up_confirm.id}"
}

resource "aws_lambda_permission" "sign_up_confirm" {
  statement_id  = "AllowEmployeesAPIInvokeSignUpConfirm"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.sign_up_confirm.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.employees_api.execution_arn}/*/*/v1/sign-up/confirm"
}
