# ---------------------------------------------------------------------------
# Per-Lambda IAM Roles — NH-8
# Replaces the single shared doc-verification-lambda-role with least-privilege
# per-function roles. Each role has exactly the AWS actions its code calls.
# ---------------------------------------------------------------------------

# ─── createEmployee ──────────────────────────────────────────────────────────

resource "aws_iam_role" "create_employee" {
  name        = "naleko-createEmployee-role"
  description = "Execution role for createEmployee Lambda"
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

resource "aws_iam_role_policy" "create_employee" {
  name = "naleko-createEmployee-policy"
  role = aws_iam_role.create_employee.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "CompanyCardRead"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = aws_dynamodb_table.tenants.arn
      },
      {
        Sid      = "TenantsMemberRead"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = [aws_dynamodb_table.tenants.arn, "${aws_dynamodb_table.tenants.arn}/index/tenant-index"]
      },
      {
        Sid      = "TenantsMemberWrite"
        Effect   = "Allow"
        Action   = ["dynamodb:PutItem"]
        Resource = [aws_dynamodb_table.tenants.arn]
      },
      {
        # NH-396 B: the day's invitation count of the caller's company (TENANT#<id> / INVITES#<day>).
        Sid      = "InviteLimitCount"
        Effect   = "Allow"
        Action   = ["dynamodb:UpdateItem"]
        Resource = aws_dynamodb_table.tenants.arn
        Condition = {
          "ForAllValues:StringLike" = { "dynamodb:LeadingKeys" = ["TENANT#*"] }
        }
      },
      {
        Sid      = "CompanyIndexQuery"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = ["${aws_dynamodb_table.employees.arn}/index/tenant-index"]
      },
      {
        Sid      = "CorePeopleWrite"
        Effect   = "Allow"
        Action   = ["dynamodb:PutItem"]
        Resource = [aws_dynamodb_table.core_people.arn]
      },
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/createEmployee:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid    = "DynamoDB"
        Effect = "Allow"
        # NH-28: PutItem only — Scan removed (UUID v4 replaces sequential scan)
        Action   = ["dynamodb:PutItem"]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/employees"
      },
      {
        # TEN-02: createEmployee records the invited person's sign-in (user_sub) on their own employees row, so they own it.
        # UpdateItem on the employees table only; no index, no other table.
        Sid      = "EmployeesOwnerLink"
        Effect   = "Allow"
        Action   = ["dynamodb:UpdateItem"]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/employees"
      },
      {
        # ONB-04: invite links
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
        Sid    = "DynamoDBEmailIndexQuery"
        Effect = "Allow"
        # NH-79: Query email-index GSI to detect duplicate emails before write
        Action   = ["dynamodb:Query"]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/employees/index/email-index"
      },
      {
        Sid    = "Cognito"
        Effect = "Allow"
        Action = [
          "cognito-idp:AdminCreateUser",
          "cognito-idp:AdminAddUserToGroup",
          # ONB-03: read the HR staff group, so the HR partner comes from the pool and not the browser
          "cognito-idp:ListUsersInGroup",
          # ONB-04.2: read an existing sign-in before an invite may reuse it
          "cognito-idp:AdminGetUser",
          "cognito-idp:AdminListGroupsForUser",
        ]
        Resource = "arn:aws:cognito-idp:${var.aws_region}:${var.aws_account_id}:userpool/${aws_cognito_user_pool.naleko_dev.id}"
      },
      {
        Sid      = "KMSPIIKey"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:GenerateDataKey", "kms:GenerateDataKeyWithoutPlaintext", "kms:DescribeKey"]
        Resource = module.kms_pii.key_arn
      },
      {
        Sid      = "EventBridgePublish"
        Effect   = "Allow"
        Action   = ["events:PutEvents"]
        Resource = aws_cloudwatch_event_bus.naleko_onboarding.arn
      },
      {
        # NH-44: Idempotency — GetItem to check cache, PutItem to reserve slot + cache response
        Sid      = "IdempotencyTable"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:PutItem"]
        Resource = aws_dynamodb_table.idempotency_keys.arn
      },
      {
        # NH-42: Start the naleko-onboarding-flow execution after employee is written to DynamoDB
        Sid      = "StartSFNExecution"
        Effect   = "Allow"
        Action   = ["states:StartExecution"]
        Resource = aws_sfn_state_machine.onboarding.arn
      }
    ]
  })
}

# ─── NH-80: cognitoPostAuth ──────────────────────────────────────────────────

resource "aws_iam_role" "cognito_post_auth" {
  name        = "naleko-cognitoPostAuth-role"
  description = "Execution role for cognitoPostAuth Lambda (NH-80)"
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

resource "aws_iam_role_policy" "cognito_post_auth" {
  name = "naleko-cognitoPostAuth-policy"
  role = aws_iam_role.cognito_post_auth.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # TEN-06: a moved person's pending row becomes their Member row, and goes.
        Sid      = "TenantsMoveWrite"
        Effect   = "Allow"
        Action   = ["dynamodb:PutItem", "dynamodb:DeleteItem"]
        Resource = aws_dynamodb_table.tenants.arn
      },
      {
        # TEN-06: the moved person's groups, in this pool only.
        Sid      = "NalekoPoolGroups"
        Effect   = "Allow"
        Action   = ["cognito-idp:AdminAddUserToGroup"]
        Resource = aws_cognito_user_pool.naleko_dev.arn
      },
      {
        Sid      = "TenantsMemberRead"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = [aws_dynamodb_table.tenants.arn, "${aws_dynamodb_table.tenants.arn}/index/tenant-index"]
      },
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/cognitoPostAuth:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        # NH-80: Query email-index GSI to find the employee, then bump stage INVITED→ACTIVE
        Sid      = "EmployeesTableQuery"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/employees/index/email-index"
      },
      {
        Sid      = "EmployeesTableUpdate"
        Effect   = "Allow"
        Action   = ["dynamodb:UpdateItem"]
        Resource = aws_dynamodb_table.employees.arn
      },
      # === NEW: TalentFlow User Tracking Permissions ===
      {
        Sid      = "TalentFlowUsersTableQuery"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/talent-flow-users/index/EmailIndex"
      },
      {
        Sid      = "TalentFlowUsersTableUpdate"
        Effect   = "Allow"
        Action   = ["dynamodb:UpdateItem"]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/talent-flow-users"
      },
      {
        Sid      = "TalentFlowKMSDecrypt"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:DescribeKey"]
        Resource = "arn:aws:kms:${var.aws_region}:${var.aws_account_id}:key/${var.talent_flow_kms_key_id}"
      },
      {
        # NH-368: link a sign-in to its person (read the PROFILE, find the sign-in on by_signin, write user_sub).
        Sid      = "CorePeopleLink"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem"]
        Resource = aws_dynamodb_table.core_people.arn
      },
      {
        # NH-368: one sign-in, one person: look the sign-in up on by_signin only (never the table, never another index).
        Sid      = "CorePeopleLinkSignin"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "${aws_dynamodb_table.core_people.arn}/index/by_signin"
      },
      {
        # NH-449: find the person of a sign-in by work email, on by_work_email only (keys only).
        Sid      = "CorePeopleLinkEmail"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "${aws_dynamodb_table.core_people.arn}/index/by_work_email"
      }
    ]
  })
}

