import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ACCOUNT, squash } from '../onb-15/tf-policy';
import { localsOf, policyLines, resourcesOf, settingsOf, type Stack } from '../mod-01/iam';
import { REPO } from '../mod-01/lambda-harness';
import { canonical } from '../int-ui-07/d11';

/**
 * NH-450 (Ask Batsi on dev says "I could not answer" to look-up questions: the bigger model name is wrong, amber), lock nh-450.
 * Spec: onboarding-cards/specs/NH-450.md (spec check rounds 1 and 2 passed). The contract beyond the spec's words: cards/nh-450.md.
 *
 * The talentFlowAiChat function is `aws_lambda_function.ai_chat` in talent-flow-infra. Its settings are read as Terraform text and each
 * value is resolved through the stack's locals, as Terraform would. Nothing here runs Terraform, calls AWS or calls any AI service.
 *
 * This file is outside support/int-ui-07, so it may write model ids whole (int-ui-07 AC-11 scans only that folder).
 */
export const STACK: Stack = 'talent-flow-infra';
export const FN_LABEL = 'ai_chat';
/** The one id both model settings must resolve to: the global Haiku profile the Onboarding chat already uses. */
export const GLOBAL_HAIKU = 'global.anthropic.claude-haiku-4-5-20251001-v1:0';
/** The model the global profile sends to. */
export const HAIKU_MODEL = 'anthropic.claude-haiku-4-5-20251001-v1:0';
/** The name that does not exist (Sonnet 4.5 is dated 20250929; 20251001 is Haiku 4.5's date). Matched as a part of any id. */
export const BAD_PART = 'claude-sonnet-4-5-20251001';
/** The value develop gives BEDROCK_MODEL_SMART today, and the one reference the build puts there (spec "What to build"). */
export const SMART_WAS = 'local.tf_model_smart';
export const SMART_NOW = 'local.tf_model_fast_global';
/** The spec file of this lock: once it is on develop, the "own pull request only" checks stop (later cards are judged by their own locks). */
export const OWN_SPEC = 'pepla-web/e2e/acceptance/nh-450.spec.ts';

const ID = /^(?:(?:us|eu|apac|global)\.)?anthropic\.[\w.:-]+$/;

export function aiChat() {
  return resourcesOf(STACK, 'aws_lambda_function').filter((b) => b.labels[1] === FN_LABEL);
}

/** A setting's Terraform text resolved: local.x, "..${local.x}..", or the local.x references inside jsonencode({...}). */
export function resolved(raw: string | undefined): string[] {
  if (raw === undefined) return [];
  const L = localsOf(STACK);
  const v = raw.replace(/\s+/g, '');
  const bare = /^local\.(\w+)$/.exec(v);
  if (bare) return [L[bare[1]!] ?? v];
  const quoted = /^"(.*)"$/.exec(v);
  if (quoted) return [quoted[1]!.replace(/\$\{local\.(\w+)\}/g, (m, k) => L[k] ?? m)];
  // Anything else (jsonencode, a function call): every local it names, and every quoted string in it.
  return [...[...v.matchAll(/\blocal\.(\w+)/g)].map((m) => L[m[1]!] ?? m[0]), ...[...v.matchAll(/"([^"]*)"/g)].map((m) => m[1]!)];
}

/** The function's settings: raw text and resolved values. */
export function settings(): Map<string, { raw: string; values: string[] }> {
  const fn = aiChat()[0];
  const out = new Map<string, { raw: string; values: string[] }>();
  if (!fn) return out;
  for (const [k, raw] of settingsOf(fn)) out.set(k, { raw: raw.replace(/\s+/g, ''), values: resolved(raw) });
  return out;
}

/** Every Bedrock model id the function's settings name, with the setting that names it. */
export function modelIds(): { key: string; id: string }[] {
  return [...settings()].flatMap(([key, s]) => s.values.filter((x) => ID.test(x)).map((id) => ({ key, id })));
}

/** The InvokeModel lines (canonical: locals resolved, condition keys sorted) of every policy on the function's role. */
export function roleInvokeLines(): string[] {
  return Object.values(policyLines())
    .filter((p) => p.stack === STACK && p.role === FN_LABEL)
    .flatMap((p) => (p.pairs ?? []).map(canonical))
    .filter((l) => /^Allow bedrock:InvokeModel /.test(l))
    .sort();
}

/** The three lines AWS needs for a global profile id (profile; in-region model through it; any-region model through it). */
export function globalLines(id: string): string[] {
  const model = id.replace(/^global\./, '');
  const profile = `arn:aws:bedrock:af-south-1:${ACCOUNT}:inference-profile/${id}`;
  return [
    `Allow bedrock:InvokeModel ${profile} null`,
    `Allow bedrock:InvokeModel arn:aws:bedrock:af-south-1::foundation-model/${model} ${JSON.stringify({ StringEquals: { 'bedrock:InferenceProfileArn': profile } })}`,
    `Allow bedrock:InvokeModel arn:aws:bedrock:::foundation-model/${model} ${JSON.stringify({ StringEquals: { 'aws:RequestedRegion': 'unspecified', 'bedrock:InferenceProfileArn': profile } })}`,
  ].sort();
}

/** Why the role may not invoke `id` (empty when it may). A global id needs its three lines; any other id one InvokeModel line naming it. */
export function invokeProblems(id: string, lines = roleInvokeLines()): string[] {
  if (id.startsWith('global.')) return globalLines(id).filter((l) => !lines.includes(l)).map((l) => `missing: ${l}`);
  const names = lines.some((l) => { const r = l.split(' ')[2] ?? ''; return r.endsWith(`/${id}`); });
  return names ? [] : [`no InvokeModel line names ${id}`];
}

// ---------------------------------------------------------------- git, for the own-pull-request checks

const git = (...a: string[]) => execFileSync('git', a, { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
export const hasAt = (rev: string, path: string): boolean => {
  try { execFileSync('git', ['cat-file', '-e', `${rev}:${path}`], { cwd: REPO, stdio: 'ignore' }); return true; } catch { return false; }
};
/** Every .tf file of both stacks at `rev`, comments out and squashed, by path. */
export function tfAt(rev: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const dir of ['infra', 'talent-flow-infra']) {
    for (const f of git('ls-tree', '-r', '--name-only', rev, `${dir}/`).split('\n').filter((x) => x.endsWith('.tf'))) out[f] = squash(git('show', `${rev}:${f}`));
  }
  return out;
}
/** Same, for the working tree (what the pull request holds). */
export function tfHere(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const dir of ['infra', 'talent-flow-infra']) {
    for (const f of git('ls-files', '--cached', '--others', '--exclude-standard', `${dir}/`).split('\n').filter((x) => x.endsWith('.tf'))) {
      out[f] = squash(readFileSync(join(REPO, f), 'utf8'));
    }
  }
  return out;
}
export { REPO };
