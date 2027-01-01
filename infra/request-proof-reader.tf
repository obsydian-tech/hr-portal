# NH-379 (ER-15) step A: Batsi reads the proof on a change request. The people stream puts request.created on the onboarding bus; this
# rule hands it to readRequestProof, which saves a short result on the request (batsi_line) for HR. No API route, no event, no email.
# The AI rights (Textract and the model) are not here: they come with step C, after Iggie's yes. Until then AI_CALLS_ENABLED is the text
# "false" (var.proof_reader_ai_enabled), so only test logins reach the end, as SKIPPED, with nothing sent to any AI.
# Spec: onboarding-cards/specs/NH-379.md D-379.2 to D-379.5, section 7.

resource "aws_sqs_queue" "read_request_proof_failed" {
  name                      = "naleko-read-request-proof-failed"
  message_retention_seconds = 1209600 # 14 days
  sqs_managed_sse_enabled   = true

  tags = { Ticket = "NH-379" }
}

resource "aws_iam_role" "read_request_proof" {
  name        = "naleko-readRequestProof-role"
  description = "Execution role for readRequestProof Lambda (NH-379)"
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

resource "aws_iam_role_policy" "read_request_proof" {
  name = "naleko-readRequestProof-policy"
  role = aws_iam_role.read_request_proof.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/readRequestProof:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        # The request and the person are read in their own partition only.
        Sid      = "ReadPerson"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:Query"]
        Resource = aws_dynamodb_table.core_people.arn
        Condition = {
          "ForAllValues:StringLike" = { "dynamodb:LeadingKeys" = ["TENANT#*#PERSON#*"] }
        }
      },
      {
        # Only batsi_line is written, on a request that is still waiting; nothing is returned.
        Sid      = "WriteBatsiLine"
        Effect   = "Allow"
        Action   = ["dynamodb:UpdateItem"]
        Resource = aws_dynamodb_table.core_people.arn
        Condition = {
          "ForAllValues:StringLike"   = { "dynamodb:LeadingKeys" = ["TENANT#*#PERSON#*"] }
          "ForAllValues:StringEquals" = { "dynamodb:Attributes" = ["pk", "sk", "tenant_id", "request_status", "batsi_line"] }
          StringEqualsIfExists        = { "dynamodb:ReturnValues" = "NONE" }
        }
      },
      {
        # The company's Ask Batsi switch.
        Sid      = "CompanySwitch"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = aws_dynamodb_table.tenants.arn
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
        Sid      = "KmsCompanies"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:DescribeKey"]
        Resource = module.kms_pii.key_arn
        Condition = {
          StringEquals = {
            "kms:ViaService"                               = "dynamodb.${var.aws_region}.amazonaws.com"
            "kms:EncryptionContext:aws:dynamodb:tableName" = aws_dynamodb_table.tenants.name
          }
        }
      },
      {
        # The proof file, read only.
        Sid      = "ProofFile"
        Effect   = "Allow"
        Action   = ["s3:GetObject"]
        Resource = "${aws_s3_bucket.document_uploads.arn}/person-requests/*"
      },
      {
        # The bucket uses a Bucket Key, so the key call names the bucket, not the file.
        Sid      = "KmsProofFile"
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
        # The asked number, opened with the company and the person as its context, and nothing else.
        Sid      = "KmsAskedValue"
        Effect   = "Allow"
        Action   = ["kms:Decrypt"]
        Resource = module.kms_pii.key_arn
        Condition = {
          "ForAllValues:StringEquals" = { "kms:EncryptionContextKeys" = ["tenant_id", "person_id"] }
          Null                        = { "kms:EncryptionContext:tenant_id" = "false", "kms:EncryptionContext:person_id" = "false" }
        }
      },
      {
        Sid      = "FailureQueue"
        Effect   = "Allow"
        Action   = ["sqs:SendMessage"]
        Resource = aws_sqs_queue.read_request_proof_failed.arn
      },
    ]
  })
}

resource "aws_lambda_function" "read_request_proof" {
  function_name = "readRequestProof"
  role          = aws_iam_role.read_request_proof.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 512
  timeout       = 100
  architectures = ["x86_64"]

  environment {
    variables = {
      CORE_PEOPLE_TABLE = aws_dynamodb_table.core_people.name
      TENANTS_TABLE     = aws_dynamodb_table.tenants.name
      UPLOAD_BUCKET     = local.document_uploads_bucket
      KMS_KEY_ARN       = module.kms_pii.key_arn
      AI_CALLS_ENABLED  = var.proof_reader_ai_enabled ? "true" : "false"
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/readRequestProof"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = { Component = "EmployeeRecord", Ticket = "NH-379" }
}

# A failure before the claim is retried once, then the event goes to the failure queue instead of being dropped.
resource "aws_lambda_function_event_invoke_config" "read_request_proof" {
  function_name          = aws_lambda_function.read_request_proof.function_name
  maximum_retry_attempts = 1

  destination_config {
    on_failure {
      destination = aws_sqs_queue.read_request_proof_failed.arn
    }
  }
}

resource "aws_cloudwatch_event_rule" "read_request_proof" {
  name           = "naleko-read-request-proof"
  description    = "request.created from the people stream: Batsi reads the proof (NH-379)"
  event_bus_name = aws_cloudwatch_event_bus.naleko_onboarding.name

  event_pattern = jsonencode({
    source        = ["naleko.people"]
    "detail-type" = ["request.created"]
  })

  state = "ENABLED"

  tags = { Ticket = "NH-379", Component = "EmployeeRecord" }
}

resource "aws_cloudwatch_event_target" "read_request_proof" {
  rule           = aws_cloudwatch_event_rule.read_request_proof.name
  event_bus_name = aws_cloudwatch_event_bus.naleko_onboarding.name
  target_id      = "readRequestProof"
  arn            = aws_lambda_function.read_request_proof.arn
}

resource "aws_lambda_permission" "read_request_proof" {
  statement_id  = "AllowOnboardingBusInvokeReadRequestProof"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.read_request_proof.function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.read_request_proof.arn
}

resource "aws_cloudwatch_metric_alarm" "read_request_proof_failed" {
  alarm_name          = "naleko-read-request-proof-failed"
  alarm_description   = "A proof reading event failed both tries: it is in the failure queue (NH-379)"
  namespace           = "AWS/SQS"
  metric_name         = "ApproximateNumberOfMessagesVisible"
  dimensions          = { QueueName = aws_sqs_queue.read_request_proof_failed.name }
  statistic           = "Maximum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"

  alarm_actions = module.alarms[*].sns_topic_arn
  ok_actions    = module.alarms[*].sns_topic_arn
}