# ─── getEmployees ─────────────────────────────────────────────────────────────

resource "aws_iam_role" "get_employees" {
  name        = "naleko-getEmployees-role"
  description = "Execution role for getEmployees Lambda"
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

resource "aws_iam_role_policy" "get_employees" {
  name = "naleko-getEmployees-policy"
  role = aws_iam_role.get_employees.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "CompanyIndexQuery"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = ["${aws_dynamodb_table.employees.arn}/index/tenant-index"]
      },
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/getEmployees:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid    = "DynamoDB"
        Effect = "Allow"
        # NH-28: Scan (managers) + Query (non-managers via created_by-index GSI)
        Action = ["dynamodb:Scan", "dynamodb:Query"]
        Resource = [
          "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/employees",
          "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/employees/index/created_by-index",
        ]
      },
      {
        Sid      = "KMSPIIKey"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:GenerateDataKey", "kms:GenerateDataKeyWithoutPlaintext", "kms:DescribeKey"]
        Resource = module.kms_pii.key_arn
      }
    ]
  })
}

# ─── uploadDocumentToS3 ───────────────────────────────────────────────────────

resource "aws_iam_role" "upload_document_to_s3" {
  name        = "naleko-uploadDocumentToS3-role"
  description = "Execution role for uploadDocumentToS3 Lambda"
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

resource "aws_iam_role_policy" "upload_document_to_s3" {
  name = "naleko-uploadDocumentToS3-policy"
  role = aws_iam_role.upload_document_to_s3.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/uploadDocumentToS3:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "S3Put"
        Effect   = "Allow"
        Action   = ["s3:PutObject"]
        Resource = "arn:aws:s3:::${local.document_uploads_bucket}/*"
      },
      {
        Sid      = "DynamoDB"
        Effect   = "Allow"
        Action   = ["dynamodb:PutItem", "dynamodb:GetItem"]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/documents"
      },
      {
        Sid      = "KMSPIIKey"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:GenerateDataKey", "kms:GenerateDataKeyWithoutPlaintext", "kms:DescribeKey"]
        Resource = module.kms_pii.key_arn
      },
      {
        # NH-44: Idempotency — GetItem to check cache, PutItem to reserve slot + cache response
        Sid      = "IdempotencyTable"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:PutItem"]
        Resource = aws_dynamodb_table.idempotency_keys.arn
      }
    ]
  })
}

# ─── processDocumentOCR ───────────────────────────────────────────────────────

resource "aws_iam_role" "process_document_ocr" {
  name        = "naleko-processDocumentOCR-role"
  description = "Execution role for processDocumentOCR Lambda"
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

resource "aws_iam_role_policy" "process_document_ocr" {
  name = "naleko-processDocumentOCR-policy"
  role = aws_iam_role.process_document_ocr.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/processDocumentOCR:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "S3Read"
        Effect   = "Allow"
        Action   = ["s3:GetObject"]
        Resource = "arn:aws:s3:::${local.document_uploads_bucket}/*"
      },
      {
        Sid      = "Textract"
        Effect   = "Allow"
        Action   = ["textract:AnalyzeDocument"]
        Resource = "*"
      },
      {
        # Bedrock InvokeModel — cross-region inference profile requires wildcard resource
        Sid      = "Bedrock"
        Effect   = "Allow"
        Action   = ["bedrock:InvokeModel"]
        Resource = "*"
      },
      {
        Sid    = "DynamoDB"
        Effect = "Allow"
        Action = ["dynamodb:PutItem", "dynamodb:UpdateItem"]
        Resource = [
          "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/documents",
          "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/document-verification",
        ]
      },
      {
        # ONB-09: read the person's documents to work out the step (In review when every required one is in)
        Sid      = "QueryDocuments"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/documents"
      },
      {
        Sid      = "KMSPIIKey"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:GenerateDataKey", "kms:GenerateDataKeyWithoutPlaintext", "kms:DescribeKey"]
        Resource = module.kms_pii.key_arn
      },
      {
        Sid      = "EventBridgePublish"
        Effect   = "Allow"
        Action   = ["events:PutEvents"]
        Resource = aws_cloudwatch_event_bus.naleko_onboarding.arn
      },
      {
        # NH-42: Read sfn_task_token, NH-80: UpdateItem to bump stage on first OCR
        Sid      = "ReadUpdateEmployee"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem"]
        Resource = aws_dynamodb_table.employees.arn
      },
      {
        # NH-42: Signal Step Functions that OCR is complete.
        # states:SendTaskSuccess cannot be scoped to a specific ARN — IAM requires "*".
        Sid      = "SendSFNTaskSuccess"
        Effect   = "Allow"
        Action   = ["states:SendTaskSuccess"]
        Resource = "*"
      }
    ]
  })
}

# ─── getDocumentVerifications ─────────────────────────────────────────────────

resource "aws_iam_role" "get_document_verifications" {
  name        = "naleko-getDocumentVerifications-role"
  description = "Execution role for getDocumentVerifications Lambda"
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

resource "aws_iam_role_policy" "get_document_verifications" {
  name = "naleko-getDocumentVerifications-policy"
  role = aws_iam_role.get_document_verifications.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "CompanyIndexQuery"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = ["${aws_dynamodb_table.document_verification.arn}/index/tenant-index", "${aws_dynamodb_table.documents.arn}/index/tenant-index"]
      },
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/getDocumentVerifications:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid    = "DynamoDB"
        Effect = "Allow"
        Action = ["dynamodb:Scan", "dynamodb:Query"]
        Resource = [
          "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/document-verification",
          "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/documents",
          "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/employees",
        ]
      },
      {
        Sid      = "KMSPIIKey"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:GenerateDataKey", "kms:GenerateDataKeyWithoutPlaintext", "kms:DescribeKey"]
        Resource = module.kms_pii.key_arn
      }
    ]
  })
}

# ─── getSingleDocumentVerification ───────────────────────────────────────────

resource "aws_iam_role" "get_single_document_verification" {
  name        = "naleko-getSingleDocumentVerification-role"
  description = "Execution role for getSingleDocumentVerification Lambda"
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

resource "aws_iam_role_policy" "get_single_document_verification" {
  name = "naleko-getSingleDocumentVerification-policy"
  role = aws_iam_role.get_single_document_verification.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "CompanyIndexQuery"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = ["${aws_dynamodb_table.documents.arn}/index/tenant-index"]
      },
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/getSingleDocumentVerification:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid    = "DynamoDB"
        Effect = "Allow"
        Action = ["dynamodb:Scan", "dynamodb:Query", "dynamodb:GetItem"]
        Resource = [
          "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/document-verification",
          "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/documents",
        ]
      },
      {
        # ONB-15: the document page names the employee and compares the record (one GetItem, never a Scan).
        Sid      = "DynamoDBEmployeesRead"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/employees"
      },
      {
        Sid      = "KMSPIIKey"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:GenerateDataKey", "kms:GenerateDataKeyWithoutPlaintext", "kms:DescribeKey"]
        Resource = module.kms_pii.key_arn
      }
    ]
  })
}

