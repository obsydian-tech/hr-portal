/**
 * NH-528: what the role of sendPhoneAlert may do (spec NH-528.md section 7, twelve statements). One source for two checks: AC-18 compares the
 * Terraform with it, and the stand-in AWS refuses every request it does not allow. These are the exact rights of this one role only.
 */
import { like } from '../nh-458/rules.mjs';
export { normal } from '../nh-458/rules.mjs';

const TABLE = (t) => `aws_dynamodb_table.${t}.arn`;
const keyLike = (p) => ({ 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': [p] } });
const quiet = { StringEqualsIfExists: { 'dynamodb:ReturnValues': 'NONE' } };
const fields = (names) => ({ 'ForAllValues:StringEquals': { 'dynamodb:Attributes': names }, StringEqualsIfExists: { 'dynamodb:Select': 'SPECIFIC_ATTRIBUTES' } });
const tableKey = (...tables) => ({ StringEquals: {
  'kms:ViaService': 'dynamodb.${var.aws_region}.amazonaws.com',
  'kms:EncryptionContext:aws:dynamodb:tableName': tables.map((t) => `aws_dynamodb_table.${t}.name`),
} });
const line = (actions, resource, cond = null) => actions.map((action) => ({ action, resource, cond }));

export const EMPLOYEE_FIELDS = ['employee_id', 'tenant_id', 'email', 'user_sub', 'hr_staff_email'];
export const DOCUMENT_FIELDS = ['employee_id', 'document_id', 'tenant_id', 'document_type', 'ocr_status', 'hr_reviewed_at'];
export const SECRET = 'naleko/phones/apple-push-key';
export const secretArn = (tail) => `arn:aws:secretsmanager:\${var.aws_region}:\${var.aws_account_id}:secret:${tail}`;

export const RULES = [
  ...line(['logs:CreateLogStream', 'logs:PutLogEvents'], 'log-group:/aws/lambda/sendPhoneAlert'),
  ...line(['kms:Decrypt', 'kms:DescribeKey'], 'module.kms_pii.key_arn', tableKey('employees', 'documents', 'tenants')),
  ...line(['kms:Decrypt', 'kms:DescribeKey', 'kms:GenerateDataKey'], 'module.kms_pii.key_arn', tableKey('phones')),
  ...line(['dynamodb:GetItem'], TABLE('employees'), fields(EMPLOYEE_FIELDS)),
  ...line(['dynamodb:GetItem'], TABLE('documents'), fields(DOCUMENT_FIELDS)),
  ...line(['dynamodb:GetItem'], TABLE('tenants'), keyLike('TENANT#*')),
  ...line(['dynamodb:Query'], TABLE('tenants'), keyLike('USER#*')),
  ...line(['cognito-idp:AdminGetUser'], 'aws_cognito_user_pool.naleko_dev.arn'),
  ...line(['dynamodb:Query'], `\${${TABLE('phones')}}/index/by_person`, keyLike('TENANT#*#SIGNIN#*')),
  ...line(['dynamodb:GetItem', 'dynamodb:DeleteItem'], TABLE('phones'), { ...keyLike('PHONE#*'), ...quiet }),
  ...line(['dynamodb:PutItem'], TABLE('phones'), { ...keyLike('ALERT#*'), ...quiet }),
  ...line(['secretsmanager:GetSecretValue'], secretArn(`${SECRET}-??????`)),
];

const list = (v) => (Array.isArray(v) ? v.map(String) : [String(v)]);
const COMPARE = { StringLike: (w, v) => w.some((p) => like(p, v)), StringEquals: (w, v) => w.includes(v) };
/** Whether the role allows one request. `has` holds the request's own values by condition key; a key that is not sent is undefined. */
export function allows(action, resource, has = {}) {
  return RULES.some((l) => l.action === action && (l.resource === resource || like(l.resource, resource)) && Object.entries(l.cond ?? {}).every(([op, keys]) =>
    Object.entries(keys).every(([name, wanted]) => {
      const values = has[name] === undefined ? undefined : list(has[name]);
      if (op.startsWith('ForAllValues:')) return (values ?? []).every((v) => COMPARE[op.slice(13)](list(wanted), v));
      if (op.endsWith('IfExists')) return values === undefined || values.every((v) => COMPARE[op.slice(0, -8)](list(wanted), v));
      return values !== undefined && values.every((v) => COMPARE[op](list(wanted), v));
    })));
}
