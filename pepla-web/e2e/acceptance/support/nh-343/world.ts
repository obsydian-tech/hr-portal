import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CLOCK } from '../rec-15/world';
import { HOOKS } from '../int-04/world';
import { draftEmailsOn } from '../nh-344/switch';
import { REPO } from '../rec-14/lambda-harness';
import { A, B, C, DRAFT, H, K, TABLE, W, av, bodyOf, drafts, plain, rowsOf, statusOf, world as world09, type Caller, type O9, type Run, type Tables } from '../rec-09/world';

/**
 * NH-343 (G-19, leftover of NH-324 REC-UI-05 item 3): the world of the draft title tests. Nothing here is application code.
 *
 * It is REC-09's world (companies A and B, REC-09's people and candidates, the fixed clock NOW) with draft rows written straight into the
 * state table, in the shape the rules engine writes them (evaluateIntelligenceRules makeDraft: PK CANDIDATE#<id>, SK DRAFT#<id>, GSI1PK
 * TENANT#<company>, GSI1SK DRAFT#<at>#<id>, draft_id, tenant_id, candidate_id, candidate_name, to_email, kind, rule_id, subject, body,
 * status, created_at). The engine-made drafts of REC-09 and REC-17 are used too, in the spec itself.
 *
 * Every run of manageDrafts goes through REC-09's `drafts()` (unchanged). `failSaga` runs it with ./fail-saga.mjs preloaded as well, so the
 * GetItem of one candidate's SAGA row throws.
 */
export { A, B, C, DRAFT, K, TABLE, W, av, bodyOf, drafts, plain, rowsOf, statusOf, type Caller, type Run, type Tables };

export const FAIL_SAGA = join(__dirname, 'fail-saga.mjs');
export const FAIL_MESSAGE = 'zz-nh343 read failed for this row';
export const FAIL_NAME = 'ProvisionedThroughputExceededException';
export const FLAG_TITLES_FILE = join(REPO, 'lambda', 'shared', 'flag-titles.mjs');
export const MANAGE_DRAFTS = join(REPO, 'lambda', 'manageDrafts', 'index.mjs');

/** The approved titles, as lambda/shared/flag-titles.mjs holds them today (read at run time, so a later wording change moves no test). */
export async function flagTitles(): Promise<Record<string, string>> {
  const m = (await import(pathToFileURL(FLAG_TITLES_FILE).href)) as { FLAG_TITLES: Record<string, string> };
  return { ...m.FLAG_TITLES };
}
/** A title template filled the way the spec's rule 3 says, by the test's own hand (not by the app's flagTitle). */
export const fill = (template: string, v: { name: string; stage: string; day: string }) =>
  template.replace(/\{name\}/g, v.name).replace(/\{stage\}/g, v.stage).replace(/\{day\}/g, v.day);

export type DraftSpec = { id: string; cand: string; at: string; rule?: string; company?: string; name?: string; kind?: string; status?: string; extra?: Record<string, unknown> };
/** One draft row as the engine stores it. `rule` undefined: the row has no rule_id key. */
export function draftRow(d: DraftSpec) {
  const company = d.company ?? A;
  const name = d.name ?? 'Amahle Zulu';
  const values: Record<string, any> = {
    PK: `CANDIDATE#${d.cand}`, SK: `DRAFT#${d.id}`, GSI1PK: `TENANT#${company}`, GSI1SK: `DRAFT#${d.at}#${d.id}`, draft_id: d.id, tenant_id: company,
    candidate_id: d.cand, candidate_name: name, to_email: `${(name || 'someone').toLowerCase().replace(/\s+/g, '.')}@candidate.test`, kind: d.kind ?? 'candidate_check_in',
    subject: 'Your application at Mokoena Bakeries', body: `Hi ${name.split(' ')[0] || 'there'}, we have not heard from you in a while.`, status: d.status ?? 'DRAFT', created_at: d.at,
    ...(d.rule === undefined ? {} : { rule_id: d.rule }), ...(d.extra ?? {}),
  };
  return av(values);
}
/** The world with these draft rows added to the state table. */
export function withDrafts(t: Tables, list: DraftSpec[]): Tables {
  const out = structuredClone(t);
  out[TABLE.state] = [...(out[TABLE.state] ?? []), ...list.map(draftRow)];
  return out;
}
/** The candidate's SAGA row changed in place (a key set to undefined is removed); `null` removes the row. */
export function withSaga(t: Tables, cand: string, change: Record<string, unknown> | null): Tables {
  const out = structuredClone(t);
  const isSaga = (r: any) => r['PK']?.['S'] === `CANDIDATE#${cand}` && r['SK']?.['S'] === 'SAGA';
  if (change === null) { out[TABLE.state] = (out[TABLE.state] ?? []).filter((r) => !isSaga(r)); return out; }
  out[TABLE.state] = (out[TABLE.state] ?? []).map((r) => {
    if (!isSaga(r)) return r;
    const m: Record<string, any> = { ...plain(r), ...change };
    for (const [k, v] of Object.entries(change)) if (v === undefined) delete m[k];
    return av(m);
  });
  return out;
}
export const sagaOf = (t: Tables, cand: string) => rowsOf(t, TABLE.state).find((r) => r['PK'] === `CANDIDATE#${cand}` && r['SK'] === 'SAGA');

