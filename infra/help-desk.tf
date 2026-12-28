# NH-458 (HD-01): the HR help desk. One table, three functions, 49 calls on the employees API, the change feed, the leaver event, the daily
# timer, their failure queue and three error alarms. The two cleaning rules of its files are in infra/s3.tf (one list for that bucket).

resource "aws_dynamodb_table" "help_desk" {
  name                        = "naleko-people-${var.environment}-help-desk"
  billing_mode                = "PAY_PER_REQUEST"
  hash_key                    = "pk"
  range_key                   = "sk"
  deletion_protection_enabled = true
  stream_enabled              = true
  stream_view_type            = "KEYS_ONLY"

  attribute {
    name = "pk"
    type = "S"
  }
  attribute {
    name = "sk"
    type = "S"
  }
  attribute {
    name = "hr_pk"
    type = "S"
  }
  attribute {
    name = "hr_sk"
    type = "S"
  }
  attribute {
    name = "person_pk"
    type = "S"
  }
  attribute {
    name = "person_sk"
    type = "S"
  }
  attribute {
    name = "day_pk"
    type = "S"
  }
  attribute {
    name = "day_sk"
    type = "S"
  }

  global_secondary_index {
    name            = "hr_list"
    hash_key        = "hr_pk"
    range_key       = "hr_sk"
    projection_type = "ALL"
  }

  global_secondary_index {
    name            = "by_person"
    hash_key        = "person_pk"
    range_key       = "person_sk"
    projection_type = "ALL"
  }

  global_secondary_index {
    name            = "by_day"
    hash_key        = "day_pk"
    range_key       = "day_sk"
    projection_type = "KEYS_ONLY"
  }

  ttl {
    attribute_name = "expires_at"
    enabled        = true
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

  tags = { Component = "HelpDesk", Ticket = "NH-458" }
}


# ---------------------------------------------------------------- helpDeskMe

resource "aws_cloudwatch_log_group" "help_desk_me" {
  name              = "/aws/lambda/helpDeskMe"
  retention_in_days = 30
}

resource "aws_iam_role" "help_desk_me" {
  name        = "naleko-helpDeskMe-role"
  description = "Execution role for helpDeskMe Lambda (NH-458)"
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

resource "aws_iam_role_policy" "help_desk_me" {
  name = "naleko-helpDeskMe-policy"
  role = aws_iam_role.help_desk_me.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/helpDeskMe:*"
      },
      {
        Sid      = "KmsHelpDesk"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:DescribeKey", "kms:GenerateDataKey"]
        Resource = module.kms_pii.key_arn
        Condition = {
          StringEquals = {
            "kms:ViaService"                               = "dynamodb.${var.aws_region}.amazonaws.com"
            "kms:EncryptionContext:aws:dynamodb:tableName" = aws_dynamodb_table.help_desk.name
          }
        }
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
        Sid      = "KmsCompany"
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
        Sid      = "KmsFiles"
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
      {
        Sid      = "Company"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = aws_dynamodb_table.tenants.arn
        Condition = {
          "ForAllValues:StringLike" = {
            "dynamodb:LeadingKeys" = ["TENANT#*"]
          }
        }
      },
      {
        Sid      = "ReadLibrary"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:Query", "dynamodb:ConditionCheckItem"]
        Resource = aws_dynamodb_table.help_desk.arn
        Condition = {
          "ForAllValues:StringLike" = {
            "dynamodb:LeadingKeys" = ["TENANT#*#SETTINGS", "TENANT#*#ITEMS", "TENANT#*#ITEM#*", "TENANT#*#SEARCH"]
          }
        }
      },
      {
        Sid      = "Questions"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:Query", "dynamodb:ConditionCheckItem", "dynamodb:PutItem", "dynamodb:UpdateItem"]
        Resource = aws_dynamodb_table.help_desk.arn
        Condition = {
          "ForAllValues:StringLike" = {
            "dynamodb:LeadingKeys" = ["TENANT#*#Q#*", "TENANT#*#UPLOADS"]
          }
        }
      },
      {
        Sid      = "MailAndCounts"
        Effect   = "Allow"
        Action   = ["dynamodb:PutItem", "dynamodb:UpdateItem"]
        Resource = aws_dynamodb_table.help_desk.arn
        Condition = {
          "ForAllValues:StringLike" = {
            "dynamodb:LeadingKeys" = ["TENANT#*#MAIL", "TENANT#*#STATS"]
          }
          "StringEqualsIfExists" = {
            "dynamodb:ReturnValues" = "NONE"
          }
        }
      },
      {
        Sid      = "MyQuestions"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "${aws_dynamodb_table.help_desk.arn}/index/by_person"
        Condition = {
          "ForAllValues:StringLike" = {
            "dynamodb:LeadingKeys" = ["TENANT#*#ASKER#*"]
          }
        }
      },
      {
        Sid      = "FindMe"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "${aws_dynamodb_table.core_people.arn}/index/by_signin"
        Condition = {
          "ForAllValues:StringEquals" = {
            "dynamodb:Attributes" = ["pk", "sk", "user_sub", "tenant_id"]
          }
        }
      },
      {
        Sid      = "People"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = aws_dynamodb_table.core_people.arn
        Condition = {
          "ForAllValues:StringLike" = {
            "dynamodb:LeadingKeys" = ["TENANT#*#PERSON#*"]
          }
          "ForAllValues:StringEquals" = {
            "dynamodb:Attributes" = ["pk", "sk", "tenant_id", "kind", "person_id", "first_name", "last_name", "preferred_name", "status", "department", "user_sub"]
          }
          "StringEquals" = {
            "dynamodb:Select" = "SPECIFIC_ATTRIBUTES"
          }
        }
      },
      {
        Sid      = "Upload"
        Effect   = "Allow"
        Action   = ["s3:PutObject"]
        Resource = "${aws_s3_bucket.document_uploads.arn}/help-desk-incoming/*"
      },
      {
        Sid      = "Files"
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:PutObjectTagging"]
        Resource = "${aws_s3_bucket.document_uploads.arn}/help-desk/*"
      },
    ]
  })
}

