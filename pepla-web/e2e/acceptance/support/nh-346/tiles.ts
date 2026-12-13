import type { BrowserContext, Locator, Page, Request, Route } from '@playwright/test';
import { ON_DEV } from '../fixtures';
import { COMPANY_ID, iso, type Co, type Who } from '../rec-ui/harness';
import { expect, test as base, type ManagerFake } from '../nh-301-b/world';
import { signedInTitle } from '../nh-388/titles'; // child lock of nh-388 (MT-02 titles)

/**
 * NH-346 · Batsi's flags and "Why" on the hiring manager's own pages (Jira NH-346, amber; lock acceptance-lock/nh-346).
 * Spec: onboarding-cards/specs/NH-346.md (rules 1 to 10 with 1a, AC-1 to AC-11 with AC-1a, D-346.1 to .11), its check
 * NH-346-spec-check.md (round 1 F-1 to F-5, round 2 PASS). Where the spec is silent, ../../cards/nh-346.md says what these tests take.
 *
 * The world is NH-301 step B's (support/nh-301-b/world.ts, imported, never edited): its people, its candidates and its manager fake. That
 * fake answers `GET /v1/intelligence/tiles` with `{ tiles: [] }` for a manager. This file adds one route on the same browser context, after
 * that fake's, so it answers first, for the tiles route only:
 *   GET  /v1/intelligence/tiles     for any signed-in person of the world (a manager, a Recruiter): the list the test set for that person
 *        (`set(email, tiles)`), exactly what getIntelligenceTiles sends them: `{ tiles, total }`. The test sets what the server would send
 *        that person, so a manager's list holds only their own candidates (the server cuts it before any rule runs, spec finding 2).
 *        A query of any kind is noted in `queries` and answered the same (the server takes nothing from it).
 *   POST /v1/intelligence/tiles/{id}/acknowledge|dismiss|snooze   403 for a manager, 200 for a Recruiter; always noted in `actions`.
 *   the model hosts and Ask Batsi's chat route (AC-9): noted in `modelCalls` and refused.
 * Every tiles request is also written into the world fake's `calls`, so a test that counts a manager's requests sees it there.
 * Nothing here calls Bedrock or any paid AI.
 */

// ---------------------------------------------------------------- the words (spec rule 10: every word is already in the app)
export const FW = {
  noticed: 'Batsi noticed',
  why: 'Why Batsi flagged this',
  openCandidate: 'Open candidate',
  rule: 'Rule', saw: 'What it saw', settings: 'Settings version', limits: 'Time limits',
  version: (n: number) => `Settings version ${n}`,
  close: 'Close',
  notFound: 'This candidate could not be found.',
  title: signedInTitle('Why Batsi flagged this'), // was 'Why Batsi flagged this · Naleko People' (child lock of nh-388, MT-02)
} as const;
/** Rule 10 "Never": words that may not be on any screen of this card (a manager's My tasks, Why page, Why drawer or record notes). */
export const NEVER = /Approve offer:|More actions|\bAcknowledge\b|\bSnooze\b|\bDismiss\b|Open offer|\bMasked\b|\bSLA\b|High risk|items require attention|talent team/;
/** Signal names, rule ids and raw values that never reach a screen (as REC-UI-05 and NH-347 have it). */
export const CODES = /\b(OFFER_DAYS_TO_EXPIRY|INTERVIEW_MISSED|HR_RECORDED|FINAL_SCORE|DAYS_IN_CURRENT_STAGE|DAYS_SINCE_HEARD_FROM|LAST_HEARD_FROM_SOURCE|NEXT_INTERVIEW_IN_FUTURE|CANDIDATE_STAGE|APPROVAL_STEP_AGE|PANEL_SCORE_SPREAD|STRONG_NO_COUNT|FEEDBACK_HOURS_OVERDUE|ALL_INTERVIEWS_DONE|RULE-[A-Z]+-\d+|SLA_STATUS|BREACHED|STRONG_NO)\b/;

