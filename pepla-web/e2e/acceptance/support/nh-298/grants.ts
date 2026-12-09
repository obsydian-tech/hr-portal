/**
 * Child lock nh-298.1 (NH-298, the fuller board card line): what NH-298 adds that older locked tests pinned.
 *
 * NH-298 gives the existing getCandidates role (talent-flow-infra/talent-flow-iam.tf, aws_iam_role_policy.get_candidates) exactly two more lines
 * (spec rule 9): Allow dynamodb:GetItem on the state table itself (the live offer of an Offer row, live-offer.mjs openOfferOf) and Allow
 * dynamodb:GetItem on the config table itself (an older settings version a candidate is held to, settingsForRead). No index, no wildcard, no
 * condition, nothing on any other role. The IAM checks that refuse any new grant on that role leave out exactly these two lines on exactly this
 * one role, by their exact text (as the IAM readers write them, with the table name unresolved or resolved), and nothing else. nh-298.spec.ts AC-8
 * judges the statements themselves on the change's own diff.
 */
export const NH298_LINES = [
  'Allow dynamodb:GetItem arn:aws:dynamodb:af-south-1:000000000000:table/${local.tf_table_state} null',
  'Allow dynamodb:GetItem arn:aws:dynamodb:af-south-1:000000000000:table/${local.tf_table_config} null',
  'Allow dynamodb:GetItem arn:aws:dynamodb:af-south-1:000000000000:table/talent-flow-state null',
  'Allow dynamodb:GetItem arn:aws:dynamodb:af-south-1:000000000000:table/talent-flow-config null',
];
const NH298_RESOURCES = [
  'arn:aws:dynamodb:af-south-1:000000000000:table/${local.tf_table_state}', 'arn:aws:dynamodb:af-south-1:000000000000:table/${local.tf_table_config}',
  'arn:aws:dynamodb:af-south-1:000000000000:table/talent-flow-state', 'arn:aws:dynamodb:af-south-1:000000000000:table/talent-flow-config',
];
/** True only for NH-298's two lines on getCandidates' role, by their exact text. `key` is "<stack>/<label>" or the role name as the IAM readers write it. */
export const isNh298Grant = (line: string, key: string) => /(^|\/)get_candidates$/.test(key) && NH298_LINES.includes(line);
/** The same, for readers that hold the function, action and resource apart. */
export const isNh298Row = (fn: string, action: string, resource: string) =>
  fn === 'getCandidates' && action === 'dynamodb:GetItem' && NH298_RESOURCES.includes(resource);

// ---------------------------------------------------------------- NH-252 AC-5 (child lock nh-298.1)

import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { blocks, stripComments } from '../infra-harness';
import { statementsOf } from '../nh-252/text';

/** The one IAM block NH-298 changes, as nh-252.spec.ts AC-5 names it. */
export const NH298_BLOCK = 'talent-flow-infra/aws_iam_role_policy.get_candidates';
/** True for a statement that is exactly Allow, dynamodb:GetItem, on the state or the config table itself (any Sid, any comment, any order). */
export function isNh298Statement(statement: string): boolean {
  let t = stripComments(statement).replace(/\s+/g, '').replace(/^\{|\}$/g, '');
  t = t.replace(/Sid="[^"]*"/, '');
  const parts = ['Effect="Allow"', 'Action=["dynamodb:GetItem"]', /Resource="arn:aws:dynamodb:af-south-1:\$\{var\.aws_account_id\}:table\/\$\{local\.tf_table_(state|config)\}"/];
  for (const p of parts) {
    const before = t;
    t = typeof p === 'string' ? t.replace(p, '') : t.replace(p, '');
    if (t === before) return false;
  }
  return t.replace(/,/g, '') === '';
}
/**
 * The block's text the way nh-252's AC-5 hashes it ("HASH <sha1>"), with NH-298's two statements taken out: null unless the block holds
 * exactly two such statements, one on the state table and one on the config table. AC-5 leaves the block out only when this equals its
 * develop baseline, so any other change to the block still fails there.
 */
export function nh298BlockWithout(root: string): string | null {
  const dir = join(root, 'talent-flow-infra');
  const files = readdirSync(dir).filter((f) => f.endsWith('.tf')).sort().map((f) => join(dir, f));
  const b = blocks(files, 'resource').find((x) => x.labels[0] === 'aws_iam_role_policy' && x.labels[1] === 'get_candidates');
  if (!b) return null;
  const mine = statementsOf(b.raw).filter(isNh298Statement);
  if (mine.length !== 2 || !mine.some((s) => s.includes('tf_table_state')) || !mine.some((s) => s.includes('tf_table_config'))) return null;
  let text = stripComments(b.raw);
  for (const s of mine) text = text.replace(s, '');
  const sq = text.replace(/\s+/g, '').replace(/,{2,}/g, ','); // the commas the two statements leave behind
  return `HASH ${createHash('sha1').update(sq).digest('hex')}`;
}
