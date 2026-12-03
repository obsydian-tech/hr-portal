import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { attributes, blocks, stripComments } from '../infra-harness';

/**
 * NH-252: Terraform read as text, for AC-5 (no deletes, no new things). Nothing here is application code.
 * `root` is a folder that holds `infra/` and `talent-flow-infra/`: the repo for the real run, a checkout of develop fee10cc when the
 * frozen baseline (baseline-fee10cc/iam-blocks.json) is written. There is no Terraform here; the PR's required Terraform check runs the
 * real plan.
 */

export const STACKS = ['infra', 'talent-flow-infra'] as const;
export const IAM_TYPES = ['aws_iam_role', 'aws_iam_role_policy', 'aws_iam_role_policy_attachment', 'aws_iam_policy', 'aws_iam_policy_attachment', 'aws_iam_instance_profile', 'aws_iam_user_policy', 'aws_iam_group_policy'];
const filesOf = (root: string, stack: string) => readdirSync(join(root, stack)).filter((f) => f.endsWith('.tf')).sort().map((f) => join(root, stack, f));
const sq = (s: string) => stripComments(s).replace(/\s+/g, '');

export type Entry = { addr: string; for_each: string; name: string; role: string };
/** Every IAM resource of both stacks: its address, `for_each`, `name` and `role` attributes (text without whitespace). */
export function inventory(root: string): Entry[] {
  const out: Entry[] = [];
  for (const stack of STACKS) {
    for (const b of blocks(filesOf(root, stack), 'resource')) {
      if (!IAM_TYPES.includes(b.labels[0]!)) continue;
      const a = attributes(b.body);
      out.push({ addr: `${stack}/${b.labels[0]}.${b.labels[1]}`, for_each: a.get('for_each') ?? '', name: a.get('name') ?? '', role: a.get('role') ?? '' });
    }
  }
  return out.sort((x, y) => x.addr.localeCompare(y.addr));
}

/** The top-level `{ ... }` items of a policy's `Statement = [ ... ]`, comments out, strings skipped. */
export function statementsOf(raw: string): string[] {
  const src = stripComments(raw);
  const m = /Statement\s*=\s*\[/.exec(src);
  if (!m) return [];
  const items: string[] = [];
  let depth = 0;
  let start = -1;
  for (let i = m.index + m[0].length; i < src.length; i++) {
    const c = src[i]!;
    if (c === '"') { i++; while (i < src.length && src[i] !== '"') i += src[i] === '\\' ? 2 : 1; continue; }
    if (c === '{') { if (depth === 0) start = i; depth++; }
    else if (c === '}') { depth--; if (depth === 0 && start >= 0) { items.push(src.slice(start, i + 1)); start = -1; } }
    else if (c === ']' && depth === 0) break;
  }
  return items;
}
export const sidOf = (statement: string) => /Sid\s*=\s*"([^"]*)"/.exec(statement)?.[1] ?? '';

/** The statements AC-5 allows to change: the six of rule 6 (by their develop names), and any statement that names an index. */
export const CHANGEABLE_SIDS = ['ConfigTableCRUD', 'ConfigVersionRead', 'DynamoStateQuery', 'DynamoConfigRead', 'ConfigTableQuery', 'StateTableQuery'];
export const changeable = (statement: string) => CHANGEABLE_SIDS.includes(sidOf(statement)) || /\/index\//.test(statement);

/** The resources AC-5 reads statement by statement: the policies of the three roles and the two patch resources of rule 6 (the others of the three files are read whole). */
export const SCOPED = [
  'talent-flow-infra/aws_iam_role_policy.manage_config', 'talent-flow-infra/aws_iam_role_policy.advance_candidate_stage', 'talent-flow-infra/aws_iam_role_policy.create_candidate',
  'infra/aws_iam_role_policy.config_table_query', 'infra/aws_iam_role_policy.advance_stage_state_query',
];
/** The three files rule 6 allows the build to change. Every IAM block in them is read; a block outside the five of SCOPED must be exactly as on develop. */
export const FILES = ['infra/iam-patches.tf', 'talent-flow-infra/talent-flow-iam.tf', 'talent-flow-infra/talent-flow-advance-candidate-stage.tf'];
const hash = (s: string) => createHash('sha1').update(s).digest('hex');
/**
 * Every IAM block of the three files, by address. The five resources of rule 6: the block with its statements cut out, then each statement that
 * is not changeable (squashed text). Every other block: the hash of its squashed text, comments out (a comment may change, nothing else).
 */
export function scopedText(root: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const stack of STACKS) {
    for (const b of blocks(filesOf(root, stack), 'resource')) {
      if (!IAM_TYPES.includes(b.labels[0]!)) continue;
      if (!FILES.includes(`${stack}/${b.file.split('/').pop()}`)) continue;
      const addr = `${stack}/${b.labels[0]}.${b.labels[1]}`;
      if (!SCOPED.includes(addr)) { out[addr] = [`HASH ${hash(sq(b.raw))}`]; continue; }
      const own = statementsOf(b.raw);
      // The block with its statements cut out (name, role, for_each, version, and any statement the block holds outside the list).
      let rest = stripComments(b.raw);
      for (const s of own) rest = rest.replace(s, '');
      out[addr] = [`BLOCK ${sq(rest).replace(/\[,*\]/g, "[]")}`, ...own.filter((s) => !changeable(s)).map(sq)];
    }
  }
  return out;
}
