# NH-321 step A: candidates' CVs. One function on the TalentFlow API. Files live in the upload bucket under
# recruitment/<tenant>/candidates/<id>/cv/, never uploads/ (no OCR trigger, no AI). Key rights come from the role's own policy.

resource "aws_cloudwatch_log_group" "candidate_cv" {
  name              = "/aws/lambda/candidateCv"
  retention_in_days = 30
}

resource "aws_iam_role" "candidate_cv" {
  name        = "naleko-candidateCv-role"
  description = "Execution role for candidateCv Lambda (NH-321)"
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

resource "aws_iam_role_policy" "candidate_cv" {
  name = "naleko-candidateCv-policy"
  role = aws_iam_role.candidate_cv.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "CvFiles"
        Effect   = "Allow"
        Action   = ["s3:PutObject", "s3:GetObject", "s3:GetObjectVersion", "s3:DeleteObject", "s3:DeleteObjectVersion"]
        Resource = "${aws_s3_bucket.document_uploads.arn}/recruitment/*/candidates/*/cv/*"
      },
      {
        Sid       = "CvList"
        Effect    = "Allow"
        Action    = ["s3:ListBucketVersions"]
        Resource  = aws_s3_bucket.document_uploads.arn
        Condition = { StringLike = { "s3:prefix" = "recruitment/*/candidates/*/cv/" } }
      },
      {
        Sid      = "KmsCvFiles"
        Effect   = "Allow"
        Action   = ["kms:GenerateDataKey", "kms:Decrypt"]
        Resource = module.kms_pii.key_arn
        Condition = {
          StringEquals = {
            "kms:ViaService"                   = "s3.${var.aws_region}.amazonaws.com"
            "kms:EncryptionContext:aws:s3:arn" = aws_s3_bucket.document_uploads.arn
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
        Sid      = "Companies"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = aws_dynamodb_table.tenants.arn
      },
      {
        Sid      = "State"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:DeleteItem", "dynamodb:ConditionCheckItem"]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/talent-flow-state"
      },
      {
        Sid      = "Roles"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem"]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${var.aws_account_id}:table/talent-flow-roles"
      },
      {
        Sid      = "StateTableKey"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:DescribeKey", "kms:GenerateDataKey"]
        Resource = data.aws_kms_key.talent_flow.arn
      },
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/candidateCv:*"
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

resource "aws_lambda_function" "candidate_cv" {
  function_name = "candidateCv"
  role          = aws_iam_role.candidate_cv.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 256
  timeout       = 30
  architectures = ["arm64"]

  environment {
    variables = merge({
      TENANTS_TABLE    = aws_dynamodb_table.tenants.name
      STATE_TABLE_NAME = "talent-flow-state"
      ROLES_TABLE_NAME = "talent-flow-roles"
    }, local.upload_bucket_env)
  }

  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = aws_cloudwatch_log_group.candidate_cv.name
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = { Component = "TalentFlow", Ticket = "NH-321" }
}

resource "aws_apigatewayv2_integration" "candidate_cv" {
  api_id                 = data.aws_apigatewayv2_api.talent_flow_api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.candidate_cv.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "candidate_cv_upload_link" {
  api_id             = data.aws_apigatewayv2_api.talent_flow_api.id
  route_key          = "POST /v1/candidates/{id}/cv/upload-link"
  target             = "integrations/${aws_apigatewayv2_integration.candidate_cv.id}"
  authorization_type = "JWT"
  authorizer_id      = local.talent_flow_cognito_authorizer_id
}

resource "aws_apigatewayv2_route" "candidate_cv_save" {
  api_id             = data.aws_apigatewayv2_api.talent_flow_api.id
  route_key          = "PUT /v1/candidates/{id}/cv"
  target             = "integrations/${aws_apigatewayv2_integration.candidate_cv.id}"
  authorization_type = "JWT"
  authorizer_id      = local.talent_flow_cognito_authorizer_id
}

resource "aws_apigatewayv2_route" "candidate_cv_read" {
  api_id             = data.aws_apigatewayv2_api.talent_flow_api.id
  route_key          = "GET /v1/candidates/{id}/cv"
  target             = "integrations/${aws_apigatewayv2_integration.candidate_cv.id}"
  authorization_type = "JWT"
  authorizer_id      = local.talent_flow_cognito_authorizer_id
}

resource "aws_apigatewayv2_route" "candidate_cv_open" {
  api_id             = data.aws_apigatewayv2_api.talent_flow_api.id
  route_key          = "POST /v1/candidates/{id}/cv/open"
  target             = "integrations/${aws_apigatewayv2_integration.candidate_cv.id}"
  authorization_type = "JWT"
  authorizer_id      = local.talent_flow_cognito_authorizer_id
}

resource "aws_apigatewayv2_route" "candidate_cv_remove" {
  api_id             = data.aws_apigatewayv2_api.talent_flow_api.id
  route_key          = "DELETE /v1/candidates/{id}/cv"
  target             = "integrations/${aws_apigatewayv2_integration.candidate_cv.id}"
  authorization_type = "JWT"
  authorizer_id      = local.talent_flow_cognito_authorizer_id
}

resource "aws_lambda_permission" "candidate_cv" {
  statement_id  = "AllowTalentFlowAPIInvokeCandidateCv"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.candidate_cv.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${data.aws_apigatewayv2_api.talent_flow_api.execution_arn}/*/*/v1/candidates/*/cv*"
}

resource "aws_cloudwatch_log_metric_filter" "candidate_cv_old_not_removed" {
  name           = "NalekoCandidateCvOldNotRemoved"
  log_group_name = aws_cloudwatch_log_group.candidate_cv.name
  pattern        = "{ $.message = \"CV_OLD_NOT_REMOVED\" }"

  metric_transformation {
    name          = "CandidateCvOldNotRemoved"
    namespace     = "Naleko/Recruitment"
    value         = "1"
    default_value = 0
  }
}

resource "aws_cloudwatch_metric_alarm" "candidate_cv_old_not_removed" {
  alarm_name          = "naleko-candidate-cv-old-not-removed"
  alarm_description   = "candidateCv could not delete an old CV version (NH-321); the next change or the removal sweeps the folder"
  namespace           = "Naleko/Recruitment"
  metric_name         = "CandidateCvOldNotRemoved"
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"

  alarm_actions = module.alarms[*].sns_topic_arn
  ok_actions    = module.alarms[*].sns_topic_arn
}
