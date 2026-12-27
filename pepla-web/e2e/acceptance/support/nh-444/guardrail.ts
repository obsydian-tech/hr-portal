import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { attributes, blocks, stripComments } from '../infra-harness';
import { STACKS, lambdaNamed, resourcesOf, roleInfo, roleResourceOf, squash, valueOf } from '../mod-01/iam';
import { REPO } from '../chat-02/lambda-harness';

/**
 * NH-444 (the $20 AI brake repair): `infra/ai_guardrail.tf` read as text. No Terraform runs here (the pull request's own Terraform
 * check runs the real plan). Used by lock nh-444 and by the four child locks chat-02.6, chat-08.2, chat-15.24 and int-ui-07.5.
 *
 * What moves in the file (D-444.4): the list `local.ai_lambda_role_names` (with the comment lines directly above it) and the one
 * `roles = ...` line of the budget action. `cut()` takes exactly those two out, so the rest can be compared byte for byte with the
 * saved copy of develop `4a4c552` (`support/chat-02/baseline/ai_guardrail.nh-444.tf.txt`).
 *
 * D-444.5: the four child locks tolerate NH-379 step C's one named line `aws_iam_role.read_request_proof.arn,` in the list; only nh-444
 * itself says "exactly six" (`SIX`), so step C needs child lock nh-444.1 and no other child lock on these four.
 */

export const GUARDRAIL = join(REPO, 'infra', 'ai_guardrail.tf');
export const SAVED = join(__dirname, '..', 'chat-02', 'baseline', 'ai_guardrail.nh-444.tf.txt');
export const readGuardrail = (): string => readFileSync(GUARDRAIL, 'utf8');
export const readSaved = (): string => readFileSync(SAVED, 'utf8');

export const ENTRY_RE = /^(aws_iam_role\.[A-Za-z0-9_]+\.arn|data\.aws_lambda_function\.talentflow_ai_chat\.role)$/;
export const TALENTFLOW_ENTRY = 'data.aws_lambda_function.talentflow_ai_chat.role';
export const READER_ENTRY = 'aws_iam_role.read_request_proof.arn';
export const SIX = [
  'aws_iam_role.naleko_ai_chat.arn',
  'aws_iam_role.classify_onboarding_risk.arn',
  'aws_iam_role.summarise_verification.arn',
  'aws_iam_role.get_batch_risk_report.arn',
  'aws_iam_role.process_document_ocr.arn',
  TALENTFLOW_ENTRY,
];
/** The six real addresses (AC-1), "path/name" of each role as AWS keeps it. */
export const SIX_ADDRESSES = [
  'naleko/naleko-nalekoAiChat-role',
  'naleko/naleko-classifyOnboardingRisk-role',
  'naleko/naleko-summariseVerification-role',
  'naleko/naleko-getBatchRiskReport-role',
  'naleko/naleko-processDocumentOCR-role',
  'talent-flow/talent-flow-role-talentFlowAiChat',
];

/** End of the Terraform value that starts at or after `from` in `scan` (comments blanked): to the line end, unless it opens a bracket. */
function valueEnd(scan: string, from: number): number {
  let depth = 0;
  for (let i = from; i < scan.length; i++) {
    const c = scan[i]!;
    if (c === '"') { i++; while (i < scan.length && scan[i] !== '"') i += scan[i] === '\\' ? 2 : 1; continue; }
    if ('[{('.includes(c)) depth++;
    else if (']})'.includes(c)) depth--;
    else if (c === '\n' && depth <= 0) return i;
  }
  return scan.length;
}

type Span = { from: number; to: number; value: string };

