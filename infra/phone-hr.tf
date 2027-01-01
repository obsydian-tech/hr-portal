# NH-545 step A: what needs HR, and search, for the phone. One read-only function on the employees API (GET /v1/phone/needs-you, GET /v1/phone/search).
# It reads more tables than any other function, so each line names one table and, where its keys allow, which rows and which fields. No write, no file
# bucket, no sign-in list, no model.

resource "aws_cloudwatch_log_group" "phone_hr" {
  name              = "/aws/lambda/phoneHr"
  retention_in_days = 30
}

resource "aws_iam_role" "phone_hr" {
  name        = "naleko-phoneHr-role"
  description = "Execution role for phoneHr Lambda (NH-545)"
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

resource "aws_iam_role_policy" "phone_hr" {
  name = "naleko-phoneHr-policy"
  role = aws_iam_role.phone_hr.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/phoneHr:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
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
        Sid      = "Documents"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "${aws_dynamodb_table.documents.arn}/index/tenant-index"
      },
      # The founding company still has documents that carry no company, in no index (TEN-02). Goes when that step is removed.
      {
        Sid      = "OldDocuments"
        Effect   = "Allow"
        Action   = ["dynamodb:Scan"]
        Resource = aws_dynamodb_table.documents.arn
      },
      {
        Sid      = "Employees"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = aws_dynamodb_table.employees.arn
        Condition = {
          "ForAllValues:StringEquals" = {
            "dynamodb:Attributes" = ["employee_id", "tenant_id", "first_name", "last_name", "planned_start_date"]
          }
          "StringEquals" = {
            "dynamodb:Select" = "SPECIFIC_ATTRIBUTES"
          }
        }
      },
      {
        Sid      = "PeopleLists"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = ["${aws_dynamodb_table.core_people.arn}/index/by_company", "${aws_dynamodb_table.core_people.arn}/index/open_requests"]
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
            "dynamodb:Attributes" = ["pk", "sk", "tenant_id", "person_id", "first_name", "last_name", "preferred_name", "status", "job_title", "department", "user_sub", "work_email"]
          }
          "StringEquals" = {
            "dynamodb:Select" = "SPECIFIC_ATTRIBUTES"
          }
        }
      },
      {
        Sid      = "Questions"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:Query"]
        Resource = aws_dynamodb_table.help_desk.arn
        Condition = {
          "ForAllValues:StringLike" = {
            "dynamodb:LeadingKeys" = ["TENANT#*#SETTINGS", "TENANT#*#Q#*"]
          }
        }
      },
      {
        Sid      = "QuestionList"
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
        Sid      = "Recruitment"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:Query"]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/talent-flow-state"
        Condition = {
          "ForAllValues:StringLike" = {
            "dynamodb:LeadingKeys" = ["CANDIDATE#*", "OFFER#*", "TENANT#*#OFFER_LIVE#*", "FEEDBACK_DUE#*"]
          }
        }
      },
      {
        Sid      = "Candidates"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/talent-flow-state/index/GSI1"
        Condition = {
          "ForAllValues:StringLike" = {
            "dynamodb:LeadingKeys" = ["TENANT#*"]
          }
        }
      },
      {
        Sid      = "Offers"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/talent-flow-state/index/GSI2"
        Condition = {
          "ForAllValues:StringLike" = {
            "dynamodb:LeadingKeys" = ["TENANT#*#OFFER"]
          }
        }
      },
      {
        Sid      = "Roles"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:Query"]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/talent-flow-roles"
        Condition = {
          "ForAllValues:StringLike" = {
            "dynamodb:LeadingKeys" = ["TENANT#*"]
          }
        }
      },
      {
        Sid      = "Settings"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/talent-flow-config"
        Condition = {
          "ForAllValues:StringLike" = {
            "dynamodb:LeadingKeys" = ["TENANT#*"]
          }
        }
      },
      {
        Sid      = "ActiveSettings"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/talent-flow-config/index/GSI1-active-configs"
        Condition = {
          "ForAllValues:StringLike" = {
            "dynamodb:LeadingKeys" = ["TENANT#*"]
          }
        }
      },
      {
        Sid      = "Suggestions"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "${aws_dynamodb_table.pending_actions.arn}/index/tenant-index"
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
        Sid      = "KmsDocuments"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:DescribeKey"]
        Resource = module.kms_pii.key_arn
        Condition = {
          StringEquals = {
            "kms:ViaService"                               = "dynamodb.${var.aws_region}.amazonaws.com"
            "kms:EncryptionContext:aws:dynamodb:tableName" = aws_dynamodb_table.documents.name
          }
        }
      },
      {
        Sid      = "KmsEmployees"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:DescribeKey"]
        Resource = module.kms_pii.key_arn
        Condition = {
          StringEquals = {
            "kms:ViaService"                               = "dynamodb.${var.aws_region}.amazonaws.com"
            "kms:EncryptionContext:aws:dynamodb:tableName" = aws_dynamodb_table.employees.name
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
        Sid      = "KmsHelpDesk"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:DescribeKey"]
        Resource = module.kms_pii.key_arn
        Condition = {
          StringEquals = {
            "kms:ViaService"                               = "dynamodb.${var.aws_region}.amazonaws.com"
            "kms:EncryptionContext:aws:dynamodb:tableName" = aws_dynamodb_table.help_desk.name
          }
        }
      },
      {
        Sid      = "KmsSuggestions"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:DescribeKey"]
        Resource = module.kms_pii.key_arn
        Condition = {
          StringEquals = {
            "kms:ViaService"                               = "dynamodb.${var.aws_region}.amazonaws.com"
            "kms:EncryptionContext:aws:dynamodb:tableName" = aws_dynamodb_table.pending_actions.name
          }
        }
      },
      {
        Sid      = "KmsRecruitment"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:DescribeKey"]
        Resource = data.aws_kms_key.talent_flow.arn
        Condition = {
          StringEquals = {
            "kms:ViaService"                               = "dynamodb.${var.aws_region}.amazonaws.com"
            "kms:EncryptionContext:aws:dynamodb:tableName" = ["talent-flow-state", "talent-flow-roles", "talent-flow-config"]
          }
        }
      },
    ]
  })
}