# ─── getEmployeeDocumentVerifications ────────────────────────────────────────

resource "aws_iam_role" "get_employee_document_verifications" {
  name        = "naleko-getEmployeeDocumentVerifications-role"
  description = "Execution role for getEmployeeDocumentVerifications Lambda"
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

resource "aws_iam_role_policy" "get_employee_document_verifications" {
  name = "naleko-getEmployeeDocumentVerifications-policy"
  role = aws_iam_role.get_employee_document_verifications.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/getEmployeeDocumentVerifications:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid    = "DynamoDB"
        Effect = "Allow"
        Action = ["dynamodb:Query"]
        Resource = [
          "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/employees",
          "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/documents",
          "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/document-verification",
        ]
      },
      {
        Sid      = "KMSPIIKey"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:GenerateDataKey", "kms:GenerateDataKeyWithoutPlaintext", "kms:DescribeKey"]
        Resource = module.kms_pii.key_arn
      }
    ]
  })
}

# ─── reviewDocumentVerification ───────────────────────────────────────────────

resource "aws_iam_role" "review_document_verification" {
  name        = "naleko-reviewDocumentVerification-role"
  description = "Execution role for reviewDocumentVerification Lambda"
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

resource "aws_iam_role_policy" "review_document_verification" {
  name = "naleko-reviewDocumentVerification-policy"
  role = aws_iam_role.review_document_verification.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "CompanyIndexQuery"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = ["${aws_dynamodb_table.documents.arn}/index/tenant-index"]
      },
      {
        Sid      = "CorePeopleWrite"
        Effect   = "Allow"
        Action   = ["dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:ConditionCheckItem"]
        Resource = [aws_dynamodb_table.core_people.arn]
      },
      {
        Sid      = "BankHashKey"
        Effect   = "Allow"
        Action   = ["secretsmanager:GetSecretValue"]
        Resource = aws_secretsmanager_secret.bank_hash_key.arn
      },
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/reviewDocumentVerification:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid    = "DynamoDB"
        Effect = "Allow"
        Action = ["dynamodb:Scan", "dynamodb:UpdateItem", "dynamodb:Query", "dynamodb:GetItem"]
        Resource = [
          "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/documents",
          "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/document-verification",
          "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/employees",
        ]
      },
      {
        Sid      = "CloudWatchMetrics"
        Effect   = "Allow"
        Action   = ["cloudwatch:PutMetricData"]
        Resource = "*"
        Condition = {
          StringEquals = {
            "cloudwatch:namespace" = "Naleko/Onboarding"
          }
        }
      },
      {
        Sid      = "KMSPIIKey"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:GenerateDataKey", "kms:GenerateDataKeyWithoutPlaintext", "kms:DescribeKey"]
        Resource = module.kms_pii.key_arn
      },
      {
        Sid      = "EventBridgePublish"
        Effect   = "Allow"
        Action   = ["events:PutEvents"]
        Resource = aws_cloudwatch_event_bus.naleko_onboarding.arn
      },
      {
        # NH-44: Idempotency — GetItem to check cache, PutItem to reserve slot + cache response
        Sid      = "IdempotencyTable"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:PutItem"]
        Resource = aws_dynamodb_table.idempotency_keys.arn
      }
    ]
  })
}

# ─── getDocumentPresignedUrl ───────────────────────────────────────────────────

resource "aws_iam_role" "get_document_presigned_url" {
  name        = "naleko-getDocumentPresignedUrl-role"
  description = "Execution role for getDocumentPresignedUrl Lambda"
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

resource "aws_iam_role_policy" "get_document_presigned_url" {
  name = "naleko-getDocumentPresignedUrl-policy"
  role = aws_iam_role.get_document_presigned_url.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "CompanyIndexQuery"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = ["${aws_dynamodb_table.documents.arn}/index/tenant-index"]
      },
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/getDocumentPresignedUrl:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "DynamoDB"
        Effect   = "Allow"
        Action   = ["dynamodb:Scan"]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/documents"
      },
      {
        Sid      = "EmployeeEmail"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/employees"
      },
      {
        Sid      = "S3Get"
        Effect   = "Allow"
        Action   = ["s3:GetObject"]
        Resource = "arn:aws:s3:::${local.document_uploads_bucket}/*"
      },
      {
        Sid      = "KMSPIIKey"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:GenerateDataKey", "kms:GenerateDataKeyWithoutPlaintext", "kms:DescribeKey"]
        Resource = module.kms_pii.key_arn
      }
    ]
  })
}

# ─── NH-12: generateDocumentUploadUrl ────────────────────────────────────────

resource "aws_iam_role" "generate_document_upload_url" {
  name        = "naleko-generateDocumentUploadUrl-role"
  description = "Execution role for generateDocumentUploadUrl Lambda (NH-12)"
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

resource "aws_iam_role_policy" "generate_document_upload_url" {
  name = "naleko-generateDocumentUploadUrl-policy"
  role = aws_iam_role.generate_document_upload_url.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/generateDocumentUploadUrl:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        # Lambda must have s3:PutObject to sign a presigned PUT URL on behalf of callers
        Sid      = "S3PresignedPut"
        Effect   = "Allow"
        Action   = ["s3:PutObject"]
        Resource = "arn:aws:s3:::${local.document_uploads_bucket}/uploads/*"
      },
      {
        Sid    = "DynamoDB"
        Effect = "Allow"
        Action = ["dynamodb:PutItem", "dynamodb:GetItem"]
        Resource = [
          "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/documents",
          "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/employees",
        ]
      },
      {
        Sid      = "KMSPIIKey"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:GenerateDataKey", "kms:GenerateDataKeyWithoutPlaintext", "kms:DescribeKey"]
        Resource = module.kms_pii.key_arn
      }
    ]
  })
}

# ─── NH-13: getEmployeeByEmail ──────────────────────────────────────────────
resource "aws_iam_role" "get_employee_by_email" {
  name        = "naleko-getEmployeeByEmail-role"
  description = "Execution role for getEmployeeByEmail Lambda (NH-13)"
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

resource "aws_iam_role_policy" "get_employee_by_email" {
  name = "naleko-getEmployeeByEmail-policy"
  role = aws_iam_role.get_employee_by_email.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/getEmployeeByEmail:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        # NH-28: Scan replaced with Query on email-index GSI
        Sid    = "DynamoDBQuery"
        Effect = "Allow"
        Action = ["dynamodb:Query"]
        Resource = [
          "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/employees",
          "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/employees/index/email-index",
        ]
      },
      {
        Sid      = "KMSPIIKey"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:GenerateDataKey", "kms:GenerateDataKeyWithoutPlaintext", "kms:DescribeKey"]
        Resource = module.kms_pii.key_arn
      }
    ]
  })
}

