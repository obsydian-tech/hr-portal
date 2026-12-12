import type { BrowserContext, Route } from '@playwright/test';

/**
 * NH-369 (D-369.20): a stand-in for GET <employeesApiUrl>/v1/people and GET <employeesApiUrl>/v1/people/export in the browser, answering
 * to the contract of D-369.5 from the people a test gives it (filter, order, 50 a page, counts and departments worked out here the way the
 * spec says). Every call needs `Authorization: Bearer <JWT>` or gets 401, as the API's authorizer does. Every call is recorded with its
 * query. A test can make the next answers fail (500), wait, or answer a given body. Nothing here calls AWS or any AI service.
 */
export type FakePerson = {
  person_id: string; first_name: string; last_name: string; preferred_name?: string | null; job_title?: string | null; department?: string | null;
  manager_name?: string | null; status: 'NEW' | 'ACTIVE' | 'ON_NOTICE' | 'LEFT' | 'WITHDRAWN'; start_date?: string | null;
};
export type PeopleCall = { route: 'list' | 'export'; query: Record<string, string>; auth: string; at: number };

const API = /^https:\/\/employees-api\.invalid\/v1\/people(\/export)?(\?.*)?$/;
const low = (s: unknown) => String(s ?? '').toLocaleLowerCase('en');

export class PeopleFake {
  people: FakePerson[] = [];
  calls: PeopleCall[] = [];
  /** Answer the list with these counts instead of working them out. */
  counts: { people: number; starting_soon: number } | null = null;
  /** The next n list calls answer 500. */
  failList = 0;
  /** The next n export calls answer 500. */
  failExport = 0;
  /** Hold each answer this many ms. */
  delayMs = 0;
  /** Hold the answers until release() is called. */
  private held: (() => void)[] = [];
  hold = false;
  exportName = 'people-2026-12-12.csv';
  exportBody = '﻿First name,Last name\r\nThandi,Mokoena\r\n';

  release(): void { const h = this.held; this.held = []; h.forEach((f) => f()); }
  listCalls(): PeopleCall[] { return this.calls.filter((c) => c.route === 'list'); }
  exportCalls(): PeopleCall[] { return this.calls.filter((c) => c.route === 'export'); }

  async install(context: BrowserContext): Promise<void> {
    await context.route(API, (route) => this.answer(route));
  }

  private async answer(route: Route): Promise<void> {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors() });
    const url = new URL(req.url());
    const isExport = url.pathname.endsWith('/export');
    const auth = (await req.allHeaders())['authorization'] ?? '';
    this.calls.push({ route: isExport ? 'export' : 'list', query: Object.fromEntries(url.searchParams), auth, at: Date.now() });
    if (!/^Bearer eyJ[\w-]+\.eyJ[\w-]+\.[\w-]*$/.test(auth)) return route.fulfill({ status: 401, headers: cors(), contentType: 'application/json', body: JSON.stringify({ message: 'Unauthorized' }) });
    if (this.hold) await new Promise<void>((r) => this.held.push(r));
    if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
    if (isExport) {
      if (this.failExport > 0) { this.failExport--; return route.fulfill({ status: 500, headers: cors(), contentType: 'application/json', body: JSON.stringify({ error: 'Something went wrong' }) }); }
      return route.fulfill({ status: 200, headers: { ...cors(), 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${this.exportName}"`, 'cache-control': 'no-store', 'access-control-expose-headers': 'Content-Disposition' }, body: this.exportBody });
    }
    if (this.failList > 0) { this.failList--; return route.fulfill({ status: 500, headers: cors(), contentType: 'application/json', body: JSON.stringify({ error: 'Something went wrong' }) }); }
    return route.fulfill({ status: 200, headers: cors(), contentType: 'application/json', body: JSON.stringify(this.list(url.searchParams)) });
  }

  /** The list answer for a query, worked out from `people` as D-369.4 to D-369.8 say (today is 12 Dec 2026). */
  list(q: URLSearchParams): Record<string, unknown> {
    const status = q.get('status') ?? 'not_left';
    const dept = q.get('department')?.trim().toLocaleLowerCase('en') ?? '';
    const text = (q.get('q') ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en');
    const page = Math.max(1, Number(q.get('page') ?? '1') || 1);
    const hits = this.people.filter((p) => {
      if (status === 'not_left' && p.status === 'LEFT') return false;
      if (status !== 'not_left' && status !== 'all' && p.status !== status) return false;
      if (dept && low(p.department).trim() !== dept) return false;
      if (text) {
        const f = low(p.first_name), l = low(p.last_name), pr = low(p.preferred_name);
        if (![f, l, pr, `${f} ${l}`, pr ? `${pr} ${l}` : ''].some((h) => h && h.includes(text))) return false;
      }
      return true;
    }).sort((a, b) => low(a.last_name).localeCompare(low(b.last_name), 'en') || low(a.first_name).localeCompare(low(b.first_name), 'en') || a.person_id.localeCompare(b.person_id));
    const departments = [...new Set(this.people.map((p) => String(p.department ?? '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'en'));
    const counts = this.counts ?? {
      people: this.people.filter((p) => ['NEW', 'ACTIVE', 'ON_NOTICE'].includes(p.status)).length,
      starting_soon: this.people.filter((p) => p.status === 'NEW' && !!p.start_date && p.start_date >= '2026-12-12' && p.start_date <= '2027-01-11').length,
    };
    const full = (p: FakePerson) => ({
      person_id: p.person_id, first_name: p.first_name, last_name: p.last_name, preferred_name: p.preferred_name ?? null, job_title: p.job_title ?? null,
      department: p.department ?? null, manager_name: p.manager_name ?? null, status: p.status, start_date: p.start_date ?? null,
    });
    return { people: hits.slice((page - 1) * 50, page * 50).map(full), total: hits.length, page, page_size: 50, departments, counts, capped: false };
  }
}

function cors(): Record<string, string> {
  return {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'authorization,content-type',
    'access-control-allow-methods': 'GET,OPTIONS',
    'access-control-expose-headers': 'Content-Disposition',
  };
}

const FIRST = ['Thandi', 'Sipho', 'Lerato', 'Pieter', 'Ayesha', 'Johan', 'Nomsa', 'Kagiso', 'Fatima', 'Bongani', 'Zanele', 'Willem'];
const LAST = ['Abrahams', 'Botha', 'Cele', 'Dube', 'Essop', 'Fourie', 'Govender', 'Hlongwane', 'Isaacs', 'Jacobs', 'Khumalo', 'Lekota'];
/** n people with distinct names, in name order by index (Abrahams Thandi 1 first). */
export function many(n: number): FakePerson[] {
  return Array.from({ length: n }, (_x, i) => ({
    person_id: `p-${String(i + 1).padStart(4, '0')}`, first_name: FIRST[i % FIRST.length]!, last_name: `${LAST[Math.floor(i / FIRST.length) % LAST.length]}${String.fromCharCode(97 + Math.floor(i / 144))}`,
    job_title: 'Baker', department: ['Production', 'Sales', 'Transport'][i % 3]!, manager_name: 'Pieter van Wyk', status: 'ACTIVE', start_date: '2025-03-01',
  }));
}
