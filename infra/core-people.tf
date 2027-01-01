# NH-365 (ER-01): the new employee record store. One table, seven indexes, a change stream and its handler.
# Keys follow the tenancy rule: pk = TENANT#<company>#PERSON#<id> (lambda/shared/people-items.mjs builds every item).

resource "aws_dynamodb_table" "core_people" {
  name                        = "naleko-people-${var.environment}-core-people"
  billing_mode                = "PAY_PER_REQUEST"
  hash_key                    = "pk"
  range_key                   = "sk"
  deletion_protection_enabled = true
  stream_enabled              = true
  stream_view_type            = "NEW_AND_OLD_IMAGES"

  attribute {
    name = "pk"
    type = "S"
  }
  attribute {
    name = "sk"
    type = "S"
  }
  attribute {
    name = "tenant_id"
    type = "S"
  }
  attribute {
    name = "list_key"
    type = "S"
  }
  attribute {
    name = "mgr_key"
    type = "S"
  }
  attribute {
    name = "req_open"
    type = "S"
  }
  attribute {
    name = "due"
    type = "S"
  }
  attribute {
    name = "due_at"
    type = "S"
  }
  attribute {
    name = "user_sub"
    type = "S"
  }
  attribute {
    name = "bank_hash"
    type = "S"
  }
  attribute {
    name = "email_key"
    type = "S"
  }

  global_secondary_index {
    name               = "by_company"
    hash_key           = "tenant_id"
    range_key          = "list_key"
    projection_type    = "INCLUDE"
    non_key_attributes = ["kind", "person_id", "first_name", "last_name", "preferred_name", "status", "job_title", "department", "manager_id", "manager_name", "location", "start_date", "work_email", "staff_number", "work_type", "version"]
  }

  global_secondary_index {
    name               = "by_manager"
    hash_key           = "mgr_key"
    range_key          = "list_key"
    projection_type    = "INCLUDE"
    non_key_attributes = ["kind", "person_id", "first_name", "last_name", "preferred_name", "status", "job_title", "department", "manager_id", "manager_name", "location", "start_date", "work_email", "staff_number", "work_type", "version"]
  }

  global_secondary_index {
    name               = "open_requests"
    hash_key           = "tenant_id"
    range_key          = "req_open"
    projection_type    = "INCLUDE"
    non_key_attributes = ["kind", "person_id", "request_id", "request_type", "display_name", "created_at"]
  }

  # The one cross-company index: only the daily job (NH-371) reads it, and takes the company from each key's pk.
  global_secondary_index {
    name            = "due_dates"
    hash_key        = "due"
    range_key       = "due_at"
    projection_type = "KEYS_ONLY"
  }

  global_secondary_index {
    name            = "by_signin"
    hash_key        = "user_sub"
    range_key       = "tenant_id"
    projection_type = "KEYS_ONLY"
  }

  # NH-449: find a person by work email at sign-in. Only a PROFILE carries email_key, and the index holds keys only.
  global_secondary_index {
    name            = "by_work_email"
    hash_key        = "email_key"
    projection_type = "KEYS_ONLY"
  }

  global_secondary_index {
    name            = "bank_account"
    hash_key        = "tenant_id"
    range_key       = "bank_hash"
    projection_type = "KEYS_ONLY"
  }

  point_in_time_recovery {
    enabled = true
  }

  server_side_encryption {
    enabled     = true
    kms_key_arn = module.kms_pii.key_arn
  }

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_lambda_function" "people_change_stream" {
  function_name = "peopleChangeStream"
  role          = aws_iam_role.people_change_stream.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 256
  timeout       = 30
  architectures = ["x86_64"]

  environment {
    variables = {
      EVENT_BUS_NAME    = aws_cloudwatch_event_bus.naleko_onboarding.name
      CORE_PEOPLE_TABLE = aws_dynamodb_table.core_people.name
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/peopleChangeStream"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = { Component = "EmployeeRecord", Ticket = "NH-365" }
}

resource "aws_lambda_event_source_mapping" "people_change_stream" {
  event_source_arn                   = aws_dynamodb_table.core_people.stream_arn
  function_name                      = aws_lambda_function.people_change_stream.arn
  starting_position                  = "TRIM_HORIZON"
  batch_size                         = 10
  maximum_batching_window_in_seconds = 5
  bisect_batch_on_function_error     = true
  maximum_retry_attempts             = 5
  parallelization_factor             = 1
  function_response_types            = ["ReportBatchItemFailures"]

  destination_config {
    on_failure {
      destination_arn = aws_sqs_queue.people_stream_dlq.arn
    }
  }
}

resource "aws_sqs_queue" "people_stream_dlq" {
  name                      = "naleko-people-stream-dlq"
  message_retention_seconds = 1209600 # 14 days
  kms_master_key_id         = "alias/aws/sqs"

  tags = { Ticket = "NH-365" }
}

resource "aws_iam_role" "people_change_stream" {
  name        = "naleko-peopleChangeStream-role"
  description = "Execution role for peopleChangeStream Lambda (NH-365)"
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

resource "aws_iam_role_policy" "people_change_stream" {
  name = "naleko-peopleChangeStream-policy"
  role = aws_iam_role.people_change_stream.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/peopleChangeStream:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid    = "DynamoDBStream"
        Effect = "Allow"
        Action = [
          "dynamodb:GetRecords",
          "dynamodb:GetShardIterator",
          "dynamodb:DescribeStream",
          "dynamodb:ListStreams",
        ]
        Resource = aws_dynamodb_table.core_people.stream_arn
      },
      {
        Sid      = "KmsDecryptStream"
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
        # NH-371 step B: the manager-name refresh reads a manager's reports and updates manager_name on each.
        Sid      = "RefreshManagerName"
        Effect   = "Allow"
        Action   = ["dynamodb:UpdateItem"]
        Resource = aws_dynamodb_table.core_people.arn
      },
      {
        Sid      = "ReadReports"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "${aws_dynamodb_table.core_people.arn}/index/by_manager"
      },
      {
        Sid      = "PutPeopleEvents"
        Effect   = "Allow"
        Action   = ["events:PutEvents"]
        Resource = aws_cloudwatch_event_bus.naleko_onboarding.arn
      },
      {
        Sid      = "SqsDlq"
        Effect   = "Allow"
        Action   = ["sqs:SendMessage"]
        Resource = aws_sqs_queue.people_stream_dlq.arn
      },
    ]
  })
}

resource "aws_cloudwatch_metric_alarm" "people_stream_behind" {
  alarm_name          = "naleko-people-stream-behind"
  alarm_description   = "peopleChangeStream is more than an hour behind the core-people stream (NH-365); the stream trims after 24 hours"
  namespace           = "AWS/Lambda"
  metric_name         = "IteratorAge"
  dimensions          = { FunctionName = aws_lambda_function.people_change_stream.function_name }
  statistic           = "Maximum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 3600000
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"

  alarm_actions = module.alarms[*].sns_topic_arn
  ok_actions    = module.alarms[*].sns_topic_arn
}

resource "aws_cloudwatch_metric_alarm" "people_stream_dlq_not_empty" {
  alarm_name          = "naleko-people-stream-dlq-not-empty"
  alarm_description   = "A core-people stream batch failed every retry (NH-365)"
  namespace           = "AWS/SQS"
  metric_name         = "ApproximateNumberOfMessagesVisible"
  dimensions          = { QueueName = aws_sqs_queue.people_stream_dlq.name }
  statistic           = "Maximum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"

  alarm_actions = module.alarms[*].sns_topic_arn
  ok_actions    = module.alarms[*].sns_topic_arn
}
