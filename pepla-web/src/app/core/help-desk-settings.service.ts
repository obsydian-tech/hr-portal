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
export type Setting<V> = { version: number; value: V; saved_at: string | null; saved_by_name: string | null; people?: Record<string, Named> };
export type Version = { version: number; saved_at: string | null; saved_by_name: string | null };
export type Found = { person_id: string; name: string; job_title: string | null; department: string | null; sign_in: boolean };
export type Problem = { path: string; code: string };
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
    const r = await this.call(`/settings/${word}`, { method: 'PUT', body: JSON.stringify({ expected_version: expected, value }) });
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
