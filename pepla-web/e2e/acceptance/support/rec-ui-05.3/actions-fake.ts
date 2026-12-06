import type { BrowserContext, Locator, Page, Route } from '@playwright/test';
import { ON_DEV } from '../fixtures';
import type { Call, Co, Who } from '../rec-ui/harness';
import { P, W, expect, main, norm, test as base } from '../rec-ui-05/flags-fake';

/**
 * REC-UI-05 step B · Batsi's Recruitment proposals on "Waiting for you" (Jira NH-324, epic NH-223, amber; lock acceptance-lock/rec-ui-05.3).
 * Spec: onboarding-cards/specs/REC-UI-05-stepB.md rules 1 to 9, AC-1 to AC-14 (spec check passed in round 2, F-1 to F-6).
 * Notes and the test writer's decisions: ../../cards/rec-ui-05.3.md.
 *
 * The locked flags fake (support/rec-ui-05/flags-fake.ts, read only) answers 404 for GET /agent/v1/actions. This file adds its own
 * route for `/agent/v1/actions` and below, registered after the flags fake, so it is asked first, and answers as develop 169fdc4's
 * approveAgentAction does (spec section 1):
 *   GET  /agent/v1/actions                 403 "Only HR can answer a proposal" without hr_staff; 200 { items, count }: the caller's company
 *                                          only, open rows first (newest first), then the last 20 decided; Recruitment rows to Recruiters only.
 *   POST /agent/v1/actions/{id}/approve    404 (another company's or unknown id), 409 (another type), 403 Forbidden (not a Recruiter, or
 *                                          the caller proposed it), 409 { error, status } (not waiting, EXPIRED included), else 200
 *                                          { status: 'APPROVED', action_id, run_status, error_code? } with the run's outcome (`runAs`).
 *   POST /agent/v1/actions/{id}/reject     the same 404, 403 and 409, else 200 { status: 'REJECTED' }. It ignores the body.
 * The preflight allows only authorization, x-api-key and content-type (agent_api.tf:56): a request with Idempotency-Key is blocked by the
 * browser, as on dev. Every request to /agent/ is recorded (method, path, headers, body), whatever answers it.
 *
 * Nothing here calls Bedrock or any paid AI.
 */

// ---------------------------------------------------------------- the words (spec section 4; DECISIONS 6 Dec for U-20 to U-23)
export const V = {
  ...W,
  approved: 'Approved',
  expired: 'Expired',
  notThrough: 'Did not go through',
  /** W13 (Iggie, ask-batsi-chat/words.json): "Approved by {approver}." with the signed-in person's full name. */
  approvedBy: (name: string) => `Approved by ${name}.`,
  /** Rule 7(a), DECISIONS row 47; the app's SAID.failed. Only where true. */
  nothingChanged: 'It did not go through. Nothing was changed.',
  /** U-20 (taken, DECISIONS 6 Dec). */
  title: {
    MOVE_STAGE: (name: string, stage: string) => `Move ${name} to ${stage}`,
    NOT_HIRED: (name: string) => `${name} not hired`,
    DRAFT_OFFER: (name: string) => `Draft offer for ${name}`,
    ADD_CANDIDATE: (name: string) => `Add ${name} as a candidate`,
  },
  /** U-22 (taken, DECISIONS 6 Dec). */
  mayNotHaveFinished: (name: string) => `This may not have finished. Check ${name}'s record before you try again.`,
  /** U-23 (taken, DECISIONS 6 Dec). */
  ownCard: 'You asked for this. Another Recruiter must approve it.',
  /**
   * U-21 (taken): the offer form's labels (offer-view.ts:61-66) and the add-candidate form's (add-candidate.drawer.ts:27-37).
   * Stage, Reason and Note have no form of these two: the test writer reuses existing app labels (candidate-list.ts Stage column,
   * reopen-dialog.ts:13 "Reason", offer-view.ts:110 "Note"). Flagged to the coordinator as W-T1 in cards/rec-ui-05.3.md.
   */
  label: {
    stage: 'Stage', reason: 'Reason', note: 'Note',
    salary: 'Salary', start: 'Start date', expiry: 'Offer expires', benefits: 'Benefits',
    first: 'First name', last: 'Last name', email: 'Email address', role: 'Role', phone: 'Phone', source: 'Source',
  },
} as const;

