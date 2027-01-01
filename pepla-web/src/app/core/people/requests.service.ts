import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { AuthService } from '../auth/auth.service';
import type { RevealAnswer } from './record.service';

/** NH-373 step D: HR's reads and decisions of change requests (step A's routes on the employees API). */
export type RequestType = 'bank_account' | 'legal_name' | 'id_number' | 'tax_number' | 'date_of_birth';
export type RequestListItem = { person_id: string; request_id: string; request_type: RequestType; display_name: string | null; created_at: string };
/** NH-374 / NH-445: the bank checks the server sends with a bank request (api/openapi.yaml BankChecks). A name is null when the person can't be shown. */
export type BankChecks = {
  same_account: { result: 'found' | 'none' | 'not_checked'; people: Array<{ person_id: string; name: string | null }>; more: number };
  status: { result: 'found' | 'none'; status: 'ON_NOTICE' | 'LEFT' | 'WITHDRAWN' | null };
  recent: { result: 'found' | 'none' | 'not_checked'; requests: Array<{ request_id: string; at: string; status: 'approved' | 'declined' | 'cancelled' }> };
  /** NH-558: another bank change approved in the last 12 months. Not there on requests decided before NH-558. */
  year?: { result: 'found' | 'none' | 'not_checked'; request_id: string | null; at: string | null };
  kept_at: string | null;
};
export type HrRequest = {
  request: {
    request_id: string; request_type: RequestType; status: 'waiting' | 'approved' | 'declined' | 'cancelled'; created_at: string | null; person_name: string;
    now: { held?: boolean; last4?: string | null; first_name?: string | null; last_name?: string | null; date?: string | null };
    asked: { last4?: string | null; first_name?: string | null; last_name?: string | null; date?: string | null };
    file_name: string | null; decided_at: string | null; decided_by_name: string | null; reason: string | null; effective_from: string | null; own: boolean;
    checks?: BankChecks | null;
  };
  person: { status: string | null; version: number | null };
};
export class RequestReadError extends Error { constructor(readonly reason: 'not-found' | 'failed' | 'hidden') { super(reason); } }
export class DecideError extends Error { constructor(readonly status: number, readonly code: string) { super(code); } }

@Injectable({ providedIn: 'root' })
export class RequestsService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly base = `${environment.employeesApiUrl}/v1/people`;
  private async headers() {
    const token = await this.auth.idToken();
    if (!token) throw new RequestReadError('failed');
    return { Authorization: `Bearer ${token}` };
  }
  private path(id: string, requestId: string) { return `${this.base}/${encodeURIComponent(id)}/requests/${encodeURIComponent(requestId)}`; }

  /** Every waiting request of the company: every page, one after another. 403 and 404 → 'hidden'; anything else → 'failed'. */
  async listAll(): Promise<RequestListItem[]> {
    const headers = await this.headers();
    const all: RequestListItem[] = [];
    const seen = new Set<string>();
    let next: string | null = null;
    do {
      let page: { requests: RequestListItem[]; next: string | null };
      try {
        const params: Record<string, string> = next ? { next } : {};
        page = await firstValueFrom(this.http.get<{ requests: RequestListItem[]; next: string | null }>(`${this.base}/requests`, { headers, params }));
      } catch (e) {
        throw new RequestReadError(e instanceof HttpErrorResponse && (e.status === 403 || e.status === 404) ? 'hidden' : 'failed');
      }
      all.push(...(page.requests ?? []));
      if (next) seen.add(next);
      next = page.next && !seen.has(page.next) ? page.next : null;
    } while (next);
    return all;
  }

  async one(id: string, requestId: string): Promise<HrRequest> {
    try {
      return await firstValueFrom(this.http.get<HrRequest>(this.path(id, requestId), { headers: await this.headers() }));
    } catch (e) {
      throw new RequestReadError(e instanceof HttpErrorResponse && (e.status === 404 || e.status === 400 || e.status === 403) ? 'not-found' : 'failed');
    }
  }

  async proofLink(id: string, requestId: string): Promise<string> {
    const a = await firstValueFrom(this.http.post<{ url: string }>(`${this.path(id, requestId)}/proof-link`, {}, { headers: await this.headers() }));
    return a.url;
  }

  async revealAsked(id: string, requestId: string): Promise<RevealAnswer> {
    return firstValueFrom(this.http.post<RevealAnswer>(`${this.path(id, requestId)}/reveal`, {}, { headers: await this.headers() }));
  }

  async decide(id: string, requestId: string, body: { decision: 'approve' | 'decline'; reason?: string; version: number | null }, freshToken?: string): Promise<HrRequest> {
    try {
      return await firstValueFrom(this.http.post<HrRequest>(`${this.path(id, requestId)}/decide`, body, { headers: freshToken ? { Authorization: `Bearer ${freshToken}` } : await this.headers() }));
    } catch (e) {
      if (e instanceof HttpErrorResponse) throw new DecideError(e.status, String(e.error?.error ?? ''));
      throw new DecideError(0, '');
    }
  }
}
