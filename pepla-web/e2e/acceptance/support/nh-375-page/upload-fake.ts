import type { BrowserContext, Route } from '@playwright/test';

/**
 * NH-375 step B (lock nh-375-page): a stand-in for step A's three routes, in the browser, to the contract of spec section 4 step A
 * (onboarding-cards/specs/NH-375.md) as built in lambda/peopleUpload/index.mjs:
 *
 *  - POST <employees API>/v1/people/uploads/check  -> 200 { total, ready, problems, problems_total, file_problems, people }
 *  - POST <employees API>/v1/people/uploads        -> 202 { upload_id, total, queued_rows } | 422 | 409 { code: 'UPLOAD_RUNNING' }
 *  - GET  <employees API>/v1/people/uploads/current -> 200 { upload: null } | { upload: { upload_id, status, total, saved, ... } }
 *
 * Each company (A or B, told apart by the sub in the token, as support/nh-395-page/world.ts does) has its own current upload. A test
 * moves an upload along with progress(). Every call is recorded (route, body as sent, company, token). Every call needs
 * `Authorization: Bearer <JWT>` or gets 401, as the API's authorizer does. A call to GET /v1/people/upload (the page route read as a
 * person id) is recorded as 'misread' and answered 404. A test can make the next answers fail, wait, or answer a given status and body.
 * Unless told otherwise, the check answers "ready" for whatever rows it gets, working out the preview as step A does (display name,
 * dates as YYYY-MM-DD, a manager given as another row's email shown by that row's name). Nothing here calls AWS or any AI service.
 */
export type Company = 'A' | 'B';
export type UploadStatus = 'SAVING' | 'SAVED' | 'SAVED_WITH_PROBLEMS' | 'STOPPED';
export type Upload = {
  upload_id: string; status: UploadStatus; stuck?: boolean; total: number; saved: number; failed: number; failed_rows: number[];
  created_at: string; created_by_name: string | null; finished_at: string | null;
};
export type Problem = { row: number; column: string; code: string };
export type CheckAnswer = {
  total: number; ready: boolean; problems: Problem[]; problems_total: number; file_problems: string[];
  people: Array<{ row: number; name: string; email: string; job_title: string | null; department: string | null; manager: string | null; start_date: string }>;
};
export type UploadCall = { route: 'check' | 'add' | 'current' | 'misread'; method: string; body: unknown; raw: string; company: Company; auth: string; at: number };
type Canned = { status: number; body: unknown };

/** The template keys, in the order of D-375.4 (step A's COLUMNS). */
export const KEYS = [
  'first_name', 'last_name', 'preferred_name', 'email', 'job_title', 'department', 'manager_email', 'location', 'work_type', 'start_date', 'phone',
  'personal_email', 'address', 'emergency_name', 'emergency_relationship', 'emergency_phone', 'staff_number',
] as const;

const API = /^https:\/\/employees-api\.invalid\/v1\/people\/(upload|uploads|uploads\/check|uploads\/current)\/?(\?.*)?$/;

