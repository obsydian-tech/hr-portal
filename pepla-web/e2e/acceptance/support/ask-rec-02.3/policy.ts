import { policyLines } from '../nh-252/iam';
import { ASK_REC_02_POLICY, judgedPolicies } from '../ask-rec-02.2/policy';
import { bedrockOf, toolResults, type Run } from '../ask-rec-02/harness';

/**
 * Child lock ask-rec-02.3 (ASK-REC-02 step A tests, for step B: NH-303 AC-17, AC-18, AC-19). On top of child lock ask-rec-02.2.
 *
 * Step B adds five offered tools (summarise_interview_notes and the four propose tools) and one line to the step A policy
 * (dynamodb:PutItem on naleko-pending-actions). Step A's tests refused both. This file lets them accept exactly that and no more.
 *
 * AC-15 now judges ai_chat_ask_rec_02 in one of three states, and in no other:
 *   - new in the change (PR 688's shape), or already on develop with the same text (ask-rec-02.2's two states);
 *   - grown by step B: on both sides, the same text outside its Statement list, the same statements, plus exactly one new statement
 *     that allows only dynamodb:PutItem on the naleko-pending-actions ARN, with no Condition, NotAction or NotResource.
 * Whenever the policy holds that PutItem statement (on step B's PR and on every PR after it), its lines must be exactly the step A
 * three and the step B one, as policyLines() writes them. Any other change gives an empty list or a failed check, so AC-15 fails.
 *
 * AC-4 and AC-8 look for field names ("email", "note", ...) in all the model got. The four propose tools' input schemas name such
 * fields by design (REC-10's definitions, moved word for word), so those two field-name loops leave out the propose_* tool
 * definitions only. Every other part of the model's input (system text, messages, tool answers, the other tool definitions) is still
 * searched, and every planted note, name and marker is still searched in the whole input. The same loops now also search each tool
 * answer as plain text: in the model's input a tool answer is a JSON string inside JSON, so its field names appear as \"note\" and a
 * search for "note" in quotes never met them (found while planting faults for this lock; a strengthening, not a weakening).
 *
 * Data and helpers only: no application code.
 */
export const STEP_B_TOOLS = ['summarise_interview_notes', 'propose_add_candidate', 'propose_move_stage', 'propose_not_hired', 'propose_draft_offer'] as const;
export const STEP_B_LINE = 'Allow dynamodb:PutItem arn:aws:dynamodb:af-south-1:000000000000:table/naleko-pending-actions null';
export const STEP_A_LINES: readonly string[] = [
  'Allow dynamodb:GetItem aws_dynamodb_table.talent_flow_roles.arn null',
  'Allow dynamodb:Query aws_dynamodb_table.talent_flow_roles.arn null',
  'Allow lambda:InvokeFunction aws_lambda_function.get_intelligence_tiles.arn null',
];
/** The step B statement's resource, squashed. */
export const STEP_B_RESOURCE = /^(\[\s*)?"arn:aws:dynamodb:af-south-1:\$\{var\.aws_account_id\}:table\/naleko-pending-actions"(\s*,?\s*\])?$/;

type Policy = { name: string; body: string };

/** Splits a squashed policy body into its Statement entries and the text around them (entries replaced by "{}"). */
export function statementsOf(body: string): { outer: string; statements: string[] } | undefined {
  const at = /Statement\s*=\s*\[/.exec(body);
  if (!at) return undefined;
  let i = at.index + at[0].length;
  const statements: string[] = [];
  let outer = body.slice(0, i);
  let depth = 0;
  let start = -1;
  let inString = false;
  for (; i < body.length; i++) {
    const c = body[i]!;
    if (inString) {
      if (c === '\\') { i++; continue; }
      if (c === '"') inString = false;
      continue;
    }
    if (c === '"') { inString = true; if (depth === 0) outer += c; continue; }
    if (c === '{') { if (depth === 0) start = i; depth++; continue; }
    if (c === '}') {
      depth--;
      if (depth === 0) { statements.push(body.slice(start, i + 1).replace(/,\s*\}$/, ' }').trim()); outer += '{}'; }
      continue;
    }
    if (c === ']' && depth === 0) { outer += body.slice(i); break; }
    if (depth === 0) outer += c;
  }
  // The statements themselves are compared one by one; the text around them must match whatever their number.
  return { outer: outer.replace(/\{\}(\s*,\s*\{\})*\s*,?/, '{STATEMENTS}').replace(/\s+/g, ' ').trim(), statements };
}

