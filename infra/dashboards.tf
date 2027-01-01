# ---------------------------------------------------------------------------
# CloudWatch Dashboards — NH-34
# Three persona views: HR Operations, System Health, Security/Audit
# ---------------------------------------------------------------------------

# Off since January 2027: nobody opened them and each one has a fixed monthly
# charge. var.enable_dashboards = true brings them back.
module "dashboards" {
  count = var.enable_dashboards ? 1 : 0

  source = "./modules/dashboards"

  region      = var.aws_region
  environment = var.environment

  lambda_names = [
    "createEmployee",
    "candidateCv",
    "getCompanyModules",
    "phoneHr",
    "askBatsiChats",
    "adminSetAskBatsi",
    "manageDepartments",
    "getHrPartners",
    "checkEmployeeEmail",
    "lookupInvite",
    "redeemInvite",
    "getInvite",
    "resendInvite",
    "getMyStart",
    "getMyDocuments",
    "revealDocumentField",
    "createMyUploadLink",
    "recordConsent",
    "getEmployees",
    "uploadDocumentToS3",
    "processDocumentOCR",
    "getDocumentVerifications",
    "getSingleDocumentVerification",
    "getEmployeeDocumentVerifications",
    "reviewDocumentVerification",
    "getDocumentPresignedUrl",
    "cognitoEmailSender",
    "cognitoPostConfirmation",
    "tenantPreToken",
    "sendDocumentReminders",
    "recruitmentPrivacy",
  ]

  employees_api_id = aws_apigatewayv2_api.employees_api.id
  document_api_id  = aws_apigatewayv2_api.document_upload_api.id

  dynamodb_tables = [
    aws_dynamodb_table.employees.name,
    aws_dynamodb_table.documents.name,
    aws_dynamodb_table.document_verification.name,
  ]

  s3_bucket = aws_s3_bucket.document_uploads.bucket
}