# ─── ONB-03: getHrPartners ───────────────────────────────────────────────────
resource "aws_iam_role" "get_hr_partners" {
  name        = "naleko-getHrPartners-role"
  description = "Execution role for getHrPartners Lambda (ONB-03)"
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

resource "aws_iam_role_policy" "get_hr_partners" {
  name = "naleko-getHrPartners-policy"
  role = aws_iam_role.get_hr_partners.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "TenantsMemberRead"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = [aws_dynamodb_table.tenants.arn, "${aws_dynamodb_table.tenants.arn}/index/tenant-index"]
      },
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/getHrPartners:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "ListHrStaffGroup"
        Effect   = "Allow"
        Action   = ["cognito-idp:ListUsersInGroup"]
        Resource = "arn:aws:cognito-idp:${var.aws_region}:${var.aws_account_id}:userpool/${aws_cognito_user_pool.naleko_dev.id}"
      }
    ]
  })
}

# ─── ONB-03: checkEmployeeEmail ──────────────────────────────────────────────
resource "aws_iam_role" "check_employee_email" {
  name        = "naleko-checkEmployeeEmail-role"
  description = "Execution role for checkEmployeeEmail Lambda (ONB-03)"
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

resource "aws_iam_role_policy" "check_employee_email" {
  name = "naleko-checkEmployeeEmail-policy"
  role = aws_iam_role.check_employee_email.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/checkEmployeeEmail:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "DynamoDBEmailIndexQuery"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/employees/index/email-index"
      }
    ]
  })
}

# ─── NH-13: triggerExternalVerification ─────────────────────────────────────
resource "aws_iam_role" "trigger_external_verification" {
  name        = "naleko-triggerExternalVerification-role"
  description = "Execution role for triggerExternalVerification Lambda (NH-13)"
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

resource "aws_iam_role_policy" "trigger_external_verification" {
  name = "naleko-triggerExternalVerification-policy"
  role = aws_iam_role.trigger_external_verification.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "CompanyIndexQuery"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = ["${aws_dynamodb_table.documents.arn}/index/tenant-index"]
      },
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/triggerExternalVerification:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid    = "DynamoDB"
        Effect = "Allow"
        Action = ["dynamodb:Scan", "dynamodb:PutItem"]
        Resource = [
          "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/documents",
          "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/external-verification-requests",
        ]
      },
      {
        Sid      = "KMSPIIKey"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:GenerateDataKey", "kms:GenerateDataKeyWithoutPlaintext", "kms:DescribeKey"]
        Resource = module.kms_pii.key_arn
      }
    ]
  })
}

# ─── NH-13-swagger: serveDocs ────────────────────────────────────────────────────────────────────────
resource "aws_iam_role" "serve_docs" {
  name        = "naleko-serveDocs-role"
  description = "Execution role for serveDocs Lambda - serves GET /docs + GET /openapi.yaml"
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

resource "aws_iam_role_policy" "serve_docs" {
  name = "naleko-serveDocs-policy"
  role = aws_iam_role.serve_docs.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/serveDocs:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      }
    ]
  })
}

# ─── NH-40: summariseVerification ───────────────────────────────────────────
resource "aws_iam_role" "summarise_verification" {
  name        = "naleko-summariseVerification-role"
  description = "Execution role for summariseVerification Lambda - Bedrock + DynamoDB read-only"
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

resource "aws_iam_role_policy" "summarise_verification" {
  name = "naleko-summariseVerification-policy"
  role = aws_iam_role.summarise_verification.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/summariseVerification:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        # NH-40: read-only — GetItem on document-verification table only
        Sid      = "DynamoDBRead"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/document-verification"
      },
      {
        Sid      = "KMSDecrypt"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:DescribeKey"]
        Resource = module.kms_pii.key_arn
      },
      {
        # NH-40: least-privilege — InvokeModel only on Claude 3 Haiku
        Sid      = "BedrockInvokeModel"
        Effect   = "Allow"
        Action   = ["bedrock:InvokeModel"]
        Resource = "arn:aws:bedrock:*::foundation-model/anthropic.claude-3-haiku-20240307-v1:0"
      }
    ]
  })
}

# ONB-22: the person's email decides whether the model may be called (a test person never reaches it). A second policy: the
# first stays as ten-02 pins it.
resource "aws_iam_role_policy" "summarise_verification_employees" {
  name = "naleko-summariseVerification-employees-policy"
  role = aws_iam_role.summarise_verification.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid      = "EmployeesRead"
      Effect   = "Allow"
      Action   = ["dynamodb:GetItem"]
      Resource = aws_dynamodb_table.employees.arn
    }]
  })
}

# ─── NH-41: classifyOnboardingRisk ───────────────────────────────────────────
resource "aws_iam_role" "classify_onboarding_risk" {
  name        = "naleko-classifyOnboardingRisk-role"
  description = "Execution role for classifyOnboardingRisk Lambda - Bedrock risk classifier"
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

resource "aws_iam_role_policy" "classify_onboarding_risk" {
  name = "naleko-classifyOnboardingRisk-policy"
  role = aws_iam_role.classify_onboarding_risk.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/classifyOnboardingRisk:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        # NH-41: Query verifications via employeeId-index GSI (no PII read)
        Sid    = "DynamoDBQueryVerifications"
        Effect = "Allow"
        Action = ["dynamodb:Query"]
        Resource = [
          "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/document-verification",
          "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/document-verification/index/employeeId-index",
        ]
      },
      {
        # NH-41: Persist riskBand, riskReason, riskAssessedAt to employees table.
        # GetItem: the AI cost guardrail reads the employee's email to skip AI
        # for test data (lambda/shared/ai-guard.mjs).
        Sid      = "DynamoDBUpdateEmployee"
        Effect   = "Allow"
        Action   = ["dynamodb:UpdateItem", "dynamodb:GetItem"]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/employees"
      },
      {
        Sid      = "KMSDecrypt"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:DescribeKey"]
        Resource = module.kms_pii.key_arn
      },
      {
        # NH-41: cross-region inference profile requires wildcard resource
        Sid      = "BedrockInvokeModel"
        Effect   = "Allow"
        Action   = ["bedrock:InvokeModel"]
        Resource = "*"
      }
    ]
  })
}

