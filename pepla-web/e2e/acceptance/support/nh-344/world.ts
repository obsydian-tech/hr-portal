import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { httpEvent, runHandler } from '../rec-14/lambda-harness';
import { RACE_FILE } from '../int-01/world';
import { HOOKS } from '../int-04/world';
import { itemOf, listed, withDrafts, type DraftSpec } from '../nh-343/world';
import { CLOCK } from '../rec-15/world';
import { authorizerOf, fileOf, settings } from '../rec-04/world';
import {
  A, B, C, DRAFT, H, K, OFFER, TABLE, W, av, bodyOf, describe as say, NOW, draftRows, drafts, evaluate, liveLock, logsOf, monitor, offerRowOf, plain, pool, queued, rowsOf, statusOf,
  withNewVersion, withRows, withSetting, world as world09, type Caller, type O9, type Row, type Run, type Tables,
} from '../rec-09/world';
import { SWITCH, draftEmailsOn, withDraftEmails } from './switch';

/**
 * NH-344 (Approve and send on a reminder draft): the world of the server tests. Nothing here is application code.
 *
 * REC-09's world (companies A and B, their Recruiters, candidates and settings, a fixed clock) with draft rows in the shape the rules engine
 * writes (NH-343's `draftRow`). A has five open drafts, two with a subject and three without a usable one, and one dismissed; B has one.
 * The company's reminder email switch lives in its active PANEL_CONFIG setting and is absent unless a test sets it, as everywhere today.
 */
export { A, B, C, DRAFT, H, K, SWITCH, TABLE, W, bodyOf, draftEmailsOn, drafts, itemOf, listed, logsOf, plain, queued, rowsOf, say, statusOf, withDraftEmails, withNewVersion, withSetting };
export type { Caller, Run, Tables };

export const REC_MAIL = 'recruiter.a@example.test';
export const REC_MAIL_B = 'recruiter.b@example.test';
const signedIn = (c: Caller, email: string): Caller => ({ ...c, claims: { ...(c.claims ?? {}), email } });
export const recA = signedIn(W.recU, REC_MAIL);
export const recB = signedIn(C.recruiterB, REC_MAIL_B);

export const D = {
  checkIn: 'drf_nh344checkin000000000001', offer: 'drf_nh344offer00000000000001', noSubject: 'drf_nh344nosubject0000000001', empty: 'drf_nh344empty00000000000001',
  spaces: 'drf_nh344spaces0000000000001', dismissed: 'drf_nh344dismissed0000000001', b: 'drf_nh344bbbbb00000000000001',
};
/** Two spaces in it on purpose: the stored words are sent as stored. */
export const OFFER_SUBJECT = 'Your offer for Fleet controller at Mokoena  Bakeries';
const SPECS: DraftSpec[] = [
  { id: D.offer, cand: K.offer, at: H(-50), rule: 'RULE-OFFER-001', name: 'Amahle Zulu', kind: 'offer_follow_up', extra: { subject: OFFER_SUBJECT } },
  { id: D.b, cand: K.offerB, at: H(-48), rule: 'RULE-QUIET-001', name: 'Bheki Boffer', company: B, extra: { subject: 'Your application at Bontle Logistics' } },
  { id: D.checkIn, cand: K.late, at: H(-45), rule: 'RULE-QUIET-001', name: 'Lerato Late' },
  { id: D.noSubject, cand: K.iv, at: H(-40), rule: 'RULE-QUIET-001', name: 'Ivy Interview' },
  { id: D.empty, cand: K.split, at: H(-35), rule: 'RULE-QUIET-001', name: 'Split Panel', extra: { subject: '' } },
  { id: D.spaces, cand: K.strong, at: H(-30), rule: 'RULE-QUIET-001', name: 'Strong Noone', extra: { subject: '   ' } },
  { id: D.dismissed, cand: K.soon, at: H(-25), rule: 'RULE-QUIET-001', name: 'Soon Person', status: 'DISMISSED' },
];
/** A's open drafts in the order the list gives them (oldest first), and those of them that have a subject. */
export const OPEN_A = [D.offer, D.checkIn, D.noSubject, D.empty, D.spaces];
export const WITH_SUBJECT = [D.offer, D.checkIn];
export const NO_USABLE_SUBJECT = [['missing', D.noSubject], ['empty', D.empty], ['only spaces', D.spaces]] as const;
/** What a log line may not hold (AC-4): the people, their addresses, the words, the ids. */
export const PRIVATE = ['Amahle', 'Zulu', 'Lerato', 'Late', 'Ivy', 'candidate.test', 'CAND-', 'drf_', 'we have not heard', 'Your offer', 'Your application', REC_MAIL];

