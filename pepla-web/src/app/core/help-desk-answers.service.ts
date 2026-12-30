import { HttpClient, HttpErrorResponse, HttpHeaders, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';
import { AuthService } from './auth/auth.service';

export type AnswerKind = 'question' | 'article' | 'link' | 'document';
export type DocFile = { name: string; type: string; size: number; pages: number | null; has_words: boolean };
export type Sent = { upload_id: string; url: string; headers: Record<string, string>; expires_in: number };
export type Checked = { state: 'READY'; file: DocFile } | { state: 'REFUSED'; code: string };
export type Audience = { kind: 'all' } | { kind: 'department'; department: string } | { kind: 'hr' };
export type AnswerContent = { kind: AnswerKind; title: string; words?: string; summary?: string; url?: string; upload_id?: string; topic_id: string; audience: Audience; review_on: string };
export type Answer = AnswerContent & { id: string; state: 'DRAFT' | 'PUBLISHED' | 'OFF'; version: number; published_version: number | null; confirmed_at: string | null; confirmed_by_name: string | null; searchable: boolean; file?: DocFile };
export type ListedAnswer = Omit<Answer, 'words'> & { due: boolean };
export type AnswerList = { items: ListedAnswer[]; total: number; page: number; page_size: number; counts: Record<string, number>; published: number; drafts: number };
export type HelpTopic = { id: string; name: string; shown: boolean };

/** NH-461 (HD-04), HR's company answers. */
@Injectable({ providedIn: 'root' })
export class HelpDeskAnswersService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly base = `${environment.employeesApiUrl}/v1/help-desk`;

  private async options(params?: HttpParams) {
    const token = await this.auth.idToken();
    if (!token) throw new Error('not signed in');
    return { headers: new HttpHeaders({ Authorization: `Bearer ${token}` }), ...(params ? { params } : {}) };
  }
  async list(filters: Record<string, string>): Promise<AnswerList> {
    let p = new HttpParams();
    for (const [k, v] of Object.entries(filters)) if (v) p = p.set(k, v);
    return firstValueFrom(this.http.get<AnswerList>(`${this.base}/hr/items`, await this.options(p)));
  }
  async get(id: string) { return firstValueFrom(this.http.get<Answer>(`${this.base}/hr/items/${encodeURIComponent(id)}`, await this.options())); }
  async create(body: AnswerContent, request_id: string) { return firstValueFrom(this.http.post<Answer>(`${this.base}/hr/items`, { ...body, request_id }, { ...(await this.options()), observe: 'response' })); }
  async save(id: string, version: number, body: AnswerContent) { return firstValueFrom(this.http.put<Answer>(`${this.base}/hr/items/${encodeURIComponent(id)}`, { ...body, version }, await this.options())); }
  async act(id: string, what: 'publish' | 'unpublish', version: number) { return firstValueFrom(this.http.post<Answer>(`${this.base}/hr/items/${encodeURIComponent(id)}/${what}`, { version, request_id: crypto.randomUUID() }, await this.options())); }
  async upload(name: string, type: string, size: number, request_id: string) { return firstValueFrom(this.http.post<Sent>(`${this.base}/hr/uploads`, { for: 'document', name, type, size, request_id }, await this.options())); }
  async check(uploadId: string) { return firstValueFrom(this.http.post<Checked>(`${this.base}/uploads/${encodeURIComponent(uploadId)}/check`, {}, await this.options())); }
  async fileLink(id: string) { return (await firstValueFrom(this.http.get<{ url: string }>(`${this.base}/hr/items/${encodeURIComponent(id)}/file`, await this.options()))).url; }
  /** Every document of the company, 100 at a time, for "Replaces". */
  async documents(): Promise<ListedAnswer[]> {
    const all: ListedAnswer[] = [];
    for (let page = 1; ; page++) {
      const a = await this.list({ kind: 'document', page_size: '100', page: String(page) });
      all.push(...a.items);
      if (!a.items.length || all.length >= a.total) return all;
    }
  }
  async topics(): Promise<HelpTopic[]> { return (await firstValueFrom(this.http.get<{ value: { topics: HelpTopic[] } }>(`${this.base}/settings/topics`, await this.options()))).value.topics; }
  async departments(): Promise<string[]> { return (await firstValueFrom(this.http.get<{ departments: string[] }>(`${environment.employeesApiUrl}/v1/people`, await this.options()))).departments; }
}
export const conflict = (e: unknown): { error?: string; id?: string } | null => (e instanceof HttpErrorResponse && e.status === 409 ? (e.error as { error?: string; id?: string }) ?? {} : null);
