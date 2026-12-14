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
  employment: { start_date: string | null; end_date: string | null; source: string } | null;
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
  async reveal(id: string, field: ShowField): Promise<RevealAnswer> {
    return firstValueFrom(this.http.post<RevealAnswer>(`${environment.employeesApiUrl}/v1/people/${encodeURIComponent(id)}/reveal`, { field }, { headers: await this.headers() }));
  }
}
