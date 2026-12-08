import type { BrowserContext, Route } from '@playwright/test';
import type { Co, Who } from '../rec-ui/harness';
import { waitingAnswer, type WaitingItem } from '../onb-13/waiting-fake';

/**
 * NH-260: a stand-in for GET <documentUploadApiUrl>/v1/verifications (the exact path; ONB-15's document fake keeps
 * /v1/verifications/<id> and below). It answers `?waiting=true` as the locked ONB-13 fake does (`waitingAnswer`), but
 * per company: the company is the one of the person whose token comes with the call (as `requireTenant` does), never
 * anything in the query, a header or a body. Someone without hr_staff gets 403, as the real route gives.
 *
 * A test can line up answers for the next calls, in the order they arrive (`next`): another number, a status, a
 * dropped call, or a call held until `release(seq)`. Every call is recorded with its query, headers and the company
 * of its token. Nothing here calls AWS or any AI.
 */

export type Planned = { count?: number; status?: number; offline?: boolean; hold?: boolean };
export type CountCall = {
  seq: number;
  method: string;
  url: URL;
  query: Record<string, string>;
  headers: Record<string, string>;
  body: string | null;
  company: Co | null;
  email: string | null;
  status: number;
};

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type',
  'access-control-allow-methods': 'GET, OPTIONS',
};
const JWT = /^Bearer eyJ[\w-]+\.(eyJ[\w-]+)\.[\w-]*$/;
export const SERVER_TEXT = 'Internal server error: ProvisionedThroughputExceededException at getDocumentVerifications (index.mjs:118)';

const NAMES: Record<Co, string[]> = {
  A: ['Kagiso Molefe', 'Thandeka Nkosi', 'Sipho Ndlovu', 'Naledi Dlamini', 'Ayesha Patel', 'Lerato Mokoena'],
  B: ['Bongani Zulu', 'Chipo Banda', 'Zanele Khumalo', 'Tendai Moyo'],
  C: ['Pieter van Wyk'],
};
const TYPES: WaitingItem['document_type'][] = ['NATIONAL_ID', 'BANK_CONFIRMATION', 'MATRIC_CERTIFICATE', 'TERTIARY_QUALIFICATION'];
const CHECKS: WaitingItem['check'][] = ['MATCHES', 'NEEDS_A_LOOK', 'DOESNT_MATCH', 'READING'];

/** n waiting documents of a company, oldest first. */
export function itemsOf(co: Co, n: number): WaitingItem[] {
  return Array.from({ length: n }, (_x, i) => {
    const name = NAMES[co][i % NAMES[co].length]!;
    return {
      document_id: `doc_2600${co}${String(i).padStart(6, '0')}`,
      employee_id: `EMP-260${co}${String(i % NAMES[co].length).padStart(2, '0')}`,
      employee_name: name,
      document_type: TYPES[i % TYPES.length]!,
      check: CHECKS[i % CHECKS.length]!,
      arrived_at: `2026-11-${String(1 + (i % 28)).padStart(2, '0')}T08:00:00Z`,
    };
  });
}

function emailOfToken(authorization: string): string | null {
  const m = JWT.exec(authorization);
  if (!m) return null;
  try {
    const payload = JSON.parse(Buffer.from(m[1]!, 'base64url').toString('utf8'));
    return typeof payload.email === 'string' ? payload.email.toLowerCase() : null;
  } catch {
    return null;
  }
}

export class CountFake {
  readonly calls: CountCall[] = [];
  /** How many documents wait in each company. */
  readonly waiting: Record<Co, number> = { A: 7, B: 3, C: 0 };
  /** Answers for the next calls, in the order they arrive; when empty, the caller's company number. */
  readonly next: Planned[] = [];
  private readonly people = new Map<string, Who>();
  private readonly gates = new Map<number, () => void>();
  private seq = 0;

  constructor(private readonly appOrigin: string) {}

  /** This person may call (their company and groups come from here, found by the token's email). */
  add(who: Who): void {
    this.people.set(who.email.toLowerCase(), who);
  }

  /** The count reads: GET /v1/verifications whose query is exactly waiting=true. */
  reads(): CountCall[] {
    return this.calls.filter((c) => c.method === 'GET' && Object.keys(c.query).length === 1 && c.query['waiting'] === 'true');
  }

  /** Any call that asks for waiting documents, whatever else it carries. */
  waitingCalls(): CountCall[] {
    return this.calls.filter((c) => c.query['waiting'] !== undefined);
  }

  /** Let a held call answer. */
  release(seq: number): void {
    const go = this.gates.get(seq);
    this.gates.delete(seq);
    go?.();
  }

  held(): number[] {
    return [...this.gates.keys()];
  }

  async install(context: BrowserContext): Promise<void> {
    await context.route((url) => url.origin !== this.appOrigin && url.pathname === '/v1/verifications', (route) => this.handle(route));
  }

  private async handle(route: Route): Promise<void> {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const url = new URL(request.url());
    const headers = request.headers();
    const authorization = headers['authorization'] ?? '';
    const email = emailOfToken(authorization);
    const who = email ? this.people.get(email) ?? null : null;
    const call: CountCall = {
      seq: ++this.seq, method: request.method(), url, query: Object.fromEntries(url.searchParams), headers, body: request.postData(),
      company: who?.company ?? null, email, status: 0,
    };
    this.calls.push(call);
    const plan = this.next.shift() ?? {};
    if (plan.hold) await new Promise<void>((go) => this.gates.set(call.seq, go));
    if (plan.offline) {
      call.status = -1;
      return route.abort('internetdisconnected').catch(() => undefined);
    }
    if (plan.status) return this.send(route, call, plan.status, { error: SERVER_TEXT });
    if (request.method() !== 'GET') return this.send(route, call, 404, { message: 'Not Found' });
    if (!email) return this.send(route, call, 401, { message: 'Unauthorized' });
    if (!who || !who.groups.includes('hr_staff')) return this.send(route, call, 403, { error: 'Forbidden' });
    if (call.query['waiting'] !== 'true') return this.send(route, call, 404, { message: 'Not Found' });
    return this.send(route, call, 200, waitingAnswer(itemsOf(who.company, plan.count ?? this.waiting[who.company])));
  }

  private send(route: Route, call: CountCall, status: number, body: unknown): Promise<void> {
    call.status = status;
    return route.fulfill({ status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => undefined);
  }
}