# ─── NH-27: auditLogConsumer ──────────────────────────────────────────────────
resource "aws_iam_role" "audit_log_consumer" {
  name        = "naleko-auditLogConsumer-role"
  description = "Execution role for auditLogConsumer Lambda - append-only to onboarding-events"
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

resource "aws_iam_role_policy" "audit_log_consumer" {
  name = "naleko-auditLogConsumer-policy"
  role = aws_iam_role.audit_log_consumer.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/auditLogConsumer:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        # INTENTIONALLY PutItem ONLY — no UpdateItem, no DeleteItem
        # This enforces immutability at the IAM layer for POPIA compliance
        Sid    = "AuditTableAppendOnly"
        Effect = "Allow"
        Action = ["dynamodb:PutItem"]
        Resource = [
          "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/onboarding-events",
          "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/onboarding-events/index/*",
        ]
      },
      {
        Sid      = "KMSAudit"
        Effect   = "Allow"
        Action   = ["kms:GenerateDataKey", "kms:Decrypt", "kms:DescribeKey"]
        Resource = module.kms_pii.key_arn
      }
    ]
  })
}

# ─── NH-notification-emails: sendNotificationEmail ───────────────────────────

resource "aws_iam_role" "send_notification_email" {
  name        = "naleko-sendNotificationEmail-role"
  description = "Execution role for sendNotificationEmail Lambda"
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

resource "aws_iam_role_policy" "send_notification_email" {
  name = "naleko-sendNotificationEmail-policy"
  role = aws_iam_role.send_notification_email.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/sendNotificationEmail:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid    = "ReadEmployees"
        Effect = "Allow"
        Action = ["dynamodb:GetItem"]
        Resource = [
          "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/employees",
          "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/employees/index/*",
        ]
      },
      {
        Sid    = "ReadDocuments"
        Effect = "Allow"
        Action = ["dynamodb:Query"]
        Resource = [
          "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/documents",
          "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/documents/index/*",
        ]
      },
      {
        # NH-395: one read of the event's company card (Onboarding on and ACTIVE) before anything is sent.
        Sid      = "CompanyCardRead"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = aws_dynamodb_table.tenants.arn
      },
      {
        Sid      = "SSMPostmarkToken"
        Effect   = "Allow"
        Action   = ["ssm:GetParameter"]
        Resource = "arn:aws:ssm:${var.aws_region}:${var.aws_account_id}:parameter/naleko/postmark/api_token"
      },
      {
        Sid      = "KMSDecrypt"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:DescribeKey"]
        Resource = module.kms_pii.key_arn
      }
    ]
  })
}

# ─── NH-43: agentAuthorizer ───────────────────────────────────────────────────

resource "aws_iam_role" "agent_api_authorizer" {
  name        = "naleko-agentAuthorizer-role"
  description = "Execution role for agentAuthorizer Lambda"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Action    = "sts:AssumeRole"
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy" "agent_api_authorizer" {
  name = "naleko-agentAuthorizer-policy"
  role = aws_iam_role.agent_api_authorizer.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/agentAuthorizer:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        # NH-43: read API key secret to validate x-api-key header
        Sid      = "GetAgentAPIKeySecret"
        Effect   = "Allow"
        Action   = ["secretsmanager:GetSecretValue"]
        Resource = aws_secretsmanager_secret.agent_api_key.arn
      }
    ]
  })
}

# ─── NH-43: getEmployee ───────────────────────────────────────────────────────

resource "aws_iam_role" "get_employee" {
  name        = "naleko-getEmployee-role"
  description = "Execution role for getEmployee Lambda"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Action    = "sts:AssumeRole"
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy" "get_employee" {
  name = "naleko-getEmployee-policy"
  role = aws_iam_role.get_employee.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/getEmployee:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        # NH-43: read employee record from employees table
        Sid      = "GetEmployee"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = aws_dynamodb_table.employees.arn
      },
      {
        # NH-43: decrypt KMS-encrypted PII fields (if needed for future enrichment)
        Sid      = "KMSDecrypt"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:DescribeKey"]
        Resource = module.kms_pii.key_arn
      }
    ]
  })
}

# ─── NH-43: queryAuditLog ────────────────────────────────────────────────────

resource "aws_iam_role" "query_audit_log" {
  name        = "naleko-queryAuditLog-role"
  description = "Execution role for queryAuditLog Lambda"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Action    = "sts:AssumeRole"
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy" "query_audit_log" {
  name = "naleko-queryAuditLog-policy"
  role = aws_iam_role.query_audit_log.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/queryAuditLog:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        # NH-43: query audit log events — supports both GSI query and full scan
        Sid    = "QueryAuditEvents"
        Effect = "Allow"
        Action = ["dynamodb:Query", "dynamodb:Scan"]
        Resource = [
          aws_dynamodb_table.onboarding_events.arn,
          "${aws_dynamodb_table.onboarding_events.arn}/index/*",
        ]
      }
    ]
  })
}

# ─── NH-45: serveAgentManifest ────────────────────────────────────────────────
# No AWS service calls — Lambda only reads a bundled JSON file.

resource "aws_iam_role" "serve_agent_manifest" {
  name        = "naleko-serveAgentManifest-role"
  description = "Execution role for serveAgentManifest Lambda"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Action    = "sts:AssumeRole"
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy" "serve_agent_manifest" {
  name = "naleko-serveAgentManifest-policy"
  role = aws_iam_role.serve_agent_manifest.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/serveAgentManifest:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      }
    ]
  })
}

# ─── NH-47: nalekoMcpServer ───────────────────────────────────────────────────

resource "aws_iam_role" "naleko_mcp_server" {
  name        = "naleko-mcpServer-role"
  description = "Execution role for nalekoMcpServer Lambda (MCP HTTP+SSE transport)"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Action    = "sts:AssumeRole"
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy" "naleko_mcp_server" {
  name = "naleko-mcpServer-policy"
  role = aws_iam_role.naleko_mcp_server.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/nalekoMcpServer:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        # Resolve the agent API key at Lambda init time
        Sid      = "ReadAgentApiKey"
        Effect   = "Allow"
        Action   = ["secretsmanager:GetSecretValue"]
        Resource = "arn:aws:secretsmanager:${var.aws_region}:${var.aws_account_id}:secret:naleko/agent-api-key*"
      }
    ]
  })
}

# ONB-22: the MCP server reads the real secret (naleko/agent/api-key) at run time. A second policy: the first stays as ten-02
# pins it (its statement names a secret that does not exist, and grants nothing).
resource "aws_iam_role_policy" "naleko_mcp_server_agent_key" {
  name = "naleko-mcpServer-agent-key-policy"
  role = aws_iam_role.naleko_mcp_server.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid      = "ReadAgentApiKey"
      Effect   = "Allow"
      Action   = ["secretsmanager:GetSecretValue"]
      Resource = "arn:aws:secretsmanager:${var.aws_region}:${var.aws_account_id}:secret:naleko/agent/api-key*"
    }]
  })
}

