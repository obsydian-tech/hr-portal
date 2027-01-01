/**
 * NH-545: does this policy allow this request? Read the way AWS reads it: no statement, no right; a Deny wins; a plain condition on a value the request does not
 * have is false; ForAllValues and ...IfExists are true then. A condition this file does not know counts as not met. `statements` come from the Terraform itself.
 */
const list = (v) => (v === undefined || v === null ? [] : (Array.isArray(v) ? v : [v]).map(String));
const safe = (s) => s.replace(/[.+^${}()|[\]\\]/g, '\\$&');
export const like = (pattern, value) => new RegExp(`^${safe(pattern).replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 's').test(value);
const ONE = {
  StringEquals: (w, v) => w.includes(v), StringLike: (w, v) => w.some((p) => like(p, v)), ArnEquals: (w, v) => w.some((p) => like(p, v)), ArnLike: (w, v) => w.some((p) => like(p, v)),
  Bool: (w, v) => w.some((p) => p.toLowerCase() === v.toLowerCase()), StringEqualsIgnoreCase: (w, v) => w.some((p) => p.toLowerCase() === v.toLowerCase()),
};
function met(op, wanted, given) {
  const m = /^(ForAllValues:|ForAnyValue:)?(\w+?)(IfExists)?$/.exec(op);
  const not = /^(String|Arn)Not(Equals|Like)$/.exec(m[2]);
  const compare = ONE[not ? `${not[1]}${not[2]}` : m[2]];
  if (!compare) return false;
  const holds = (v) => (not ? !compare(wanted, v) : compare(wanted, v));
  if (m[1] === 'ForAllValues:') return given.every(holds);
  if (!given.length) return Boolean(m[3] || not);
  return m[1] === 'ForAnyValue:' ? given.some(holds) : given.every(holds);
}
function fits(s, action, resource, has) {
  const actions = s.NotAction === undefined ? list(s.Action).some((a) => like(a.toLowerCase(), action.toLowerCase())) : !list(s.NotAction).some((a) => like(a.toLowerCase(), action.toLowerCase()));
  const resources = s.NotResource === undefined ? list(s.Resource).some((r) => like(r, resource)) : !list(s.NotResource).some((r) => like(r, resource));
  return actions && resources && Object.entries(s.Condition ?? {}).every(([op, keys]) => Object.entries(keys).every(([k, w]) => met(op, list(w), list(has[k]))));
}
export function allows(statements, action, resource, has = {}) {
  const hit = statements.filter((s) => fits(s, action, resource, has));
  return hit.some((s) => s.Effect === 'Allow') && !hit.some((s) => s.Effect === 'Deny');
}

export const REGION = 'af-south-1';
export const ACCOUNT = '000000000000';
export const tableArn = (name, index) => `arn:aws:dynamodb:${REGION}:${ACCOUNT}:table/${name}${index ? `/index/${index}` : ''}`;
export const PII_KEY = `arn:aws:kms:${REGION}:${ACCOUNT}:key/personal-data`;
export const HIRE_KEY = `arn:aws:kms:${REGION}:${ACCOUNT}:key/talent-flow-state`;
/** One read of a table: the right on the table or index, and the right to open what it is encrypted with, through DynamoDB and for that table. */
export function mayRead(statements, { op, table, index, key, hash, fields, select }) {
  const has = { 'dynamodb:LeadingKeys': hash, 'dynamodb:Attributes': fields, 'dynamodb:Select': select };
  if (!allows(statements, `dynamodb:${op}`, tableArn(table, index), has)) return `dynamodb:${op} on ${table}${index ? `/${index}` : ''}${hash === undefined ? '' : ` (${hash})`}`;
  if (key && !allows(statements, 'kms:Decrypt', key, decrypting(table))) return `kms:Decrypt for ${table}`;
  return null;
}
export const decrypting = (table, service = 'dynamodb') => ({
  'kms:ViaService': `${service}.${REGION}.amazonaws.com`, 'kms:CallerAccount': ACCOUNT, 'kms:EncryptionContext:aws:dynamodb:tableName': table, 'kms:EncryptionContext:aws:dynamodb:subscriberId': ACCOUNT,
  'kms:EncryptionContextKeys': ['aws:dynamodb:tableName', 'aws:dynamodb:subscriberId'],
});
