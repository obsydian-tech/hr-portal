import { Injectable, inject } from '@angular/core';
import { environment } from '../../environments/environment';
import { AuthService } from './auth/auth.service';

/** NH-469 (HD-12): the calls of the settings and people pages. */
export type Answerer = { kind: 'person' | 'group'; id: string; since?: string };
export type Kind = 'text' | 'long_text' | 'date' | 'number' | 'choice' | 'yes_no';
export type ExtraQuestion = { id?: string; label: string; kind: Kind; required: boolean; choices?: string[] };
export type Topic = { id?: string; name: string; shown: boolean; reply_days: number | null; answerers: Answerer[]; extra_questions: ExtraQuestion[] };
export type Member = { person_id: string; since?: string };
export type Group = { id?: string; name: string; members: Member[] };
export type Named = { name: string; job_title: string | null; active: boolean };
export type Setting<V> = { version: number; confirmed?: boolean; value: V; saved_at: string | null; saved_by_name: string | null; people?: Record<string, Named>; notices?: Notice[]; confirmed_by_name?: string | null; confirmed_at?: string | null };
export type Version = { version: number; saved_at: string | null; saved_by_name: string | null };
export type Found = { person_id: string; name: string; job_title: string | null; department: string | null; sign_in: boolean };
export type Problem = { path: string; code: string };
export type Times = { reply_days: number; working_days: string[]; remind_day_before: boolean };
export type Emails = { received: boolean; replied: boolean; ask_back: boolean; closed: boolean };
export type PageWords = { welcome: string; after_send: string };
export type Keep = { closed_years: number };
export type StandIn = { away_id: string; person_id: string; from: string; to: string };
export type PrivatePerson = { person_id: string; phone: string; name: string; job_title: string | null; email: string | null; in_hr: boolean };
export type Notice = { code: 'LEAVES' | 'LEFT' | 'JOINED_HR' | 'NO_SIGN_IN'; person_id: string; name: string; on: string | null; place: 'first' | 'second' };
export type Stuck = { limited: { id: string; asked_on: string }[]; only_hr: { asked_on: string }[]; hr_people: { person_id: string; name: string }[] };
export type Private = { people: PrivatePerson[]; outside_route: boolean };
export type Check = { done: boolean; by: string | null; at: string | null; problems?: Problem[] };
export type Ready = { open: boolean; version: number; private_confirmed: boolean; topics: number; checks: Record<'topics' | 'answerers' | 'private' | 'answer' | 'test', Check>; people: { with_email: number; without_email: number; not_signed_in: number }; notices: Notice[]; stuck: Stuck };
export type Saved = { ok: true } | { ok: false; status: number; problems: Problem[] };

@Injectable({ providedIn: 'root' })
export class HelpDeskSettingsService {
  private readonly auth = inject(AuthService);

  private async call(path: string, init: RequestInit = {}): Promise<{ status: number; body: any }> {
    try {
      const token = await this.auth.idToken();
      if (!token) return { status: 0, body: null };
      const res = await fetch(`${environment.employeesApiUrl}/v1/help-desk${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}) } });
      return { status: res.status, body: await res.json().catch(() => null) };
    } catch { return { status: 0, body: null }; }
  }
  async read<V>(word: string): Promise<Setting<V> | null> {
    const r = await this.call(`/settings/${word}`);
    return r.status === 200 && r.body?.value ? (r.body as Setting<V>) : null;
  }
  async save(word: string, expected: number, value: unknown): Promise<Saved> {
    return this.send('PUT', `/settings/${word}`, { expected_version: expected, value });
  }
  reset(word: string, expected: number): Promise<Saved> { return this.send('POST', `/settings/${word}/standard`, { expected_version: expected }); }
  confirm(expected: number): Promise<Saved> { return this.send('POST', '/settings/private/confirm', { expected_version: expected }); }
  open(expected: number, open: boolean): Promise<Saved> { return this.send('POST', '/settings/open', { expected_version: expected, open }); }
  /** NH-472: an Administrator gives a question nobody can open to people in HR. */
  free(id: string, people: string[]): Promise<Saved> { return this.send('POST', `/hr/questions/${encodeURIComponent(id)}/limit`, { people }); }
  async ready(): Promise<Ready | null> { const r = await this.call('/settings/ready'); return r.status === 200 && r.body?.checks ? r.body : null; }
  private async send(method: string, path: string, body: unknown): Promise<Saved> {
    const r = await this.call(path, { method, body: JSON.stringify(body) });
    return r.status === 200 ? { ok: true } : { ok: false, status: r.status, problems: Array.isArray(r.body?.problems) ? r.body.problems : [] };
  }
  async versions(word: string, next?: string): Promise<{ versions: Version[]; next?: string } | null> {
    const r = await this.call(`/settings/${word}/versions${next ? `?next=${encodeURIComponent(next)}` : ''}`);
    return r.status === 200 ? r.body : null;
  }
  async find(q: string): Promise<Found[] | null> {
    const r = await this.call(`/people?q=${encodeURIComponent(q)}`);
    return r.status === 200 ? r.body.people : null;
  }
}
