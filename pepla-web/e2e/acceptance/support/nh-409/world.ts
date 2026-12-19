import {
  A, B, C, NAME, ROLE, WHO, acceptDocument, callEvent, decideEvent, eventFor, inDays, pendingOf, proposal, tables, withRows,
  type Run, type Tables, type Who,
} from '../rec-10/harness';

/**
 * NH-409 (MT-09 follow-up): the world for nh-409.spec.ts. It only imports the frozen REC-10 harness (support/rec-10/harness.ts and its
 * fake AWS) and adds the proposals and calls this card needs. Nothing here is app code: the rules live in nh-409.spec.ts.
 * Two companies, A and B. All people, names and ids are made up (they are REC-10's).
 */

export { A, B, WHO, pendingOf, type Run, type Tables, type Who };

/** The mark the sign-in puts in a paused company's token (NH-395): the exact string "true". */
export const PAUSED = { company_paused: 'true' } as const;
export const PAUSED_ANSWER = { error: 'Company paused' };

const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

/** One waiting proposal of company A of each kind this Lambda answers. */
export const ID = {
  doc: 'act-nh409-doc-0001',
  move: 'act-nh409-move-0001',
  notHired: 'act-nh409-nothired-0001',
  offer: 'act-nh409-offer-0001',
  add: 'act-nh409-add-0001',
  madeUp: 'act-nh409-made-up-0000',
} as const;
export type Kind = 'doc' | 'move' | 'notHired' | 'offer' | 'add';
export const KINDS: Kind[] = ['doc', 'move', 'notHired', 'offer', 'add'];
export const LABEL: Record<Kind, string> = {
  doc: 'Accept document', move: 'MOVE_STAGE', notHired: 'NOT_HIRED', offer: 'DRAFT_OFFER', add: 'ADD_CANDIDATE',
};
/** Who answers each kind: an HR person for the document; a Recruiter who did not propose it (r1 proposed) for the Recruitment ones. */
export const ANSWERER: Record<Kind, Who> = { doc: 'hrA', move: 'r2', notHired: 'r2', offer: 'r2', add: 'r2' };

export function world(): Tables {
  return withRows([
    acceptDocument(ID.doc),
    proposal({ id: ID.move, type: 'MOVE_STAGE', params: { candidate_id: C.screen, to: 'INTERVIEW', reason: 'Strong phone call' }, candidateId: C.screen, candidateName: NAME.screen, expected: 'SCREENING' }),
    proposal({ id: ID.notHired, type: 'NOT_HIRED', params: { candidate_id: C.decide, reason: 'NOT_RIGHT_SKILLS', note: 'Missed the baking test' }, candidateId: C.decide, candidateName: NAME.decide, expected: 'SCREENING' }),
    proposal({ id: ID.offer, type: 'DRAFT_OFFER', params: { candidate_id: C.offer, salary: 240000, currency: 'ZAR', start_date: day(40), expiry_date: day(20), benefits: 'Medical aid' }, candidateId: C.offer, candidateName: NAME.offer, expected: 'OFFER' }),
    proposal({ id: ID.add, type: 'ADD_CANDIDATE', params: { first_name: 'Lindiwe', last_name: 'Nkosi', email: 'lindiwe.nkosi@mail.example', role_id: ROLE.a, source: 'Referral' }, candidateName: 'Lindiwe Nkosi', expires: inDays(10) }),
  ], tables());
}

export type Verb = 'approve' | 'reject';
/** approve or reject `id` as `who`, with `claims` added to (or overriding) the person's token claims. */
export const answerAs = (verb: Verb, who: Who, id: string, t: Tables, claims: Record<string, unknown> = {}): Run =>
  callEvent('approveAgentAction', decideEvent(verb, who, id, claims), { tables: t });
/** HR's list, as `who`, with `claims` added. */
export const listAs = (who: Who, t: Tables, claims: Record<string, unknown> = {}): Run =>
  callEvent('approveAgentAction', eventFor(who, { path: '/agent/v1/actions', route: '/agent/v1/actions', claims }), { tables: t });
/** Any event of a signed-in person on this Lambda (a malformed path, another method). */
export const askAs = (who: Who, method: string, path: string, route: string, t: Tables, claims: Record<string, unknown> = {}): Run =>
  callEvent('approveAgentAction', eventFor(who, { method, path, route, claims }), { tables: t });
/** The agent's status read (agent key, no JWT): the context the agent authorizer gives, plus anything in `extra`. */
export function agentStatus(id: string, t: Tables, extra: Record<string, unknown> = {}): Run {
  const path = `/agent/v1/actions/${id}`;
  return callEvent('approveAgentAction', {
    version: '2.0', routeKey: 'GET /agent/v1/actions/{actionId}', rawPath: path, rawQueryString: '', headers: {}, pathParameters: { actionId: id },
    requestContext: { http: { method: 'GET', path, protocol: 'HTTP/1.1', sourceIp: '198.51.100.45', userAgent: 'nh-409-acceptance' }, routeKey: 'GET /agent/v1/actions/{actionId}', stage: '$default', authorizer: { lambda: { actor: 'AGENT', tenant_id: A, ...extra } } },
    isBase64Encoded: false,
  }, { tables: t });
}

/** The route key API Gateway gives the approve and decline routes. */
export const routeOf = (verb: Verb) => `POST /agent/v1/actions/{actionId}/${verb}`;

/** Every call the run made but its log lines: DynamoDB, EventBridge, Lambda, anything else. */
export const awsOf = (r: Run) => r.calls.filter((c) => c.service !== 'log').map((c) => `${c.service} ${c.op ?? c.method ?? c.detailType ?? ''}${c.table ? ' ' + c.table : c.input?.TableName ? ' ' + c.input.TableName : ''}`.trim());
/** The run's log lines (console output). */
export const logsOf = (r: Run): string[] => r.calls.filter((c) => c.service === 'log').map((c) => String(c.message ?? ''));
export const statusOf = (r: Run) => Number(r.response?.statusCode);
export function bodyOf(r: Run): any {
  try { return JSON.parse(r.response?.body ?? 'null'); } catch { return r.response?.body; }
}
export const say = (r: Run) => (r.error ? `threw ${r.error.name}: ${r.error.message.slice(0, 300)}` : `${statusOf(r)} ${String(r.response?.body ?? '').slice(0, 300)}`);
/** The stored proposal row `id`, as plain values. */
export const rowOf = (t: Tables, id: string) => pendingOf(t).find((r) => r['actionId'] === id);