resource "aws_lambda_function" "help_desk_me" {
  function_name = "helpDeskMe"
  role          = aws_iam_role.help_desk_me.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 512
  timeout       = 15
  architectures = ["x86_64"]

  environment {
    variables = {
      HELP_DESK_TABLE   = aws_dynamodb_table.help_desk.name
      CORE_PEOPLE_TABLE = aws_dynamodb_table.core_people.name
      TENANTS_TABLE     = aws_dynamodb_table.tenants.name
      UPLOAD_BUCKET     = local.document_uploads_bucket
      LEGACY_TENANT_ID  = var.legacy_tenant_id
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = "PassThrough" }

  logging_config {
    log_format = "JSON"
    log_group  = aws_cloudwatch_log_group.help_desk_me.name
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = { Component = "HelpDesk", Ticket = "NH-458" }
}

resource "aws_apigatewayv2_integration" "help_desk_me" {
  api_id                 = aws_apigatewayv2_api.employees_api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.help_desk_me.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_lambda_permission" "help_desk_me" {
  statement_id  = "AllowEmployeesAPIInvokeHelpDeskMe"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.help_desk_me.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.employees_api.execution_arn}/*/*"
}

resource "aws_cloudwatch_metric_alarm" "help_desk_me_errors" {
  alarm_name          = "naleko-helpDeskMe-errors"
  alarm_description   = "helpDeskMe failed (NH-458)"
  namespace           = "AWS/Lambda"
  metric_name         = "Errors"
  dimensions          = { FunctionName = aws_lambda_function.help_desk_me.function_name }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"

  alarm_actions = module.alarms[*].sns_topic_arn
  ok_actions    = module.alarms[*].sns_topic_arn
}


# ---------------------------------------------------------------- helpDeskHr

resource "aws_cloudwatch_log_group" "help_desk_hr" {
  name              = "/aws/lambda/helpDeskHr"
  retention_in_days = 30
}

resource "aws_iam_role" "help_desk_hr" {
  name        = "naleko-helpDeskHr-role"
  description = "Execution role for helpDeskHr Lambda (NH-458)"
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

resource "aws_iam_role_policy" "help_desk_hr" {
  name = "naleko-helpDeskHr-policy"
  role = aws_iam_role.help_desk_hr.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/helpDeskHr:*"
      },
      {
        Sid      = "KmsHelpDesk"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:DescribeKey", "kms:GenerateDataKey"]
        Resource = module.kms_pii.key_arn
        Condition = {
          StringEquals = {
            "kms:ViaService"                               = "dynamodb.${var.aws_region}.amazonaws.com"
            "kms:EncryptionContext:aws:dynamodb:tableName" = aws_dynamodb_table.help_desk.name
          }
        }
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
        Sid      = "KmsCompany"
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
        Sid      = "KmsFiles"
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
      {
        Sid      = "Company"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = aws_dynamodb_table.tenants.arn
        Condition = {
          "ForAllValues:StringLike" = {
            "dynamodb:LeadingKeys" = ["TENANT#*"]
          }
        }
      },
      {
        Sid      = "Rows"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:Query", "dynamodb:ConditionCheckItem", "dynamodb:PutItem", "dynamodb:UpdateItem"]
        Resource = aws_dynamodb_table.help_desk.arn
        Condition = {
          "ForAllValues:StringLike" = {
            "dynamodb:LeadingKeys" = ["TENANT#*#SETTINGS", "TENANT#*#ITEMS", "TENANT#*#ITEM#*", "TENANT#*#SEARCH", "TENANT#*#Q#*", "TENANT#*#QHR#*", "TENANT#*#UPLOADS", "TENANT#*#MAIL", "TENANT#*#STATS"]
          }
        }
      },
      {
        Sid      = "HrList"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "${aws_dynamodb_table.help_desk.arn}/index/hr_list"
        Condition = {
          "ForAllValues:StringLike" = {
            "dynamodb:LeadingKeys" = ["TENANT#*#STATE#*"]
          }
        }
      },
      {
        Sid      = "ByDay"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "${aws_dynamodb_table.help_desk.arn}/index/by_day"
        Condition = {
          "ForAllValues:StringLike" = {
            "dynamodb:LeadingKeys" = ["DAY#*"]
          }
        }
      },
      {
        Sid      = "Feed"
        Effect   = "Allow"
        Action   = ["dynamodb:GetRecords", "dynamodb:GetShardIterator", "dynamodb:DescribeStream", "dynamodb:ListStreams"]
        Resource = aws_dynamodb_table.help_desk.stream_arn
      },
      {
        Sid      = "FindMe"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "${aws_dynamodb_table.core_people.arn}/index/by_signin"
        Condition = {
          "ForAllValues:StringEquals" = {
            "dynamodb:Attributes" = ["pk", "sk", "user_sub", "tenant_id"]
          }
        }
      },
      {
        Sid      = "People"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = aws_dynamodb_table.core_people.arn
        Condition = {
          "ForAllValues:StringLike" = {
            "dynamodb:LeadingKeys" = ["TENANT#*#PERSON#*"]
          }
          "ForAllValues:StringEquals" = {
            "dynamodb:Attributes" = ["pk", "sk", "tenant_id", "kind", "person_id", "first_name", "last_name", "preferred_name", "status", "job_title", "department", "manager_id", "manager_name", "start_date", "work_type", "work_email", "user_sub", "end_date", "request_id", "request_type", "request_status", "created_at"]
          }
          "StringEquals" = {
            "dynamodb:Select" = "SPECIFIC_ATTRIBUTES"
          }
        }
      },
      {
        Sid      = "FindByName"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "${aws_dynamodb_table.core_people.arn}/index/by_company"
        Condition = {
          "ForAllValues:StringLike" = {
            "dynamodb:LeadingKeys" = ["ten_*"]
          }
          "ForAllValues:StringEquals" = {
            "dynamodb:Attributes" = ["pk", "sk", "tenant_id", "list_key", "kind", "person_id", "first_name", "last_name", "preferred_name", "status", "job_title", "department"]
          }
          "StringEquals" = {
            "dynamodb:Select" = "SPECIFIC_ATTRIBUTES"
          }
        }
      },
      {
        Sid      = "Members"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = aws_dynamodb_table.tenants.arn
        Condition = {
          "ForAllValues:StringLike" = {
            "dynamodb:LeadingKeys" = ["USER#*"]
          }
        }
      },
      {
        Sid      = "HrPeople"
        Effect   = "Allow"
        Action   = ["cognito-idp:ListUsersInGroup"]
        Resource = aws_cognito_user_pool.naleko_dev.arn
      },
      {
        Sid      = "FailureQueue"
        Effect   = "Allow"
        Action   = ["sqs:SendMessage"]
        Resource = aws_sqs_queue.help_desk_failed.arn
      },
      {
        Sid      = "Upload"
        Effect   = "Allow"
        Action   = ["s3:PutObject"]
        Resource = "${aws_s3_bucket.document_uploads.arn}/help-desk-incoming/*"
      },
      {
        Sid      = "Files"
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:PutObjectTagging"]
        Resource = "${aws_s3_bucket.document_uploads.arn}/help-desk/*"
      },
    ]
  })
}

resource "aws_lambda_function" "help_desk_hr" {
  function_name = "helpDeskHr"
  role          = aws_iam_role.help_desk_hr.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 512
  timeout       = 29
  architectures = ["x86_64"]

  environment {
    variables = {
      HELP_DESK_TABLE       = aws_dynamodb_table.help_desk.name
      CORE_PEOPLE_TABLE     = aws_dynamodb_table.core_people.name
      TENANTS_TABLE         = aws_dynamodb_table.tenants.name
      UPLOAD_BUCKET         = local.document_uploads_bucket
      LEGACY_TENANT_ID      = var.legacy_tenant_id
      COGNITO_POOL_ID       = aws_cognito_user_pool.naleko_dev.id
      POSTMARK_API_TOKEN    = data.aws_ssm_parameter.postmark_token.value
      POSTMARK_SENDER_EMAIL = var.sender_email
      HELP_DESK_EMAIL_MODE  = var.help_desk_email_mode
      HELP_DESK_TEST_EMAIL  = var.help_desk_test_email
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = "PassThrough" }

  logging_config {
    log_format = "JSON"
    log_group  = aws_cloudwatch_log_group.help_desk_hr.name
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = { Component = "HelpDesk", Ticket = "NH-458" }
}

resource "aws_apigatewayv2_integration" "help_desk_hr" {
  api_id                 = aws_apigatewayv2_api.employees_api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.help_desk_hr.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_lambda_permission" "help_desk_hr" {
  statement_id  = "AllowEmployeesAPIInvokeHelpDeskHr"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.help_desk_hr.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.employees_api.execution_arn}/*/*"
}

resource "aws_cloudwatch_metric_alarm" "help_desk_hr_errors" {
  alarm_name          = "naleko-helpDeskHr-errors"
  alarm_description   = "helpDeskHr failed (NH-458)"
  namespace           = "AWS/Lambda"
  metric_name         = "Errors"
  dimensions          = { FunctionName = aws_lambda_function.help_desk_hr.function_name }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"

  alarm_actions = module.alarms[*].sns_topic_arn
  ok_actions    = module.alarms[*].sns_topic_arn
}


# ---------------------------------------------------------------- helpDeskReader

resource "aws_cloudwatch_log_group" "help_desk_reader" {
  name              = "/aws/lambda/helpDeskReader"
  retention_in_days = 30
}

resource "aws_iam_role" "help_desk_reader" {
  name        = "naleko-helpDeskReader-role"
  description = "Execution role for helpDeskReader Lambda (NH-458)"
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

resource "aws_iam_role_policy" "help_desk_reader" {
  name = "naleko-helpDeskReader-policy"
  role = aws_iam_role.help_desk_reader.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/helpDeskReader:*"
      },
      {
        Sid      = "KmsHelpDesk"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:DescribeKey", "kms:GenerateDataKey"]
        Resource = module.kms_pii.key_arn
        Condition = {
          StringEquals = {
            "kms:ViaService"                               = "dynamodb.${var.aws_region}.amazonaws.com"
            "kms:EncryptionContext:aws:dynamodb:tableName" = aws_dynamodb_table.help_desk.name
          }
        }
      },
      {
        Sid      = "KmsCompany"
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
        Sid      = "KmsFiles"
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
      {
        Sid      = "Company"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = aws_dynamodb_table.tenants.arn
        Condition = {
          "ForAllValues:StringLike" = {
            "dynamodb:LeadingKeys" = ["TENANT#*"]
          }
        }
      },
      {
        Sid      = "Uploads"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:Query", "dynamodb:ConditionCheckItem", "dynamodb:PutItem", "dynamodb:UpdateItem"]
        Resource = aws_dynamodb_table.help_desk.arn
        Condition = {
          "ForAllValues:StringLike" = {
            "dynamodb:LeadingKeys" = ["TENANT#*#UPLOADS"]
          }
        }
      },
      {
        Sid      = "Incoming"
        Effect   = "Allow"
        Action   = ["s3:GetObject"]
        Resource = "${aws_s3_bucket.document_uploads.arn}/help-desk-incoming/*"
      },
      {
        Sid      = "Checked"
        Effect   = "Allow"
        Action   = ["s3:PutObject", "s3:PutObjectTagging"]
        Resource = "${aws_s3_bucket.document_uploads.arn}/help-desk/*"
      },
    ]
  })
}

