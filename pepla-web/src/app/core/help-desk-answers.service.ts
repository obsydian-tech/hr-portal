import { HttpClient, HttpErrorResponse, HttpEventType, HttpHeaders, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom, tap, type Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import { AuthService } from './auth/auth.service';

export type AnswerKind = 'question' | 'article' | 'link' | 'document';
export type DocFile = { name: string; type: string; size: number; pages: number | null; has_words: boolean };
export type Sent = { upload_id: string; url: string; headers: Record<string, string>; expires_in: number };
export type Checked = { state: 'READY'; file: DocFile } | { state: 'REFUSED'; code: string };
export type Audience = { kind: 'all' } | { kind: 'department'; department: string } | { kind: 'hr' };
export type AnswerContent = { kind: AnswerKind; title: string; words?: string; summary?: string; url?: string; upload_id?: string; topic_id: string; audience: Audience; review_on: string; from_question?: string };
export type Answer = AnswerContent & { id: string; state: 'DRAFT' | 'PUBLISHED' | 'OFF'; version: number; published_version: number | null; confirmed_at: string | null; confirmed_by_name: string | null; searchable: boolean; file?: DocFile };
export type ListedAnswer = Omit<Answer, 'words'> & { due: boolean };
export type AnswerList = { items: ListedAnswer[]; total: number; page: number; page_size: number; counts: Record<string, number>; published: number; drafts: number };
export type HelpTopic = { id: string; name: string; shown: boolean };

export type SheetRow = { row: number; question: string; answer: string; topic: string };
export type SheetField = 'question' | 'answer' | 'topic';
export type SheetVerdict = { row: number; exists: boolean; problems: { field: SheetField; code: string }[] };
export type SheetVerdicts = { rows: SheetVerdict[]; room: number };
export type SheetRead = { state: 'READY'; rows: SheetRow[]; unread: string[] } | { state: 'REFUSED'; code: string; columns?: string[] };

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
  /** NH-464: sends one sheet and has it read. `stop` ends whatever step it is on. */
  async readSheet(file: File, type: string, progress: (percent: number) => void, stop: AbortSignal): Promise<SheetRead> {
    const go = <T>(o: Observable<T>) => new Promise<T>((ok, no) => {
      let last: T;
      const s = o.subscribe({ next: (v) => { last = v; }, error: no, complete: () => ok(last) });
      stop.addEventListener('abort', () => { s.unsubscribe(); no(new Error('stopped')); });
    });
    const link = await go(this.http.post<{ upload_id: string; url: string; headers: Record<string, string> }>(`${this.base}/hr/uploads`, { for: 'sheet', name: file.name, type, size: file.size, request_id: crypto.randomUUID() }, await this.options()));
    await go(this.http.put(link.url, new Blob([file], { type }), { headers: new HttpHeaders(link.headers), observe: 'events', reportProgress: true, responseType: 'text' }).pipe(tap((e) => { if (e.type === HttpEventType.UploadProgress && e.total) progress(Math.round((e.loaded / e.total) * 100)); })));
    return go(this.http.post<SheetRead>(`${this.base}/uploads/${encodeURIComponent(link.upload_id)}/check`, {}, await this.options()));
  }
  async checkRows(rows: SheetRow[]) { return firstValueFrom(this.http.post<SheetVerdicts>(`${this.base}/hr/sheets/check`, { rows }, await this.options())); }
  async saveRows(rows: SheetRow[]) { return firstValueFrom(this.http.post<{ added: number; already: number }>(`${this.base}/hr/sheets/save`, { rows }, await this.options())); }
  async topics(): Promise<HelpTopic[]> { return (await firstValueFrom(this.http.get<{ value: { topics: HelpTopic[] } }>(`${this.base}/settings/topics`, await this.options()))).value.topics; }
  async departments(): Promise<string[]> { return (await firstValueFrom(this.http.get<{ departments: string[] }>(`${environment.employeesApiUrl}/v1/people`, await this.options()))).departments; }
}
export const conflict = (e: unknown): { error?: string; id?: string; rows?: SheetVerdict[]; room?: number } | null => (e instanceof HttpErrorResponse && e.status === 409 ? (e.error as { error?: string; id?: string; rows?: SheetVerdict[]; room?: number }) ?? {} : null);