// ---------------------------------------------------------------- the data
export type ActionType = 'MOVE_STAGE' | 'NOT_HIRED' | 'DRAFT_OFFER' | 'ADD_CANDIDATE' | 'ACCEPT_DOCUMENT';
export type ActionStatus = 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'EXPIRED';
export type RunAs = { run_status: 'RAN' | 'REFUSED' | 'FAILED'; error_code?: string };
/** A proposal row as naleko-pending-actions holds it, plus the fake's own fields (`company`, `by`, `runAs`), never sent. */
export type Action = {
  action_id: string; type: ActionType; status: ActionStatus; created_at: string; expires_at: string; params: Record<string, unknown>;
  candidate_id: string | null; candidate_name: string | null; source: { kind: string }; result_ref: string | null;
  run_status: string | null; error_code: string | null;
  company: Co; by: string; runAs: RunAs;
};

/** Seed person who proposes (not anyone who signs in here). */
export const SEED_PERSON = 'seed-person@sunbird-bakery.co.za';
const NOW = Date.UTC(2026, 10, 19, 8, 0, 0); // the harness's page time: Thu 19 Nov 2026 10:00 in Johannesburg
const LATER = new Date(NOW + 14 * 86_400_000).toISOString();

export const A_ID = {
  move: 'act-5b1e0c3a-0000-4000-8000-0000000000a1',
  notHired: 'act-5b1e0c3a-0000-4000-8000-0000000000a2',
  offer: 'act-5b1e0c3a-0000-4000-8000-0000000000a3',
  add: 'act-5b1e0c3a-0000-4000-8000-0000000000a4',
  offerNoCurrency: 'act-5b1e0c3a-0000-4000-8000-0000000000a5',
  expired: 'act-5b1e0c3a-0000-4000-8000-0000000000e1',
  approved: 'act-5b1e0c3a-0000-4000-8000-0000000000e2',
  rejected: 'act-5b1e0c3a-0000-4000-8000-0000000000e3',
  document: 'act-5b1e0c3a-0000-4000-8000-0000000000e4',
  agent: 'act-5b1e0c3a-0000-4000-8000-0000000000e5',
  mine: 'act-5b1e0c3a-0000-4000-8000-0000000000m1',
  bMove: 'act-5b1e0c3a-0000-4000-8000-0000000000b1',
};

export const TEXT = {
  moveReason: 'Strong phone screen; ready for the panel.',
  note: 'The panel preferred another candidate for this role.',
  benefits: 'Medical aid and a cellphone allowance.',
  phone: '082 555 0142',
};

function act(company: Co, id: string, type: ActionType, at: string, params: Record<string, unknown>, cand: [string, string] | null, extra: Partial<Action> = {}): Action {
  return {
    action_id: id, type, status: 'PENDING_APPROVAL', created_at: at, expires_at: LATER, params, candidate_id: cand?.[0] ?? null, candidate_name: cand?.[1] ?? null,
    source: { kind: 'BATSI' }, result_ref: null, run_status: null, error_code: null, company, by: SEED_PERSON, runAs: { run_status: 'RAN' }, ...extra,
  };
}