// ---------------------------------------------------------------- the tiles
export type Seen = { signal: string; value: unknown };
export type Facts = { stage?: string; daysInStage?: number; enteredStageOn?: string; limitHours?: number; dueAt?: string; limitVersion?: number };
/** A tile exactly as getIntelligenceTiles sends it (REC-UI-05's shape, with NH-345's `offer` and `dueAt`). */
export type Tile = {
  id: string; mode: 'per-entity' | 'aggregate'; priority: string; title: string; description: string; entityType: 'CANDIDATE';
  entityId: string | null; entityName: string | null; currentStage: string | null; signals: unknown[]; actions: unknown[]; createdAt: string;
  ruleId: string; why?: { rule_id: string; signals_seen: Seen[]; rule_version: number | null; facts?: Facts };
  count?: number; routeTarget?: unknown; offer?: { id: string; requestedBy: string | null; draftedByMe: boolean }; dueAt?: string;
};

const NOW = Date.UTC(2026, 10, 19, 8, 0, 0); // the world's page time: Thu 19 Nov 2026 10:00 in Johannesburg
/**
 * A rule tile. Ids are the test's own (`nh346-...`), never the server's `tile-{candidate}-{rule}` shape, so a page that builds a tile id
 * itself instead of taking the tile's own id is caught (as NH-347 D-T-347.6).
 */
export type TileOpts = { facts?: Facts; offer?: Tile['offer']; dueAt?: string; version?: number | null };
export function tile(id: string, cand: string, name: string | null, ruleId: string, title: string, stage: string | null, seen: Seen[], o: TileOpts = {}): Tile {
  return {
    id, mode: 'per-entity', priority: 'HIGH', title, description: title, entityType: 'CANDIDATE', entityId: cand, entityName: name, currentStage: stage,
    signals: [{ label: 'Stage', value: stage ?? '', type: 'info' }, { label: 'SLA', value: 'BREACHED', type: 'danger' }, { label: 'Score', value: 'Score 82%', type: 'info' }],
    actions: [{ id: 'view', label: 'View', icon: 'pi pi-eye', type: 'secondary', route: `/platform/talentflow/candidates/${cand}` }],
    createdAt: iso(NOW - 3_600_000), ruleId,
    why: { rule_id: ruleId, signals_seen: seen, rule_version: o.version === undefined ? 4 : o.version, ...(o.facts ? { facts: o.facts } : {}) },
    ...(o.offer ? { offer: o.offer } : {}), ...(o.dueAt ? { dueAt: o.dueAt } : {}),
  };
}
/** The summary tile the server adds after 3 or more tiles of one rule (never shown). */
export function summary(ruleId: string, n: number): Tile {
  return {
    id: `nh346-aggregate-${ruleId}`, mode: 'aggregate', priority: 'HIGH', title: ruleId, description: `${n} items require attention`, entityType: 'CANDIDATE',
    entityId: null, entityName: null, currentStage: null, signals: [], createdAt: iso(NOW - 600_000), ruleId, count: n,
    actions: [{ id: 'view-all', label: 'View All', icon: 'pi pi-list', type: 'primary', route: '/platform/talentflow/candidates' }],
    routeTarget: { view: 'candidates', filters: { ruleId, role: 'HIRING_MANAGER' } },
  };
}

// ---------------------------------------------------------------- the fake
export type TCall = { method: string; path: string; query: string; email: string | null };
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type, idempotency-key',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
};
const TILES = /\/v1\/intelligence\/tiles(\/[^/]+\/(acknowledge|dismiss|snooze))?$/;
/** Model hosts and Ask Batsi's chat route (AC-9). */
const isModelCall = (url: URL): boolean =>
  /bedrock|anthropic\.com|openai\.com|generativelanguage\.googleapis\.com/.test(url.hostname) || /\/ai-chat(\/|$)|\/v1\/chat(\/|$)|\/agent\/v1\/chat(\/|$)|\/v1\/chats(\/|$)/.test(url.pathname);
const JWT = /^Bearer eyJ[\w-]+\.eyJ[\w-]+\.[\w-]*$/;
function subOfBearer(authorization: string): string | null {
  try {
    const payload = JSON.parse(Buffer.from(authorization.split('.')[1] ?? '', 'base64url').toString('utf8'));
    return typeof payload.sub === 'string' ? payload.sub : null;
  } catch { return null; }
}

export class TilesFake {
  readonly calls: TCall[] = [];
  readonly actions: string[] = [];
  readonly queries: string[] = [];
  readonly modelCalls: string[] = [];
  private readonly lists = new Map<string, Tile[]>();
  private readonly people = new Map<string, Who>();
  private failure: { status: number; body: unknown } | null = null;
  private holding = false;
  private readonly held: Array<() => void> = [];

  constructor(private readonly mgr: ManagerFake, private readonly subOf: (email: string) => string | undefined) {}

