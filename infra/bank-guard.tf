# NH-374 (ER-10): the key of the bank account hash. One secret per AWS account. Terraform makes the secret and never its value: the value
# (32 random bytes, base64) is put in once by hand, so it never sits in the repository or in the state. Never change it after hashes exist.
resource "aws_secretsmanager_secret" "bank_hash_key" {
  name                    = "naleko/people/bank-hash-key"
  description             = "Key of the bank account hash (NH-374). Value put in by hand, once."
  recovery_window_in_days = 30

  lifecycle {
    prevent_destroy = true
  }
}

# The operator hears when a bank request was saved with no hash because the key could not be read.
resource "aws_cloudwatch_log_metric_filter" "bank_hash_key_missing_my_requests" {
  name           = "NalekoBankHashKeyMissingMyRequests"
  log_group_name = "/aws/lambda/myRequests"
  pattern        = "{ $.message = \"BANK_HASH_KEY_MISSING\" }"

  metric_transformation {
    name          = "BankHashKeyMissing"
    namespace     = "Naleko/People"
    value         = "1"
    default_value = 0
  }

  depends_on = [aws_cloudwatch_log_group.lambda]
}

resource "aws_cloudwatch_log_metric_filter" "bank_hash_key_missing_review" {
  name           = "NalekoBankHashKeyMissingReview"
  log_group_name = "/aws/lambda/reviewDocumentVerification"
  pattern        = "{ $.message = \"BANK_HASH_KEY_MISSING\" }"

  metric_transformation {
    name          = "BankHashKeyMissing"
    namespace     = "Naleko/People"
    value         = "1"
    default_value = 0
  }

  depends_on = [aws_cloudwatch_log_group.lambda]
}

resource "aws_cloudwatch_metric_alarm" "bank_hash_key_missing" {
  alarm_name          = "naleko-bank-hash-key-missing"
  alarm_description   = "A bank request or a bank letter was saved with no hash because the key could not be read (NH-374); run the hash script again once the key is readable"
  namespace           = "Naleko/People"
  metric_name         = "BankHashKeyMissing"
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"

  alarm_actions = module.alarms[*].sns_topic_arn
  ok_actions    = module.alarms[*].sns_topic_arn
}
