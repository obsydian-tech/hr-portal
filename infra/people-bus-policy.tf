# NH-436 step B (S-1): only the people change stream may put request.* events from naleko.people on the
# onboarding bus. One Deny covers every present and future writer; it adds no access (no Allow), so same-account
# senders keep the rights their own roles give them.
resource "aws_cloudwatch_event_bus_policy" "people_requests_only_from_stream" {
  event_bus_name = aws_cloudwatch_event_bus.naleko_onboarding.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "OnlyPeopleStreamSendsRequestEvents"
      Effect    = "Deny"
      Principal = "*"
      Action    = "events:PutEvents"
      Resource  = aws_cloudwatch_event_bus.naleko_onboarding.arn
      Condition = {
        "ForAnyValue:StringEquals" = { "events:source" = ["naleko.people"] }
        "ForAnyValue:StringLike"   = { "events:detail-type" = ["request.*"] }
        ArnNotEquals               = { "aws:PrincipalArn" = aws_iam_role.people_change_stream.arn }
      }
    }]
  })
}
