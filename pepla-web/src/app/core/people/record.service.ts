import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { AuthService } from '../auth/auth.service';
import type { PersonStatus } from './people.service';

export type RecordJob = { effective_from: string; effective_to: string | null; job_title: string | null; department: string | null; manager_name: string | null; location: string | null; work_type: string | null; reason: string | null; when: 'current' | 'upcoming' | 'past' };
export type PersonRecord = {
  person: {
    person_id: string; employee_id: string | null; first_name: string | null; last_name: string | null; preferred_name: string | null; status: PersonStatus;
    start_date: string | null; job_title: string | null; department: string | null; manager_name: string | null; location: string | null; work_type: string | null;
    staff_number: string | null; work_email: string | null; phone: string | null; personal_email: string | null; address: string | null; date_of_birth: string | null; version: number;
  };
  emergency_contacts?: { name: string | null; relationship: string | null; phone: string | null }[];
  employment: { start_date: string | null; end_date: string | null; source: string; leave_reason?: string | null } | null;
  employments?: number;
  jobs: RecordJob[];
  hidden: Record<'id_number' | 'tax_number' | 'bank_account', { held: boolean; last4: string | null }> & { salary: { held: boolean; currency: string | null } };
  open_requests: { request_id: string; request_type: string; created_at: string }[];
  recent_changes: { field: string; at: string; by?: string | null }[];
  shows: { field: string; by: string; at: string }[];
  capped: boolean;
};
export type ShowField = 'id_number' | 'tax_number' | 'bank_account' | 'salary';
export type RevealAnswer = { field: ShowField; value?: string; bank?: string | null; branch?: string | null; type?: string | null; account_number?: string | null; currency?: string; effective_from?: string; amounts?: { period: string; value: string }[] };

export class RecordError extends Error { constructor(readonly reason: 'not-found' | 'failed') { super(reason); } }

/** NH-371: what HR may set on a record (PATCH /v1/people/{id}). */
export type PersonEdit = Partial<Record<'first_name' | 'last_name' | 'preferred_name' | 'date_of_birth' | 'staff_number' | 'phone' | 'personal_email' | 'address', string | null>> & {
  emergency_contact?: { name: string; relationship?: string; phone: string }[] | null;
};
/** NH-371: a Change job (POST /v1/people/{id}/job-changes). */
export type JobChange = {
  expected_version: number; effective_from: string; reason: string; replace?: boolean;
  job?: Partial<Record<'job_title' | 'department' | 'manager_id' | 'location' | 'work_type', string | null>>;
  salary?: { currency: string; amounts: { period: 'month' | 'annum'; value: string }[] };
};
/** A refused save: the status and the server's body (error, field, flags, date). */
export class SaveError extends Error { constructor(readonly status: number, readonly body: Record<string, any>) { super(String(body?.['error'] ?? status)); } }

/** NH-370: one person's record (GET /v1/people/{id}) and Show (POST /v1/people/{id}/reveal). */
@Injectable({ providedIn: 'root' })
export class RecordService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private async headers() {
    const token = await this.auth.idToken();
    if (!token) throw new RecordError('failed');
    return { Authorization: `Bearer ${token}` };
  }
  async load(id: string): Promise<PersonRecord> {
    try {
      return await firstValueFrom(this.http.get<PersonRecord>(`${environment.employeesApiUrl}/v1/people/${encodeURIComponent(id)}`, { headers: await this.headers() }));
    } catch (e) {
      throw new RecordError(e instanceof HttpErrorResponse && e.status === 404 ? 'not-found' : 'failed');
    }
  }
  async update(id: string, expected_version: number, set: PersonEdit): Promise<{ version: number; changed: string[] }> {
    return this.send(() => this.http.patch<{ version: number; changed: string[] }>(`${environment.employeesApiUrl}/v1/people/${encodeURIComponent(id)}`, { expected_version, set }, { headers: this.h! }));
  }
  async changeJob(id: string, body: JobChange): Promise<unknown> {
    return this.send(() => this.http.post(`${environment.employeesApiUrl}/v1/people/${encodeURIComponent(id)}/job-changes`, body, { headers: this.h! }));
  }
  async notice(id: string, body: { expected_version: number; reason: string; last_day: string }): Promise<unknown> {
    return this.send(() => this.http.post(`${environment.employeesApiUrl}/v1/people/${encodeURIComponent(id)}/notice`, body, { headers: this.h! }));
  }
  async withdrawNotice(id: string, expected_version: number): Promise<unknown> {
    return this.send(() => this.http.post(`${environment.employeesApiUrl}/v1/people/${encodeURIComponent(id)}/notice/withdraw`, { expected_version }, { headers: this.h! }));
  }
  async rehire(id: string, body: { expected_version: number; start_date: string; same_person: true; job: Record<string, string> }): Promise<{ waiting_for_documents?: boolean }> {
    return this.send(() => this.http.post<{ waiting_for_documents?: boolean }>(`${environment.employeesApiUrl}/v1/people/${encodeURIComponent(id)}/rehire`, body, { headers: this.h! }));
  }
  private h: Record<string, string> | null = null;
  private async send<T>(call: () => import('rxjs').Observable<T>): Promise<T> {
    try { this.h = await this.headers(); } catch { throw new SaveError(0, {}); }
    try { return await firstValueFrom(call()); }
    catch (e) { throw e instanceof HttpErrorResponse ? new SaveError(e.status, (e.error && typeof e.error === 'object' ? e.error : {}) as Record<string, any>) : new SaveError(0, {}); }
  }
  async reveal(id: string, field: ShowField): Promise<RevealAnswer> {
    return firstValueFrom(this.http.post<RevealAnswer>(`${environment.employeesApiUrl}/v1/people/${encodeURIComponent(id)}/reveal`, { field }, { headers: await this.headers() }));
  }
}