# ─── NH-55: getBatchRiskReport ────────────────────────────────────────────────
resource "aws_iam_role" "get_batch_risk_report" {
  name        = "naleko-getBatchRiskReport-role"
  description = "Execution role for getBatchRiskReport Lambda - batch risk classification"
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

resource "aws_iam_role_policy" "get_batch_risk_report" {
  name = "naleko-getBatchRiskReport-policy"
  role = aws_iam_role.get_batch_risk_report.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "CompanyIndexQuery"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = ["${aws_dynamodb_table.employees.arn}/index/tenant-index", "${aws_dynamodb_table.document_verification.arn}/index/tenant-index"]
      },
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/getBatchRiskReport:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        # NH-55: Full scan of employees table (manager/agent scope)
        Sid      = "DynamoDBReadEmployees"
        Effect   = "Allow"
        Action   = ["dynamodb:Scan"]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/employees"
      },
      {
        # NH-55: Query verifications per employee via GSI
        Sid    = "DynamoDBQueryVerifications"
        Effect = "Allow"
        Action = ["dynamodb:Query"]
        Resource = [
          "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/document-verification",
          "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/document-verification/index/employeeId-index",
        ]
      },
      {
        # NH-55: invoke Bedrock for batch risk classification (max 5 concurrent)
        Sid      = "BedrockInvokeModel"
        Effect   = "Allow"
        Action   = ["bedrock:InvokeModel"]
        Resource = "*"
      },
      {
        # NH-55: decrypt KMS-encrypted DynamoDB attributes
        Sid      = "KMSDecrypt"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:DescribeKey"]
        Resource = module.kms_pii.key_arn
      }
    ]
  })
}

# ─── NH-73: approveAgentAction ───────────────────────────────────────────────────────────────

resource "aws_iam_role" "approve_agent_action" {
  name        = "naleko-approveAgentAction-role"
  description = "Execution role for approveAgentAction Lambda (NH-73)"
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

resource "aws_iam_role_policy" "approve_agent_action" {
  name = "naleko-approveAgentAction-policy"
  role = aws_iam_role.approve_agent_action.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/approveAgentAction:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "PendingActionsReadWrite"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem"]
        Resource = aws_dynamodb_table.pending_actions.arn
      },
      {
        Sid      = "AgentApiKeyRead"
        Effect   = "Allow"
        Action   = ["secretsmanager:GetSecretValue"]
        Resource = "arn:aws:secretsmanager:${var.aws_region}:${var.aws_account_id}:secret:naleko/agent/api-key*"
      },
    ]
  })
}

# ONB-22: the approver's rights, in a second policy so the first stays as ten-02 pins it. A person's approval runs the real
# review function, reads the document it decides, and is published for the audit log.
resource "aws_iam_role_policy" "approve_agent_action_onb22" {
  name = "naleko-approveAgentAction-proposals-policy"
  role = aws_iam_role.approve_agent_action.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "ProposalsOfTheCompany"
        Effect = "Allow"
        Action = ["dynamodb:Query", "dynamodb:GetItem", "dynamodb:UpdateItem"]
        Resource = [
          aws_dynamodb_table.pending_actions.arn,
          "${aws_dynamodb_table.pending_actions.arn}/index/*",
        ]
      },
      {
        Sid      = "ReadTheDocumentItDecides"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = [aws_dynamodb_table.documents.arn, aws_dynamodb_table.document_verification.arn]
      },
      {
        Sid      = "PublishTheApproval"
        Effect   = "Allow"
        Action   = ["events:PutEvents"]
        Resource = aws_cloudwatch_event_bus.naleko_onboarding.arn
      },
      {
        Sid      = "RunTheReview"
        Effect   = "Allow"
        Action   = ["lambda:InvokeFunction"]
        Resource = aws_lambda_function.review_document_verification.arn
      },
    ]
  })
}

# ─── ONB-22: createProposal ───────────────────────────────────────────────────

resource "aws_iam_role" "create_proposal" {
  name        = "naleko-createProposal-role"
  description = "Execution role for createProposal Lambda (ONB-22)"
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

resource "aws_iam_role_policy" "create_proposal" {
  name = "naleko-createProposal-policy"
  role = aws_iam_role.create_proposal.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/createProposal:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid    = "ProposalsWrite"
        Effect = "Allow"
        Action = ["dynamodb:PutItem", "dynamodb:Query"]
        Resource = [
          aws_dynamodb_table.pending_actions.arn,
          "${aws_dynamodb_table.pending_actions.arn}/index/*",
        ]
      },
      {
        Sid      = "ReadTheDocument"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = [aws_dynamodb_table.documents.arn, aws_dynamodb_table.document_verification.arn, aws_dynamodb_table.employees.arn]
      },
      {
        # findDocument: a Query on the company index; a Scan of documents until TEN-02 step 2 ends the legacy rule.
        Sid      = "FindTheDocument"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = [aws_dynamodb_table.documents.arn, "${aws_dynamodb_table.documents.arn}/index/tenant-index"]
      },
      {
        Sid      = "FindTheFoundingDocument"
        Effect   = "Allow"
        Action   = ["dynamodb:Scan"]
        Resource = aws_dynamodb_table.documents.arn
      },
      {
        Sid      = "PublishTheProposal"
        Effect   = "Allow"
        Action   = ["events:PutEvents"]
        Resource = aws_cloudwatch_event_bus.naleko_onboarding.arn
      },
    ]
  })
}

# ─── archiveAuditLog ─────────────────────────────────────────────────────────
# NH-77: Reads from DynamoDB Stream on naleko-agent-audit, writes gzipped JSONL to S3

resource "aws_iam_role" "archive_audit_log" {
  name        = "naleko-archiveAuditLog-role"
  description = "Execution role for archiveAuditLog Lambda (NH-77)"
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

resource "aws_iam_role_policy" "archive_audit_log" {
  name = "naleko-archiveAuditLog-policy"
  role = aws_iam_role.archive_audit_log.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/archiveAuditLog:*"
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
        Resource = aws_dynamodb_table.agent_audit.stream_arn
      },
      {
        Sid      = "S3PutObject"
        Effect   = "Allow"
        Action   = ["s3:PutObject"]
        Resource = "${aws_s3_bucket.audit_archive.arn}/*"
      },
      {
        Sid      = "SqsDlq"
        Effect   = "Allow"
        Action   = ["sqs:SendMessage"]
        Resource = aws_sqs_queue.archive_audit_log_dlq.arn
      },
      {
        Sid      = "KmsDecryptStream"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:DescribeKey"]
        Resource = module.kms_pii.key_arn
      },
    ]
  })
}

# ─── ONB-04: lookupInvite ───────────────────────────────────────────────────
resource "aws_iam_role" "lookup_invite" {
  name        = "naleko-lookupInvite-role"
  description = "Execution role for lookupInvite Lambda (ONB-04)"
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

resource "aws_iam_role_policy" "lookup_invite" {
  name = "naleko-lookupInvite-policy"
  role = aws_iam_role.lookup_invite.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "CompanyCardRead"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = aws_dynamodb_table.tenants.arn
      },
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/lookupInvite:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "InviteRead"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = aws_dynamodb_table.employee_invites.arn
      },
      {
        Sid      = "EmployeeRead"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/employees"
      }
    ]
  })
}

