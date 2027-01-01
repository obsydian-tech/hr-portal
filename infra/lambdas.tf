# ---------------------------------------------------------------------------
# Lambda Functions
# Code source is managed outside Terraform (direct console/CI deploys).
# We track configuration only; filename/source_code_hash are ignored.
# NH-10: KMS_KEY_ARN injected into every Lambda that handles PII.
# ---------------------------------------------------------------------------

# Postmark API token — stored in SSM SecureString; never hardcoded in .tf files.
# To rotate: aws ssm put-parameter --name /naleko/postmark/api_token --value NEW_TOKEN
#            --type SecureString --overwrite --region af-south-1
data "aws_ssm_parameter" "postmark_token" {
  name            = "/naleko/postmark/api_token"
  with_decryption = true
}

locals {
  placeholder_zip = "${path.root}/../placeholder.zip"
}

resource "aws_lambda_function" "create_employee" {
  function_name = "createEmployee"
  role          = aws_iam_role.create_employee.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 256
  timeout       = 15
  architectures = ["x86_64"]

  environment {
    variables = {
      LEGACY_TENANT_ID      = var.legacy_tenant_id
      TENANTS_TABLE         = aws_dynamodb_table.tenants.name
      POSTMARK_API_TOKEN    = data.aws_ssm_parameter.postmark_token.value
      POSTMARK_SENDER_EMAIL = var.sender_email
      LOGIN_URL             = var.login_url
      # BE-15: the sign-in pool of this account, never a literal in the code.
      COGNITO_POOL_ID   = aws_cognito_user_pool.naleko_dev.id
      KMS_KEY_ARN       = module.kms_pii.key_arn
      EVENT_BUS_NAME    = aws_cloudwatch_event_bus.naleko_onboarding.name
      IDEMPOTENCY_TABLE = aws_dynamodb_table.idempotency_keys.name
      # NH-42: ARN injected so createEmployee can start the onboarding execution
      SFN_STATE_MACHINE_ARN = aws_sfn_state_machine.onboarding.arn
      # ONB-04: invite links
      APP_URL          = var.app_url
      INVITES_TABLE    = aws_dynamodb_table.employee_invites.name
      INVITE_TEST_LINK = var.environment == "dev" ? "true" : "false"
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/createEmployee"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

resource "aws_lambda_function" "get_employees" {
  function_name = "getEmployees"
  role          = aws_iam_role.get_employees.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 128
  timeout       = 30
  architectures = ["x86_64"]

  environment {
    variables = {
      LEGACY_TENANT_ID = var.legacy_tenant_id
      KMS_KEY_ARN      = module.kms_pii.key_arn
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/getEmployees"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

resource "aws_lambda_function" "upload_document_to_s3" {
  function_name = "uploadDocumentToS3"
  role          = aws_iam_role.upload_document_to_s3.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 512
  timeout       = 30
  architectures = ["x86_64"]

  environment {
    variables = merge({
      KMS_KEY_ARN       = module.kms_pii.key_arn
      IDEMPOTENCY_TABLE = aws_dynamodb_table.idempotency_keys.name
    }, local.upload_bucket_env)
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/uploadDocumentToS3"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

resource "aws_lambda_function" "process_document_ocr" {
  function_name = "processDocumentOCR"
  role          = aws_iam_role.process_document_ocr.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 512
  timeout       = 60
  architectures = ["x86_64"]

  environment {
    variables = {
      LEGACY_TENANT_ID = var.legacy_tenant_id
      KMS_KEY_ARN      = module.kms_pii.key_arn
      EVENT_BUS_NAME   = aws_cloudwatch_event_bus.naleko_onboarding.name
      # NH-42: read sfn_task_token from employee record to signal Step Functions
      EMPLOYEES_TABLE = aws_dynamodb_table.employees.name
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/processDocumentOCR"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

resource "aws_lambda_function" "get_document_verifications" {
  function_name = "getDocumentVerifications"
  role          = aws_iam_role.get_document_verifications.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 128
  timeout       = 30
  architectures = ["x86_64"]

  environment {
    variables = {
      LEGACY_TENANT_ID = var.legacy_tenant_id
      KMS_KEY_ARN      = module.kms_pii.key_arn
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/getDocumentVerifications"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

resource "aws_lambda_function" "get_single_document_verification" {
  function_name = "getSingleDocumentVerification"
  role          = aws_iam_role.get_single_document_verification.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 128
  timeout       = 30
  architectures = ["x86_64"]

  environment {
    variables = {
      LEGACY_TENANT_ID = var.legacy_tenant_id
      KMS_KEY_ARN      = module.kms_pii.key_arn
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/getSingleDocumentVerification"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

resource "aws_lambda_function" "get_employee_document_verifications" {
  function_name = "getEmployeeDocumentVerifications"
  role          = aws_iam_role.get_employee_document_verifications.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 128
  timeout       = 30
  architectures = ["x86_64"]

  environment {
    variables = {
      LEGACY_TENANT_ID = var.legacy_tenant_id
      KMS_KEY_ARN      = module.kms_pii.key_arn
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/getEmployeeDocumentVerifications"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

resource "aws_lambda_function" "review_document_verification" {
  function_name = "reviewDocumentVerification"
  role          = aws_iam_role.review_document_verification.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 256
  timeout       = 15
  architectures = ["x86_64"]

  environment {
    variables = {
      LEGACY_TENANT_ID    = var.legacy_tenant_id
      BANK_HASH_SECRET_ID = aws_secretsmanager_secret.bank_hash_key.name
      KMS_KEY_ARN         = module.kms_pii.key_arn
      EVENT_BUS_NAME      = aws_cloudwatch_event_bus.naleko_onboarding.name
      IDEMPOTENCY_TABLE   = aws_dynamodb_table.idempotency_keys.name
      ENVIRONMENT         = var.environment # BE-15: metric label, was a 'prod' fallback in code
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/reviewDocumentVerification"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

resource "aws_lambda_function" "get_document_presigned_url" {
  function_name = "getDocumentPresignedUrl"
  role          = aws_iam_role.get_document_presigned_url.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 128
  timeout       = 10
  architectures = ["x86_64"]

  environment {
    variables = merge({
      LEGACY_TENANT_ID = var.legacy_tenant_id
      KMS_KEY_ARN      = module.kms_pii.key_arn
    }, local.upload_bucket_env)
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/getDocumentPresignedUrl"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

# ─── NH-12: generateDocumentUploadUrl ───────────────────────────────────────
resource "aws_lambda_function" "generate_document_upload_url" {
  function_name = "generateDocumentUploadUrl"
  role          = aws_iam_role.generate_document_upload_url.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 128
  timeout       = 10
  architectures = ["x86_64"]

  environment {
    variables = merge({
      LEGACY_TENANT_ID = var.legacy_tenant_id
      KMS_KEY_ARN      = module.kms_pii.key_arn
    }, local.upload_bucket_env)
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/generateDocumentUploadUrl"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

# ─── NH-13: getEmployeeByEmail ────────────────────────────────────────────────
resource "aws_lambda_function" "get_employee_by_email" {
  function_name = "getEmployeeByEmail"
  role          = aws_iam_role.get_employee_by_email.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 128
  timeout       = 5
  architectures = ["x86_64"]

  environment {
    variables = {
      LEGACY_TENANT_ID = var.legacy_tenant_id
      KMS_KEY_ARN      = module.kms_pii.key_arn
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/getEmployeeByEmail"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

# ─── ONB-03: getHrPartners ───────────────────────────────────────────────────
resource "aws_lambda_function" "get_hr_partners" {
  function_name = "getHrPartners"
  role          = aws_iam_role.get_hr_partners.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 128
  timeout       = 10
  architectures = ["x86_64"]

  environment {
    variables = {
      LEGACY_TENANT_ID = var.legacy_tenant_id
      TENANTS_TABLE    = aws_dynamodb_table.tenants.name
      COGNITO_POOL_ID  = aws_cognito_user_pool.naleko_dev.id
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/getHrPartners"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

# ─── ONB-03: checkEmployeeEmail ──────────────────────────────────────────────
resource "aws_lambda_function" "check_employee_email" {
  function_name = "checkEmployeeEmail"
  role          = aws_iam_role.check_employee_email.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 128
  timeout       = 5
  architectures = ["x86_64"]

  environment {
    variables = {
      LEGACY_TENANT_ID = var.legacy_tenant_id
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/checkEmployeeEmail"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

# ─── NH-13: triggerExternalVerification ──────────────────────────────────────
resource "aws_lambda_function" "trigger_external_verification" {
  function_name = "triggerExternalVerification"
  role          = aws_iam_role.trigger_external_verification.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 128
  timeout       = 10
  architectures = ["x86_64"]

  environment {
    variables = {
      LEGACY_TENANT_ID = var.legacy_tenant_id
      KMS_KEY_ARN      = module.kms_pii.key_arn
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/triggerExternalVerification"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

# ─── NH-13-swagger: serveDocs (GET /docs + GET /openapi.yaml) ────────────────
resource "aws_lambda_function" "serve_docs" {
  function_name = "serveDocs"
  role          = aws_iam_role.serve_docs.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 128
  timeout       = 5
  architectures = ["x86_64"]

  environment {
    variables = {
      # Injected so Swagger UI HTML knows the full URL of /openapi.yaml
      API_ENDPOINT = aws_apigatewayv2_api.employees_api.api_endpoint
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/serveDocs"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}
# ─── NH-45: serveAgentManifest (serves api/agent-tools.json) ─────────────────
resource "aws_lambda_function" "serve_agent_manifest" {
  function_name = "serveAgentManifest"
  role          = aws_iam_role.serve_agent_manifest.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 128
  timeout       = 5
  architectures = ["x86_64"]

  # No env vars — reads bundled tools.json copied from api/agent-tools.json at deploy time

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/serveAgentManifest"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

# ─── NH-47: nalekoMcpServer (MCP HTTP+SSE via Lambda Function URL) ────────────
resource "aws_lambda_function" "naleko_mcp_server" {
  function_name = "nalekoMcpServer"
  role          = aws_iam_role.naleko_mcp_server.arn
  handler       = "lambda-handler.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 256
  timeout       = 30
  architectures = ["x86_64"]

  environment {
    variables = {
      AGENT_API_BASE = "https://${aws_apigatewayv2_api.agent_api.id}.execute-api.${var.aws_region}.amazonaws.com"
      # ONB-22: the key is read from its secret at run time (no key in a setting, none in Terraform state).
      AGENT_API_KEY_SECRET_NAME = aws_secretsmanager_secret.agent_api_key.name
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/nalekoMcpServer"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

# Lambda Function URL — RESPONSE_STREAM required for MCP HTTP+SSE transport
resource "aws_lambda_function_url" "naleko_mcp_server" {
  function_name      = aws_lambda_function.naleko_mcp_server.function_name
  authorization_type = "NONE"
  invoke_mode        = "RESPONSE_STREAM"

  cors {
    allow_credentials = false
    allow_origins     = ["*"]
    allow_methods     = ["GET", "POST"]
    allow_headers     = ["content-type", "x-api-key", "mcp-session-id"]
    max_age           = 300
  }
}

# Public-access resource-based policy for the Function URL (AuthType=NONE).
# AWS accounts created after ~2024 require BOTH InvokeFunctionUrl AND the legacy
# InvokeFunction action to allow anonymous callers — Block Public Access enforcement.
# In accounts where AWS adds this statement itself when the AuthType=NONE URL is
# created (pepla-dev), declaring it again fails with "already exists". Prod keeps
# managing the one it has.
resource "aws_lambda_permission" "naleko_mcp_server_url_public" {
  count = var.environment == "prod" ? 1 : 0

  statement_id           = "FunctionURLAllowPublicAccess"
  action                 = "lambda:InvokeFunctionUrl"
  function_name          = aws_lambda_function.naleko_mcp_server.function_name
  principal              = "*"
  function_url_auth_type = "NONE"
}

resource "aws_lambda_permission" "naleko_mcp_server_invoke_public" {
  statement_id  = "AllowPublicInvokeLegacy"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.naleko_mcp_server.function_name
  principal     = "*"
}

# ─── NH-40: summariseVerification (Bedrock Claude 3 Haiku — GET /v1/verifications/{id}/summary) ──
resource "aws_lambda_function" "summarise_verification" {
  function_name = "summariseVerification"
  role          = aws_iam_role.summarise_verification.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 256
  timeout       = 30 # Bedrock inference can take up to ~10s; 30s gives headroom
  architectures = ["x86_64"]

  environment {
    variables = {
      LEGACY_TENANT_ID    = var.legacy_tenant_id
      VERIFICATIONS_TABLE = aws_dynamodb_table.document_verification.name
      BEDROCK_MODEL_ID    = "global.anthropic.claude-haiku-4-5-20251001-v1:0"
      KMS_KEY_ARN         = module.kms_pii.key_arn
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/summariseVerification"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

# ─── NH-27: auditLogConsumer (EventBridge -> DynamoDB audit log) ─────────────
resource "aws_lambda_function" "audit_log_consumer" {
  function_name = "auditLogConsumer"
  role          = aws_iam_role.audit_log_consumer.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 128
  timeout       = 30
  architectures = ["x86_64"]

  environment {
    variables = {
      LEGACY_TENANT_ID = var.legacy_tenant_id
      AUDIT_TABLE_NAME = aws_dynamodb_table.onboarding_events.name
      EVENT_BUS_NAME   = aws_cloudwatch_event_bus.naleko_onboarding.name
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/auditLogConsumer"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

# ─── NH-41: classifyOnboardingRisk (Bedrock risk classifier) ─────────────────
resource "aws_lambda_function" "classify_onboarding_risk" {
  function_name = "classifyOnboardingRisk"
  role          = aws_iam_role.classify_onboarding_risk.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 256
  timeout       = 30 # Bedrock inference can take up to ~10s; 30s gives headroom
  architectures = ["x86_64"]

  environment {
    variables = {
      LEGACY_TENANT_ID    = var.legacy_tenant_id
      VERIFICATIONS_TABLE = aws_dynamodb_table.document_verification.name
      EMPLOYEES_TABLE     = aws_dynamodb_table.employees.name
      BEDROCK_MODEL_ID    = "global.anthropic.claude-haiku-4-5-20251001-v1:0"
      KMS_KEY_ARN         = module.kms_pii.key_arn
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/classifyOnboardingRisk"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

# ─── NH-notification-emails: sendNotificationEmail ───────────────────────────
# Triggered by EventBridge events: document.reviewed + onboarding.completed
# Sends Postmark emails to employees (PASSED/FAILED/onboarding complete) and HR (MANUAL_REVIEW)
resource "aws_lambda_function" "send_notification_email" {
  function_name = "sendNotificationEmail"
  role          = aws_iam_role.send_notification_email.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 128
  timeout       = 30
  architectures = ["x86_64"]

  environment {
    variables = {
      LEGACY_TENANT_ID      = var.legacy_tenant_id
      POSTMARK_API_TOKEN    = data.aws_ssm_parameter.postmark_token.value
      POSTMARK_SENDER_EMAIL = var.sender_email
      HR_EMAIL              = "ignecious@obsydiantechnologies.com"
      EMPLOYEES_TABLE       = aws_dynamodb_table.employees.name
      DOCUMENTS_TABLE       = aws_dynamodb_table.documents.name
      LOGIN_URL             = var.login_url
      TENANTS_TABLE         = aws_dynamodb_table.tenants.name
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/sendNotificationEmail"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}
# ─── NH-43: agentAuthorizer (HTTP API key Lambda authorizer) ─────────────────
resource "aws_lambda_function" "agent_api_authorizer" {
  function_name = "agentAuthorizer"
  role          = aws_iam_role.agent_api_authorizer.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 128
  timeout       = 5
  architectures = ["x86_64"]

  environment {
    variables = {
      AGENT_API_KEY_SECRET_NAME = aws_secretsmanager_secret.agent_api_key.name
      AGENT_TENANT_ID           = var.founding_tenant_id
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/agentAuthorizer"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

# ─── NH-43: getEmployee (single employee lookup for agent namespace) ──────────
resource "aws_lambda_function" "get_employee" {
  function_name = "getEmployee"
  role          = aws_iam_role.get_employee.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 128
  timeout       = 15
  architectures = ["x86_64"]

  environment {
    variables = {
      LEGACY_TENANT_ID = var.legacy_tenant_id
      EMPLOYEES_TABLE  = aws_dynamodb_table.employees.name
      KMS_KEY_ARN      = module.kms_pii.key_arn
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/getEmployee"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

# ─── NH-43: queryAuditLog (agent read of onboarding-events table) ─────────────
resource "aws_lambda_function" "query_audit_log" {
  function_name = "queryAuditLog"
  role          = aws_iam_role.query_audit_log.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 128
  timeout       = 15
  architectures = ["x86_64"]

  environment {
    variables = {
      LEGACY_TENANT_ID = var.legacy_tenant_id
      AUDIT_TABLE      = aws_dynamodb_table.onboarding_events.name
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/queryAuditLog"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

# ─── NH-55: getBatchRiskReport ────────────────────────────────────────────────
resource "aws_lambda_function" "get_batch_risk_report" {
  function_name = "getBatchRiskReport"
  role          = aws_iam_role.get_batch_risk_report.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 512
  timeout       = 60 # 34+ employees * up to 5 concurrent Bedrock calls; 60s safe ceiling
  architectures = ["x86_64"]

  environment {
    variables = {
      LEGACY_TENANT_ID    = var.legacy_tenant_id
      VERIFICATIONS_TABLE = aws_dynamodb_table.document_verification.name
      EMPLOYEES_TABLE     = aws_dynamodb_table.employees.name
      BEDROCK_MODEL_ID    = "anthropic.claude-haiku-4-5-20251001-v1:0"
      AWS_REGION_NAME     = var.aws_region
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/getBatchRiskReport"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

# ─── ONB-22: createProposal (an agent proposes Accept document) ───────────────────────────────────────────────────────────────────────
resource "aws_lambda_function" "create_proposal" {
  function_name = "createProposal"
  role          = aws_iam_role.create_proposal.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 128
  timeout       = 15
  architectures = ["x86_64"]

  environment {
    variables = {
      LEGACY_TENANT_ID      = var.legacy_tenant_id
      PENDING_ACTIONS_TABLE = aws_dynamodb_table.pending_actions.name
      EVENT_BUS_NAME        = aws_cloudwatch_event_bus.naleko_onboarding.name
      KMS_KEY_ARN           = module.kms_pii.key_arn
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/createProposal"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = { Component = "HITLGate", Ticket = "ONB-22" }
}

# ─── NH-73: approveAgentAction ────────────────────────────────────────────────────────────────────────────────────────────────────────
resource "aws_lambda_function" "approve_agent_action" {
  function_name = "approveAgentAction"
  role          = aws_iam_role.approve_agent_action.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 128
  timeout       = 30
  architectures = ["x86_64"]

  environment {
    variables = {
      LEGACY_TENANT_ID          = var.legacy_tenant_id
      PENDING_ACTIONS_TABLE     = aws_dynamodb_table.pending_actions.name
      AGENT_API_BASE_URL        = "https://${aws_apigatewayv2_api.agent_api.id}.execute-api.${var.aws_region}.amazonaws.com"
      AGENT_API_KEY_SECRET_NAME = aws_secretsmanager_secret.agent_api_key.name
      # ONB-22: the approver's decision runs through the real review function, and the answer is published.
      EVENT_BUS_NAME       = aws_cloudwatch_event_bus.naleko_onboarding.name
      REVIEW_FUNCTION_NAME = aws_lambda_function.review_document_verification.function_name
      # REC-10: an approved Recruitment proposal runs in this function, as the approver.
      RUN_FUNCTION_NAME = aws_lambda_function.run_approved_action.function_name
    }
  }

  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/approveAgentAction"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = { Component = "HITLGate", Ticket = "NH-73" }
}

# ---------------------------------------------------------------------------
# NH-77 — archiveAuditLog
# Triggered by DynamoDB Streams on naleko-agent-audit (INSERT only).
# Writes gzipped JSONL to S3 under year=/month=/day= Hive-style partitions.
# ---------------------------------------------------------------------------
resource "aws_lambda_function" "archive_audit_log" {
  function_name = "archiveAuditLog"
  role          = aws_iam_role.archive_audit_log.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 256
  timeout       = 60
  architectures = ["x86_64"]

  environment {
    variables = {
      AUDIT_ARCHIVE_BUCKET = aws_s3_bucket.audit_archive.bucket
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/archiveAuditLog"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = { Component = "AuditArchive", Ticket = "NH-77" }
}

# DynamoDB Streams trigger — INSERT events only (filter in Lambda, not here)
resource "aws_lambda_event_source_mapping" "archive_audit_log_stream" {
  event_source_arn                   = aws_dynamodb_table.agent_audit.stream_arn
  function_name                      = aws_lambda_function.archive_audit_log.arn
  starting_position                  = "TRIM_HORIZON"
  batch_size                         = 10
  maximum_batching_window_in_seconds = 30
  bisect_batch_on_function_error     = true

  destination_config {
    on_failure {
      destination_arn = aws_sqs_queue.archive_audit_log_dlq.arn
    }
  }

  function_response_types = ["ReportBatchItemFailures"]
}

# DLQ for failed archive batches
resource "aws_sqs_queue" "archive_audit_log_dlq" {
  name                      = "naleko-archive-audit-log-dlq"
  message_retention_seconds = 1209600 # 14 days
  kms_master_key_id         = "alias/aws/sqs"

  tags = { Ticket = "NH-77" }
}

# ─── NH-80: cognitoPostAuth ───────────────────────────────────────────────────
# Fires on every successful Cognito login. Bumps stage INVITED → ACTIVE.

resource "aws_lambda_function" "cognito_post_auth" {
  function_name = "cognitoPostAuth"
  role          = aws_iam_role.cognito_post_auth.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 128
  timeout       = 5
  architectures = ["x86_64"]

  environment {
    variables = {
      LEGACY_TENANT_ID        = var.legacy_tenant_id
      TENANTS_TABLE           = aws_dynamodb_table.tenants.name
      EMPLOYEES_TABLE         = "employees"
      TALENT_FLOW_USERS_TABLE = "talent-flow-users"
      CORE_PEOPLE_TABLE       = aws_dynamodb_table.core_people.name
    }
  }

  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/cognitoPostAuth"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = { Component = "Onboarding", Ticket = "NH-80" }
}

# Allow Cognito to invoke this Lambda
resource "aws_lambda_permission" "cognito_post_auth" {
  statement_id  = "AllowCognitoInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.cognito_post_auth.function_name
  principal     = "cognito-idp.amazonaws.com"
  source_arn    = aws_cognito_user_pool.naleko_dev.arn
}

# ─── ONB-04: lookupInvite ───────────────────────────────────────────────────
resource "aws_lambda_function" "lookup_invite" {
  function_name = "lookupInvite"
  role          = aws_iam_role.lookup_invite.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 128
  timeout       = 10
  architectures = ["x86_64"]

  environment {
    variables = {
      TENANTS_TABLE    = aws_dynamodb_table.tenants.name
      LEGACY_TENANT_ID = var.legacy_tenant_id
      INVITES_TABLE    = aws_dynamodb_table.employee_invites.name
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/lookupInvite"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

# ─── ONB-04: redeemInvite ───────────────────────────────────────────────────
resource "aws_lambda_function" "redeem_invite" {
  function_name = "redeemInvite"
  role          = aws_iam_role.redeem_invite.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 128
  timeout       = 10
  architectures = ["x86_64"]

  environment {
    variables = {
      LEGACY_TENANT_ID = var.legacy_tenant_id
      COGNITO_POOL_ID  = aws_cognito_user_pool.naleko_dev.id
      INVITES_TABLE    = aws_dynamodb_table.employee_invites.name
      TENANTS_TABLE    = aws_dynamodb_table.tenants.name
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/redeemInvite"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

# ─── ONB-05: getMyStart ─────────────────────────────────────────────────────────
resource "aws_lambda_function" "get_my_start" {
  function_name = "getMyStart"
  role          = aws_iam_role.get_my_start.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 128
  timeout       = 10
  architectures = ["x86_64"]

  environment {
    variables = {
      TENANTS_TABLE           = aws_dynamodb_table.tenants.name
      LEGACY_TENANT_ID        = var.legacy_tenant_id
      EMPLOYEES_TABLE         = "employees"
      EMPLOYEE_CONSENTS_TABLE = aws_dynamodb_table.employee_consents.name
      CONSENTS_TABLE          = aws_dynamodb_table.employee_consents.name
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/getMyStart"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

# ─── ONB-05: recordConsent ─────────────────────────────────────────────────────────
resource "aws_lambda_function" "record_consent" {
  function_name = "recordConsent"
  role          = aws_iam_role.record_consent.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 128
  timeout       = 10
  architectures = ["x86_64"]

  environment {
    variables = {
      TENANTS_TABLE           = aws_dynamodb_table.tenants.name
      LEGACY_TENANT_ID        = var.legacy_tenant_id
      EMPLOYEES_TABLE         = "employees"
      EMPLOYEE_CONSENTS_TABLE = aws_dynamodb_table.employee_consents.name
      CONSENTS_TABLE          = aws_dynamodb_table.employee_consents.name
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/recordConsent"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

# ─── ONB-06: getMyDocuments ─────────────────────────────────────────────────────
resource "aws_lambda_function" "get_my_documents" {
  function_name = "getMyDocuments"
  role          = aws_iam_role.get_my_documents.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 128
  timeout       = 10
  architectures = ["x86_64"]

  environment {
    variables = {
      LEGACY_TENANT_ID        = var.legacy_tenant_id
      EMPLOYEES_TABLE         = "employees"
      DOCUMENTS_TABLE         = "documents"
      EMPLOYEE_CONSENTS_TABLE = aws_dynamodb_table.employee_consents.name
      CONSENTS_TABLE          = aws_dynamodb_table.employee_consents.name
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/getMyDocuments"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

# ─── ONB-06: createMyUploadLink ─────────────────────────────────────────────────
resource "aws_lambda_function" "create_my_upload_link" {
  function_name = "createMyUploadLink"
  role          = aws_iam_role.create_my_upload_link.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 128
  timeout       = 10
  architectures = ["x86_64"]

  environment {
    variables = merge({
      LEGACY_TENANT_ID        = var.legacy_tenant_id
      EMPLOYEES_TABLE         = "employees"
      DOCUMENTS_TABLE         = "documents"
      EMPLOYEE_CONSENTS_TABLE = aws_dynamodb_table.employee_consents.name
      CONSENTS_TABLE          = aws_dynamodb_table.employee_consents.name
    }, local.upload_bucket_env)
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/createMyUploadLink"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

# ─── ONB-18: getInvite ──────────────────────────────────────────────────────
resource "aws_lambda_function" "get_invite" {
  function_name = "getInvite"
  role          = aws_iam_role.get_invite.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 128
  timeout       = 10
  architectures = ["x86_64"]

  environment {
    variables = {
      LEGACY_TENANT_ID = var.legacy_tenant_id
      INVITES_TABLE    = aws_dynamodb_table.employee_invites.name
    }
  }

  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/getInvite"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

# ─── ONB-18: resendInvite ───────────────────────────────────────────────────
resource "aws_lambda_function" "resend_invite" {
  function_name = "resendInvite"
  role          = aws_iam_role.resend_invite.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 256
  timeout       = 15
  architectures = ["x86_64"]

  environment {
    variables = {
      LEGACY_TENANT_ID      = var.legacy_tenant_id
      TENANTS_TABLE         = aws_dynamodb_table.tenants.name
      POSTMARK_API_TOKEN    = data.aws_ssm_parameter.postmark_token.value
      POSTMARK_SENDER_EMAIL = var.sender_email
      COGNITO_POOL_ID       = aws_cognito_user_pool.naleko_dev.id
      APP_URL               = var.app_url
      INVITES_TABLE         = aws_dynamodb_table.employee_invites.name
      INVITE_TEST_LINK      = var.environment == "dev" ? "true" : "false"
      SFN_STATE_MACHINE_ARN = aws_sfn_state_machine.onboarding.arn
    }
  }

  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/resendInvite"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

# ─── ONB-24: cognitoEmailSender and cognitoPostConfirmation ──────────────────
resource "aws_lambda_function" "cognito_email_sender" {
  function_name = "cognitoEmailSender"
  role          = aws_iam_role.cognito_email_sender.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 256
  timeout       = 10
  architectures = ["x86_64"]

  environment {
    variables = merge({
      KMS_KEY_ARN           = module.kms_pii.key_arn
      POSTMARK_API_TOKEN    = data.aws_ssm_parameter.postmark_token.value
      POSTMARK_SENDER_EMAIL = var.sender_email
      TENANTS_TABLE         = aws_dynamodb_table.tenants.name
    }, var.environment != "prod" ? { RESET_TEST_SINK_TABLE = aws_dynamodb_table.reset_test_sink[0].name } : {})
  }

  tracing_config { mode = local.lambda_tracing_mode }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

resource "aws_lambda_permission" "cognito_email_sender" {
  statement_id  = "AllowCognitoInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.cognito_email_sender.function_name
  principal     = "cognito-idp.amazonaws.com"
  source_arn    = aws_cognito_user_pool.naleko_dev.arn
}

resource "aws_lambda_function" "cognito_post_confirmation" {
  function_name = "cognitoPostConfirmation"
  role          = aws_iam_role.cognito_post_confirmation.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 128
  timeout       = 5
  architectures = ["x86_64"]

  tracing_config { mode = local.lambda_tracing_mode }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

resource "aws_lambda_permission" "cognito_post_confirmation" {
  statement_id  = "AllowCognitoInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.cognito_post_confirmation.function_name
  principal     = "cognito-idp.amazonaws.com"
  source_arn    = aws_cognito_user_pool.naleko_dev.arn
}

resource "aws_dynamodb_table" "reset_test_sink" {
  count        = var.environment != "prod" ? 1 : 0
  name         = "naleko-people-dev-reset-test-sink"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "email"

  deletion_protection_enabled = true

  attribute {
    name = "email"
    type = "S"
  }

  ttl {
    attribute_name = "expiresAt"
    enabled        = true
  }

  lifecycle {
    prevent_destroy = true
  }
}

# ─── TEN-01: tenantPreToken ───────────────────────────────────────────────────
resource "aws_lambda_function" "tenant_pre_token" {
  function_name = "tenantPreToken"
  role          = aws_iam_role.tenant_pre_token.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 128
  timeout       = 5
  architectures = ["x86_64"]

  environment {
    variables = {
      TENANTS_TABLE              = aws_dynamodb_table.tenants.name
      SIGN_IN_FALLBACK_TENANT_ID = var.sign_in_fallback_tenant_id
    }
  }

  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/tenantPreToken"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

resource "aws_lambda_permission" "tenant_pre_token" {
  statement_id  = "AllowCognitoInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.tenant_pre_token.function_name
  principal     = "cognito-idp.amazonaws.com"
  source_arn    = aws_cognito_user_pool.naleko_dev.arn
}

# ─── MOD-01: getCompanyModules ───────────────────────────────────────────────
resource "aws_lambda_function" "get_company_modules" {
  function_name = "getCompanyModules"
  role          = aws_iam_role.get_company_modules.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 128
  timeout       = 10
  architectures = ["x86_64"]

  environment {
    variables = {
      TENANTS_TABLE = aws_dynamodb_table.tenants.name
      # NH-393: the logos address, to build the company logo's two addresses.
      LOGO_BASE_URL = "https://${aws_cloudfront_distribution.company_logos.domain_name}"
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/getCompanyModules"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

# ─── TEN-06: userMigration ────────────────────────────────────────────────────
# Cognito calls it when a person is not in this pool yet: it checks the TalentFlow pool and keeps a pending row.
resource "aws_lambda_function" "user_migration" {
  function_name = "userMigration"
  role          = aws_iam_role.user_migration.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 128
  timeout       = 10
  architectures = ["x86_64"]

  environment {
    variables = {
      TENANTS_TABLE         = aws_dynamodb_table.tenants.name
      LEGACY_TENANT_ID      = var.founding_tenant_id
      TALENT_FLOW_POOL_ID   = var.talent_flow_user_pool_id
      TALENT_FLOW_CLIENT_ID = var.talent_flow_server_client_id
    }
  }

  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/userMigration"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }
}

resource "aws_lambda_permission" "user_migration" {
  statement_id  = "AllowCognitoInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.user_migration.function_name
  principal     = "cognito-idp.amazonaws.com"
  source_arn    = aws_cognito_user_pool.naleko_dev.arn
}

# ─── ONB-14: revealDocumentField (the one place a full ID or account number leaves, after the audit bus took the Show) ───
resource "aws_lambda_function" "reveal_document_field" {
  function_name = "revealDocumentField"
  role          = aws_iam_role.reveal_document_field.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 128
  timeout       = 15
  architectures = ["x86_64"]

  # reserved_concurrent_executions is omitted on purpose, as for every other Lambda (NH-71): the dev account limit is 10 and AWS
  # keeps at least 100 unreserved, so any reservation fails the apply. The route throttle in apigateway.tf (ONB-14 S-1) limits Shows.

  environment {
    variables = {
      LEGACY_TENANT_ID = var.legacy_tenant_id
      KMS_KEY_ARN      = module.kms_pii.key_arn
      EVENT_BUS_NAME   = aws_cloudwatch_event_bus.naleko_onboarding.name
      ENVIRONMENT      = var.environment
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/revealDocumentField"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash, last_modified]
  }
}
