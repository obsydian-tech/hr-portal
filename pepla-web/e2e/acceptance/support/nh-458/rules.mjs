/**
 * NH-458: what each of the three roles may do, line by line (spec NH-458.md section 2.1 and Design section 8). One source for two checks: AC-10
 * compares the Terraform with it, and the stand-in AWS refuses every request it does not allow (AC-11). A line is one action on one resource
 * with its locks. Line 14 of the standing list: these are the exact rights of these three roles only.
 */
const T = 'aws_dynamodb_table.help_desk.arn';
const CORE = 'aws_dynamodb_table.core_people.arn';
const COMPANY = 'aws_dynamodb_table.tenants.arn';
const index = (table, name) => `\${${table}}/index/${name}`;
const FILES = '${aws_s3_bucket.document_uploads.arn}';
const READ = ['dynamodb:GetItem', 'dynamodb:Query', 'dynamodb:ConditionCheckItem'];
const WRITE = ['dynamodb:PutItem', 'dynamodb:UpdateItem'];
const row = (...ends) => ends.map((e) => `TENANT#*#${e}`);
const keyLike = (...patterns) => ({ 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': patterns } });
const fields = (...names) => ({ 'ForAllValues:StringEquals': { 'dynamodb:Attributes': names } });
const NAMED_ONLY = { StringEquals: { 'dynamodb:Select': 'SPECIFIC_ATTRIBUTES' } };
const line = (actions, resource, cond = null) => actions.map((action) => ({ action, resource, cond }));
const key = (actions, service, name, value) => line(actions, 'module.kms_pii.key_arn', {
  StringEquals: { 'kms:ViaService': `${service}.\${var.aws_region}.amazonaws.com`, [name]: value },
});
const tableKey = (actions, table) => key(actions, 'dynamodb', 'kms:EncryptionContext:aws:dynamodb:tableName', `aws_dynamodb_table.${table}.name`);

export const SIGN_IN_FIELDS = ['pk', 'sk', 'user_sub', 'tenant_id'];
export const PERSON_FIELDS = {
  helpDeskMe: ['pk', 'sk', 'tenant_id', 'kind', 'person_id', 'first_name', 'last_name', 'preferred_name', 'status', 'department', 'user_sub'],
  helpDeskHr: ['pk', 'sk', 'tenant_id', 'kind', 'person_id', 'first_name', 'last_name', 'preferred_name', 'status', 'job_title', 'department', 'manager_id', 'manager_name',
    'start_date', 'work_type', 'work_email', 'user_sub', 'end_date', 'request_id', 'request_type', 'request_status', 'created_at'],
};
export const COMPANY_LIST_FIELDS = ['pk', 'sk', 'tenant_id', 'list_key', 'kind', 'person_id', 'first_name', 'last_name', 'preferred_name', 'status', 'job_title', 'department'];

const LIBRARY = row('SETTINGS', 'ITEMS', 'ITEM#*', 'SEARCH');
const everyone = (fn) => [
  ...line(['logs:CreateLogStream', 'logs:PutLogEvents'], `log-group:/aws/lambda/${fn}`),
  ...tableKey(['kms:Decrypt', 'kms:DescribeKey', 'kms:GenerateDataKey'], 'help_desk'),
  ...tableKey(['kms:Decrypt', 'kms:DescribeKey'], 'tenants'),
  ...key(['kms:Decrypt', 'kms:GenerateDataKey'], 's3', 'kms:EncryptionContext:aws:s3:arn', 'aws_s3_bucket.document_uploads.arn'),
  ...line(['dynamodb:GetItem'], COMPANY, keyLike('TENANT#*')),
];
const people = (fn) => [
  ...tableKey(['kms:Decrypt', 'kms:DescribeKey'], 'core_people'),
  ...line(['dynamodb:Query'], index(CORE, 'by_signin'), fields(...SIGN_IN_FIELDS)),
  ...line(['dynamodb:Query'], CORE, { ...keyLike('TENANT#*#PERSON#*'), ...fields(...PERSON_FIELDS[fn]), ...NAMED_ONLY }),
];
const linksAndMarks = [
  ...line(['s3:PutObject'], `${FILES}/help-desk-incoming/*`),
  ...line(['s3:GetObject', 's3:PutObjectTagging'], `${FILES}/help-desk/*`),
];

export const RULES = {
  helpDeskMe: [
    ...everyone('helpDeskMe'), ...people('helpDeskMe'), ...linksAndMarks,
    ...line(READ, T, keyLike(...LIBRARY)),
    ...line([...READ, ...WRITE], T, keyLike(...row('Q#*', 'UPLOADS'))),
    ...line(WRITE, T, { ...keyLike(...row('MAIL', 'STATS')), StringEqualsIfExists: { 'dynamodb:ReturnValues': 'NONE' } }),
    ...line(['dynamodb:Query'], index(T, 'by_person'), keyLike('TENANT#*#ASKER#*')),
  ],
  helpDeskHr: [
    ...everyone('helpDeskHr'), ...people('helpDeskHr'), ...linksAndMarks,
    ...line([...READ, ...WRITE], T, keyLike(...LIBRARY, ...row('Q#*', 'QHR#*', 'UPLOADS', 'MAIL', 'STATS'))),
    ...line(['dynamodb:Query'], index(T, 'hr_list'), keyLike('TENANT#*#STATE#*')),
    ...line(['dynamodb:Query'], index(T, 'by_day'), keyLike('DAY#*')),
    ...line(['dynamodb:GetRecords', 'dynamodb:GetShardIterator', 'dynamodb:DescribeStream', 'dynamodb:ListStreams'], 'aws_dynamodb_table.help_desk.stream_arn'),
    ...line(['dynamodb:Query'], index(CORE, 'by_company'), { ...keyLike('ten_*'), ...fields(...COMPANY_LIST_FIELDS), ...NAMED_ONLY }),
    ...line(['dynamodb:Query'], COMPANY, keyLike('USER#*')),
    ...line(['cognito-idp:ListUsersInGroup'], 'aws_cognito_user_pool.naleko_dev.arn'),
    ...line(['sqs:SendMessage'], 'aws_sqs_queue.help_desk_failed.arn'),
  ],
  helpDeskReader: [
    ...everyone('helpDeskReader'),
    ...line([...READ, ...WRITE], T, keyLike(...row('UPLOADS'))),
    ...line(['s3:GetObject'], `${FILES}/help-desk-incoming/*`),
    ...line(['s3:PutObject', 's3:PutObjectTagging'], `${FILES}/help-desk/*`),
  ],
};

const list = (v) => (Array.isArray(v) ? v.map(String) : [String(v)]);
const resourceName = (r) => {
  const bare = String(r).replace(/^\$\{([^}]+)\}$/, '$1');
  const log = /log-group:(\/aws\/lambda\/\w+)(?::\*)?$/.exec(bare) ?? /^\$?\{?aws_cloudwatch_log_group\.help_desk_(\w+)\.arn\}?(?::\*)?$/.exec(bare);
  if (!log) return bare;
  return log[1].startsWith('/aws') ? `log-group:${log[1]}` : `log-group:/aws/lambda/helpDesk${log[1][0].toUpperCase()}${log[1].slice(1)}`;
};
/** Lines as sorted text, one for each key pattern, so it does not matter how the rows are spread over statements. A line's other locks stay on each. */
export function normal(lines) {
  const out = new Set();
  for (const l of lines) {
    const cond = JSON.parse(JSON.stringify(l.cond ?? {}));
    const patterns = cond['ForAllValues:StringLike']?.['dynamodb:LeadingKeys'];
    if (patterns !== undefined) delete cond['ForAllValues:StringLike']['dynamodb:LeadingKeys'];
    const locks = Object.keys(cond).sort().flatMap((op) => Object.keys(cond[op]).sort().map((k) => `${op} ${k} = ${list(cond[op][k]).map((v) => v.replace(/^\$\{([^}]+)\}$/, '$1')).sort().join(',')}`));
    for (const p of patterns === undefined ? ['no key rule'] : list(patterns)) out.add([l.action, resourceName(l.resource), p, ...locks].join(' | '));
  }
  return [...out].sort();
}

/** IAM StringLike. */
export const like = (pattern, value) => new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 's').test(value);
const COMPARE = { StringLike: (w, v) => w.some((p) => like(p, v)), StringEquals: (w, v) => w.includes(v) };
/** Whether a role allows one request. `has` holds the request's own values by condition key; a key that is not sent is undefined. */
export function allows(fn, action, resource, has = {}) {
  return RULES[fn].some((l) => l.action === action && (l.resource === resource || like(l.resource, resource)) && Object.entries(l.cond ?? {}).every(([op, keys]) =>
    Object.entries(keys).every(([name, wanted]) => {
      const values = has[name] === undefined ? undefined : list(has[name]);
      if (op.startsWith('ForAllValues:')) return (values ?? []).every((v) => COMPARE[op.slice(13)](list(wanted), v));
      if (op.endsWith('IfExists')) return values === undefined || values.every((v) => COMPARE[op.slice(0, -8)](list(wanted), v));
      return values !== undefined && values.every((v) => COMPARE[op](list(wanted), v));
    })));
}
