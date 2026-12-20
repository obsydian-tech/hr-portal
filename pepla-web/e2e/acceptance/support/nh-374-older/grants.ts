/**
 * Child lock nh-374.1 (NH-374, ER-10, step A): what NH-374 adds that older locked tests pinned.
 *
 * NH-374 gives four EXISTING roles one more line each, all in their own policy and all by exact text:
 *   - myRequests and reviewDocumentVerification read the key of the bank account hash: Allow secretsmanager:GetSecretValue on that one secret
 *     (infra/bank-guard.tf, `naleko/people/bank-hash-key`), nothing else on it;
 *   - personRequestsRead and personRequestDecide query the table's `bank_account` index: Allow dynamodb:Query on that one index, nothing else on it.
 * The IAM checks that refuse any new grant on those roles leave out exactly these lines on exactly these roles, and nothing else.
 * nh-374.spec.ts AC-A10 judges the lines themselves (who holds them, who does not, the setting, the filters, the alarm, the declaration).
 */
const SECRET_LINE = /^Allow secretsmanager:GetSecretValue (aws_secretsmanager_secret\.bank_hash_key\.arn|arn:aws:secretsmanager:[a-z0-9-]+:[0-9]{12}:secret:naleko\/people\/bank-hash-key[^ ]*) null$/;
const INDEX_LINE = /^Allow dynamodb:Query (\$\{aws_dynamodb_table\.core_people\.arn\}|arn:aws:dynamodb:[a-z0-9-]+:[0-9]{12}:table\/[A-Za-z0-9_.-]*core-people)\/index\/bank_account null$/;
const KEY_ROLES = /(^|\/)(my_requests|review_document_verification)$/;
const INDEX_ROLES = /(^|\/)(person_requests_read|person_request_decide)$/;

/** True only for NH-374's one line on one of its four roles, by exact text. `key` is "<stack>/<label>" as the IAM readers write it. */
export const isNh374Grant = (line: string, key: string): boolean =>
  (KEY_ROLES.test(key) && SECRET_LINE.test(line)) || (INDEX_ROLES.test(key) && INDEX_LINE.test(line));

/** The same grant check, or NH-289's: the older tests that already leave out nh-289's line call this one in its place (child lock nh-374.1). */
export { isNh289Grant } from '../nh-289/grants';
import { isNh289Grant as nh289 } from '../nh-289/grants';
export const isNh289Or374Grant = (line: string, key: string): boolean => nh289(line, key) || isNh374Grant(line, key);

/** The resources NH-374 adds to infra/, by exact type and label (infra/bank-guard.tf). chat-15's "add only" check leaves out exactly these four. */
export const NH374_RESOURCES = [
  'infra/aws_secretsmanager_secret.bank_hash_key',
  'infra/aws_cloudwatch_log_metric_filter.bank_hash_key_missing_my_requests',
  'infra/aws_cloudwatch_log_metric_filter.bank_hash_key_missing_review',
  'infra/aws_cloudwatch_metric_alarm.bank_hash_key_missing',
];
export const isNh374Resource = (address: string): boolean => NH374_RESOURCES.includes(address);