/** REC-09's world. */
export const world = (): Tables => world09();

/** GET /v1/drafts as `who`. */
export const list = (who: Caller, t: Tables, a: { headers?: Record<string, string>; query?: Record<string, string> } = {}, o: O9 = {}): Run => drafts(DRAFT.list, who, a, t, o);
/** GET /v1/drafts as `who`, with the SAGA GetItem of `cand` failing. */
export function failSaga(who: Caller, t: Tables, cand: string): Run {
  const NODE_OPTIONS = [CLOCK, HOOKS, FAIL_SAGA].map((f) => `--import=${pathToFileURL(f).href}`).join(' ');
  return drafts(DRAFT.list, who, {}, t, { env: { NODE_OPTIONS, NH343_FAIL_SAGA: cand } });
}

export const listed = (r: Run): any[] => ((bodyOf(r) as any)?.drafts as any[] | undefined) ?? [];
export const itemOf = (r: Run, id: string): any => listed(r).find((d) => d?.id === id);
/** [has a title key, its value] for one listed draft. */
export const titleOf = (r: Run, id: string): [boolean, unknown] => {
  const d = itemOf(r, id);
  return [!!d && Object.prototype.hasOwnProperty.call(d, 'title'), d?.title];
};
/** The listed drafts without their title key. */
export const withoutTitles = (r: Run) => listed(r).map((d) => { const { title: _t, ...rest } = d ?? {}; return rest; });

