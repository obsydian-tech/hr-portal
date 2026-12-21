import { pausedRefusal } from '../paused';
import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import { environment } from '../../../environments/environment';
import { AuthService } from '../auth/auth.service';
import { CompanyName } from '../company-name';

export type DetailsField = 'name' | 'country' | 'registration_number' | 'address' | 'size';
export type CompanyDetails = Record<DetailsField, string | null>;
export type DetailsChange = { field: DetailsField; from: string | null; to: string | null };
export type DetailsHistory =
  | { kind: 'DETAILS'; at: string; who: string | null; changes: DetailsChange[] }
  | { kind: 'CREATED'; at: string; how: string | null };
/** GET and PATCH /v1/admin/company/details answer the same shape. */
export type DetailsAnswer = { details: CompanyDetails; version: number; history: DetailsHistory[] };
/** What a save sends: the version read and the five fields as typed. */
export type DetailsChanges = { version: number } & CompanyDetails;

export type SaveResult = { kind: 'saved' } | { kind: 'problems'; problems: Partial<Record<DetailsField, string>> } | { kind: 'changed' } | { kind: 'failed' } | { kind: 'dropped' } | { kind: 'paused' };

const FIELDS: DetailsField[] = ['name', 'country', 'registration_number', 'address', 'size'];

function isAnswer(x: unknown): x is DetailsAnswer {
  const a = x as DetailsAnswer | null;
  return !!a && typeof a === 'object' && typeof a.version === 'number' && !!a.details && typeof a.details === 'object' && Array.isArray(a.history);
}

/**
 * NH-391 step B (MT-05): the company's own details and their history, for the Administrator's Company page.
 * One GET when the page opens, one PATCH per save. The company is never named: the server finds it from the sign-in.
 * An answer (read or save) is used only if the same sign-in is still current; otherwise it is dropped, so one person's
 * company never reaches the next person signed in on the same page (AC-B7, AC-B11).
 */
@Injectable({ providedIn: 'root' })
export class CompanyDetailsService {
  private readonly auth = inject(AuthService);
  private readonly held = inject(CompanyName);
  readonly state = signal<'idle' | 'loading' | 'ready' | 'failed'>('idle');
  readonly answer = signal<DetailsAnswer | null>(null);
  private reads = 0;
  private forSub: string | null = null;

  constructor() {
    effect(() => {
      const sub = this.auth.user()?.sub ?? null;
      untracked(() => { if (sub !== this.forSub) this.clear(); });
    });
  }

  private clear(): void {
    this.reads++;
    this.forSub = null;
    this.answer.set(null);
    this.state.set('idle');
  }

  private url = () => `${environment.employeesApiUrl}/v1/admin/company/details`;

  async load(): Promise<void> {
    const sub = this.auth.user()?.sub ?? null;
    const mine = ++this.reads;
    this.forSub = sub;
    this.answer.set(null);
    this.state.set('loading');
    let next: DetailsAnswer | null = null;
    try {
      const token = await this.auth.idToken();
      if (token) {
        const res = await fetch(this.url(), { headers: { Authorization: `Bearer ${token}` } });
        if (res.ok) { const body: unknown = await res.json(); if (isAnswer(body)) next = body; }
      }
    } catch { /* the page says it could not be loaded */ }
    if (mine !== this.reads || !sub || this.auth.user()?.sub !== sub) return;
    this.answer.set(next);
    this.state.set(next ? 'ready' : 'failed');
  }

  async save(changes: DetailsChanges): Promise<SaveResult> {
    const sub = this.auth.user()?.sub ?? null;
    const mine = this.reads;
    let result: SaveResult = { kind: 'failed' };
    let next: DetailsAnswer | null = null;
    try {
      const token = await this.auth.idToken();
      if (token) {
        const body = Object.fromEntries([['version', changes.version], ...FIELDS.map((f) => [f, changes[f]])]);
        const res = await fetch(this.url(), { method: 'PATCH', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        const answer: unknown = await res.json().catch(() => null);
        if (res.ok && isAnswer(answer)) { next = answer; result = { kind: 'saved' }; }
        else if (res.status === 400 && (answer as { problems?: unknown } | null)?.problems && typeof (answer as { problems: unknown }).problems === 'object') {
          result = { kind: 'problems', problems: (answer as { problems: Partial<Record<DetailsField, string>> }).problems };
        } else if (pausedRefusal(res.status, answer)) { result = { kind: 'paused' };
        } else if (res.status === 409 && (answer as { error?: unknown } | null)?.error === 'CHANGED' && isAnswer((answer as { latest?: unknown }).latest)) {
          next = (answer as { latest: DetailsAnswer }).latest; result = { kind: 'changed' };
        }
      }
    } catch { result = { kind: 'failed' }; }
    // A late answer for a person who has signed out (or another person) is dropped: nothing drawn, no held name changed.
    if (!sub || this.auth.user()?.sub !== sub || mine !== this.reads) return { kind: 'dropped' };
    if (next) {
      this.answer.set(next);
      if (result.kind === 'saved') { const n = next.details.name?.trim(); if (n && n !== this.held.name()) this.held.name.set(n); }
    }
    return result;
  }
}