# ─── ONB-04: redeemInvite ───────────────────────────────────────────────────
resource "aws_iam_role" "redeem_invite" {
  name        = "naleko-redeemInvite-role"
  description = "Execution role for redeemInvite Lambda (ONB-04)"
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

resource "aws_iam_role_policy" "redeem_invite" {
  name = "naleko-redeemInvite-policy"
  role = aws_iam_role.redeem_invite.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/redeemInvite:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "InviteReadClaim"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem"]
        Resource = aws_dynamodb_table.employee_invites.arn
      },
      {
        Sid      = "EmployeeRead"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/employees"
      },
      {
        Sid      = "SetPassword"
        Effect   = "Allow"
        Action   = ["cognito-idp:AdminSetUserPassword", "cognito-idp:AdminGetUser", "cognito-idp:AdminListGroupsForUser"]
        Resource = "arn:aws:cognito-idp:${var.aws_region}:${var.aws_account_id}:userpool/${aws_cognito_user_pool.naleko_dev.id}"
      },
      {
        # NH-390: a first Administrator's link checks the sign-in has exactly one Member row, this company's.
        Sid      = "MemberRowRead"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = aws_dynamodb_table.tenants.arn
      },
      {
        # NH-395: a paused company's link sets no password; the company card says whether it is paused.
        Sid      = "CompanyCardRead"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = aws_dynamodb_table.tenants.arn
      }
    ]
  })
}

# ─── ONB-05: getMyStart ───────────────────────────────────────────────────────
resource "aws_iam_role" "get_my_start" {
  name        = "naleko-getMyStart-role"
  description = "Execution role for getMyStart Lambda (ONB-05)"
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

resource "aws_iam_role_policy" "get_my_start" {
  name = "naleko-getMyStart-policy"
  role = aws_iam_role.get_my_start.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "CompanyCardRead"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = aws_dynamodb_table.tenants.arn
      },
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/getMyStart:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "EmployeeByEmail"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/employees/index/email-index"
      },
      {
        Sid      = "ConsentRead"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = aws_dynamodb_table.employee_consents.arn
      },
    ]
  })
}

# ─── ONB-05: recordConsent ───────────────────────────────────────────────────────
resource "aws_iam_role" "record_consent" {
  name        = "naleko-recordConsent-role"
  description = "Execution role for recordConsent Lambda (ONB-05)"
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

resource "aws_iam_role_policy" "record_consent" {
  name = "naleko-recordConsent-policy"
  role = aws_iam_role.record_consent.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "CompanyCardRead"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = aws_dynamodb_table.tenants.arn
      },
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/recordConsent:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "EmployeeByEmail"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/employees/index/email-index"
      },
      {
        Sid      = "ConsentReadAdd"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:PutItem"]
        Resource = aws_dynamodb_table.employee_consents.arn
      },
    ]
  })
}

# ─── ONB-06: getMyDocuments ───────────────────────────────────────────────────────
resource "aws_iam_role" "get_my_documents" {
  name        = "naleko-getMyDocuments-role"
  description = "Execution role for getMyDocuments Lambda (ONB-06)"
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

resource "aws_iam_role_policy" "get_my_documents" {
  name = "naleko-getMyDocuments-policy"
  role = aws_iam_role.get_my_documents.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/getMyDocuments:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "EmployeeByEmail"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/employees/index/email-index"
      },
      {
        Sid      = "DocumentsRead"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/documents"
      },
    ]
  })
}

# ─── ONB-06: createMyUploadLink ───────────────────────────────────────────────────────
resource "aws_iam_role" "create_my_upload_link" {
  name        = "naleko-createMyUploadLink-role"
  description = "Execution role for createMyUploadLink Lambda (ONB-06)"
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

resource "aws_iam_role_policy" "create_my_upload_link" {
  name = "naleko-createMyUploadLink-policy"
  role = aws_iam_role.create_my_upload_link.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/createMyUploadLink:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "EmployeeByEmail"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/employees/index/email-index"
      },
      {
        Sid      = "ConsentRead"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = aws_dynamodb_table.employee_consents.arn
      },
      {
        Sid      = "DocumentRowAdd"
        Effect   = "Allow"
        Action   = ["dynamodb:PutItem"]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/documents"
      },
      {
        # The role signs a presigned PUT, so it must itself be allowed to put into uploads/.
        Sid      = "S3PresignedPut"
        Effect   = "Allow"
        Action   = ["s3:PutObject"]
        Resource = "arn:aws:s3:::${local.document_uploads_bucket}/uploads/*"
      },
    ]
  })
}

# ─── ONB-18: getInvite ──────────────────────────────────────────────────────
resource "aws_iam_role" "get_invite" {
  name        = "naleko-getInvite-role"
  description = "Execution role for getInvite Lambda (ONB-18)"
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

resource "aws_iam_role_policy" "get_invite" {
  name = "naleko-getInvite-policy"
  role = aws_iam_role.get_invite.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/getInvite:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "EmployeeRead"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/employees"
      },
      {
        Sid      = "InviteIndexQuery"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = "${aws_dynamodb_table.employee_invites.arn}/index/employee-index"
      }
    ]
  })
}

# ─── ONB-18: resendInvite ───────────────────────────────────────────────────
resource "aws_iam_role" "resend_invite" {
  name        = "naleko-resendInvite-role"
  description = "Execution role for resendInvite Lambda (ONB-18)"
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

resource "aws_iam_role_policy" "resend_invite" {
  name = "naleko-resendInvite-policy"
  role = aws_iam_role.resend_invite.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "CompanyCardRead"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = aws_dynamodb_table.tenants.arn
      },
      {
        Sid      = "TenantsMemberRead"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = [aws_dynamodb_table.tenants.arn, "${aws_dynamodb_table.tenants.arn}/index/tenant-index"]
      },
      {
        Sid      = "TenantsMemberWrite"
        Effect   = "Allow"
        Action   = ["dynamodb:PutItem"]
        Resource = [aws_dynamodb_table.tenants.arn]
      },
      {
        # NH-396 B: the day's invitation count of the caller's company (TENANT#<id> / INVITES#<day>).
        Sid      = "InviteLimitCount"
        Effect   = "Allow"
        Action   = ["dynamodb:UpdateItem"]
        Resource = aws_dynamodb_table.tenants.arn
        Condition = {
          "ForAllValues:StringLike" = { "dynamodb:LeadingKeys" = ["TENANT#*"] }
        }
      },
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/resendInvite:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "EmployeeRead"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/employees"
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
        Action   = ["cognito-idp:AdminCreateUser", "cognito-idp:AdminAddUserToGroup", "cognito-idp:AdminGetUser", "cognito-idp:AdminListGroupsForUser"]
        Resource = "arn:aws:cognito-idp:${var.aws_region}:${var.aws_account_id}:userpool/${aws_cognito_user_pool.naleko_dev.id}"
      },
      {
        Sid      = "StartOnboardingWorkflow"
        Effect   = "Allow"
        Action   = ["states:StartExecution"]
        Resource = aws_sfn_state_machine.onboarding.arn
      },
      {
        Sid      = "EmployeeOwnerWrite"
        Effect   = "Allow"
        Action   = ["dynamodb:UpdateItem"]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/employees"
      }
    ]
  })
}

