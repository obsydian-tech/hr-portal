import type { BrowserContext, Route } from '@playwright/test';
import type { RecordAnswer, RecordFake } from '../nh-370/record-fake';

/**
 * NH-376 step B (lock nh-376-page): a stand-in in the browser for the three step A routes, answering to step A's contract
 * (spec onboarding-cards/specs/NH-376.md, D-376.6 to D-376.15; the server is locked by nh-376.spec.ts):
 *   POST <employeesApiUrl>/v1/people/{id}/notice            record notice (ACTIVE) or change it (ON_NOTICE)
 *   POST <employeesApiUrl>/v1/people/{id}/notice/withdraw   ON_NOTICE back to ACTIVE
 *   POST <employeesApiUrl>/v1/people/{id}/rehire            LEFT to NEW, a new employment
 * It works on the answers the NH-370 record stand-in holds, the way the server changes the record, so the page's re-read shows
 * the new state: status, version + 1, the employment (end_date, leave_reason, a new one on rehire, `employments` counted), the
 * job copy on rehire, and one recent_changes line per history field the server writes (status, last_day, leave_reason, start_date).
 * It checks `expected_version` (409 CHANGED) and the from-status (409 WRONG_STATUS). A test can force the next answer of a route
 * (`next`), hold answers until release(), and say a rehire answers `waiting_for_documents: true` (`waiting`).
 * Every call needs `Authorization: Bearer <JWT>` or gets 401. Every call is recorded with its body. It never calls AWS.
 * Install it after the record stand-in (Playwright asks the newest route first; this one only takes the three routes).
 */
export type LeaveRoute = 'notice' | 'withdraw' | 'rehire';
export type LeaveCall = { route: LeaveRoute; id: string; body: any; auth: string; method: string; at: number };
type Forced = { status: number; body: unknown };

const API = /^https:\/\/employees-api\.invalid\/v1\/people\/([^/?]+)\/(notice\/withdraw|notice|rehire)(\?.*)?$/;
const JWT = /^Bearer eyJ[\w-]+\.eyJ[\w-]+\.[\w-]*$/;
const cors = () => ({ 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type', 'access-control-allow-methods': 'POST,OPTIONS' });
const safe = (s: string | null) => { try { return s ? JSON.parse(s) : null; } catch { return null; } };
const dayAfter = (iso: string) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };

export class LeavingFake {
  calls: LeaveCall[] = [];
  next: Record<LeaveRoute, Forced[]> = { notice: [], withdraw: [], rehire: [] };
  /** A rehire answers waiting_for_documents: true (D-376.15, an old onboarding case not checked). */
  waiting = false;
  /** Who the server writes on recent_changes. */
  by = 'Jane Smith';
  /** Manager names by person id, for the job copy a rehire writes (the server takes them from the manager check). */
  names = new Map<string, string>();
  hold = false;
  private held: (() => void)[] = [];

  constructor(private readonly rec: RecordFake) {}
  release(): void { const h = this.held; this.held = []; h.forEach((f) => f()); }
  of(route?: LeaveRoute, id?: string): LeaveCall[] { return this.calls.filter((c) => (!route || c.route === route) && (!id || c.id === id)); }
  async install(context: BrowserContext): Promise<void> { await context.route(API, (route) => this.answer(route)); }

  private async answer(route: Route): Promise<void> {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors() });
    const m = API.exec(req.url())!;
    const id = decodeURIComponent(m[1]!);
    const kind: LeaveRoute = m[2] === 'notice/withdraw' ? 'withdraw' : (m[2] as LeaveRoute);
    const auth = (await req.allHeaders())['authorization'] ?? '';
    const body = safe(req.postData());
    this.calls.push({ route: kind, id, body, auth, method: req.method(), at: Date.now() });
    const send = (status: number, b: unknown) => route.fulfill({ status, headers: { ...cors(), 'cache-control': 'no-store' }, contentType: 'application/json', body: JSON.stringify(b) });
    if (req.method() !== 'POST') return send(404, { message: 'Not Found' });
    if (!JWT.test(auth)) return send(401, { message: 'Unauthorized' });
    if (this.hold) await new Promise<void>((r) => this.held.push(r));
    const forced = this.next[kind].shift();
    if (forced) return send(forced.status, forced.body);
    const rec: RecordAnswer | undefined = this.rec.records.get(id);
    if (!rec) return send(404, { error: 'Not found' });
    const p = rec['person'];
    if (!body || typeof body.expected_version !== 'number') return send(400, { error: 'BAD_VALUE', field: 'expected_version' });
    const emp = (rec['employment'] ??= { start_date: p.start_date ?? null, end_date: null, source: 'hr', leave_reason: null });
    const at = new Date().toISOString();
    const lines = (fields: string[]) => { rec['recent_changes'] = [...fields.map((field) => ({ field, at, by: this.by })), ...(rec['recent_changes'] ?? [])]; };
    if (kind === 'notice') {
      if (p.status !== 'ACTIVE' && p.status !== 'ON_NOTICE') return send(409, { error: 'WRONG_STATUS', status: p.status });
      if (body.expected_version !== p.version) return send(409, { error: 'CHANGED' });
      const changed: string[] = [];
      if (p.status === 'ACTIVE') changed.push('status');
      if (emp.end_date !== body.last_day) changed.push('last_day');
      if ((emp.leave_reason ?? null) !== body.reason) changed.push('leave_reason');
      if (!changed.length) return send(400, { error: 'NOTHING_CHANGED' });
      p.status = 'ON_NOTICE'; p.version += 1; emp.end_date = body.last_day; emp.leave_reason = body.reason;
      lines(changed);
      return send(200, { version: p.version, status: 'ON_NOTICE', last_day: body.last_day, leaves_on: dayAfter(String(body.last_day)) });
    }
    if (kind === 'withdraw') {
      if (p.status !== 'ON_NOTICE') return send(409, { error: 'WRONG_STATUS', status: p.status });
      if (body.expected_version !== p.version) return send(409, { error: 'CHANGED' });
      p.status = 'ACTIVE'; p.version += 1; emp.end_date = null; emp.leave_reason = null;
      lines(['status', 'last_day']);
      return send(200, { version: p.version, status: 'ACTIVE' });
    }
    if (p.status !== 'LEFT') return send(409, { error: 'WRONG_STATUS', status: p.status });
    if (body.expected_version !== p.version) return send(409, { error: 'CHANGED' });
    const job = body.job ?? {};
    p.status = 'NEW'; p.version += 1; p.start_date = body.start_date;
    for (const k of ['job_title', 'department', 'location', 'work_type'] as const) p[k] = job[k] ?? null;
    p.manager_name = job.manager_id ? this.names.get(job.manager_id) ?? null : null;
    rec['employment'] = { start_date: body.start_date, end_date: null, source: 'hr', leave_reason: null };
    rec['employments'] = (rec['employments'] ?? 1) + 1;
    lines(['status', 'start_date', ...Object.keys(job).filter((k) => k !== 'manager_id'), ...(job.manager_id ? ['manager_name'] : [])]);
    return send(200, { version: p.version, status: 'NEW', start_date: body.start_date, ...(this.waiting ? { waiting_for_documents: true } : {}) });
  }
}