/** The four open Batsi proposals of company A (one per type), the hidden rows, A's own one, and company B's one. */
export function seedActions(): Action[] {
  return [
    act('A', A_ID.move, 'MOVE_STAGE', '2026-11-19T07:00:00.000Z', { candidate_id: 'cand-ayanda', to: 'INTERVIEW', reason: TEXT.moveReason }, ['cand-ayanda', 'Ayanda Mkhize']),
    act('A', A_ID.notHired, 'NOT_HIRED', '2026-11-18T12:00:00.000Z', { candidate_id: 'cand-tariro', reason: 'CHOSE_ANOTHER', note: TEXT.note }, ['cand-tariro', 'Tariro Moyo']),
    act('A', A_ID.offer, 'DRAFT_OFFER', '2026-11-17T09:00:00.000Z',
      { candidate_id: 'cand-w4', salary: 650000, currency: 'ZAR', start_date: '2027-01-11', expiry_date: '2026-11-27', benefits: TEXT.benefits }, ['cand-w4', 'Dineo Kruger']),
    act('A', A_ID.add, 'ADD_CANDIDATE', '2026-11-16T09:00:00.000Z',
      { first_name: 'Lerato', last_name: 'Mokoena', email: 'lerato.mokoena@example.org', role_id: 'role-warehouse', phone: TEXT.phone, source: 'Referral' }, null),
    // Never shown (rule 1): not waiting, another type, another source.
    act('A', A_ID.expired, 'MOVE_STAGE', '2026-11-19T07:30:00.000Z', { candidate_id: 'cand-w2', to: 'INTERVIEW', reason: 'An expired one.' }, ['cand-w2', 'Zanele Pillay'], { status: 'EXPIRED' }),
    act('A', A_ID.approved, 'MOVE_STAGE', '2026-11-18T07:30:00.000Z', { candidate_id: 'cand-s1', to: 'SCREENING', reason: 'An approved one.' }, ['cand-s1', 'Karabo Jacobs'], { status: 'APPROVED', run_status: 'RAN' }),
    act('A', A_ID.rejected, 'NOT_HIRED', '2026-11-18T06:30:00.000Z', { candidate_id: 'cand-s2', reason: 'WITHDREW' }, ['cand-s2', 'Ntombi Dlamini'], { status: 'REJECTED' }),
    act('A', A_ID.document, 'ACCEPT_DOCUMENT', '2026-11-19T06:30:00.000Z', { document_id: 'doc-1' }, null),
    act('A', A_ID.agent, 'MOVE_STAGE', '2026-11-19T06:45:00.000Z', { candidate_id: 'cand-s3', to: 'OFFER', reason: 'From another source.' }, ['cand-s3', 'Vusi Naidoo'], { source: { kind: 'AGENT' } }),
    act('B', A_ID.bMove, 'MOVE_STAGE', '2026-11-19T05:00:00.000Z', { candidate_id: 'cand-b1', to: 'SCREENING', reason: 'Company B reason.' }, ['cand-b1', 'Hlengiwe Sibiya']),
  ];
}
/** The rows AC-1 lists: the open Batsi proposals of the first three types (the add proposal is AC-2's). */
export const LISTED = [A_ID.move, A_ID.notHired, A_ID.offer];
export const HIDDEN_IDS = [A_ID.expired, A_ID.approved, A_ID.rejected, A_ID.document, A_ID.agent];

/** What the screen must show for each proposal: its U-20 title, its U-22 name and its detail pairs (U-21). Salary is checked by `salaryOk`. */
export const SHOWN: Record<string, { title: string; name: string; pairs: Array<[string, string | RegExp]> }> = {
  [A_ID.move]: { title: V.title.MOVE_STAGE('Ayanda Mkhize', 'Interview'), name: 'Ayanda Mkhize', pairs: [[V.label.stage, 'Interview'], [V.label.reason, TEXT.moveReason]] },
  [A_ID.notHired]: { title: V.title.NOT_HIRED('Tariro Moyo'), name: 'Tariro Moyo', pairs: [[V.label.reason, 'Chose another candidate'], [V.label.note, TEXT.note]] },
  [A_ID.offer]: {
    title: V.title.DRAFT_OFFER('Dineo Kruger'), name: 'Dineo Kruger',
    pairs: [[V.label.salary, /^(?=.*(ZAR|R))(ZAR|R)?\s?650[\s,]?000(\.00)?\s?(ZAR)?$/], [V.label.start, /^11 Jan(uary)? 2027$/], [V.label.expiry, /^27 Nov(ember)? 2026$/], [V.label.benefits, TEXT.benefits]],
  },
  [A_ID.add]: {
    title: V.title.ADD_CANDIDATE('Lerato Mokoena'), name: 'Lerato Mokoena',
    pairs: [[V.label.first, 'Lerato'], [V.label.last, 'Mokoena'], [V.label.email, 'lerato.mokoena@example.org'], [V.label.role, 'Warehouse supervisor'], [V.label.phone, TEXT.phone], [V.label.source, 'Referral']],
  },
};