  /** What the server sends this person (email) for `GET /v1/intelligence/tiles`. */
  set(who: Who, tiles: Tile[]): void { this.people.set(who.email.toLowerCase(), who); this.lists.set(who.email.toLowerCase(), tiles); }
  assign(who: Who): void { this.people.set(who.email.toLowerCase(), who); }
  /** Every tiles read answers this instead until `lift()` (a status of 0 drops the connection). */
  fail(status: number, body: unknown = { error: 'Failed to fetch intelligence tiles' }): void { this.failure = { status, body }; }
  lift(): void { this.failure = null; }
  /** Tiles reads wait until `release()`. */
  hold(): void { this.holding = true; }
  release(): void { this.holding = false; for (const go of this.held.splice(0)) go(); }
  get heldCount(): number { return this.held.length; }
  reads(email?: string): TCall[] { return this.calls.filter((c) => c.method === 'GET' && /\/v1\/intelligence\/tiles$/.test(c.path) && (!email || c.email === email)); }

  async install(context: BrowserContext): Promise<void> {
    await context.route((url) => TILES.test(url.pathname), (route) => this.handle(route));
    await context.route((url) => isModelCall(url), (route) => { this.modelCalls.push(`${route.request().method()} ${route.request().url()}`); return route.abort('blockedbyclient'); });
  }

  private whoIs(authorization: string | null): Who | null {
    const sub = authorization && JWT.test(authorization) ? subOfBearer(authorization) : null;
    if (!sub) return null;
    for (const [email, w] of this.people) if (this.subOf(email) === sub) return w;
    return null;
  }