let base: Tables | undefined;
/** The world, with nobody's switch set. Each call hands back its own copy. */
export function world(): Tables {
  if (!base) {
    const t = withDrafts(world09(), SPECS);
    // The draft made before NH-317 has no subject field at all.
    t[TABLE.state] = (t[TABLE.state] ?? []).map((r) => { const p = plain(r); if (p['SK'] !== `DRAFT#${D.noSubject}`) return r; const { subject: _s, ...rest } = p; return av(rest); });
    base = t;
  }
  return structuredClone(base);
}
/** The world with an offer reminder the rules engine itself made (REC-09's hourly job and engine), and that draft's id. */
export function engineDraft(): { t: Tables; id: string } {
  const e = evaluate(monitor(withRows(world09(), [offerRowOf(OFFER.main, K.offer), liveLock(A, K.offer, OFFER.main)])).tables, [K.offer]);
  return { t: e.tables, id: String(draftRows(e.tables)[0]?.['SK'] ?? '').replace('DRAFT#', '') };
}
export const rowOf = (t: Tables, id: string): Record<string, any> => rowsOf(t, TABLE.state).find((r) => r['SK'] === `DRAFT#${id}`)!;
/** The world without the company's active PANEL_CONFIG row. */
export function withoutPanelConfig(t: Tables, company: string): Tables {
  const out = structuredClone(t);
  out[TABLE.config] = (out[TABLE.config] ?? []).filter((r: Row) => { const p = plain(r); return !(p['GSI1PK'] === `TENANT#${company}#ACTIVE` && p['GSI1SK'] === 'CONFIG#PANEL_CONFIG'); });
  if (out[TABLE.config]!.length === (t[TABLE.config] ?? []).length) throw new Error(`company ${company} has no active PANEL_CONFIG`);
  return out;
}

type Extra = { body?: unknown; headers?: Record<string, string>; query?: Record<string, string> };
export const sendAs = (who: Caller, id: string, t: Tables, key: string, a: Extra = {}, o: O9 = {}): Run =>
  drafts(DRAFT.send, who, { id, body: a.body, headers: { 'Idempotency-Key': key, ...(a.headers ?? {}) }, query: a.query }, t, o);
export const listAs = (who: Caller, t: Tables, a: Extra = {}, o: O9 = {}): Run => drafts(DRAFT.list, who, a, t, o);

const preload = [CLOCK, HOOKS, RACE_FILE].map((f) => `--import=${pathToFileURL(f).href}`).join(' ');
/** Every call on the settings table fails (the store answers with an error whose message is STORE_MESSAGE and name STORE_ERROR). */
export const SETTINGS_FAIL: O9 = { env: { NODE_OPTIONS: preload, INT01_FAIL_TABLE: TABLE.config } };
export const STORE_ERROR = 'InternalServerError';
export const STORE_MESSAGE = 'zz-int01-store-fault-message';

/** The event API Gateway hands over for one send, or for the list (no id). */
function eventOf(who: Caller, id?: string, key?: string): any {
  const route = id ? DRAFT.send : DRAFT.list;
  const [method, template] = route.split(' ') as [string, string];
  const path = id ? template.replace('{id}', id) : template;
  const e = httpEvent({ authorizer: authorizerOf(who), path: id ? { id } : undefined, headers: key ? { 'Idempotency-Key': key } : {} });
  Object.assign(e, { routeKey: route, rawPath: path });
  Object.assign(e.requestContext, { routeKey: route });
  Object.assign(e.requestContext.http, { method, path });
  return e;
}
/** Two sends of one draft at the same moment: the second runs just before, or just after, the first one marks the draft. */
export function twoSends(t: Tables, id: string, when: 'before' | 'after'): { first: Run; second: any } {
  const race = { when, match: `DRAFT#${id}`, table: TABLE.state, handler: fileOf('manageDrafts'), event: eventOf(recA, id, 'k-race-2') };
  const first = sendAs(recA, id, t, 'k-race-1', {}, { env: { NODE_OPTIONS: preload, INT01_RACE: JSON.stringify(race) } });
  return { first, second: first.calls.find((c: any) => c.service === 'race') };
}
/** Requests one after the other in one process; `on` puts A's switch on or off before that request. An id is a send, none is the list. */
export function warm(t: Tables, steps: Array<{ on: boolean; id?: string; key?: string }>): { run: Run; answers: Array<{ status: number; body: any }> } {
  const event = { handler: fileOf('manageDrafts'), steps: steps.map((s) => ({ event: eventOf(recA, s.id, s.key), config: withDraftEmails(t, A, s.on ? 'ON' : 'OFF')[TABLE.config] })) };
  const env = { ...settings({ ROLES_TABLE_NAME: 'talent-flow-roles', IDEMPOTENCY_TABLE: TABLE.idempotency }), REC15_NOW: NOW, NODE_OPTIONS: preload };
  const run = runHandler(join(__dirname, 'two-in-one.mjs'), event, { tables: t, cognito: { users: pool() }, env });
  return { run, answers: ((run.response as any)?.answers ?? []).map((r: any) => ({ status: r?.statusCode, body: JSON.parse(r?.body ?? 'null') })) };
}

const WRITES = ['PutItem', 'UpdateItem', 'DeleteItem', 'BatchWriteItem', 'TransactWriteItems'];
/** Every write and every message of a run, as short lines (a refused send has none). */
export const effects = (r: Run): string[] => r.calls.filter((c: any) => (c.service === 'dynamodb' && WRITES.includes(c.op)) || (c.service === 'int04' && c.op === 'SendMessage')).map((c: any) => `${c.op} ${c.table ?? ''}`.trim());
/** The reads of the settings table in a run. */
export const switchReads = (r: Run): any[] => r.calls.filter((c: any) => c.service === 'dynamodb' && JSON.stringify([c.table, c.input?.TableName, c.input?.RequestItems]).includes(TABLE.config));
/** The draft emails a run queued. */
export const mails = (r: Run): any[] => queued(r).filter((q: any) => q?.type === 'DRAFT_EMAIL');