// ---------------------------------------------------------------- the fake API
/** The agent API's preflight (agent_api.tf:56): no idempotency-key. */
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-api-key, content-type',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
};
const JWT = /^Bearer eyJ[\w-]+\.eyJ[\w-]+\.[\w-]*$/;
export const isActionsCall = (url: URL): boolean => /\/agent\/v1\/actions(\/|$)/.test(url.pathname);
const RECRUITMENT: ActionType[] = ['MOVE_STAGE', 'NOT_HIRED', 'DRAFT_OFFER', 'ADD_CANDIDATE'];

/** One answer of this kind for the next request that matches; with `always`, for every one. */
export type Refusal = { method: string; path: RegExp; status?: number; body?: unknown; abort?: boolean; hold?: boolean; always?: boolean };
export type AgentRequest = { method: string; path: string; headers: Record<string, string>; body: string | null };

export class ActionsFake {
  readonly calls: Call[] = [];
  /** Every request the page made to any /agent/ path, whoever answered it (AC-9). */
  readonly agentRequests: AgentRequest[] = [];
  /** Request headers a preflight asked for (a key the agent API does not allow is blocked by the browser). */
  readonly preflightHeaders: string[] = [];
  actions: Action[] = seedActions();
  /** Action ids of company A that company B's list answer carries (the company walk): approve and reject answer 404. */
  readonly plantedForB: string[] = [];
  private readonly emails = new Map<string, Who>();
  private readonly refusals: Refusal[] = [];
  private readonly held: Array<() => void> = [];
  private seq = 0;

  constructor(private readonly subOf: (email: string) => string | undefined) {}

  assign(who: Who): void { this.emails.set(who.email.toLowerCase(), who); }
  refuse(r: Refusal): void { this.refusals.push(r); }
  release(): void { for (const go of this.held.splice(0)) go(); }
  get heldCount(): number { return this.held.length; }
  action(id: string): Action { return this.actions.find((a) => a.action_id === id)!; }
  /** Only these actions of the seed (by id) are kept. */
  only(ids: string[]): void { this.actions = this.actions.filter((a) => ids.includes(a.action_id)); }

