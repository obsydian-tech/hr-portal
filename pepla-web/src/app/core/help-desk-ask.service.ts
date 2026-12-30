import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { Injectable, effect, inject, untracked } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';
import type { components } from './api/openapi';
import { AuthService } from './auth/auth.service';

export type AskRow = { id: string; kind: string; title: string; text: string; url?: string; page?: number | null; confirmed_at: string | null; confirmed_by_name: string | null };
export type AskHome = { welcome: string; topics: { id: string; name: string }[]; often: { id: string; title: string }[] };
export type AskFound = { total: number; items: AskRow[]; topic?: { id: string; name: string } | null };
export type AskOne = Omit<AskRow, 'text'> & { words?: string; summary?: string; topic: { id: string; name: string } | null; file?: { name: string; type: string; size: number; pages: number | null; has_words: boolean } };
/** NH-462: what goes with a person to the next page, in the browser's history entry only. HD-08 reads it and checks `sub`. */
export type Handed = { sub: string; words: string; topic_id: string | null; after_item: string | null };

export type Readers = { hr: boolean; names: string[] };
export type AskForm = components['schemas']['HelpDeskAskForm'];
export type ExtraQuestion = AskForm['topics'][number]['extra_questions'][number];
export type MyLine = components['schemas']['HelpDeskQuestionLine'];
export type MyList = components['schemas']['HelpDeskQuestions'];
export type MyOne = components['schemas']['HelpDeskQuestion'];
export type PrivatePeople = components['schemas']['HelpDeskPrivateContacts'];

/**
 * Words that were sent as a question, or that turned out to be private (NH-465). A history entry that still holds them counts as empty.
 * In memory only, so a reload brings the browser's old entry back (accepted, spec 12.5); never stored, never in an address.
 */
const done = new Set<string>();
const doneKey = (sub: string | null, words: string) => `${sub ?? ''} ${words.trim()}`;

/** How long the home page and the last answers are kept for Back. */
const KEPT_FOR = 5 * 60_000;

/**
 * NH-462 (HD-05): an employee looks for an answer. The home page and search answers are kept in memory for up to five
 * minutes, for the signed-in person only, and dropped at sign-out. An opened answer is never kept.
 */
@Injectable({ providedIn: 'root' })
export class HelpDeskAskService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly base = `${environment.employeesApiUrl}/v1/help-desk`;
  private readonly kept = new Map<string, { at: number; value: unknown }>();
  private owner: string | null = null;
  private turn = 0;

  constructor() {
    effect(() => { this.auth.user(); untracked(() => this.sub()); });
  }

  /** The signed-in person; what was kept for someone else is dropped first. */
  sub(): string | null {
    const sub = this.auth.user()?.sub ?? null;
    if (sub !== this.owner) { this.owner = sub; this.turn++; this.kept.clear(); done.clear(); }
    return sub;
  }

  private async headers() {
    const token = await this.auth.idToken();
    if (!token) throw new Error('not signed in');
    return { headers: new HttpHeaders({ Authorization: `Bearer ${token}` }) };
  }
  private async get<T>(path: string): Promise<T> { return firstValueFrom(this.http.get<T>(`${this.base}${path}`, await this.headers())); }

  /** What is still kept under this key, without a call. */
  peek<T>(key: string): T | null {
    this.sub();
    const hit = this.kept.get(key);
    return hit && Date.now() - hit.at < KEPT_FOR ? (hit.value as T) : null;
  }
  private async keeping<T>(key: string, path: string): Promise<T> {
    this.sub();
    const mine = this.turn;
    const value = await this.get<T>(path);
    // An answer that comes in after the next person signed in is not kept for them.
    this.sub();
    if (mine === this.turn) this.kept.set(key, { at: Date.now(), value });
    return value;
  }

  home() { return this.keeping<AskHome>('home', '/home'); }
  search(q: string) { return this.keeping<AskFound>(`q:${q}`, `/search?q=${encodeURIComponent(q)}`); }
  topic(id: string) { return this.keeping<AskFound>(`t:${id}`, `/search?topic=${encodeURIComponent(id)}`); }
  open(id: string) { return this.get<AskOne>(`/items/${encodeURIComponent(id)}`); }
  /** What the history entry holds for this person; nothing for anyone else, and nothing that was sent or turned out to be private. */
  carried(): Partial<Handed> { return handedTo(history.state, this.sub()) ?? {}; }
  /** The person typed these words again: they are theirs to use. */
  typedAgain(words: string): void { done.delete(doneKey(this.sub(), words)); }
  /** Words that are done with: forgotten by every old history entry, and the five-minute memory of this page is cleared. */
  forget(...words: string[]): void { for (const w of words) if (w.trim()) done.add(doneKey(this.sub(), w)); this.kept.clear(); this.turn++; }

  private async post<T>(path: string, body: unknown): Promise<T> { return firstValueFrom(this.http.post<T>(`${this.base}${path}`, body, await this.headers())); }
  form() { return this.get<AskForm>('/ask-form'); }
  send(body: components['schemas']['HelpDeskAsk']) { return this.post<MyOne>('/questions', body); }
  questions() { return this.get<MyList>('/questions'); }
  question(id: string) { return this.get<MyOne>(`/questions/${encodeURIComponent(id)}`); }
  reply(id: string, body: components['schemas']['HelpDeskReply']) { return this.post<MyOne>(`/questions/${encodeURIComponent(id)}/reply`, body); }
  outcome(id: string, body: components['schemas']['HelpDeskOutcome']) { return this.post<MyOne>(`/questions/${encodeURIComponent(id)}/outcome`, body); }
  privatePeople() { return this.get<PrivatePeople>('/private-contacts'); }
  async fileLink(id: string) { return (await this.get<{ url: string }>(`/items/${encodeURIComponent(id)}/file`)).url; }
  async helped(id: string) { await firstValueFrom(this.http.post(`${this.base}/items/${encodeURIComponent(id)}/helped`, {}, await this.headers())); }
}

/** A South African day, written "4 Jan 2027", whatever the phone is set to. */
export function sastDay(iso: string): string {
  const d = new Date(Date.parse(iso) + 2 * 3600_000);
  return `${d.getUTCDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
/** Only an https address is ever made into a link. */
export const safeUrl = (url: string | undefined): string | null => (url?.startsWith('https://') ? url : null);
/** What this history entry holds, when it belongs to the signed-in person. */
export function handedTo(state: unknown, sub: string | null): Handed | null {
  const h = (state as { helpDesk?: Handed } | null | undefined)?.helpDesk;
  return h && sub && h.sub === sub && !done.has(doneKey(sub, h.words ?? '')) ? h : null;
}
/** The server has no such question (404): it never says whether it is somebody else's. */
export const isMissing = (e: unknown): boolean => e instanceof HttpErrorResponse && e.status === 404;
/** NH-504: the server finds no usable employee record for this sign-in (403 NO_RECORD, and only that body). */
export const isNoRecord = (e: unknown): boolean => e instanceof HttpErrorResponse && e.status === 403 && e.error?.error === 'NO_RECORD';
/** NH-504 W-1, the app's own line for the same finding (D-504.1). */
export const NO_RECORD_LINE = "We can't find your record. Ask your HR team.";