function claimsOf(auth: string): Record<string, unknown> | null {
  try { return JSON.parse(Buffer.from(auth.replace(/^Bearer\s+/, '').split('.')[1] ?? '', 'base64url').toString('utf8')); } catch { return null; }
}
/** Step A's readDate: the four forms, a real date, as YYYY-MM-DD (or the text as given when it does not read). */
export function readDate(v: string): string {
  const s = v.trim();
  let m = /^(\d{4})[-/](\d{2})[-/](\d{2})$/.exec(s);
  if (m && !(m[0].includes('-') && m[0].includes('/'))) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (m) return `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
  return s;
}
const nameOf = (r: Record<string, unknown>) => {
  const s = (k: string) => (typeof r[k] === 'string' ? (r[k] as string).trim() : '');
  return s('preferred_name') || [s('first_name'), s('last_name')].filter(Boolean).join(' ');
};

export class UploadFake {
  readonly calls: UploadCall[] = [];
  /** Each company's current upload (what GET current answers). */
  readonly current: Record<Company, Upload | null> = { A: null, B: null };
  /** The next check answers, in order (status and body), before the worked-out "ready" answer. */
  readonly nextCheck: Canned[] = [];
  /** The next add answers, in order, before the default 202. */
  readonly nextAdd: Canned[] = [];
  /** The next n current calls answer 500. */
  failCurrent = 0;
  /** Hold check and add answers until release(). */
  hold = false;
  private held: (() => void)[] = [];
  private readonly companies = new Map<string, Company>();
  private n = 0;

  constructor(private readonly subOf: (email: string) => string | undefined) {}

  assign(email: string, company: Company): void { this.companies.set(email.toLowerCase(), company); }
  release(): void { const h = this.held; this.held = []; h.forEach((f) => f()); }
  callsTo(route: UploadCall['route']): UploadCall[] { return this.calls.filter((c) => c.route === route); }
  /** Rows of a check or add call, as sent. */
  rowsOf(c: UploadCall): Array<Record<string, unknown>> { return ((c.body as { rows?: unknown[] } | null)?.rows ?? []) as Array<Record<string, unknown>>; }

  /** An upload that is running (or finished) for a company, as GET current answers it. */
  start(company: Company, total: number, over: Partial<Upload> = {}): Upload {
    const u: Upload = {
      upload_id: `0194${String(++this.n).padStart(4, '0')}-0375-7000-8000-000000000375`, status: 'SAVING', total, saved: 0, failed: 0, failed_rows: [],
      created_at: '2026-12-10T08:00:00.000Z', created_by_name: 'Jane Smith', finished_at: null, ...over,
    };
    this.current[company] = u;
    return u;
  }
  /** Moves company A's (or B's) current upload along. */
  progress(patch: Partial<Upload>, company: Company = 'A'): void {
    const u = this.current[company];
    if (!u) throw new Error(`no current upload for ${company}`);
    Object.assign(u, patch);
    if (patch.status && patch.status !== 'SAVING' && !u.finished_at) u.finished_at = '2026-12-10T08:05:00.000Z';
  }

  /** The "ready" answer step A gives for these rows. */
  ready(rows: Array<Record<string, unknown>>): CheckAnswer {
    const byEmail = new Map(rows.map((r) => [String(r['email'] ?? '').trim().toLowerCase(), nameOf(r)]));
    const str = (r: Record<string, unknown>, k: string) => (typeof r[k] === 'string' && (r[k] as string).trim() !== '' ? (r[k] as string).trim() : null);
    return {
      total: rows.length, ready: true, problems: [], problems_total: 0, file_problems: [],
      people: rows.slice(0, 50).map((r) => ({
        row: Number(r['row']), name: nameOf(r), email: String(r['email'] ?? '').trim().toLowerCase(), job_title: str(r, 'job_title'), department: str(r, 'department'),
        manager: str(r, 'manager_email') ? byEmail.get(String(r['manager_email']).trim().toLowerCase()) ?? null : null, start_date: readDate(String(r['start_date'] ?? '')),
      })),
    };
  }

  async install(context: BrowserContext): Promise<void> {
    await context.route(API, (route) => this.answer(route));
  }

  private companyOfSub(sub: string | null): Company {
    if (sub) for (const [email, c] of this.companies) if (this.subOf(email) === sub) return c;
    return 'A';
  }

  private async answer(route: Route): Promise<void> {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors() });
    const url = new URL(req.url());
    const path = url.pathname.replace(/\/$/, '');
    const routeName: UploadCall['route'] = path.endsWith('/uploads/check') ? 'check' : path.endsWith('/uploads/current') ? 'current' : path.endsWith('/uploads') ? 'add' : 'misread';
    const auth = (await req.allHeaders())['authorization'] ?? '';
    const claims = claimsOf(auth);
    const company = this.companyOfSub(typeof claims?.['sub'] === 'string' ? (claims['sub'] as string) : null);
    const raw = req.postData() ?? '';
    let body: unknown = null;
    try { body = raw ? JSON.parse(raw) : null; } catch { body = raw; }
    this.calls.push({ route: routeName, method: req.method(), body, raw, company, auth, at: Date.now() });
    if (!/^Bearer eyJ[\w-]+\.eyJ[\w-]+\.[\w-]*$/.test(auth)) return reply(route, 401, { message: 'Unauthorized' });
    if (routeName === 'misread') return reply(route, 404, { error: 'Not found' });
    const want = routeName === 'current' ? 'GET' : 'POST';
    if (req.method() !== want) return reply(route, 404, { message: 'Not Found' });
    if (routeName === 'current') {
      if (this.failCurrent > 0) { this.failCurrent--; return reply(route, 500, { error: 'Something went wrong' }); }
      const u = this.current[company];
      return reply(route, 200, { upload: u ? { ...u, failed_rows: [...u.failed_rows] } : null });
    }
    if (this.hold) await new Promise<void>((r) => this.held.push(r));
    const rows = ((body as { rows?: unknown[] } | null)?.rows ?? []) as Array<Record<string, unknown>>;
    if (routeName === 'check') {
      const canned = this.nextCheck.shift();
      if (canned) return reply(route, canned.status, canned.body);
      return reply(route, 200, this.ready(rows));
    }
    const canned = this.nextAdd.shift();
    if (canned) return reply(route, canned.status, canned.body);
    if (this.current[company]?.status === 'SAVING') return reply(route, 409, { code: 'UPLOAD_RUNNING' });
    const u = this.start(company, rows.length);
    return reply(route, 202, { upload_id: u.upload_id, total: rows.length, queued_rows: rows.length });
  }
}

function cors(): Record<string, string> {
  return { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type', 'access-control-allow-methods': 'GET,POST,OPTIONS' };
}
function reply(route: Route, status: number, body: unknown): Promise<void> {
  return route.fulfill({ status, headers: { ...cors(), 'cache-control': 'no-store' }, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
}
