import type { BrowserContext, Route } from '@playwright/test';
import type { RecordAnswer, RecordFake } from '../nh-370/record-fake';

/**
 * NH-371 step C (D-371.9 to D-371.12): a stand-in in the browser for PATCH <employeesApiUrl>/v1/people/{id} and
 * POST <employeesApiUrl>/v1/people/{id}/job-changes, answering to step A's contract. It works on the answers the NH-370 record
 * stand-in holds, as the server works on the record: a PATCH that is allowed sets the fields on `person` (the list
 * `emergency_contact` becomes the answer's `emergency_contacts`), moves `version` on by one and puts one line per field at the top
 * of `recent_changes`; a Change job that is allowed moves `version` on and, when the test gave one, puts the answer the
 * person's record has after it (`after`). It checks `expected_version` against the record (409 CHANGED when it moved).
 * A test can make the next answer of a route a given status and body (`next`), or hold answers until release().
 * Every call needs `Authorization: Bearer <JWT>` or gets 401. Every call is recorded with its body. It never calls AWS.
 * Install it after the record stand-in: Playwright asks the newest route first, and this one hands GET and /reveal back.
 */
export type EditCall = { kind: 'patch' | 'job'; id: string; body: any; auth: string; at: number };
type Forced = { status: number; body: unknown };

const API = /^https:\/\/employees-api\.invalid\/v1\/people\/([^/?]+)(\/job-changes)?(\?.*)?$/;
const JWT = /^Bearer eyJ[\w-]+\.eyJ[\w-]+\.[\w-]*$/;
const cors = () => ({ 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type', 'access-control-allow-methods': 'GET,POST,PATCH,OPTIONS' });
const safe = (s: string | null) => { try { return s ? JSON.parse(s) : null; } catch { return null; } };

export class EditFake {
  calls: EditCall[] = [];
  /** The next answer of a route, once each, in order. */
  next: { patch: Forced[]; job: Forced[] } = { patch: [], job: [] };
  /** The record a person has after a Change job is allowed (by person id). */
  after = new Map<string, RecordAnswer>();
  /** Who the server writes on recent_changes. */
  by = 'Jane Smith';
  hold = false;
  private held: (() => void)[] = [];

  constructor(private readonly rec: RecordFake) {}
  release(): void { const h = this.held; this.held = []; h.forEach((f) => f()); }
  patches(id?: string): EditCall[] { return this.calls.filter((c) => c.kind === 'patch' && (!id || c.id === id)); }
  jobs(id?: string): EditCall[] { return this.calls.filter((c) => c.kind === 'job' && (!id || c.id === id)); }
  async install(context: BrowserContext): Promise<void> { await context.route(API, (route) => this.answer(route)); }

  private async answer(route: Route): Promise<void> {
    const req = route.request();
    const m = API.exec(req.url())!;
    const isJob = !!m[2];
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors() });
    if (!isJob && req.method() !== 'PATCH') return route.fallback();
    if (isJob && req.method() !== 'POST') return route.fulfill({ status: 404, headers: cors(), contentType: 'application/json', body: JSON.stringify({ message: 'Not Found' }) });
    const id = decodeURIComponent(m[1]!);
    const auth = (await req.allHeaders())['authorization'] ?? '';
    const body = safe(req.postData());
    const kind = isJob ? 'job' : 'patch';
    this.calls.push({ kind, id, body, auth, at: Date.now() });
    const send = (status: number, b: unknown) => route.fulfill({ status, headers: { ...cors(), 'cache-control': 'no-store' }, contentType: 'application/json', body: JSON.stringify(b) });
    if (!JWT.test(auth)) return send(401, { message: 'Unauthorized' });
    if (this.hold) await new Promise<void>((r) => this.held.push(r));
    const forced = this.next[kind].shift();
    if (forced) return send(forced.status, forced.body);
    const rec = this.rec.records.get(id);
    if (!rec) return send(404, { error: 'Not found' });
    const p = rec['person'];
    if (p.status === 'LEFT' || p.status === 'WITHDRAWN') return send(409, { error: 'RECORD_CLOSED' });
    if (!body || typeof body.expected_version !== 'number') return send(400, { error: 'BAD_VALUE', field: 'expected_version' });
    if (body.expected_version !== p.version) return send(409, { error: 'CHANGED' });
    const at = new Date().toISOString();
    if (!isJob) {
      const set = body.set ?? {};
      const fields = Object.keys(set);
      if (!fields.length) return send(400, { error: 'Unknown field' });
      for (const f of fields) {
        if (f === 'emergency_contact') rec['emergency_contacts'] = (set[f] ?? []).map((c: any) => ({ name: c.name ?? null, relationship: c.relationship ?? null, phone: c.phone ?? null }));
        else p[f] = set[f];
      }
      p.version += 1;
      rec['recent_changes'] = [...fields.map((field) => ({ field, at, by: this.by })), ...(rec['recent_changes'] ?? [])];
      return send(200, { version: p.version, changed: fields });
    }
    const next = this.after.get(id);
    const version = p.version + 1;
    if (next) { next['person'].version = version; this.rec.records.set(id, next); } else p.version = version;
    return send(200, { version, effective_from: body.effective_from, current: true });
  }
}
