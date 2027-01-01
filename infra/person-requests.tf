# NH-373 (ER-09): change requests. An employee asks HR to change a detail they cannot change alone (bank account, legal name, ID number,
# tax number, date of birth) with a proof file; HR approves or declines. Five functions on the employees API. Proof files live under
# person-requests/ in the upload bucket, never uploads/ (no OCR trigger, no AI).

resource "aws_lambda_function" "my_request_proof_link" {
  function_name = "myRequestProofLink"
  role          = aws_iam_role.my_request_proof_link.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 512
  timeout       = 30
  architectures = ["x86_64"]

  environment {
    variables = {
      CORE_PEOPLE_TABLE = aws_dynamodb_table.core_people.name
      UPLOAD_BUCKET     = local.document_uploads_bucket
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/myRequestProofLink"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = { Component = "EmployeeRecord", Ticket = "NH-373" }
}

resource "aws_iam_role" "my_request_proof_link" {
  name        = "naleko-myRequestProofLink-role"
  description = "Execution role for myRequestProofLink Lambda (NH-373)"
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

resource "aws_iam_role_policy" "my_request_proof_link" {
  name = "naleko-myRequestProofLink-policy"
  role = aws_iam_role.my_request_proof_link.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/myRequestProofLink:*"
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
        Resource = ["${aws_dynamodb_table.core_people.arn}/index/by_signin"]
      },
      {
        Sid      = "KmsCorePeople"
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
      {
        Sid      = "ProofUpload"
        Effect   = "Allow"
        Action   = ["s3:PutObject", "s3:PutObjectTagging"]
        Resource = "${aws_s3_bucket.document_uploads.arn}/person-requests/*"
      },
      {
        Sid      = "KmsProofUpload"
        Effect   = "Allow"
        Action   = ["kms:GenerateDataKey"]
        Resource = module.kms_pii.key_arn
        Condition = {
          StringEquals = {
            "kms:ViaService"                   = "s3.${var.aws_region}.amazonaws.com"
            "kms:EncryptionContext:aws:s3:arn" = aws_s3_bucket.document_uploads.arn
          }
        }
      },
    ]
  })
}

resource "aws_apigatewayv2_integration" "my_request_proof_link" {
  api_id                 = aws_apigatewayv2_api.employees_api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.my_request_proof_link.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "my_request_proof_link" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "POST /v1/me/requests/proof-link"
  target             = "integrations/${aws_apigatewayv2_integration.my_request_proof_link.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_lambda_permission" "my_request_proof_link" {
  statement_id  = "AllowEmployeesAPIInvokeMyRequestProofLink"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.my_request_proof_link.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.employees_api.execution_arn}/*/*"
}

resource "aws_lambda_function" "my_requests" {
  function_name = "myRequests"
  role          = aws_iam_role.my_requests.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 512
  timeout       = 30
  architectures = ["x86_64"]

  environment {
    variables = {
      CORE_PEOPLE_TABLE   = aws_dynamodb_table.core_people.name
      KMS_KEY_ARN         = module.kms_pii.key_arn
      UPLOAD_BUCKET       = local.document_uploads_bucket
      BANK_HASH_SECRET_ID = aws_secretsmanager_secret.bank_hash_key.name
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/myRequests"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = { Component = "EmployeeRecord", Ticket = "NH-373" }
}

resource "aws_iam_role" "my_requests" {
  name        = "naleko-myRequests-role"
  description = "Execution role for myRequests Lambda (NH-373)"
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

resource "aws_iam_role_policy" "my_requests" {
  name = "naleko-myRequests-policy"
  role = aws_iam_role.my_requests.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/myRequests:*"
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
        Sid      = "MyRequests"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem"]
        Resource = aws_dynamodb_table.core_people.arn
      },
      {
        Sid      = "BankHashKey"
        Effect   = "Allow"
        Action   = ["secretsmanager:GetSecretValue"]
        Resource = aws_secretsmanager_secret.bank_hash_key.arn
      },
      {
        Sid      = "KmsEncryptValue"
        Effect   = "Allow"
        Action   = ["kms:Encrypt"]
        Resource = module.kms_pii.key_arn
      },
      {
        Sid      = "KmsCorePeople"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:DescribeKey", "kms:GenerateDataKey"]
        Resource = module.kms_pii.key_arn
        Condition = {
          StringEquals = {
            "kms:ViaService"                               = "dynamodb.${var.aws_region}.amazonaws.com"
            "kms:EncryptionContext:aws:dynamodb:tableName" = aws_dynamodb_table.core_people.name
          }
        }
      },
      {
        Sid      = "ProofCheck"
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:PutObject", "s3:PutObjectTagging"]
        Resource = "${aws_s3_bucket.document_uploads.arn}/person-requests/*"
      },
      {
        Sid      = "KmsProofCheck"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:GenerateDataKey"]
        Resource = module.kms_pii.key_arn
        Condition = {
          StringEquals = {
            "kms:ViaService"                   = "s3.${var.aws_region}.amazonaws.com"
            "kms:EncryptionContext:aws:s3:arn" = aws_s3_bucket.document_uploads.arn
          }
        }
      },
    ]
  })
}

resource "aws_apigatewayv2_integration" "my_requests" {
  api_id                 = aws_apigatewayv2_api.employees_api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.my_requests.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "my_requests_list" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "GET /v1/me/requests"
  target             = "integrations/${aws_apigatewayv2_integration.my_requests.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "my_requests_create" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "POST /v1/me/requests"
  target             = "integrations/${aws_apigatewayv2_integration.my_requests.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "my_requests_cancel" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "POST /v1/me/requests/{request_id}/cancel"
  target             = "integrations/${aws_apigatewayv2_integration.my_requests.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_lambda_permission" "my_requests" {
  statement_id  = "AllowEmployeesAPIInvokeMyRequests"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.my_requests.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.employees_api.execution_arn}/*/*"
}

