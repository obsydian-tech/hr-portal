# Declarations: exact changes a card makes to guarded things (LOCK-PINS)

A card that changes a watched file, adds an IAM line or brings a new permission-check finding writes it here, in
`allow/<card>.json`, with its tests. The file is frozen with the card's lock, and only that card's locks (`<card>`,
`<card>.<n>`) may change it (`.github/workflows/acceptance-lock.yml`). The shared checker, `support/pins/pins.mjs`, reads it in
the "Pins (changes declared exactly)" job of every pull request.

Make it from the throwaway build, never by hand:

    node pepla-web/e2e/acceptance/support/pins/pins.mjs declare --card <card> --why "<decision id>" > pepla-web/e2e/acceptance/allow/<card>.json

and run `node pepla-web/e2e/acceptance/support/pins/pins.mjs check` before the lock check. Notes `declare` prints (an unreadable
policy, a finding that can never be declared) need a decision, not an edit to the checker.

    {
      "card": "nh-400",
      "files": [{ "path": "lambda/cognitoPostAuth/index.mjs", "diff": "@@\n ...exact normalised diff...\n" }],
      "iam": [{ "role": "infra/aws_iam_role_policy.cognito_post_auth", "line": "Allow dynamodb:GetItem aws_dynamodb_table.core_people.arn null" }],
      "permission_lines": ["could not judge cognitoPostAuth dynamodb:GetItem - input not readable"],
      "why": "D-400.3"
    }

Rules the checker holds:
- Exact text only. A `files` diff is compared character for character (CRLF and line-end spaces aside); its surrounding lines
  must occur once in the start file. An `iam` line is the line the checker prints for that owner. Nothing is a pattern.
- Whole or nothing. A pull request carries all of a declaration or none of it. The first merge on develop that carries it whole
  spends it; after that it allows nothing. A lock that lands before its build does not spend it.
- One declaration per thing: two active declarations for one file, grant or finding fail.
- A new MISSING or KEY MISSING finding can never be declared, and neither can a new warning, with one exception (pins.5,
  NH-379 D-379.17): the Marketplace warning, which the permission check prints when a role may call a model but lacks
  `aws-marketplace:ViewSubscriptions` and `Subscribe`. It is declared under `permission_lines` exactly as printed:

      warning <function> bedrock:InvokeModel - could not judge: depends on the account's model subscription; the role lacks aws-marketplace:ViewSubscriptions and Subscribe

  (or `bedrock:InvokeModelWithResponseStream`). Any other warning text, action or resource is still refused. Declaring it gives
  the role no right; giving the two Marketplace rights instead is Iggie's call (`Subscribe` is a right to buy).
- A permission line the check prints more than once (one function, two places in the code, the same words) is listed as often as it
  is printed (pins.7). Once too few or once too many fails.
- The builder copies a declared change to a watched file exactly. A different change is a child lock of the card's own
  declaration, never an edit to an older card's tests.

`ledger-<merge sha>.json` files record the exact change of one merge that the ledger found undeclared (two pull requests
merged one after the other). Only a `pins.<n>` lock adds them.