  async install(context: BrowserContext): Promise<void> {
    await context.route((url) => isActionsCall(url), (route) => this.handle(route));
    context.on('request', (r) => {
      const u = new URL(r.url());
      if (/^\/agent\//.test(u.pathname) && r.method() !== 'OPTIONS') this.agentRequests.push({ method: r.method(), path: u.pathname, headers: r.headers(), body: r.postData() });
    });
  }

  to(method: string, path: RegExp): Call[] { return this.calls.filter((c) => c.method === method && path.test(c.path)); }
  get requests(): Call[] { return this.calls.filter((c) => c.method !== 'OPTIONS'); }
  get reads(): Call[] { return this.to('GET', /\/agent\/v1\/actions$/); }
  get approves(): Call[] { return this.to('POST', /\/agent\/v1\/actions\/[^/]+\/approve$/); }
  get rejects(): Call[] { return this.to('POST', /\/agent\/v1\/actions\/[^/]+\/reject$/); }

  private who(sub: string | null): Who | null {
    if (!sub) return null;
    for (const [email, who] of this.emails) if (this.subOf(email) === sub) return who;
    return null;
  }

  private async handle(route: Route): Promise<void> {
    const request = route.request();
    if (request.method() === 'OPTIONS') {
      const asked = request.headers()['access-control-request-headers'] ?? '';
      this.preflightHeaders.push(...asked.split(',').map((h) => h.trim().toLowerCase()).filter(Boolean));
      return route.fulfill({ status: 204, headers: CORS });
    }
    const url = new URL(request.url());
    const authorization = request.headers()['authorization'] ?? null;
    const who = authorization && JWT.test(authorization) ? this.who(subOfBearer(authorization)) : null;
    let body: unknown = null;
    try { body = request.postData() ? JSON.parse(request.postData()!) : null; } catch { body = request.postData(); }
    const call: Call = {
      seq: ++this.seq, method: request.method(), path: url.pathname, query: Object.fromEntries(url.searchParams), idempotencyKey: request.headers()['idempotency-key'] ?? null,
      body, authorization, email: who?.email ?? null, company: who?.company ?? null,
      raw: `${request.method()} ${url.pathname}${url.search}\n${JSON.stringify(request.headers())}\n${request.postData() ?? ''}`, status: 0,
    };
    this.calls.push(call);
    const refusal = this.refusals.find((r) => r.method === call.method && r.path.test(call.path));
    if (refusal) {
      if (!refusal.always) this.refusals.splice(this.refusals.indexOf(refusal), 1);
      if (refusal.hold) await new Promise<void>((go) => this.held.push(go));
      if (refusal.abort) { call.status = -1; return route.abort('internetdisconnected').catch(() => undefined); }
      if (refusal.status) return this.send(route, call, refusal.status, refusal.body ?? { error: 'Internal Server Error' });
    }
    if (!authorization || !JWT.test(authorization)) return this.send(route, call, 401, { message: 'Unauthorized' });
    if (!who) return this.send(route, call, 403, { error: 'Forbidden' });
    const [status, answer] = this.answer(call, who);
    return this.send(route, call, status, answer);
  }

  private send(route: Route, call: Call, status: number, body: unknown): Promise<void> {
    call.status = status;
    return route.fulfill({ status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => undefined);
  }

  /** One item as recruitmentItem sends it (approveAgentAction/index.mjs:76-109). */
  item(a: Action, who: Who): Record<string, unknown> {
    return {
      action_id: a.action_id, type: a.type, status: a.status, created_at: a.created_at, expires_at: a.expires_at, run_status: a.run_status, error_code: a.error_code,
      params: a.params, candidate_id: a.candidate_id, candidate_name: a.candidate_name, source: { kind: a.source.kind }, proposed_by_me: a.by === who.email, result_ref: a.result_ref,
    };
  }

  private answer(call: Call, who: Who): [number, unknown] {
    const { method, path } = call;
    const hr = who.groups.includes('hr_staff');
    const recruiter = hr && who.groups.includes('perm-recruitment');
    if (!hr) return [403, { error: 'Only HR can answer a proposal' }];
    const forbidden: [number, unknown] = [403, { error: 'Forbidden' }];
    const notFound: [number, unknown] = [404, { error: 'Not found' }];
    if (/\/agent\/v1\/actions$/.test(path) && method === 'GET') {
      let mine = this.actions.filter((a) => a.company === who.company && (recruiter || !RECRUITMENT.includes(a.type)));
      if (who.company === 'B') for (const id of this.plantedForB) { const a = this.actions.find((x) => x.action_id === id); if (a) mine = [...mine, { ...a, candidate_name: 'Hlengiwe Sibiya', params: { ...a.params, ...('benefits' in a.params ? { benefits: 'A planted row.' } : { reason: 'A planted row.' }) } }]; }
      const open = mine.filter((a) => a.status === 'PENDING_APPROVAL').sort((x, y) => y.created_at.localeCompare(x.created_at));
      const done = mine.filter((a) => a.status !== 'PENDING_APPROVAL').sort((x, y) => y.created_at.localeCompare(x.created_at)).slice(0, 20);
      const items = [...open, ...done].map((a) => this.item(a, who));
      return [200, { items, count: items.length }];
    }
    const m = /\/agent\/v1\/actions\/([^/]+)\/(approve|reject)$/.exec(path);
    if (!m || method !== 'POST') return [404, { message: 'Not Found' }];
    const a = this.actions.find((x) => x.action_id === decodeURIComponent(m[1]!) && x.company === who.company);
    if (!a) return notFound;
    if (!RECRUITMENT.includes(a.type)) return [409, { error: 'Conflict' }];
    if (!recruiter || a.by === who.email) return forbidden;
    if (a.status !== 'PENDING_APPROVAL') return [409, { error: 'This proposal is no longer waiting', status: a.status }];
    if (m[2] === 'reject') { a.status = 'REJECTED'; return [200, { status: 'REJECTED' }]; }
    a.status = 'APPROVED';
    a.run_status = a.runAs.run_status;
    a.error_code = a.runAs.error_code ?? null;
    return [200, { status: 'APPROVED', action_id: a.action_id, run_status: a.runAs.run_status, ...(a.runAs.error_code ? { error_code: a.runAs.error_code } : {}) }];
  }
}

function subOfBearer(authorization: string): string | null {
  try {
    const payload = JSON.parse(Buffer.from(authorization.split('.')[1] ?? '', 'base64url').toString('utf8'));
    return typeof payload.sub === 'string' ? payload.sub : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- the fixture
type Fx = { actions: ActionsFake | null };
export const test = base.extend<Fx>({
  actions: [
    // Depends on `flags`, so this route is registered after the flags fake's and is asked first for /agent/v1/actions.
    async ({ context, cognito, flags }, use) => {
      if (ON_DEV || !flags) return use(null);
      const fake = new ActionsFake((email) => cognito!.subOf(email));
      for (const who of Object.values(P)) fake.assign(who);
      await fake.install(context);
      await use(fake);
      expect(fake.calls.filter((c) => c.idempotencyKey), 'no Idempotency-Key on any agent request (D-RUI-05B.3)').toEqual([]);
      expect(fake.preflightHeaders.filter((h) => h === 'idempotency-key'), 'no preflight asks for Idempotency-Key (the dev API would block it)').toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

// ---------------------------------------------------------------- page helpers
/** Every card of Waiting for you (drafts and proposals): kit article.pp-card.pp-proposal. */
export const cards = (page: Page): Locator => main(page).locator('.pp-proposal');
/** A proposal's card, found by its U-20 title. */
export const cardOf = (page: Page, title: string): Locator =>
  cards(page).filter({ has: page.locator('.pp-proposal__title', { hasText: new RegExp(`^\\s*${esc(title)}\\s*$`) }) });
export const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The titles of the cards in screen order (a draft without a title gives its quote's first words). */
export async function order(page: Page): Promise<string[]> {
  return cards(page).evaluateAll((els) => els.map((el) => {
    const t = (s: Element | null) => (s?.textContent ?? '').replace(/[\s ]+/g, ' ').trim();
    return t(el.querySelector('.pp-proposal__title')) || `draft: ${t(el.querySelector('.pp-proposal__quote')).slice(0, 24).trim()}`;
  }));
}
/** The visible buttons and links of a card, by their words. */
export async function controls(card: Locator): Promise<string[]> {
  return (await card.locator('button, a').evaluateAll((els) => els.filter((e) => { const r = (e as HTMLElement).getBoundingClientRect(); return r.width > 0 && r.height > 0; })
    .map((e) => (e.getAttribute('aria-label') ?? e.textContent ?? '').replace(/\s+/g, ' ').trim()))).sort();
}
/** A card's detail pairs (dt, dd), in order, from every dl inside it. */
export async function details(card: Locator): Promise<Array<[string, string]>> {
  return card.evaluate((el) => {
    const out: Array<[string, string]> = [];
    for (const dl of el.querySelectorAll('dl')) {
      let k: string | null = null;
      for (const c of dl.querySelectorAll('dt, dd')) {
        const t = (c.textContent ?? '').replace(/[\s ]+/g, ' ').trim();
        if (c.tagName === 'DT') k = t;
        else if (k !== null) { out.push([k, t]); k = null; }
      }
    }
    return out;
  });
}
export const cardText = async (card: Locator): Promise<string> => norm(await card.innerText());