/** Where the list is: from the first comment line directly above `ai_lambda_role_names` to the end of its value. */
function listSpan(text: string): Span | undefined {
  const scan = stripComments(text);
  const all = [...scan.matchAll(/^([ \t]*)ai_lambda_role_names[ \t]*=/gm)];
  if (all.length !== 1) return undefined;
  const m = all[0]!;
  const valueFrom = m.index! + m[0].length;
  const to = valueEnd(scan, valueFrom);
  // the comment lines directly above (cosmetic: D-444.1 puts one there)
  const lines = text.slice(0, m.index!).split('\n');
  lines.pop();
  let from = m.index!;
  while (lines.length && /^[ \t]*#/.test(lines[lines.length - 1]!)) { const l = lines.pop()!; from -= l.length + 1; }
  return { from, to, value: scan.slice(valueFrom, to).trim() };
}

/** The `roles = ...` line of the budget action (there must be exactly one in the file). */
function rolesSpan(text: string): Span | undefined {
  const scan = stripComments(text);
  const all = [...scan.matchAll(/^[ \t]*roles[ \t]*=/gm)];
  if (all.length !== 1) return undefined;
  const m = all[0]!;
  const valueFrom = m.index! + m[0].length;
  const to = valueEnd(scan, valueFrom);
  return { from: m.index!, to, value: scan.slice(valueFrom, to).trim() };
}

/** The file with the list and the roles line taken out. A file that does not have exactly one of each gives `null`. */
export function cut(text: string): string | null {
  const a = listSpan(text);
  const b = rolesSpan(text);
  if (!a || !b || (a.from < b.to && b.from < a.to)) return null;
  const [first, second] = a.from < b.from ? [[a, '<<ROLE LIST>>'], [b, '<<ROLES LINE>>']] as const : [[b, '<<ROLES LINE>>'], [a, '<<ROLE LIST>>']] as const;
  return text.slice(0, first[0].from) + first[1] + text.slice(first[0].to, second[0].from) + second[1] + text.slice(second[0].to);
}

export type ListFacts = { entries: string[]; form: string; problems: string[] };

/** The list as D-444.1 writes it: `[for arn in [ entries ] : split(":role/", arn)[1]]`. */
export function listOf(text: string): ListFacts {
  const span = listSpan(text);
  if (!span) return { entries: [], form: '', problems: ['the file has no single `ai_lambda_role_names = ...`'] };
  const one = span.value.replace(/\s+/g, ' ').trim();
  const m = /^\[ ?for (\w+) in \[(.*)\] ?: ?split\( ?":role\/" ?, ?\1 ?\)\[1\] ?\]$/.exec(one);
  if (!m) return { entries: [], form: one, problems: [`the list is not \`[for arn in [ ...roles ] : split(":role/", arn)[1]]\` (D-444.1): ${one.slice(0, 160)}`] };
  const raw = m[2]!.split(',').map((x) => x.trim()).filter(Boolean);
  const problems = raw.filter((e) => !ENTRY_RE.test(e)).map((e) => `entry \`${e}\` is not a role address taken from Terraform (aws_iam_role.<x>.arn, or the talentFlowAiChat function's role): nothing is typed by hand, no wildcard, no name or id`);
  if (new Set(raw).size !== raw.length) problems.push('an entry is listed twice');
  return { entries: raw, form: one, problems };
}

/** The "path/name" of the role an entry stands for, from the Terraform text; `undefined` when the text does not say. */
export function addressOf(entry: string): string | undefined {
  let info: { name: string; path: string } | undefined;
  const role = /^aws_iam_role\.([A-Za-z0-9_]+)\.arn$/.exec(entry);
  if (role) info = roleInfo('infra', role[1]!);
  else if (entry === TALENTFLOW_ENTRY) {
    const data = blocks([GUARDRAIL], 'data').find((b) => b.labels[0] === 'aws_lambda_function' && b.labels[1] === 'talentflow_ai_chat');
    const fn = data ? valueOf('infra', attributes(data.body).get('function_name')) : '';
    const found = fn ? lambdaNamed(fn).find((x) => x.stack === 'talent-flow-infra') : undefined;
    const label = found ? roleResourceOf(found.block) : undefined;
    info = label ? roleInfo('talent-flow-infra', label) : undefined;
  }
  if (!info || !info.name || /[$%]\{/.test(info.name + info.path)) return undefined;
  const path = info.path.replace(/^\/+|\/+$/g, '');
  return path ? `${path}/${info.name}` : info.name;
}

/** Each entry with its address; entries Terraform text cannot resolve are named in `problems`. */
export function addressesOf(entries: string[]): { addresses: string[]; problems: string[] } {
  const addresses: string[] = [];
  const problems: string[] = [];
  for (const e of entries) {
    const a = addressOf(e);
    if (a === undefined) problems.push(`\`${e}\` does not lead to a role with a name and a path in the Terraform text`);
    else addresses.push(a);
  }
  return { addresses, problems };
}

/** The budget action's `roles` line (value text) and the six bare names it gives when it is the one form D-444.3 allows. */
export function rolesOf(text: string, addresses: string[]): { value: string; names: string[] | null } {
  const span = rolesSpan(text);
  const value = (span?.value ?? '').replace(/\s+/g, ' ').trim();
  const m = /^\[ ?for (\w+) in local\.ai_lambda_role_names ?: ?basename\( ?\1 ?\) ?\]$/.exec(value);
  return { value, names: m ? addresses.map((a) => a.slice(a.lastIndexOf('/') + 1)) : null };
}

/** The role list holds the six entries of D-444.1 and at most NH-379 step C's one named line (D-444.5). Empty means fine. */
export function listProblems(now: string = readGuardrail()): string[] {
  const out: string[] = [];
  const list = listOf(now);
  out.push(...list.problems);
  const seen = new Set(list.entries);
  const missing = SIX.filter((e) => !seen.has(e));
  if (missing.length) out.push(`the list lost ${missing.join(', ')}`);
  const extra = list.entries.filter((e) => !SIX.includes(e) && e !== READER_ENTRY);
  if (extra.length) out.push(`the list holds ${extra.join(', ')}: only ${READER_ENTRY} may join the six`);
  return out;
}

/**
 * For the four child locks: what the file may differ in from develop is the list and the roles line, and the list holds the
 * six entries of D-444.1 and at most NH-379 step C's one named line. Returns what is wrong (empty means fine).
 */
export function childProblems(now: string = readGuardrail(), saved: string = readSaved()): string[] {
  const out: string[] = [];
  const a = cut(now);
  const b = cut(saved);
  if (a === null) out.push('infra/ai_guardrail.tf has no single role list and no single `roles =` line');
  if (b === null) out.push('the saved copy cannot be cut (test fault)');
  if (a !== null && a !== b) out.push('infra/ai_guardrail.tf is not as on develop 4a4c552 once the role list and the roles line are taken out');
  out.push(...listProblems(now));
  return out;
}

/** One resource block of a file (the live file, or the saved copy), squashed: `type.label` -> text without white space or comments. */
export function blockOf(type: string, label: string, file: string = GUARDRAIL): string | undefined {
  const b = blocks([file], 'resource').find((x) => x.labels[0] === type && x.labels[1] === label);
  return b ? squash(b.body) : undefined;
}

/** What else holds a right for the budget role (AC-2): any other policy, inline or attached, in either stack. */
export function otherPoliciesOfBudgetRole(): string[] {
  const out: string[] = [];
  for (const stack of STACKS) {
    for (const type of ['aws_iam_role_policy', 'aws_iam_role_policy_attachment', 'aws_iam_policy_attachment', 'aws_iam_role_policies_exclusive', 'aws_iam_role_policy_attachments_exclusive']) {
      for (const b of resourcesOf(stack, type)) {
        if (/aws_iam_role\.ai_brake_budgets\b|pepla-ai-brake-budgets/.test(b.body) && !(stack === 'infra' && type === 'aws_iam_role_policy' && b.labels[1] === 'ai_brake_budgets')) out.push(`${stack}/${type}.${b.labels[1]}`);
      }
    }
  }
  return out;
}

/** The attributes of the budget role's own block (no managed policy list on it). */
export function budgetRoleAttributes(): string[] {
  const role = blocks([GUARDRAIL], 'resource').find((b) => b.labels[0] === 'aws_iam_role' && b.labels[1] === 'ai_brake_budgets');
  return role ? [...attributes(role.body).keys()].sort() : [];
}

/** The two actions of the budget role's permission, squashed (no white space), as the saved copy writes them. */
export const EXPECTED_ACTIONS = '["iam:AttachRolePolicy","iam:DetachRolePolicy"]';
