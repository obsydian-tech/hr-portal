import type { BrowserContext, Route } from '@playwright/test';

/**
 * NH-467: a stand-in in the browser for the two answers Today needs: GET /hr/today and GET /today?with=replied (nh-467.spec.ts proves the real server
 * gives these). A plain GET /today goes on to nh-459's stand-in. Every call is written down with who made it. A call can fail, or wait until the test
 * lets it go; its answer is settled before it waits. No AWS, no AI. Every person and word is invented.
 */
export type Name = 'hr' | 'replied';
export type WaitingRow = { id: string; title: string; from: string | null; topic: string | null; reply_by: string | null; late_days: number };
export type HrToday = { waiting: number; late: number; capped: boolean; questions: WaitingRow[] };
export type Replied = { id: string; title: string; kind: 'reply' | 'ask'; words: string; at: string };
export type Trouble = 'error' | 'offline' | 'refused';
export type Seen = { name: Name; email: string | null; url: string };

export const waitingRow = (id: string, more: Partial<WaitingRow> = {}): WaitingRow => ({ id, title: `Question ${id}`, from: 'Zodwa Ngcobo', topic: 'Pay and payslips', reply_by: '2027-01-14', late_days: 0, ...more });
export const NOTHING: HrToday = { waiting: 0, late: 0, capped: false, questions: [] };
export const some = (waiting: number, more: Partial<HrToday> = {}): HrToday =>
  ({ waiting, late: 0, capped: false, questions: Array.from({ length: Math.min(waiting, 3) }, (_, i) => waitingRow(`w${i + 1}`)), ...more });
export const replied = (id: string, more: Partial<Replied> = {}): Replied => ({ id, title: `Title of ${id}`, kind: 'reply', words: `Reply in ${id}`, at: '2027-01-12T08:30:00.000Z', ...more });

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, OPTIONS' };
function emailOf(authorization: string | undefined): string | null {
  const m = /^Bearer eyJ[\w-]+\.(eyJ[\w-]+)\.[\w-]*$/.exec(authorization ?? '');
  try { return m ? String(JSON.parse(Buffer.from(m[1]!, 'base64url').toString('utf8')).email) : null; } catch { return null; }
}

export class HelpTodayFake {
  hr: HrToday = NOTHING;
  /** What one person gets instead, by email. */
  readonly hrPer = new Map<string, HrToday>();
  replied: Replied[] = [];
  readonly repliedPer = new Map<string, Replied[]>();
  readonly calls: Seen[] = [];
  /** Until it is set to null again, every call of this kind goes wrong. */
  readonly trouble: Record<Name, Trouble | null> = { hr: null, replied: null };
  private waits: Name[] = [];
  private held: (() => void)[] = [];

  of(name: Name, email?: string): Seen[] { return this.calls.filter((c) => c.name === name && (email === undefined || c.email === email)); }
  hold(name: Name): void { this.waits.push(name); }
  /** Nothing new waits; what waits already goes on with letGo(). */
  stopHolding(): void { this.waits = []; }
  letGo(): void { this.waits = []; for (const go of this.held.splice(0)) go(); }
  /** Only the one that came last goes on. */
  letLastGo(): void { this.held.pop()?.(); }
  waiting(): number { return this.held.length; }

  async install(context: BrowserContext): Promise<void> {
    await context.route((u) => /\/v1\/help-desk\/(hr\/)?today\/?$/.test(u.pathname), (r) => this.take(r));
  }
  private async take(route: Route): Promise<void> {
    const req = route.request();
    const url = new URL(req.url());
    const hr = /\/hr\/today\/?$/.test(url.pathname);
    if (!hr && !url.search) return route.fallback();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const send = (status: number, body: unknown) => route.fulfill({ status, headers: { ...CORS, 'cache-control': 'no-store', 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => undefined);
    const name: Name = hr ? 'hr' : 'replied';
    const email = emailOf(req.headers()['authorization']);
    this.calls.push({ name, email, url: req.url() });
    const t = this.trouble[name];
    const good = hr ? this.hrPer.get(email!) ?? this.hr : url.search === '?with=replied' ? { answers: false, replied: this.repliedPer.get(email!) ?? this.replied } : null;
    const [status, body]: [number, unknown] = !email ? [401, { message: 'Unauthorized' }] : t === 'error' ? [500, { message: 'Internal Server Error' }] : t === 'refused' ? [403, { error: 'Forbidden' }]
      : good ? [200, structuredClone(good)] : [400, { error: 'INVALID_FIELD', field: 'with' }];
    if (this.waits.includes(name)) await new Promise<void>((go) => { this.held.push(go); });
    if (t === 'offline') return void (await route.abort('internetdisconnected').catch(() => undefined));
    await send(status, body);
  }
}
