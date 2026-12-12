/**
 * NH-367: the exact text this card adds to talent-flow-infra/talent-flow-offers.tf (T-367.4 in cards/nh-367.md): one six-line policy
 * statement, written as one run of lines, and one environment line. The older lock that pins that file by hash (rec-06.1 AC-9, by child
 * lock rec-06.1.4) reads the file through tfOffersWithoutNh367 first. Each line is matched as the whole line (leading and trailing spaces
 * aside, runs of spaces as one, so terraform fmt's lining up of "=" does not matter); the statement only as its six lines in a row, once;
 * the environment line once. Anything more, a second copy or any other change stays in the text and breaks the older hash.
 */
export const NH367_TF_STATEMENT = [
  '{',
  'Sid = "CorePeopleWrite"',
  'Effect = "Allow"',
  'Action = ["dynamodb:PutItem"]',
  'Resource = ["arn:aws:dynamodb:af-south-1:${var.aws_account_id}:table/${local.tf_core_people_table}"]',
  '},',
] as const;
export const NH367_TF_ENV = 'CORE_PEOPLE_TABLE = local.tf_core_people_table';

const norm = (l: string) => l.trim().replace(/[ \t]+/g, ' ');

export function tfOffersWithoutNh367(text: string): string {
  const lines = text.split(/(?<=\n)/);
  const n = lines.map(norm);
  const at: number[] = [];
  for (let i = 0; i + NH367_TF_STATEMENT.length <= n.length; i++) if (NH367_TF_STATEMENT.every((l, k) => n[i + k] === l)) at.push(i);
  let out = lines;
  if (at.length === 1) out = [...lines.slice(0, at[0]), ...lines.slice(at[0]! + NH367_TF_STATEMENT.length)];
  const env = out.map(norm).flatMap((l, i) => (l === NH367_TF_ENV ? [i] : []));
  if (env.length === 1) out = [...out.slice(0, env[0]), ...out.slice(env[0]! + 1)];
  return out.join('');
}

/** The one grant line NH-367 adds to manageOffers, as the shared policy reader (support/rec-02/iam) writes it. */
export const NH367_GRANT = 'Allow dynamodb:PutItem arn:aws:dynamodb:af-south-1:000000000000:table/${local.tf_core_people_table} null';