  private async handle(route: Route): Promise<void> {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const who = this.whoIs(request.headers()['authorization'] ?? null);
    const call: TCall = { method: request.method(), path: url.pathname, query: url.search, email: who?.email ?? null };
    this.calls.push(call);
    if (url.search) this.queries.push(`${call.method} ${url.pathname}${url.search}`);
    const manager = !!who && who.groups.includes('manager') && !(who.groups.includes('hr_staff') && who.groups.includes('perm-recruitment'));
    if (manager) this.mgr.calls.push({ method: call.method, path: call.path, query: Object.fromEntries(url.searchParams), email: who!.email, status: 0 });
    const send = (status: number, body: unknown) => route.fulfill({ status, headers: { ...CORS, 'cache-control': 'private, no-store', 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!who) return send(401, { message: 'Unauthorized' });
    if (call.method === 'POST') {
      this.actions.push(`${call.method} ${call.path}`);
      return manager ? send(403, { error: 'Forbidden' }) : send(200, { ok: true });
    }
    if (call.method !== 'GET') return send(404, { message: 'Not Found' });
    if (this.holding) await new Promise<void>((go) => this.held.push(go));
    if (this.failure) {
      if (this.failure.status === 0) return route.abort('internetdisconnected');
      return send(this.failure.status, this.failure.body);
    }
    const tiles = this.lists.get(who.email.toLowerCase()) ?? [];
    return send(200, { tiles, total: tiles.length });
  }
}

// ---------------------------------------------------------------- the fixture
type Fx = { tiles: TilesFake | null };
export const test = base.extend<Fx>({
  tiles: [
    async ({ context, cognito, mgr }, use) => {
      if (ON_DEV) return use(null);
      const fake = new TilesFake(mgr!, (email) => cognito!.subOf(email));
      await fake.install(context);
      await use(fake);
      expect(fake.modelCalls, 'nothing called a model host or Ask Batsi\'s chat (AC-9)').toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

// ---------------------------------------------------------------- reading the page
export const main = (page: Page): Locator => page.locator('main');
export const norm = (s: string): string => s.replace(/[\s  ]+/g, ' ').trim();
/** Every row of the My tasks list, feedback and flag rows, in order. */
export const taskRows = (page: Page): Locator => main(page).getByRole('list', { name: 'My tasks' }).getByRole('listitem');
/** The flag rows: the rows that carry Batsi's mark. */
export const flagRows = (page: Page): Locator => taskRows(page).filter({ has: page.locator('.pp-agent-mark') });

export type RowRead = {
  mark: string; title: string; meta: string; lozenge: string;
  links: Array<{ name: string; href: string | null; button: boolean }>;
  buttons: string[];
  /** The row's action area, in order: what each control is (`link:<words>`, `lozenge:<words>`, `button:<words>`). */
  actions: string[];
};
export async function readRows(rows: Locator): Promise<RowRead[]> {
  return rows.evaluateAll((els) => els.map((r) => {
    const n = (s: string | null | undefined) => (s ?? '').replace(/[\s  ]+/g, ' ').trim();
    const t = (sel: string) => n(r.querySelector(sel)?.textContent);
    const acts = r.querySelector('.pp-proposal__row-actions');
    const kinds = acts ? [...acts.querySelectorAll('a, button, .pp-lozenge')].map((e) => {
      if (e.classList.contains('pp-lozenge')) return `lozenge:${n(e.textContent)}`;
      const name = n(e.getAttribute('aria-label') ?? e.textContent);
      return `${e.tagName === 'A' && !e.classList.contains('pp-button') ? 'link' : 'button'}:${name}`;
    }) : [];
    return {
      mark: t('.pp-agent-mark'), title: t('.pp-proposal__title'), meta: t('.pp-proposal__meta'), lozenge: t('.pp-lozenge'),
      links: [...r.querySelectorAll('a')].map((a) => ({ name: n(a.getAttribute('aria-label') ?? a.textContent), href: a.getAttribute('href'), button: a.classList.contains('pp-button') })),
      buttons: [...r.querySelectorAll('button')].map((b) => n(b.getAttribute('aria-label') ?? b.textContent)),
      actions: kinds,
    };
  }));
}

/** The pairs of a Why description list, the lines of one `dd` joined by a new line (as REC-UI-05.2 reads them). */
export async function pairs(dl: Locator): Promise<Array<[string, string]>> {
  return dl.evaluate((el) => {
    const n = (s: string | null) => (s ?? '').replace(/[\s  ]+/g, ' ').trim();
    const out: Array<[string, string]> = [];
    let k: string | null = null;
    for (const c of [...el.children]) {
      if (c.tagName === 'DT') k = n(c.textContent);
      else if (c.tagName === 'DD' && k !== null) {
        const kids = [...c.children].filter((x) => n(x.textContent) !== '');
        const lines = kids.length > 1 && kids.every((x) => x.tagName === 'DIV') ? kids.map((x) => n(x.textContent)) : [n(c.textContent)];
        out.push([k, lines.join('\n')]);
        k = null;
      }
    }
    return out;
  });
}
/** The open Why drawer. */
export const drawer = (page: Page): Locator => page.locator('[role="dialog"]').filter({ visible: true }).filter({ has: page.getByRole('heading', { name: FW.why, exact: true }) }).first();

/**
 * Every request the page sends to an API (not the app, not the fonts), raw: method, address, headers but the token, and body. AC-8 reads it
 * for a company id or a company key.
 */
export function watchRequests(page: Page): string[] {
  const out: string[] = [];
  page.on('request', (r: Request) => {
    const u = new URL(r.url());
    if (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(u.host) || /fonts\.(googleapis|gstatic)\.com/.test(u.host)) return;
    const headers = { ...r.headers() };
    delete headers['authorization'];
    out.push(`${r.method()} ${r.url()}\n${JSON.stringify(headers)}\n${r.postData() ?? ''}`);
  });
  return out;
}
/** The company ids and company keys one raw request carries (path, query, header or body). */
export function companyIn(raw: string): string[] {
  const found: string[] = [];
  for (const id of Object.values(COMPANY_ID)) if (raw.includes(id)) found.push(`the company id ${id}`);
  const [first = '', headers = '', body = ''] = raw.split('\n');
  if (/[?&](company|company_id|companyId|tenant|tenant_id|tenantId)=/i.test(first)) found.push('a company key in the query');
  if (/"x-(company|tenant)[^"]*"\s*:/i.test(headers)) found.push('a company header');
  if (/"(company|company_id|companyId|tenant|tenant_id|tenantId|organisation|organization)"\s*:/i.test(body)) found.push('a company key in the body');
  return found;
}
export const COMPANY: Record<Co, string> = COMPANY_ID;

// ---------------------------------------------------------------- the tiles of these tests (on the NH-301 step B world's candidates)
/** What one shown flag must look like on a manager's page: its tile, the row's meta line and lozenge, and its Why rows. */
export type Shown = { tile: Tile; meta: string; lozenge: string; rows: Array<[string, string]> };
const C = {
  bongani: 'cand-m-bongani', tendai: 'cand-m-tendai', pule: 'cand-m-pule', amahle: 'cand-m-amahle', tariro: 'cand-m-tariro', kagiso: 'cand-m-kagiso',
  lwazi: 'cand-m-lwazi', karabo: 'cand-o-karabo', mandla: 'cand-b-mandla',
} as const;
const OFFER_ID = 'offer-nh346-kagiso-1';
/** Sipho Ndlovu's (MGR.a) flags, one per approved rule, in the server's order (deliberately not grouped by rule). */
export const A: Record<string, Shown> = {
  overTime: {
    tile: tile('nh346-a-overtime', C.bongani, 'Bongani Mthembu', 'RULE-SLA-001', 'Over time in Interview', 'INTERVIEW', [{ signal: 'SLA_STATUS', value: 'BREACHED' }],
      { facts: { stage: 'INTERVIEW', daysInStage: 9, enteredStageOn: '2026-11-10', limitHours: 96, dueAt: '2026-11-14T08:00:00.000Z', limitVersion: 3 } }),
    meta: 'Bongani Mthembu · 9 days in stage', lozenge: 'Overdue by 5 days',
    rows: [['What it saw', 'Bongani Mthembu · Interview · 9 days in stage\nOverdue by 5 days'], ['Rule', 'Interview time limit: 4 days'], ['Time limits', 'Version 3']],
  },
  offer: {
    tile: tile('nh346-a-offer', C.kagiso, 'Kagiso Molefe', 'RULE-OFFER-001', 'Offer expires Friday', 'OFFER', [{ signal: 'CANDIDATE_STAGE', value: 'OFFER' }, { signal: 'OFFER_DAYS_TO_EXPIRY', value: 2 }],
      { offer: { id: OFFER_ID, requestedBy: 'Nomsa Zwane', draftedByMe: false } }),
    meta: 'Kagiso Molefe · Offer', lozenge: '',
    rows: [['Rule', 'Offer expires Friday'], ['What it saw', 'Kagiso Molefe · Offer · Offer ends in 2 days'], ['Settings version', 'Settings version 4']],
  },
  feedback: {
    tile: tile('nh346-a-feedback', C.tendai, 'Tendai Ncube', 'RULE-FEEDBACK-001', 'Feedback overdue from Thabo Khumalo', 'Interview', [{ signal: 'FEEDBACK_HOURS_OVERDUE', value: 30 }],
      { dueAt: '2026-11-17T08:00:00.000Z' }),
    meta: 'Tendai Ncube · Interview', lozenge: 'Overdue by 2 days',
    rows: [['Rule', 'Feedback overdue from Thabo Khumalo'], ['Settings version', 'Settings version 4']],
  },
  quiet: {
    tile: tile('nh346-a-quiet', C.amahle, 'Amahle Dlamini', 'RULE-QUIET-001', 'Amahle Dlamini has gone quiet', 'APPLIED',
      [{ signal: 'CANDIDATE_STAGE', value: 'APPLIED' }, { signal: 'DAYS_SINCE_HEARD_FROM', value: 5 }, { signal: 'LAST_HEARD_FROM_SOURCE', value: 'HR_RECORDED' }], { version: 7 }),
    meta: 'Applied · No contact for 5 days', lozenge: '',
    rows: [['Rule', 'Amahle Dlamini has gone quiet'], ['What it saw', 'Amahle Dlamini · Applied · No contact for 5 days'], ['Settings version', 'Settings version 7']],
  },
  strongNo: {
    tile: tile('nh346-a-strongno', C.bongani, 'Bongani Mthembu', 'RULE-STRONGNO-001', 'Strong no from Lerato Dube: read before deciding', 'INTERVIEW',
      [{ signal: 'STRONG_NO_COUNT', value: 1 }, { signal: 'FINAL_SCORE', value: 2.1 }]),
    meta: 'Bongani Mthembu · Interview', lozenge: '', rows: [],
  },
  missed: {
    tile: tile('nh346-a-missed', C.pule, 'Pule Maseko', 'RULE-MISSED-001', 'Missed interview', 'INTERVIEW', [{ signal: 'INTERVIEW_MISSED', value: true }]),
    meta: 'Pule Maseko · Interview', lozenge: '',
    rows: [['Rule', 'Missed interview'], ['Settings version', 'Settings version 4']],
  },
  waiting: {
    tile: tile('nh346-a-waiting', C.tariro, 'Tariro Moyo', 'RULE-SLA-002', 'Waiting too long in Screening', 'SCREENING', [{ signal: 'SLA_STATUS', value: 'AT_RISK' }],
      { facts: { stage: 'SCREENING', daysInStage: 6, enteredStageOn: '2026-11-13', limitHours: 192, dueAt: '2026-11-21T08:00:00.000Z', limitVersion: 5 }, version: 5 }),
    meta: 'Tariro Moyo · 6 days in stage', lozenge: 'Due in 2 days',
    rows: [['What it saw', 'Tariro Moyo · Screening · 6 days in stage'], ['Rule', 'Flagged at three quarters of the Screening time limit (8 days)'], ['Time limits', 'Version 5']],
  },
  panel: {
    tile: tile('nh346-a-panel', C.pule, 'Pule Maseko', 'RULE-PANEL-001', 'Panel split on Pule Maseko', 'INTERVIEW', [{ signal: 'PANEL_SCORE_SPREAD', value: 2.5 }]),
    meta: 'Pule Maseko · Interview', lozenge: '', rows: [],
  },
  decision: {
    tile: tile('nh346-a-decision', C.tendai, 'Tendai Ncube', 'RULE-DECISION-001', 'Decision needed on Tendai Ncube', 'INTERVIEW', [{ signal: 'ALL_INTERVIEWS_DONE', value: true }]),
    meta: 'Tendai Ncube · Interview', lozenge: '',
    rows: [['Rule', 'Decision needed on Tendai Ncube'], ['Settings version', 'Settings version 4']],
  },
  approval: {
    tile: tile('nh346-a-approval', C.kagiso, 'Kagiso Molefe', 'RULE-APPROVAL-001', 'Offer approval waiting', 'OFFER', [{ signal: 'APPROVAL_STEP_AGE', value: 3 }],
      { offer: { id: OFFER_ID, requestedBy: 'Nomsa Zwane', draftedByMe: false } }),
    meta: 'Kagiso Molefe · Requested by Nomsa Zwane · Waiting 3 days', lozenge: '',
    rows: [['Rule', 'Offer approval waiting'], ['What it saw', 'Kagiso Molefe · Offer · Waiting for approval for 3 days'], ['Settings version', 'Settings version 4']],
  },
  quietStrong: {
    tile: tile('nh346-a-quietstrong', C.lwazi, 'Lwazi Buthelezi', 'RULE-QUIETSTRONG-001', 'Strong candidate going quiet', 'INTERVIEW',
      [{ signal: 'CANDIDATE_STAGE', value: 'INTERVIEW' }, { signal: 'DAYS_SINCE_HEARD_FROM', value: 8 }, { signal: 'FINAL_SCORE', value: 4.5 }], { version: 7 }),
    meta: 'Interview · No contact for 8 days', lozenge: '',
    rows: [['Rule', 'Strong candidate going quiet'], ['What it saw', 'Lwazi Buthelezi · Interview · No contact for 8 days'], ['Settings version', 'Settings version 7']],
  },
};
/** All 11 in the server's order. */
export const ALL11 = ['overTime', 'offer', 'feedback', 'quiet', 'strongNo', 'missed', 'waiting', 'panel', 'decision', 'approval', 'quietStrong'] as const;
/** The two vote flags rule 1a cuts for every manager. */
export const VOTES = ['strongNo', 'panel'] as const;
/** Never shown to anyone: a summary tile and a rule with no approved title. */
export const HIDDEN: Tile[] = [
  summary('RULE-MISSED-001', 3),
  tile('nh346-a-risk', C.tariro, 'Tariro Moyo', 'RULE-RISK-001', 'High risk candidate', 'SCREENING', [{ signal: 'FINAL_SCORE', value: 1.2 }]),
];
/** Another manager of company A (Farai Chikwanha) and company B's manager (Lindiwe Peters): one flag each, on their own candidates. */
export const OTHER = tile('nh346-o-decision', C.karabo, 'Karabo Jacobs', 'RULE-DECISION-001', 'Decision needed on Karabo Jacobs', 'INTERVIEW', [{ signal: 'ALL_INTERVIEWS_DONE', value: true }]);
export const B_TILE = tile('nh346-b-decision', C.mandla, 'Mandla Cele', 'RULE-DECISION-001', 'Decision needed on Mandla Cele', 'INTERVIEW', [{ signal: 'ALL_INTERVIEWS_DONE', value: true }]);
export const OFFER_TILE_ID = OFFER_ID;