resource "aws_lambda_function" "person_requests_read" {
  function_name = "personRequestsRead"
  role          = aws_iam_role.person_requests_read.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 512
  timeout       = 30
  architectures = ["x86_64"]

  environment {
    variables = {
      CORE_PEOPLE_TABLE = aws_dynamodb_table.core_people.name
      EVENT_BUS_NAME    = aws_cloudwatch_event_bus.naleko_onboarding.name
      UPLOAD_BUCKET     = local.document_uploads_bucket
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/personRequestsRead"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = { Component = "EmployeeRecord", Ticket = "NH-373" }
}

resource "aws_iam_role" "person_requests_read" {
  name        = "naleko-personRequestsRead-role"
  description = "Execution role for personRequestsRead Lambda (NH-373)"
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

resource "aws_iam_role_policy" "person_requests_read" {
  name = "naleko-personRequestsRead-policy"
  role = aws_iam_role.person_requests_read.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/personRequestsRead:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "ReadRequests"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = [aws_dynamodb_table.core_people.arn, "${aws_dynamodb_table.core_people.arn}/index/open_requests", "${aws_dynamodb_table.core_people.arn}/index/bank_account"]
      },
      {
        Sid      = "ReadPerson"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = aws_dynamodb_table.core_people.arn
      },
      {
        Sid      = "KmsCorePeople"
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
      {
        Sid      = "KmsProofOpen"
        Effect   = "Allow"
        Action   = ["kms:Decrypt"]
        Resource = module.kms_pii.key_arn
        Condition = {
          StringEquals = {
            "kms:ViaService"                   = "s3.${var.aws_region}.amazonaws.com"
            "kms:EncryptionContext:aws:s3:arn" = aws_s3_bucket.document_uploads.arn
          }
        }
      },
      {
        Sid      = "AuditBus"
        Effect   = "Allow"
        Action   = ["events:PutEvents"]
        Resource = aws_cloudwatch_event_bus.naleko_onboarding.arn
      },
      {
        Sid      = "ProofOpen"
        Effect   = "Allow"
        Action   = ["s3:GetObject"]
        Resource = "${aws_s3_bucket.document_uploads.arn}/person-requests/*"
      },
    ]
  })
}

