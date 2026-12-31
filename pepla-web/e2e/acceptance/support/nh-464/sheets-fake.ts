import type { BrowserContext, Request, Route } from '@playwright/test';
import type { AnswersFake } from '../nh-461/desk-fake';
import type { Line } from './world';

/**
 * NH-464: a stand-in in the browser for the four calls of a spreadsheet and for the store the file goes to. What the reader "reads" is set by the test; rows are judged as spec section 3
 * says (nh-464.spec.ts proves the real server does the same), against the library and the topics of NH-461's stand-in, which the drafts are added to. Every call is written down. A test
 * can make calls of one kind fail, wait, or answer something set beforehand. No AWS, no AI.
 */
export type Name = 'upload' | 'store' | 'read' | 'check' | 'save';
export type Seen = { name: Name; body: any; bytes?: Buffer; headers: Record<string, string>; path: string; status: number | 'offline' | 'dropped' };
export type Read = { rows: Line[]; unread?: string[] } | { code: string; columns?: string[] } | { status: number; error: string };
type Verdict = { row: number; exists: boolean; problems: { field: string; code: string }[] };

const STORE = 'https://store.nh464.test';
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, PUT, OPTIONS' };
const same = (s: string): string => s.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();

export class SheetsFake {
  readonly calls: Seen[] = [];
  /** What the reader says of a file, by the file's name. */
  readonly files = new Map<string, Read>();
  /** Items the library holds besides the ones in NH-461's stand-in. */
  others = 0;
  private troubles: { name: Name; what: 'error' | 'offline' | { status: number; body: unknown }; times: number }[] = [];
  private holding = new Set<Name>();
  private held: { name: Name; go: () => void }[] = [];
  private uploads = new Map<string, string>();
  constructor(private readonly desk: AnswersFake) {}

  trouble(name: Name, what: 'error' | 'offline' | { status: number; body: unknown }, times = 1): void { this.troubles.push({ name, what, times }); }
  /** Calls of this kind wait from now on, each settled as things stood when it came. */
  hold(name: Name): void { this.holding.add(name); }
  /** New calls no longer wait; the waiting ones stay where they are. */
  stopHolding(name: Name): void { this.holding.delete(name); }
  /** Lets the oldest waiting call of this kind go, or all of them. */
  release(name?: Name, all = true): void {
    if (!name) { this.holding.clear(); for (const h of this.held.splice(0)) h.go(); return; }
    if (all) this.holding.delete(name);
    for (let i = this.held.findIndex((h) => h.name === name); i >= 0; i = all ? this.held.findIndex((h) => h.name === name) : -1) this.held.splice(i, 1)[0]!.go();
  }
  waiting(name: Name): number { return this.held.filter((h) => h.name === name).length; }
  of(...names: Name[]): Seen[] { return this.calls.filter((c) => names.includes(c.name)); }

