# NH-375 (ER-11) step A: upload current staff.
# peopleUpload: POST /v1/people/uploads/check, POST /v1/people/uploads and GET /v1/people/uploads/current on the employees API (HR only).
# peopleUploadSave: saves one batch of an upload from a FIFO queue (one batch at a time per upload, at most two saving jobs in the account).

# ---------------------------------------------------------------- the queue

resource "aws_sqs_queue" "people_upload_dlq" {
  name                        = "naleko-people-upload-dlq.fifo"
  fifo_queue                  = true
  message_retention_seconds   = 345600 # 4 days: it holds contact details
  sqs_managed_sse_enabled     = true
  content_based_deduplication = false

  tags = { Ticket = "NH-375" }
}

resource "aws_sqs_queue" "people_upload" {
  name                        = "naleko-people-upload.fifo"
  fifo_queue                  = true
  content_based_deduplication = false
  visibility_timeout_seconds  = 360
  message_retention_seconds   = 86400
  sqs_managed_sse_enabled     = true

  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.people_upload_dlq.arn
    maxReceiveCount     = 3
  })

  tags = { Ticket = "NH-375" }
}

resource "aws_cloudwatch_metric_alarm" "people_upload_dlq_not_empty" {
  alarm_name          = "naleko-people-upload-dlq-not-empty"
  alarm_description   = "A batch of an uploaded staff file failed every retry (NH-375)"
  namespace           = "AWS/SQS"
  metric_name         = "ApproximateNumberOfMessagesVisible"
  dimensions          = { QueueName = aws_sqs_queue.people_upload_dlq.name }
  statistic           = "Maximum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"

  alarm_actions = module.alarms[*].sns_topic_arn
  ok_actions    = module.alarms[*].sns_topic_arn
}

# ---------------------------------------------------------------- peopleUpload

resource "aws_iam_role" "people_upload" {
  name        = "naleko-peopleUpload-role"
  description = "Execution role for peopleUpload Lambda (NH-375)"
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

resource "aws_iam_role_policy" "people_upload" {
  name = "naleko-peopleUpload-policy"
  role = aws_iam_role.people_upload.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/peopleUpload:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "ReadCompanyPeople"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "${aws_dynamodb_table.core_people.arn}/index/by_company"
      },
      {
        Sid      = "UploadItemsOnly"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem"]
        Resource = aws_dynamodb_table.core_people.arn
        Condition = {
          "ForAllValues:StringLike" = { "dynamodb:LeadingKeys" = ["TENANT#*#UPLOAD#*"] }
        }
      },
      {
        Sid      = "ReadOnboardingEmails"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "${aws_dynamodb_table.employees.arn}/index/tenant-index"
      },
      {
        # The Founding client's older onboarding rows carry no company and are in no index (companyRows reads them with a Scan and the company filter).
        Sid      = "ReadLegacyOnboardingEmails"
        Effect   = "Allow"
        Action   = ["dynamodb:Scan"]
        Resource = aws_dynamodb_table.employees.arn
      },
      {
        Sid      = "QueueBatches"
        Effect   = "Allow"
        Action   = ["sqs:SendMessage"]
        Resource = aws_sqs_queue.people_upload.arn
      },
      {
        Sid      = "KmsPeopleAndEmployees"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:GenerateDataKey", "kms:DescribeKey"]
        Resource = module.kms_pii.key_arn
        Condition = {
          StringEquals = {
            "kms:ViaService"                               = "dynamodb.${var.aws_region}.amazonaws.com"
            "kms:EncryptionContext:aws:dynamodb:tableName" = [aws_dynamodb_table.core_people.name, aws_dynamodb_table.employees.name]
          }
        }
      },
    ]
  })
}

resource "aws_lambda_function" "people_upload" {
  function_name = "peopleUpload"
  role          = aws_iam_role.people_upload.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 512
  timeout       = 30
  architectures = ["x86_64"]

  environment {
    variables = {
      CORE_PEOPLE_TABLE = aws_dynamodb_table.core_people.name
      EMPLOYEES_TABLE   = aws_dynamodb_table.employees.name
      UPLOAD_QUEUE_URL  = aws_sqs_queue.people_upload.url
      LEGACY_TENANT_ID  = var.legacy_tenant_id
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/peopleUpload"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = { Component = "EmployeeRecord", Ticket = "NH-375" }
}

resource "aws_apigatewayv2_integration" "people_upload" {
  api_id                 = aws_apigatewayv2_api.employees_api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.people_upload.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "people_upload_check" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "POST /v1/people/uploads/check"
  target             = "integrations/${aws_apigatewayv2_integration.people_upload.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "people_upload_add" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "POST /v1/people/uploads"
  target             = "integrations/${aws_apigatewayv2_integration.people_upload.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "people_upload_current" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "GET /v1/people/uploads/current"
  target             = "integrations/${aws_apigatewayv2_integration.people_upload.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_lambda_permission" "people_upload" {
  statement_id  = "AllowEmployeesAPIInvokePeopleUpload"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.people_upload.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.employees_api.execution_arn}/*/*"
}

# ---------------------------------------------------------------- peopleUploadSave

resource "aws_iam_role" "people_upload_save" {
  name        = "naleko-peopleUploadSave-role"
  description = "Execution role for peopleUploadSave Lambda (NH-375)"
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

resource "aws_iam_role_policy" "people_upload_save" {
  name = "naleko-peopleUploadSave-policy"
  role = aws_iam_role.people_upload_save.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/peopleUploadSave:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "WritePeople"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem"]
        Resource = aws_dynamodb_table.core_people.arn
        Condition = {
          "ForAllValues:StringLike" = {
            "dynamodb:LeadingKeys" = ["TENANT#*#PERSON#*", "TENANT#*#UPLOAD#*"]
          }
        }
      },
      {
        Sid      = "ReadQueue"
        Effect   = "Allow"
        Action   = ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:GetQueueAttributes"]
        Resource = aws_sqs_queue.people_upload.arn
      },
      {
        Sid      = "KmsCorePeople"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:GenerateDataKey", "kms:DescribeKey"]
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

resource "aws_lambda_function" "people_upload_save" {
  function_name = "peopleUploadSave"
  role          = aws_iam_role.people_upload_save.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 256
  timeout       = 60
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
    log_group  = "/aws/lambda/peopleUploadSave"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = { Component = "EmployeeRecord", Ticket = "NH-375" }
}

resource "aws_lambda_event_source_mapping" "people_upload_save" {
  event_source_arn        = aws_sqs_queue.people_upload.arn
  function_name           = aws_lambda_function.people_upload_save.arn
  batch_size              = 1
  function_response_types = ["ReportBatchItemFailures"]

  scaling_config {
    maximum_concurrency = 2
  }
}