resource "aws_apigatewayv2_integration" "person_requests_read" {
  api_id                 = aws_apigatewayv2_api.employees_api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.person_requests_read.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "person_requests_read_list" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "GET /v1/people/requests"
  target             = "integrations/${aws_apigatewayv2_integration.person_requests_read.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "person_requests_read_one" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "GET /v1/people/{id}/requests/{request_id}"
  target             = "integrations/${aws_apigatewayv2_integration.person_requests_read.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "person_requests_read_proof_link" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "POST /v1/people/{id}/requests/{request_id}/proof-link"
  target             = "integrations/${aws_apigatewayv2_integration.person_requests_read.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_lambda_permission" "person_requests_read" {
  statement_id  = "AllowEmployeesAPIInvokePersonRequestsRead"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.person_requests_read.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.employees_api.execution_arn}/*/*"
}

resource "aws_lambda_function" "reveal_request_value" {
  function_name = "revealRequestValue"
  role          = aws_iam_role.reveal_request_value.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 512
  timeout       = 30
  architectures = ["x86_64"]

  environment {
    variables = {
      CORE_PEOPLE_TABLE = aws_dynamodb_table.core_people.name
      EVENT_BUS_NAME    = aws_cloudwatch_event_bus.naleko_onboarding.name
      KMS_KEY_ARN       = module.kms_pii.key_arn
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/revealRequestValue"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = { Component = "EmployeeRecord", Ticket = "NH-373" }
}

resource "aws_iam_role" "reveal_request_value" {
  name        = "naleko-revealRequestValue-role"
  description = "Execution role for revealRequestValue Lambda (NH-373)"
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

resource "aws_iam_role_policy" "reveal_request_value" {
  name = "naleko-revealRequestValue-policy"
  role = aws_iam_role.reveal_request_value.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/revealRequestValue:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "ReadAndRecord"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:Query", "dynamodb:ConditionCheckItem", "dynamodb:PutItem"]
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

resource "aws_apigatewayv2_integration" "reveal_request_value" {
  api_id                 = aws_apigatewayv2_api.employees_api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.reveal_request_value.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "reveal_request_value" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "POST /v1/people/{id}/requests/{request_id}/reveal"
  target             = "integrations/${aws_apigatewayv2_integration.reveal_request_value.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_lambda_permission" "reveal_request_value" {
  statement_id  = "AllowEmployeesAPIInvokeRevealRequestValue"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.reveal_request_value.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.employees_api.execution_arn}/*/*"
}

resource "aws_lambda_function" "person_request_decide" {
  function_name = "personRequestDecide"
  role          = aws_iam_role.person_request_decide.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 512
  timeout       = 30
  architectures = ["x86_64"]

  environment {
    variables = {
      CORE_PEOPLE_TABLE = aws_dynamodb_table.core_people.name
      UPLOAD_BUCKET     = local.document_uploads_bucket
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/personRequestDecide"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = { Component = "EmployeeRecord", Ticket = "NH-373" }
}

resource "aws_iam_role" "person_request_decide" {
  name        = "naleko-personRequestDecide-role"
  description = "Execution role for personRequestDecide Lambda (NH-373)"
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

resource "aws_iam_role_policy" "person_request_decide" {
  name = "naleko-personRequestDecide-policy"
  role = aws_iam_role.person_request_decide.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/personRequestDecide:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "Decide"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:Query", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:ConditionCheckItem"]
        Resource = aws_dynamodb_table.core_people.arn
      },
      {
        Sid      = "BankGuardIndex"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "${aws_dynamodb_table.core_people.arn}/index/bank_account"
      },
      {
        Sid      = "KmsCorePeople"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:DescribeKey", "kms:GenerateDataKey"]
        Resource = module.kms_pii.key_arn
        Condition = {
          StringEquals = {
            "kms:ViaService"                               = "dynamodb.${var.aws_region}.amazonaws.com"
            "kms:EncryptionContext:aws:dynamodb:tableName" = aws_dynamodb_table.core_people.name
          }
        }
      },
      {
        Sid      = "ProofClose"
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:PutObject", "s3:PutObjectTagging"]
        Resource = "${aws_s3_bucket.document_uploads.arn}/person-requests/*"
      },
      {
        Sid      = "KmsProofClose"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:GenerateDataKey"]
        Resource = module.kms_pii.key_arn
        Condition = {
          StringEquals = {
            "kms:ViaService"                   = "s3.${var.aws_region}.amazonaws.com"
            "kms:EncryptionContext:aws:s3:arn" = aws_s3_bucket.document_uploads.arn
          }
        }
      },
    ]
  })
}

resource "aws_apigatewayv2_integration" "person_request_decide" {
  api_id                 = aws_apigatewayv2_api.employees_api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.person_request_decide.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "person_request_decide" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "POST /v1/people/{id}/requests/{request_id}/decide"
  target             = "integrations/${aws_apigatewayv2_integration.person_request_decide.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_lambda_permission" "person_request_decide" {
  statement_id  = "AllowEmployeesAPIInvokePersonRequestDecide"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.person_request_decide.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.employees_api.execution_arn}/*/*"
}