  private judge(rows: Line[]): { rows: Verdict[]; room: number } {
    const there = new Set(this.desk.items.filter((i) => this.desk.latest(i).kind === 'question').map((i) => same(this.desk.latest(i).title)));
    const topics = new Set(this.desk.topics.filter((t) => t.shown).map((t) => same(t.name)));
    const good = new Set<string>();
    return {
      room: Math.max(0, 1000 - this.others - this.desk.items.length),
      rows: rows.map((r) => {
        const q = same(r.question);
        if (q && there.has(q)) return { row: r.row, exists: true, problems: [] };
        const problems: Verdict['problems'] = [];
        const bad = (field: string, code: string) => problems.push({ field, code });
        if (!q) bad('question', 'REQUIRED'); else if (r.question.trim().length > 200) bad('question', 'TOO_LONG');
        if (!r.answer.trim()) bad('answer', 'REQUIRED'); else if (r.answer.trim().length > 20_000) bad('answer', 'TOO_LONG');
        if (!topics.has(same(r.topic))) bad('topic', 'NOT_FOUND');
        if (good.has(q)) bad('question', 'TWICE');
        if (!problems.length) good.add(q);
        return { row: r.row, exists: false, problems };
      }),
    };
  }
  private work(name: Name, seen: Seen): [number, unknown] {
    const b = seen.body;
    if (name === 'upload') {
      const id = `upl_${String(this.uploads.size + 1).padStart(26, '0')}`;
      this.uploads.set(id, b.name);
      return [201, { upload_id: id, url: `${STORE}/in/${id}?signed=1`, headers: { 'Content-Type': b.type }, expires_in: 900 }];
    }
    if (name === 'store') return [200, ''];
    if (name === 'read') {
      const f = this.files.get(this.uploads.get(seen.path.split('/').at(-2)!) ?? '');
      if (!f) return [409, { error: 'NO_FILE' }];
      if ('status' in f) return [f.status, { error: f.error }];
      return [200, 'code' in f ? { state: 'REFUSED', ...f } : { state: 'READY', rows: f.rows, unread: f.unread ?? [] }];
    }
    if (!Array.isArray(b?.rows) || !b.rows.length || b.rows.length > 500 || b.rows.some((r: any) => !Number.isInteger(r?.row) || ['question', 'answer', 'topic'].some((k) => typeof r[k] !== 'string'))) return [400, { error: 'INVALID_FIELD', field: 'rows' }];
    const j = this.judge(b.rows);
    if (name === 'check') return [200, j];
    if (j.rows.some((r) => r.problems.length)) return [409, { error: 'ROWS_CHANGED', ...j }];
    const todo = (b.rows as Line[]).filter((_r, i) => !j.rows[i]!.exists);
    if (todo.length > j.room) return [409, { error: 'LIBRARY_FULL', room: j.room }];
    for (const r of [...todo].reverse()) { const it = this.desk.add({ kind: 'question', state: 'DRAFT', title: r.question, words: r.answer, topic_id: this.desk.topics.find((t) => same(t.name) === same(r.topic))!.id }); this.desk.items.unshift(this.desk.items.splice(this.desk.items.indexOf(it), 1)[0]!); }
    return [200, { added: todo.length, already: b.rows.length - todo.length }];
  }

  async install(context: BrowserContext): Promise<void> {
    await context.route((u) => u.origin === STORE || /\/v1\/help-desk\/(hr\/uploads|hr\/sheets\/(check|save)|uploads\/[^/]+\/check)$/.test(u.pathname), (r) => this.take(r));
  }
  private nameOf(req: Request): Name { const u = new URL(req.url()); return u.origin === STORE ? 'store' : u.pathname.endsWith('/hr/uploads') ? 'upload' : u.pathname.endsWith('/sheets/save') ? 'save' : u.pathname.endsWith('/sheets/check') ? 'check' : 'read'; }
  private async take(route: Route): Promise<void> {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const name = this.nameOf(req);
    let body: any = null; const bytes = req.postDataBuffer() ?? undefined;
    if (name !== 'store') try { body = JSON.parse(req.postData() ?? 'null'); } catch { body = req.postData(); }
    const seen: Seen = { name, body, headers: req.headers(), path: new URL(req.url()).pathname, status: 0, ...(name === 'store' && bytes ? { bytes } : {}) };
    this.calls.push(seen);
    const t = this.troubles.find((x) => x.name === name && x.times > 0);
    if (t) t.times -= 1;
    const [status, answer] = req.method() !== (name === 'store' ? 'PUT' : 'POST') ? [404, { message: 'Not Found' }]
      : name !== 'store' && !/^Bearer eyJ/.test(seen.headers['authorization'] ?? '') ? [401, { message: 'Unauthorized' }]
        : t?.what === 'error' ? [name === 'store' ? 403 : 500, { message: 'Internal Server Error' }] : typeof t?.what === 'object' ? [t.what.status, t.what.body] : t ? [0, null] : this.work(name, seen);
    if (this.holding.has(name)) await new Promise<void>((go) => { this.held.push({ name, go }); });
    if (t?.what === 'offline') { seen.status = 'offline'; return void (await route.abort('internetdisconnected').catch(() => undefined)); }
    seen.status = status;
    await route.fulfill({ status, headers: { ...CORS, 'cache-control': 'no-store', 'content-type': 'application/json' }, body: typeof answer === 'string' ? answer : JSON.stringify(answer) }).catch(() => { seen.status = 'dropped'; });
  }
}