const plainKey = (v: any) => (v && typeof v === 'object' && 'S' in v ? v.S : v);
/** The DynamoDB calls of a run that read a SAGA row in any way (any op whose input names SAGA). */
export const sagaTouches = (r: Run) => r.calls.filter((c: any) => c.service === 'dynamodb' && JSON.stringify(c.input ?? {}).includes('"SAGA"'));
/** The candidate ids of the state-table GetItems of a SAGA row, one entry per call. */
export const sagaGets = (r: Run): string[] =>
  r.calls
    .filter((c: any) => c.service === 'dynamodb' && c.op === 'GetItem' && c.table === TABLE.state && plainKey(c.input?.Key?.SK) === 'SAGA')
    .map((c: any) => String(plainKey(c.input?.Key?.PK)).replace(/^CANDIDATE#/, ''));
/** A call, as one comparable line: service, op, table and index. Log lines are left out. */
export const callLine = (c: any) => [c.service, c.op, c.table ?? '', c.input?.IndexName ?? ''].join(' ').trim();
export const isSagaGet = (c: any) => c.service === 'dynamodb' && c.op === 'GetItem' && c.table === TABLE.state && plainKey(c.input?.Key?.SK) === 'SAGA';
export const logLines = (r: Run): string[] => r.calls.filter((c: any) => c.service === 'log').map((c: any) => String(c.message ?? ''));

// ---------------------------------------------------------------- the fixed world of AC-5 (also recorded on develop 0895ae3)

/** Draft ids used by the AC-5 world. */
export const D = {
  offer: 'drf_nh343offer000000000000001', quiet: 'drf_nh343quiet000000000000001', sla: 'drf_nh343sla00000000000000001', feedback: 'drf_nh343feedback00000000001',
  noRule: 'drf_nh343norule0000000000001', dismissed: 'drf_nh343dismissed000000001', strong: 'drf_nh343strong00000000000001', offer2: 'drf_nh343offertwo0000000001',
  b: 'drf_nh343bbbbb00000000000001',
};
export const EXPIRY_THU = '2026-12-10';
/** REC-09's world with nine drafts: seven open of A on six candidates, one dismissed of A, one open of B. Page size 4, so the list Query pages. */
export function scenarioWorld(): Tables {
  let t = withDrafts(world(), [
    { id: D.offer, cand: K.offer, at: H(-50), rule: 'RULE-OFFER-001', name: 'Amahle Zulu', kind: 'offer_follow_up' },
    { id: D.b, cand: K.offerB, at: H(-48), rule: 'RULE-OFFER-001', name: 'Bheki Boffer', kind: 'offer_follow_up', company: B },
    { id: D.quiet, cand: K.late, at: H(-45), rule: 'RULE-QUIET-001', name: 'Lerato Late' },
    { id: D.sla, cand: K.iv, at: H(-40), rule: 'RULE-SLA-001', name: 'Ivy Interview' },
    { id: D.feedback, cand: K.split, at: H(-35), rule: 'RULE-FEEDBACK-001', name: 'Split Panel' },
    { id: D.noRule, cand: K.fine, at: H(-30), name: 'Fine Person' },
    { id: D.dismissed, cand: K.soon, at: H(-25), rule: 'RULE-QUIET-001', name: 'Soon Person', status: 'DISMISSED' },
    { id: D.strong, cand: K.strong, at: H(-20), rule: 'RULE-QUIETSTRONG-001', name: 'Strong Noone' },
    { id: D.offer2, cand: K.offer, at: H(-10), rule: 'RULE-SLA-002', name: 'Amahle Zulu' },
  ]);
  t = withSaga(t, K.offer, { expiryDate: EXPIRY_THU });
  t = withSaga(t, K.offerB, { expiryDate: '2026-12-12' });
  return t;
}
/** The drafts of the AC-5 world that carry a title on a correct build, and its value. */
export const SCENARIO_TITLES: Record<string, string> = {
  [D.offer]: 'Offer expires Thursday',
  [D.quiet]: 'Lerato Late has gone quiet',
  [D.sla]: 'Over time in Interview',
  [D.strong]: 'Strong candidate going quiet',
  [D.offer2]: 'Waiting too long in Offer',
};
/** The candidates whose title needs {day} or {stage} in the AC-5 world. */
export const SCENARIO_NEEDS_SAGA = [K.offer, K.iv];

/** What the AC-5 world answers: the list, PATCH, dismiss and send as A's Recruiter, and B's list. */
export function runScenario() {
  const t = scenarioWorld();
  const l = list(W.recU, t);
  const patch = drafts(DRAFT.edit, W.recU, { id: D.quiet, body: { body: 'Hi Lerato, new words.' } }, t);
  const dismiss = drafts(DRAFT.dismiss, W.recU, { id: D.sla }, t);
  // Child lock nh-343.1 (NH-344): the send runs with the company's reminder emails on; the lists run without, as develop's were recorded.
  const send = drafts(DRAFT.send, W.recU, { id: D.strong, headers: { 'Idempotency-Key': 'nh343-k1' } }, draftEmailsOn(t, A));
  const listB = list(C.recruiterB, t);
  return { t, list: l, patch, dismiss, send, listB };
}
export type Recorded = {
  commit: string;
  list: { status: number | undefined; drafts: any[]; calls: string[] };
  patch: { status: number | undefined; body: unknown };
  dismiss: { status: number | undefined; body: unknown };
  send: { status: number | undefined; body: unknown };
  listB: { status: number | undefined; body: unknown };
};
/** Child lock nh-343.1 (NH-344 rule 3): a list now makes one read of the company's reminder email switch. One is taken out, a second would show. */
function withoutOneSwitchRead(lines: string[]): string[] {
  const at = lines.indexOf('dynamodb Query talent-flow-config GSI1-active-configs');
  return at < 0 ? lines : lines.filter((_l, i) => i !== at);
}
/** The scenario's answers in the form recorded on develop (support/nh-343/develop-0895ae3.json), SAGA GetItems and titles taken out. */
export function recordOf(s: ReturnType<typeof runScenario>, commit: string): Recorded {
  return {
    commit,
    list: { status: statusOf(s.list), drafts: withoutTitles(s.list), calls: withoutOneSwitchRead(s.list.calls.filter((c: any) => c.service !== 'log' && !isSagaGet(c)).map(callLine)) },
    patch: { status: statusOf(s.patch), body: bodyOf(s.patch) },
    dismiss: { status: statusOf(s.dismiss), body: bodyOf(s.dismiss) },
    send: { status: statusOf(s.send), body: bodyOf(s.send) },
    listB: { status: statusOf(s.listB), body: stripTitles(bodyOf(s.listB)) },
  };
}
const stripTitles = (b: any) => (b && Array.isArray(b.drafts) ? { ...b, drafts: b.drafts.map((d: any) => { const { title: _t, ...rest } = d ?? {}; return rest; }) } : b);
