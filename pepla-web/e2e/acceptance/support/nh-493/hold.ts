import type { BrowserContext, Route } from '@playwright/test';
import { isPersonApi } from '../documents-fake';

/**
 * NH-493 (lock nh-493): holds back the next record read or documents read of ONE person, so that a test can make one person's answer land
 * after another person's. The older stand-ins (support/nh-370/record-fake.ts, support/documents-fake.ts) hold every answer at once and let
 * them go in order; this file does not change them. It sits in front of them: install it after them (Playwright asks the newest route
 * first). A held request waits until release(), then goes on to the older stand-in as if nothing had happened (`fallback`), or, with
 * release(..., 'fail'), answers 500 itself. Every other request goes straight on. It never calls AWS.
 *
 *   read  GET  https://employees-api.invalid/v1/people/{person id}     (the record, NH-370)
 *   docs  GET  <document upload API>/v1/employees/{employee id}/...    (the documents, documents-fake.ts)
 */
export type HoldKind = 'read' | 'docs';
type Held = { kind: HoldKind; id: string; go: (how: 'answer' | 'fail') => void };

const READ = /^https:\/\/employees-api\.invalid\/v1\/people\/([^/?]+)(\?.*)?$/;
const DOCS_ID = /\/v1\/employees\/([^/]+)\//;
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, OPTIONS' };

export class PersonHold {
  /** How many of the next reads of a kind and id to hold back. */
  private wanted = new Map<string, number>();
  private held: Held[] = [];

  constructor(private readonly appOrigin: string) {}

  /** Hold back the next `n` reads of this kind for this id. */
  hold(kind: HoldKind, id: string, n = 1): void { this.wanted.set(`${kind}:${id}`, (this.wanted.get(`${kind}:${id}`) ?? 0) + n); }
  /** How many reads of this kind for this id are waiting now. */
  waiting(kind: HoldKind, id: string): number { return this.held.filter((h) => h.kind === kind && h.id === id).length; }
  /** Let every waiting read of this kind for this id go on ('answer') or answer 500 ('fail'). */
  release(kind: HoldKind, id: string, how: 'answer' | 'fail' = 'answer'): void {
    const go = this.held.filter((h) => h.kind === kind && h.id === id);
    this.held = this.held.filter((h) => !go.includes(h));
    this.wanted.delete(`${kind}:${id}`);
    go.forEach((h) => h.go(how));
  }

  async install(context: BrowserContext): Promise<void> {
    await context.route(READ, (route) => this.maybe(route, 'read', decodeURIComponent(READ.exec(route.request().url())![1]!)));
    await context.route((url) => isPersonApi(url, this.appOrigin), (route) => this.maybe(route, 'docs', decodeURIComponent(DOCS_ID.exec(new URL(route.request().url()).pathname)?.[1] ?? '')));
  }

  private async maybe(route: Route, kind: HoldKind, id: string): Promise<void> {
    if (route.request().method() !== 'GET') return route.fallback();
    const key = `${kind}:${id}`;
    const n = this.wanted.get(key) ?? 0;
    if (n <= 0) return route.fallback();
    this.wanted.set(key, n - 1);
    const how = await new Promise<'answer' | 'fail'>((go) => this.held.push({ kind, id, go }));
    if (how === 'fail') return route.fulfill({ status: 500, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ error: 'Internal server error' }) }).catch(() => undefined);
    return route.fallback().catch(() => undefined);
  }
}
