# NH-393 (MT-07) step A: the company logo.
#  - logo_waiting: the private waiting place the browser uploads into (expires every object after 1 day).
#  - company_logos: the pictures store, holding only the server's re-drawn PNGs, read only by its own CloudFront distribution.
#  - companyLogo: three routes on the employees API (Cognito JWT), its own role.

resource "aws_s3_bucket" "logo_waiting" {
  bucket = "naleko-people-${var.environment}-logo-waiting-${var.aws_account_id}"
  tags = {
    DataClassification = "Internal"
  }
  # OPS-05: every bucket carries prevent_destroy (scripts/ci/check-prevent-destroy.py); nothing is kept here, but the CI check asks it.
  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_public_access_block" "logo_waiting" {
  bucket                  = aws_s3_bucket.logo_waiting.id
  block_public_acls       = true
  ignore_public_acls      = true
  block_public_policy     = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "logo_waiting" {
  bucket = aws_s3_bucket.logo_waiting.id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "logo_waiting" {
  bucket = aws_s3_bucket.logo_waiting.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "logo_waiting" {
  bucket = aws_s3_bucket.logo_waiting.id
  rule {
    id     = "expire-after-one-day"
    status = "Enabled"
    filter {}
    expiration {
      days = 1
    }
  }
}

# Same origins and the same "off in prod" count as the documents store's CORS (s3.tf): web_dev[0] has no copy in prod.
resource "aws_s3_bucket_cors_configuration" "logo_waiting" {
  count  = var.environment == "prod" ? 0 : 1
  bucket = aws_s3_bucket.logo_waiting.id

  cors_rule {
    allowed_methods = ["PUT"]
    allowed_origins = ["http://localhost:4200", "http://127.0.0.1:4200", "http://localhost:4300", "http://127.0.0.1:4300", "https://${aws_cloudfront_distribution.web_dev[0].domain_name}"]
    allowed_headers = ["content-type", "content-length"]
    max_age_seconds = 3000
  }
}

resource "aws_s3_bucket" "company_logos" {
  bucket = "naleko-people-${var.environment}-company-logos-${var.aws_account_id}"
  tags = {
    DataClassification = "Public"
  }
  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_public_access_block" "company_logos" {
  bucket                  = aws_s3_bucket.company_logos.id
  block_public_acls       = true
  ignore_public_acls      = true
  block_public_policy     = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "company_logos" {
  bucket = aws_s3_bucket.company_logos.id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "company_logos" {
  bucket = aws_s3_bucket.company_logos.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_cloudfront_origin_access_control" "company_logos" {
  name                              = "naleko-people-${var.environment}-company-logos-oac"
  description                       = "Company logos: CloudFront signs its reads of the pictures store"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

resource "aws_cloudfront_response_headers_policy" "company_logos" {
  name    = "naleko-people-${var.environment}-company-logos-headers"
  comment = "Company logos: nosniff, and a year in the viewer's cache (each logo has a new address)"

  security_headers_config {
    content_type_options {
      override = true
    }
  }

  custom_headers_config {
    items {
      header   = "Cache-Control"
      value    = "public, max-age=31536000, immutable"
      override = true
    }
  }
}

resource "aws_cloudfront_distribution" "company_logos" {
  enabled         = true
  is_ipv6_enabled = true
  comment         = "naleko-people-${var.environment}-company-logos"
  price_class     = "PriceClass_200"

  origin {
    domain_name              = aws_s3_bucket.company_logos.bucket_regional_domain_name
    origin_id                = "logos"
    origin_access_control_id = aws_cloudfront_origin_access_control.company_logos.id
  }

  default_cache_behavior {
    target_origin_id           = "logos"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = ["GET", "HEAD"]
    cached_methods             = ["GET", "HEAD"]
    compress                   = true
    cache_policy_id            = "658327ea-f89d-4fab-a63d-7e88639e58f6"
    response_headers_policy_id = aws_cloudfront_response_headers_policy.company_logos.id
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    cloudfront_default_certificate = true
  }

  tags = {
    DataClassification = "Public"
  }
}

resource "aws_s3_bucket_policy" "company_logos" {
  bucket = aws_s3_bucket.company_logos.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "ReadLogosFromThisDistributionOnly"
        Effect    = "Allow"
        Principal = { Service = "cloudfront.amazonaws.com" }
        Action    = "s3:GetObject"
        Resource  = "${aws_s3_bucket.company_logos.arn}/logos/*"
        Condition = { StringEquals = { "AWS:SourceArn" = aws_cloudfront_distribution.company_logos.arn } }
      },
    ]
  })
}

resource "aws_iam_role" "company_logo" {
  name        = "naleko-companyLogo-role"
  description = "Execution role for companyLogo Lambda (NH-393)"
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

resource "aws_iam_role_policy" "company_logo" {
  name = "naleko-companyLogo-policy"
  role = aws_iam_role.company_logo.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "Logs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${var.aws_account_id}:log-group:/aws/lambda/companyLogo:*"
      },
      {
        Sid      = "XRay"
        Effect   = "Allow"
        Action   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
        Resource = "*"
      },
      {
        Sid      = "WaitingPlace"
        Effect   = "Allow"
        Action   = ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"]
        Resource = "${aws_s3_bucket.logo_waiting.arn}/waiting/*"
      },
      {
        Sid      = "PicturesStore"
        Effect   = "Allow"
        Action   = ["s3:PutObject", "s3:DeleteObject"]
        Resource = "${aws_s3_bucket.company_logos.arn}/logos/*"
      },
      {
        Sid      = "CompanyCard"
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:UpdateItem", "dynamodb:PutItem"]
        Resource = aws_dynamodb_table.tenants.arn
        Condition = {
          "ForAllValues:StringLike" = { "dynamodb:LeadingKeys" = ["TENANT#*"] }
        }
      },
    ]
  })
}

