# ---------------------------------------------------------------------------
# CloudWatch Alarms + SNS — NH-35
# 7 metric alarms + 1 composite critical alarm → naleko-ops-alerts SNS topic
# ---------------------------------------------------------------------------

module "alarms" {
  count = var.enable_prod_monitoring ? 1 : 0

  source = "./modules/alarms"

  # ONB-18: the InviteFailed filter for resendInvite names its log group, which cloudwatch.tf creates.
  depends_on = [aws_cloudwatch_log_group.lambda]

  region      = var.aws_region
  environment = var.environment
  ops_email   = var.ops_email

  lambda_names = [
    "createEmployee",
    "candidateCv",
    "getCompanyModules",
    "phoneHr",
    "askBatsiChats",
    "adminSetAskBatsi",
    "adminOfferApprovers",
    "manageDepartments",
    "notifyHiringManagerOnHire",
    "getHrPartners",
    "checkEmployeeEmail",
    "lookupInvite",
    "redeemInvite",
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
    "deleteLeaverChats",
  ]

  employees_api_id = aws_apigatewayv2_api.employees_api.id
  document_api_id  = aws_apigatewayv2_api.document_upload_api.id

  dynamodb_tables = [
    aws_dynamodb_table.employees.name,
    aws_dynamodb_table.documents.name,
    aws_dynamodb_table.document_verification.name,
  ]
}