# ─── ONB-24 ──────────────────────────────────────────────────────────────────
resource "aws_iam_role" "cognito_email_sender" {
  name = "naleko-cognitoEmailSender-role"
  path = "/naleko/"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Action = "sts:AssumeRole", Effect = "Allow", Principal = { Service = "lambda.amazonaws.com" } }]
  })
}

resource "aws_iam_role_policy" "cognito_email_sender" {
  name = "naleko-cognitoEmailSender-policy"
  role = aws_iam_role.cognito_email_sender.name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/cognitoEmailSender:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "PostmarkToken"
        Effect   = "Allow"
        Action   = ["ssm:GetParameter"]
        Resource = "arn:aws:ssm:${var.aws_region}:${var.aws_account_id}:parameter/naleko/postmark/api_token"
      },
      {
        # NH-403: the sign-in's own Member row, to find its company.
        Sid      = "ReadMembership"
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
        # NH-403: the company card, for its name.
        Sid      = "ReadCompanyName"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = aws_dynamodb_table.tenants.arn
        Condition = {
          "ForAllValues:StringLike" = {
            "dynamodb:LeadingKeys" = ["TENANT#*"]
          }
        }
      }
    ]
  })
}

resource "aws_iam_role_policy" "cognito_email_sender_sink" {
  count = var.environment != "prod" ? 1 : 0
  name  = "naleko-cognitoEmailSender-dev-sink"
  role  = aws_iam_role.cognito_email_sender.name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid      = "DevSink"
      Effect   = "Allow"
      Action   = ["dynamodb:PutItem"]
      Resource = aws_dynamodb_table.reset_test_sink[0].arn
    }]
  })
}

resource "aws_iam_role" "cognito_post_confirmation" {
  name = "naleko-cognitoPostConfirmation-role"
  path = "/naleko/"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Action = "sts:AssumeRole", Effect = "Allow", Principal = { Service = "lambda.amazonaws.com" } }]
  })
}

resource "aws_iam_role_policy" "cognito_post_confirmation" {
  name = "naleko-cognitoPostConfirmation-policy"
  role = aws_iam_role.cognito_post_confirmation.name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/cognitoPostConfirmation:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "SignOutEverywhere"
        Effect   = "Allow"
        Action   = ["cognito-idp:AdminUserGlobalSignOut"]
        Resource = aws_cognito_user_pool.naleko_dev.arn
      }
    ]
  })
}

# ─── TEN-01: tenantPreToken ───────────────────────────────────────────────────
resource "aws_iam_role" "tenant_pre_token" {
  name        = "naleko-tenantPreToken-role"
  description = "Execution role for tenantPreToken Lambda (TEN-01)"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Action    = "sts:AssumeRole"
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy" "tenant_pre_token" {
  name = "naleko-tenantPreToken-policy"
  role = aws_iam_role.tenant_pre_token.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/tenantPreToken:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "TenantsQuery"
        Effect   = "Allow"
        Action   = ["dynamodb:Query"]
        Resource = aws_dynamodb_table.tenants.arn
      },
      {
        # NH-395: one read of the company card after the company is found, for the company_paused claim.
        Sid      = "CompanyCardRead"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = aws_dynamodb_table.tenants.arn
      }
    ]
  })
}

# ─── MOD-01: getCompanyModules ───────────────────────────────────────────────
# Reads one Company row. KMS decrypt through kms_pii dynamodb_read_role_arns (infra/kms.tf), nothing else.
resource "aws_iam_role" "get_company_modules" {
  name        = "naleko-getCompanyModules-role"
  description = "Execution role for getCompanyModules Lambda (MOD-01)"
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

resource "aws_iam_role_policy" "get_company_modules" {
  name = "naleko-getCompanyModules-policy"
  role = aws_iam_role.get_company_modules.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "CompanyRowRead"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = [aws_dynamodb_table.tenants.arn]
      },
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/getCompanyModules:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      }
    ]
  })
}

# ─── TEN-06: userMigration ────────────────────────────────────────────────────
resource "aws_iam_role" "user_migration" {
  name        = "naleko-userMigration-role"
  description = "Execution role for userMigration Lambda (TEN-06)"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Action    = "sts:AssumeRole"
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy" "user_migration" {
  name = "naleko-userMigration-policy"
  role = aws_iam_role.user_migration.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/userMigration:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        # The TalentFlow pool only: the sign-in check, the lookup and the person's groups.
        Sid      = "TalentFlowPool"
        Effect   = "Allow"
        Action   = ["cognito-idp:AdminInitiateAuth", "cognito-idp:AdminGetUser", "cognito-idp:AdminListGroupsForUser"]
        Resource = "arn:aws:cognito-idp:${var.aws_region}:${var.aws_account_id}:userpool/${var.talent_flow_user_pool_id}"
      },
      {
        # Pending rows only (MIGRATE#<email>); never a Member row.
        Sid      = "PendingRowWrite"
        Effect   = "Allow"
        Action   = ["dynamodb:PutItem"]
        Resource = aws_dynamodb_table.tenants.arn
        Condition = {
          "ForAllValues:StringLike" = { "dynamodb:LeadingKeys" = ["MIGRATE#*"] }
        }
      }
    ]
  })
}

# ─── ONB-14: revealDocumentField ──────────────────────────────────────────────
# Reads two rows by key, decrypts one value, puts one event. It is in no kms_pii list: the key policy delegates to IAM in this
# account, so the role's own kms:Decrypt is enough and it holds no Encrypt or data-key right.

resource "aws_iam_role" "reveal_document_field" {
  name        = "naleko-revealDocumentField-role"
  description = "Execution role for revealDocumentField Lambda"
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

resource "aws_iam_role_policy" "reveal_document_field" {
  name = "naleko-revealDocumentField-policy"
  role = aws_iam_role.reveal_document_field.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/revealDocumentField:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid    = "DynamoDBGetItem"
        Effect = "Allow"
        Action = ["dynamodb:GetItem"]
        Resource = [
          aws_dynamodb_table.documents.arn,
          aws_dynamodb_table.document_verification.arn,
        ]
      },
      {
        Sid      = "KMSPIIKeyDecrypt"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:DescribeKey"]
        Resource = module.kms_pii.key_arn
      },
      {
        Sid      = "EventBridgePublish"
        Effect   = "Allow"
        Action   = ["events:PutEvents"]
        Resource = aws_cloudwatch_event_bus.naleko_onboarding.arn
      }
    ]
  })
}
