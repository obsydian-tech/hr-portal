import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { AuthService } from '../auth/auth.service';

export type RequestType = 'bank_account' | 'legal_name' | 'id_number' | 'tax_number' | 'date_of_birth';
/** One of the employee's own requests, as GET /v1/me/requests answers it (D-373.10). Never a value. */
export type MyRequest = {
  request_id: string; request_type: RequestType; status: 'waiting' | 'approved' | 'declined' | 'cancelled'; created_at: string | null;
  decided_at: string | null; effective_from: string | null; reason: string | null; file_name: string | null; asked_last4?: string | null;
};
export type Proof = { proof_id: string; file_name: string };

/** Why a call failed, in the page's terms. */
export class MyRequestError extends Error {
  constructor(readonly reason: 'open' | 'problems' | 'same' | 'proof' | 'not-found' | 'password' | 'failed', readonly problems: Record<string, string> = {}) { super(reason); }
}

/** NH-373 step C: the employee's own change requests. The person is never named in a call: the server finds them by their sign-in. */
@Injectable({ providedIn: 'root' })
export class MyRequestsService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly base = () => `${environment.employeesApiUrl}/v1/me/requests`;
  private async headers() {
    const token = await this.auth.idToken();
    if (!token) throw new MyRequestError('failed');
    return { Authorization: `Bearer ${token}` };
  }

  async list(): Promise<MyRequest[]> {
    try {
      const a = await firstValueFrom(this.http.get<{ requests: MyRequest[] }>(this.base(), { headers: await this.headers() }));
      return Array.isArray(a?.requests) ? a.requests : [];
    } catch (e) {
      throw e instanceof HttpErrorResponse && e.status === 404 ? new MyRequestError('not-found') : new MyRequestError('failed');
    }
  }

  /** Asks for a link, then puts the file straight to it. The sign-in token never goes to the file store. */
  async upload(type: RequestType, file: File): Promise<Proof> {
    const contentType = file.type;
    const link = await firstValueFrom(this.http.post<{ url: string; proof_id: string; headers?: Record<string, string> }>(
      `${this.base()}/proof-link`, { request_type: type, fileName: file.name, contentType, fileSize: file.size }, { headers: await this.headers() }));
    await firstValueFrom(this.http.put(link.url, file, { headers: new HttpHeaders(link.headers ?? { 'Content-Type': contentType }), responseType: 'text' }));
    return { proof_id: link.proof_id, file_name: file.name };
  }

  async create(type: RequestType, value: Record<string, string>, proof: Proof, freshToken?: string): Promise<MyRequest> {
    try {
      return await firstValueFrom(this.http.post<MyRequest>(this.base(), { request_type: type, value, proof_id: proof.proof_id, file_name: proof.file_name }, { headers: freshToken ? { Authorization: `Bearer ${freshToken}` } : await this.headers() }));
    } catch (e) {
      if (e instanceof HttpErrorResponse) {
        if (e.status === 409 && e.error?.error === 'REQUEST_OPEN') throw new MyRequestError('open');
        if (e.status === 403 && e.error?.error === 'PASSWORD_NEEDED') throw new MyRequestError('password');
        if (e.status === 400 && e.error?.problems && typeof e.error.problems === 'object') throw new MyRequestError('problems', e.error.problems as Record<string, string>);
        if (e.status === 400 && e.error?.error === 'SAME_AS_NOW') throw new MyRequestError('same');
        if (e.status === 400 && e.error?.error === 'PROOF_MISSING') throw new MyRequestError('proof');
      }
      throw e instanceof MyRequestError ? e : new MyRequestError('failed');
    }
  }

  async cancel(requestId: string): Promise<MyRequest[]> {
    const a = await firstValueFrom(this.http.post<{ requests: MyRequest[] }>(`${this.base()}/${encodeURIComponent(requestId)}/cancel`, {}, { headers: await this.headers() }));
    return Array.isArray(a?.requests) ? a.requests : [];
  }
}
