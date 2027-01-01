import { attributes, blocks, type Block } from '../infra-harness';
import { policyOf } from '../onb-15/tf-policy';
import { filesOf, lambdaNamed, localsOf, resourcesOf, roleResourceOf, settingsOf } from '../rec-04/iam';
import { ACCOUNT, HIRE_KEY, PII_KEY, REGION } from './iam.mjs';

/** NH-545: phoneHr as the Terraform has it: its role's statements with every name worked out, and its settings. The stand-in AWS judges each request by these. */
export type Statement = { Sid?: string; Effect?: string; Action?: string | string[]; NotAction?: unknown; Resource?: string | string[]; NotResource?: unknown; Condition?: Record<string, Record<string, unknown>> };
/** The founding company of the tests: what var.legacy_tenant_id stands for. */
export const FOUNDING = 'ten_f5450c0mpanyf000000000000f';
const VARS: Record<string, string> = { aws_region: REGION, aws_account_id: ACCOUNT, environment: 'test', legacy_tenant_id: FOUNDING };

let tables: Record<string, string> | null = null;
const tableName = (label: string): string => {
  tables ??= Object.fromEntries(resourcesOf('infra', 'aws_dynamodb_table').map((b) => [b.labels[1]!, (attributes(b.body).get('name') ?? '').replace(/^"|"$/g, '').replace(/\$\{var\.environment\}/g, 'test')]));
  return tables[label] ?? `no-table-${label}`;
};
let locals: Record<string, string> | null = null;
/** A Terraform text with its references worked out; one this file does not know stays as it is, and then fits nothing. */
export function resolved(text: string, depth = 0): string {
  const out = String(text).replace(/\$\{([^}]+)\}/g, '$1')
    .replace(/aws_dynamodb_table\.(\w+)(?:\[0\])?\.(arn|name|id)/g, (_m, l: string, f: string) => (f === 'arn' ? `arn:aws:dynamodb:${REGION}:${ACCOUNT}:table/${tableName(l)}` : tableName(l)))
    .replace(/module\.kms_pii\.key_arn/g, PII_KEY).replace(/data\.aws_kms_key\.talent_flow\.arn/g, HIRE_KEY)
    .replace(/var\.(\w+)/g, (m, v: string) => VARS[v] ?? m);
  if (depth > 3 || !/local\.\w+/.test(out)) return out;
  locals ??= localsOf('infra');
  const next = out.replace(/local\.(\w+)/g, (m, l: string) => locals![l] ?? m);
  return next === out ? out : resolved(next, depth + 1);
}
const deep = (v: unknown): any => (typeof v === 'string' ? resolved(v) : Array.isArray(v) ? v.map(deep) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x)])) : v);

export type Phone = { block: Block; role: string; statements: Statement[]; policies: string[]; env: Record<string, string>; timeout: number; attached: string[] };
/** The function named phoneHr, or a clear error while it is not there. */
export function phoneFunction(): Phone {
  const found = lambdaNamed('phoneHr');
  if (found.length !== 1 || found[0]!.stack !== 'infra') throw new Error(`infra/ has ${found.length} functions named phoneHr, not one`);
  const block = found[0]!.block;
  const role = roleResourceOf(block);
  if (!role) throw new Error('phoneHr has no role of its own');
  const mine = (b: Block): boolean => new RegExp(`aws_iam_role\\.${role}\\b`).test(attributes(b.body).get('role') ?? '');
  const policies = resourcesOf('infra', 'aws_iam_role_policy').filter(mine);
  const statements = policies.flatMap((b) => { const doc: any = policyOf({ type: 'aws_iam_role_policy', name: b.labels[1]!, raw: b.raw, body: b.body, attrs: attributes(b.body) }); return [doc.Statement].flat(); }).map(deep);
  const attached = blocks(filesOf('infra'), 'resource').filter((b) => /^aws_iam_(role_policy_attachment|policy_attachment|role_policies_exclusive|role_policy_attachments_exclusive)$/.test(b.labels[0]!) && new RegExp(`aws_iam_role\\.${role}\\b`).test(b.body)).map((b) => b.labels.join('.'));
  const env = Object.fromEntries([...settingsOf(block)].map(([k, v]) => [k, resolved(v.replace(/^"(.*)"$/, '$1'))]));
  return { block, role, statements, policies: policies.map((b) => b.labels[1]!), env, timeout: Number(attributes(block.body).get('timeout') ?? 3), attached };
}