resource "aws_lambda_function" "company_logo" {
  function_name = "companyLogo"
  role          = aws_iam_role.company_logo.arn
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  filename      = local.placeholder_zip
  memory_size   = 1024
  timeout       = 20
  architectures = ["x86_64"]

  environment {
    variables = {
      TENANTS_TABLE       = aws_dynamodb_table.tenants.name
      LOGO_WAITING_BUCKET = aws_s3_bucket.logo_waiting.bucket
      LOGO_BUCKET         = aws_s3_bucket.company_logos.bucket
      LOGO_BASE_URL       = "https://${aws_cloudfront_distribution.company_logos.domain_name}"
    }
  }

  ephemeral_storage { size = 512 }
  tracing_config { mode = local.lambda_tracing_mode }

  logging_config {
    log_format = "JSON"
    log_group  = "/aws/lambda/companyLogo"
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  tags = {
    Component = "Company"
    Ticket    = "NH-393"
  }
}

resource "aws_apigatewayv2_integration" "company_logo" {
  api_id                 = aws_apigatewayv2_api.employees_api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.company_logo.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "company_logo_upload_link" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "POST /v1/admin/company/logo/upload-link"
  target             = "integrations/${aws_apigatewayv2_integration.company_logo.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "company_logo_save" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "POST /v1/admin/company/logo"
  target             = "integrations/${aws_apigatewayv2_integration.company_logo.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_apigatewayv2_route" "company_logo_remove" {
  api_id             = aws_apigatewayv2_api.employees_api.id
  route_key          = "DELETE /v1/admin/company/logo"
  target             = "integrations/${aws_apigatewayv2_integration.company_logo.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.employees_api_cognito.id
}

resource "aws_lambda_permission" "company_logo" {
  statement_id  = "AllowEmployeesAPIInvokeCompanyLogo"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.company_logo.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.employees_api.execution_arn}/*/*"
}
