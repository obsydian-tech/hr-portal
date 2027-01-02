import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';
import type { components } from './api/openapi';
import { AuthService } from './auth/auth.service';

type S = components['schemas'];
export type HrLine = S['HelpDeskHrLine'];
export type HrList = S['HelpDeskHrQuestions'];
export type HrOne = S['HelpDeskHrQuestion'];
export type HrAnsweredBy = S['HelpDeskHrAnsweredBy'];

/** NH-466 (HD-09): HR's calls (NH-467 adds one). Nothing is kept. */
/** The three tabs of the list, by the names the server knows them by. */
export const TAB = { hr: 'hr', employee: 'employee', closed: 'closed' } as const;
export type Tab = keyof typeof TAB;

@Injectable({ providedIn: 'root' })
export class HrQuestionsService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly base = `${environment.employeesApiUrl}/v1/help-desk/hr/questions`;
  private async options(query: Record<string, string> = {}) {
    const token = await this.auth.idToken();
    if (!token) throw new Error('not signed in');
    let params = new HttpParams();
    for (const [k, v] of Object.entries(query)) if (v) params = params.set(k, v);
    return { headers: new HttpHeaders({ Authorization: `Bearer ${token}` }), params };
  }
  async list(query: Record<string, string>) { return firstValueFrom(this.http.get<HrList>(this.base, await this.options(query))); }
  async add(body: { request_id: string; person_id: string; words: string; topic_id: string | null; answered_by: string | null }) { return firstValueFrom(this.http.post<{ id: string; has_list?: boolean }>(this.base, body, await this.options())); }
  async one(id: string, readers = false) { return firstValueFrom(this.http.get<HrOne>(`${this.base}/${encodeURIComponent(id)}`, await this.options(readers ? { with: 'readers' } : {}))); }
  async act(id: string, what: 'reply' | 'ask-back' | 'notes' | 'assign' | 'limit' | 'close', body: object) { return firstValueFrom(this.http.post<HrOne | Record<string, never>>(`${this.base}/${encodeURIComponent(id)}/${what}`, body, await this.options())); }
}