resource "aws_lambda_function" "help_desk_reader" {
  function_name = "helpDeskReader"
  role          = aws_iam_role.help_desk_reader.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 1769
  timeout       = 29
  architectures = ["x86_64"]

  environment {
    variables = {
      HELP_DESK_TABLE  = aws_dynamodb_table.help_desk.name
      TENANTS_TABLE    = aws_dynamodb_table.tenants.name
      UPLOAD_BUCKET    = local.document_uploads_bucket
      LEGACY_TENANT_ID = var.legacy_tenant_id
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = "PassThrough" }

  logging_config {
    log_format = "JSON"
    log_group  = aws_cloudwatch_log_group.help_desk_reader.name
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = { Component = "HelpDesk", Ticket = "NH-458" }
}

resource "aws_apigatewayv2_integration" "help_desk_reader" {
  api_id                 = aws_apigatewayv2_api.employees_api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.help_desk_reader.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_lambda_permission" "help_desk_reader" {
  statement_id  = "AllowEmployeesAPIInvokeHelpDeskReader"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.help_desk_reader.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.employees_api.execution_arn}/*/*"
}

resource "aws_cloudwatch_metric_alarm" "help_desk_reader_errors" {
  alarm_name          = "naleko-helpDeskReader-errors"
  alarm_description   = "helpDeskReader failed (NH-458)"
  namespace           = "AWS/Lambda"
  metric_name         = "Errors"
  dimensions          = { FunctionName = aws_lambda_function.help_desk_reader.function_name }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"

  alarm_actions = module.alarms[*].sns_topic_arn
  ok_actions    = module.alarms[*].sns_topic_arn
}

resource "aws_apigatewayv2_route" "help_desk_get_home" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "GET /v1/help-desk/home"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_me.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_get_search" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "GET /v1/help-desk/search"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_me.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_get_items_id" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "GET /v1/help-desk/items/{id}"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_me.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_get_items_id_file" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "GET /v1/help-desk/items/{id}/file"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_me.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_post_items_id_helped" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "POST /v1/help-desk/items/{id}/helped"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_me.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_get_ask_form" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "GET /v1/help-desk/ask-form"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_me.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_get_private_contacts" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "GET /v1/help-desk/private-contacts"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_me.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_post_questions" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "POST /v1/help-desk/questions"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_me.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_get_questions" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "GET /v1/help-desk/questions"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_me.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_get_questions_id" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "GET /v1/help-desk/questions/{id}"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_me.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_post_questions_id_reply" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "POST /v1/help-desk/questions/{id}/reply"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_me.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_post_questions_id_outcome" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "POST /v1/help-desk/questions/{id}/outcome"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_me.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_post_uploads" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "POST /v1/help-desk/uploads"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_me.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_get_questions_id_files_fileid" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "GET /v1/help-desk/questions/{id}/files/{fileId}"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_me.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_get_today" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "GET /v1/help-desk/today"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_me.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_get_hr_items" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "GET /v1/help-desk/hr/items"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_hr.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_post_hr_items" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "POST /v1/help-desk/hr/items"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_hr.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_get_hr_items_id" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "GET /v1/help-desk/hr/items/{id}"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_hr.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_put_hr_items_id" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "PUT /v1/help-desk/hr/items/{id}"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_hr.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_post_hr_items_id_publish" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "POST /v1/help-desk/hr/items/{id}/publish"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_hr.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_post_hr_items_id_unpublish" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "POST /v1/help-desk/hr/items/{id}/unpublish"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_hr.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_post_hr_items_id_reviewed" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "POST /v1/help-desk/hr/items/{id}/reviewed"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_hr.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_get_hr_items_id_versions" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "GET /v1/help-desk/hr/items/{id}/versions"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_hr.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_get_hr_items_id_file" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "GET /v1/help-desk/hr/items/{id}/file"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_hr.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_post_hr_uploads" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "POST /v1/help-desk/hr/uploads"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_hr.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_post_hr_sheets_check" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "POST /v1/help-desk/hr/sheets/check"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_hr.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_post_hr_sheets_save" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "POST /v1/help-desk/hr/sheets/save"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_hr.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_get_hr_questions" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "GET /v1/help-desk/hr/questions"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_hr.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_post_hr_questions" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "POST /v1/help-desk/hr/questions"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_hr.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_get_hr_questions_id" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "GET /v1/help-desk/hr/questions/{id}"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_hr.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_post_hr_questions_id_reply" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "POST /v1/help-desk/hr/questions/{id}/reply"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_hr.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_post_hr_questions_id_ask_back" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "POST /v1/help-desk/hr/questions/{id}/ask-back"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_hr.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_post_hr_questions_id_notes" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "POST /v1/help-desk/hr/questions/{id}/notes"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_hr.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_post_hr_questions_id_assign" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "POST /v1/help-desk/hr/questions/{id}/assign"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_hr.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_post_hr_questions_id_limit" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "POST /v1/help-desk/hr/questions/{id}/limit"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_hr.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_post_hr_questions_id_close" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "POST /v1/help-desk/hr/questions/{id}/close"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_hr.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_get_hr_questions_id_files_fileid" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "GET /v1/help-desk/hr/questions/{id}/files/{fileId}"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_hr.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_get_hr_today" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "GET /v1/help-desk/hr/today"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_hr.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_get_hr_numbers" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "GET /v1/help-desk/hr/numbers"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_hr.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_get_people" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "GET /v1/help-desk/people"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_hr.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_get_settings" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "GET /v1/help-desk/settings"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_hr.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_get_settings_type" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "GET /v1/help-desk/settings/{type}"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_hr.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_put_settings_type" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "PUT /v1/help-desk/settings/{type}"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_hr.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_get_settings_type_versions" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "GET /v1/help-desk/settings/{type}/versions"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_hr.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_post_settings_type_standard" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "POST /v1/help-desk/settings/{type}/standard"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_hr.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_get_settings_ready" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "GET /v1/help-desk/settings/ready"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_hr.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_post_settings_private_confirm" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "POST /v1/help-desk/settings/private/confirm"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_hr.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_post_settings_open" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "POST /v1/help-desk/settings/open"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_hr.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "help_desk_post_uploads_id_check" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "POST /v1/help-desk/uploads/{id}/check"
  target             = "integrations/${aws_apigatewayv2_integration.help_desk_reader.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

# ---------------------------------------------------------------- work with no caller (helpDeskHr)

resource "aws_sqs_queue" "help_desk_failed" {
  name                      = "naleko-help-desk-failed"
  message_retention_seconds = 1209600 # 14 days
  sqs_managed_sse_enabled   = true

  tags = { Ticket = "NH-458" }
}

resource "aws_lambda_function_event_invoke_config" "help_desk_hr" {
  function_name          = aws_lambda_function.help_desk_hr.function_name
  maximum_retry_attempts = 2

  destination_config {
    on_failure {
      destination = aws_sqs_queue.help_desk_failed.arn
    }
  }
}

resource "aws_lambda_event_source_mapping" "help_desk_mail" {
  event_source_arn               = aws_dynamodb_table.help_desk.stream_arn
  function_name                  = aws_lambda_function.help_desk_hr.arn
  starting_position              = "TRIM_HORIZON"
  batch_size                     = 10
  bisect_batch_on_function_error = true
  maximum_retry_attempts         = 5
  parallelization_factor         = 1
  function_response_types        = ["ReportBatchItemFailures"]

  filter_criteria {
    filter {
      pattern = jsonencode({
        eventName = ["INSERT"]
        dynamodb  = { Keys = { sk = { S = [{ prefix = "MAIL#" }] } } }
      })
    }
  }

  destination_config {
    on_failure {
      destination_arn = aws_sqs_queue.help_desk_failed.arn
    }
  }
}

resource "aws_cloudwatch_event_rule" "help_desk_person_left" {
  name           = "naleko-help-desk-person-left"
  description    = "person.left from the people stream: the help desk (NH-458)"
  event_bus_name = aws_cloudwatch_event_bus.naleko_onboarding.name

  event_pattern = jsonencode({
    source        = ["naleko.people"]
    "detail-type" = ["person.left"]
  })

  state = "ENABLED"
}

resource "aws_cloudwatch_event_target" "help_desk_person_left" {
  rule           = aws_cloudwatch_event_rule.help_desk_person_left.name
  event_bus_name = aws_cloudwatch_event_bus.naleko_onboarding.name
  target_id      = "helpDeskHr"
  arn            = aws_lambda_function.help_desk_hr.arn
}

resource "aws_lambda_permission" "help_desk_person_left" {
  statement_id  = "AllowOnboardingBusInvokeHelpDeskHr"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.help_desk_hr.function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.help_desk_person_left.arn
}

resource "aws_cloudwatch_event_rule" "help_desk_daily" {
  name                = "naleko-help-desk-daily"
  description         = "Once a day at 07:10 South African time: the help desk (NH-458)"
  schedule_expression = "cron(10 5 * * ? *)"
}

resource "aws_cloudwatch_event_target" "help_desk_daily" {
  rule      = aws_cloudwatch_event_rule.help_desk_daily.name
  target_id = "helpDeskHr"
  arn       = aws_lambda_function.help_desk_hr.arn
}

resource "aws_lambda_permission" "help_desk_daily" {
  statement_id  = "AllowDailyTimerInvokeHelpDeskHr"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.help_desk_hr.function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.help_desk_daily.arn
}