/** True for the one statement step B may add: Allow, only dynamodb:PutItem, only the naleko-pending-actions ARN, nothing else. */
export function isStepBStatement(s: string): boolean {
  const action = /Action\s*=\s*(\[[^\]]*\]|"[^"]*")/.exec(s)?.[1] ?? '';
  const res = /Resource\s*=\s*(\[[^\]]*\]|"[^"]*"|[\w.]+)/.exec(s)?.[1] ?? '';
  return /Effect\s*=\s*"Allow"/.test(s) && /^(\[\s*)?"dynamodb:PutItem"(\s*,?\s*\])?$/.test(action.trim()) && STEP_B_RESOURCE.test(res.trim())
    && !/Condition|NotAction|NotResource|NotPrincipal|Principal/.test(s);
}

/** True when the squashed body holds a PutItem statement (step B's line is there). */
export const hasStepB = (squashed: string) => /dynamodb:PutItem/.test(squashed);

/** The lines policyLines() gives this policy in the working tree are exactly step A's three and step B's one. */
export function linesAreStepB(): boolean {
  const p = policyLines()['talent-flow-infra/' + ASK_REC_02_POLICY];
  const want = [...STEP_A_LINES, STEP_B_LINE];
  return !!p && p.role === 'ai_chat' && p.pairs.length === want.length && [...p.pairs].sort().join('\n') === [...want].sort().join('\n');
}

/** ask-rec-02.2's two states, plus the third: grown by exactly the step B statement. */
export function judgedPoliciesB<T extends Policy>(mine: T[], before: T[], squash: (s: string) => string): { judged: T[]; isNew: boolean; grown: boolean } {
  const r = judgedPolicies(mine, before, squash);
  if (r.isNew || r.judged.length > 0) return { ...r, grown: false };
  const now = mine.filter((m) => m.name === ASK_REC_02_POLICY);
  const was = before.filter((p) => p.name === ASK_REC_02_POLICY);
  if (now.length !== 1 || was.length !== 1) return { judged: [], isNew: false, grown: false };
  const a = statementsOf(squash(was[0]!.body));
  const b = statementsOf(squash(now[0]!.body));
  if (!a || !b || a.outer !== b.outer || hasStepB(squash(was[0]!.body))) return { judged: [], isNew: false, grown: false };
  const left = [...b.statements];
  for (const s of a.statements) {
    const k = left.indexOf(s);
    if (k < 0) return { judged: [], isNew: false, grown: false };
    left.splice(k, 1);
  }
  const grown = left.length === 1 && isStepBStatement(left[0]!);
  return { judged: grown ? now : [], isNew: false, grown };
}

/** The model's input with the propose_* tool definitions left out (AC-4 and AC-8 field-name loops only). */
export const modelInputNoProposeTools = (r: Run) =>
  JSON.stringify(bedrockOf(r).map((c) => {
    const body = (c.body ?? null) as Record<string, unknown> | null;
    if (!body || !Array.isArray(body['tools'])) return body;
    return { ...body, tools: (body['tools'] as { name?: string }[]).filter((t) => !String(t?.name ?? '').startsWith('propose_')) };
  }));

/** What the AC-4 and AC-8 field-name loops search: the input without the propose_* definitions, and every tool answer as plain text. */
export const fieldSearchText = (r: Run) => `${modelInputNoProposeTools(r)}\n${toolResults(r).map((x) => x.text).join('\n')}`;
