# NH-569: X-Ray tracing is on in prod and off everywhere else. On dev it only
# drew trace graphs and cost about $5 a month. Every Lambda's tracing_config
# reads this one value. The xray:Put* policy lines stay, so turning it back on
# is a one-line change here.
locals {
  lambda_tracing_mode = var.environment == "prod" ? "Active" : "PassThrough"
}