resource "aws_lambda_function" "phone_hr" {
  function_name = "phoneHr"
  role          = aws_iam_role.phone_hr.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 1024
  timeout       = 25
  architectures = ["x86_64"]

  environment {
    variables = {
      TENANTS_TABLE         = aws_dynamodb_table.tenants.name
      CORE_PEOPLE_TABLE     = aws_dynamodb_table.core_people.name
      HELP_DESK_TABLE       = aws_dynamodb_table.help_desk.name
      PENDING_ACTIONS_TABLE = aws_dynamodb_table.pending_actions.name
      STATE_TABLE_NAME      = "talent-flow-state"
      ROLES_TABLE_NAME      = "talent-flow-roles"
      CONFIG_TABLE_NAME     = "talent-flow-config"
      LEGACY_TENANT_ID      = var.legacy_tenant_id
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = aws_cloudwatch_log_group.phone_hr.name
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = { Component = "PhoneApp", Ticket = "NH-545" }
}

resource "aws_apigatewayv2_integration" "phone_hr" {
  api_id                 = aws_apigatewayv2_api.employees_api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.phone_hr.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "phone_needs_you" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "GET /v1/phone/needs-you"
  target             = "integrations/${aws_apigatewayv2_integration.phone_hr.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "phone_search" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "GET /v1/phone/search"
  target             = "integrations/${aws_apigatewayv2_integration.phone_hr.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_lambda_permission" "phone_hr" {
  statement_id  = "AllowEmployeesAPIInvokePhoneHr"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.phone_hr.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.employees_api.execution_arn}/*/*"
}
