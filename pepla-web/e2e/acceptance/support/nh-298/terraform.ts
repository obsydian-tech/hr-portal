import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { attributes, blocks } from '../infra-harness';
import { policyOf, squash } from '../onb-15/tf-policy';
import { ROOT, baseCommit, changedFiles, textAt } from '../rec-06.2/terraform';
import { execFileSync } from 'node:child_process';

/**
 * NH-298 AC-8: both Terraform stacks read as text, at the change's base (the merge-base with develop, REC-06.2's rule) and now, so the test
 * judges this change's own diff and never a fixed commit. Nothing here runs Terraform.
 */
export { ROOT, baseCommit, changedFiles, squash };
export const STACKS = ['infra', 'talent-flow-infra'] as const;
export type Stack = (typeof STACKS)[number];

/** A stack's *.tf files now. */
export const filesNow = (stack: Stack): string[] => readdirSync(join(ROOT, stack)).filter((f) => f.endsWith('.tf')).map((f) => join(ROOT, stack, f));
/** A stack's *.tf files as they were at `base`, written to a scratch folder. */
export function filesAt(base: string, stack: Stack): string[] {
  const dir = mkdtempSync(join(tmpdir(), `nh-298-base-${stack}-`));
  const names = execFileSync('git', ['ls-tree', '--name-only', base, `${stack}/`], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter((n) => n.endsWith('.tf'));
  return names.map((n) => { const f = join(dir, n.slice(stack.length + 1)); writeFileSync(f, textAt(base, n) ?? ''); return f; });
}
const L = (v: unknown): string[] => (v === undefined ? [] : Array.isArray(v) ? v.map(String) : [String(v)]);
/** Every aws_iam_role_policy of the files: label -> its lines ("Effect Action Resource Condition", as the IAM readers write them) and raw text. */
export function policies(files: string[]): Map<string, { lines: string[]; raw: string }> {
  const out = new Map<string, { lines: string[]; raw: string }>();
  for (const b of blocks(files, 'resource').filter((x) => x.labels[0] === 'aws_iam_role_policy')) {
    const r = { type: 'aws_iam_role_policy', name: b.labels[1]!, raw: b.raw, body: b.body, attrs: attributes(b.body) };
    let lines: string[];
    try {
      const doc: any = policyOf(r);
      const st = Array.isArray(doc.Statement) ? doc.Statement : [doc.Statement];
      lines = st.flatMap((x: any) => [...L(x.Action), ...L(x.NotAction).map((a) => `NotAction:${a}`)].flatMap((a) => [...L(x.Resource), ...L(x.NotResource).map((n) => `NotResource:${n}`)].map((res) => `${x.Effect ?? ''} ${a} ${res} ${JSON.stringify(x.Condition ?? null)}`))).sort();
    } catch { lines = [`squashed ${squash(b.body)}`]; }
    out.set(b.labels[1]!, { lines, raw: b.raw });
  }
  return out;
}
/** Every resource of the files as "type.name" -> its text without spaces. */
export function resources(files: string[]): Map<string, string> {
  return new Map(blocks(files, 'resource').map((b) => [`${b.labels[0]}.${b.labels[1]}`, squash(b.raw)]));
}
