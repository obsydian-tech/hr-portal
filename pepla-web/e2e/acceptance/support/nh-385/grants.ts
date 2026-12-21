import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { policyLines } from '../rec-04/iam';

/**
 * Child locks of nh-385 (NH-385, spec D-385.5): the one thing NH-385 adds that older locked IAM readers pin. It adds one new role policy on the
 * existing getCandidateEvents role (infra/talentflow-audit-stream.tf, label get_candidate_events_config_read): GetItem on the config table and
 * Query on its named index GSI1-active-configs, read only. No new role, no KMS line, no new function. nh-385.spec.ts AC-11 judges the lines
 * itself and allow/nh-385.json declares them; the older checks leave out exactly this policy, by exact label, role and lines, and nothing else,
 * so a renamed, widened, extra or moved line still counts.
 */
export const NH385_LABEL = 'get_candidate_events_config_read';
export const NH385_ROLE = 'get_candidate_events';
// As Terraform writes it, or as the older readers (support/rec-04/iam.ts) resolve it (region af-south-1, a twelve-digit account).
const CONFIG = String.raw`arn:aws:dynamodb:(\$\{var\.aws_region\}|af-south-1):(\$\{var\.aws_account_id\}|[0-9]{12}):table\/talent-flow-config`;
/** The two lines, as "action resource" (no condition). */
export const NH385_LINES: RegExp[] = [
  new RegExp(String.raw`^dynamodb:GetItem ${CONFIG}$`),
  new RegExp(String.raw`^dynamodb:Query ${CONFIG}\/index\/GSI1-active-configs$`),
];
const normal = (line: string): string | undefined => {
  const m = /^(?:Allow\s+)?(\S+) (\S+)(?: (null|\{.*\}))?$/.exec(line.trim());
  if (!m || (m[3] && m[3] !== 'null')) return undefined;
  return `${m[1]} ${m[2]}`;
};
const KEY = new RegExp(`(^|/)${NH385_LABEL}$`);
/** True only for one of the two lines, on NH-385's own policy. `key` is "<stack>/<label>" or the label. */
export const isNh385Grant = (line: string, key: string): boolean => {
  const t = normal(line);
  return !!t && KEY.test(key) && NH385_LINES.some((re) => re.test(t));
};
/** True only for NH-385's own policy, in infra/, on the getCandidateEvents role, holding exactly the two lines once each. */
export const isNh385Policy = (key: string, pairs: string[] | undefined, role?: string): boolean => {
  if (!(key === `infra/${NH385_LABEL}` || key === NH385_LABEL) || !pairs || pairs.length !== 2) return false;
  if (role !== undefined && role !== NH385_ROLE) return false;
  const texts = pairs.map((l) => normal(l) ?? '');
  return NH385_LINES.every((re) => texts.filter((t) => re.test(t)).length === 1);
};
/** The same, for readers that hold the function, action and resource apart (the function is getCandidateEvents). */
export const isNh385Row = (fn: string, action: string, resource: string): boolean =>
  (fn === 'getCandidateEvents' || fn === NH385_ROLE || KEY.test(fn)) && NH385_LINES.some((re) => re.test(`${action} ${resource}`));
/** NH-385's one new Terraform resource, by exact stack, type and label (for readers that list resource addresses). */
export const NH385_RESOURCE = `infra/aws_iam_role_policy.${NH385_LABEL}`;
/** `address` is "infra/<type>.<label>" or "<type>.<label>". */
export const isNh385Resource = (address: string): boolean => address.replace(/^(infra\/)?/, 'infra/') === NH385_RESOURCE;

/**
 * Child lock of nh-385 on rec-12 AC-8 (19 Dec 2026): rec-12 asks every settings reader's role for kms:Decrypt on a resource NAMED talent_flow_state.
 * getCandidateEvents' role already decrypts the same key under another name: data.aws_kms_key.talent_flow, whose key_id is
 * var.talent_flow_kms_key_id, set in infra/env/dev.tfvars to the key marked "alias/talent-flow/state" (the config table's key,
 * talent-flow-infra/talent-flow-dynamodb.tf). NH-385 adds no KMS line. True only for getCandidateEvents, for exactly that one line, and only
 * while the data source and the dev setting still say so.
 */
const NH385_REPO = join(__dirname, '..', '..', '..', '..', '..');
export const isNh385StateKeyLine = (fn: string, pair: string): boolean => {
  if (fn !== 'getCandidateEvents' || pair !== 'Allow kms:Decrypt data.aws_kms_key.talent_flow.arn null') return false;
  try {
    const tf = readFileSync(join(NH385_REPO, 'infra', 'talentflow-audit-stream.tf'), 'utf8');
    const vars = readFileSync(join(NH385_REPO, 'infra', 'env', 'dev.tfvars'), 'utf8');
    return /data "aws_kms_key" "talent_flow" \{\s*key_id = var\.talent_flow_kms_key_id\s*\}/.test(tf)
      && /^talent_flow_kms_key_id\s*=\s*"[0-9a-f-]{36}"\s*# alias\/talent-flow\/state\s*$/m.test(vars);
  } catch { return false; }
};

/**
 * For readers that put every policy of a role together under "<stack>/<role>" (rec-15 AC-17, rec-15b AC-17): true only for one of the two
 * lines on getCandidateEvents' role, and only while NH-385's own policy holds exactly those two lines.
 */
export const isNh385RoleGrant = (line: string, roleKey: string): boolean => {
  if (roleKey !== `infra/${NH385_ROLE}`) return false;
  const t = normal(line);
  if (!t || !NH385_LINES.some((re) => re.test(t))) return false;
  const own = policyLines()[`infra/${NH385_LABEL}`];
  return isNh385Policy(`infra/${NH385_LABEL}`, own?.pairs, own?.role);
};

/** True while NH-385's own policy is in infra/ on getCandidateEvents' role holding exactly its two lines (for call-list readers, rec-15d AC-15). */
export const nh385PolicyHolds = (): boolean => {
  const own = policyLines()[`infra/${NH385_LABEL}`];
  return isNh385Policy(`infra/${NH385_LABEL}`, own?.pairs, own?.role);
};
