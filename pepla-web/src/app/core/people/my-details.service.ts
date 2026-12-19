import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { AuthService } from '../auth/auth.service';
import { pausedRefusal } from '../paused';
import type { RevealAnswer, ShowField } from './record.service';

export type MyContact = { name: string | null; relationship: string | null; phone: string | null };
/** GET /v1/me/details: the employee's own record. Hidden values are only held / last four, never the value. */
export type MyDetails = {
  me: {
    first_name: string | null; last_name: string | null; preferred_name: string | null; status: string | null; start_date: string | null; job_title: string | null;
    department: string | null; manager_name: string | null; signin_email: string | null; phone: string | null; personal_email: string | null; address: string | null;
    date_of_birth: string | null; version: number;
  };
  emergency_contacts: MyContact[];
  job: { job_title: string | null; since: string | null };
  hidden: Record<'id_number' | 'tax_number' | 'bank_account', { held: boolean; last4: string | null }> & { salary: { held: boolean; currency: string | null } };
  capped: boolean;
};
/** What a save sends: the version read, and the fields that may change. */
export type MyChanges = { version: number; phone?: string; personal_email?: string; address?: string; emergency_contacts?: { name: string; relationship?: string; phone: string }[] };

/** Why a call failed: not found (nobody linked), the server's problems by field, someone else's change (with the latest), or anything else. */
export class MyDetailsError extends Error {
  constructor(readonly reason: 'not-found' | 'problems' | 'changed' | 'paused' | 'failed', readonly problems: Record<string, string> = {}, readonly latest: MyDetails | null = null) { super(reason); }
}

/** NH-372: the employee's own record. The person is never named in a call: the server finds them by their sign-in. */
@Injectable({ providedIn: 'root' })
export class MyDetailsService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly base = () => `${environment.employeesApiUrl}/v1/me/details`;
  private async headers() {
    const token = await this.auth.idToken();
    if (!token) throw new MyDetailsError('failed');
    return { Authorization: `Bearer ${token}` };
  }
  async load(): Promise<MyDetails> {
    try {
      return await firstValueFrom(this.http.get<MyDetails>(this.base(), { headers: await this.headers() }));
    } catch (e) {
      throw e instanceof HttpErrorResponse && e.status === 404 ? new MyDetailsError('not-found') : new MyDetailsError('failed');
    }
  }
  async save(changes: MyChanges): Promise<MyDetails> {
    try {
      return await firstValueFrom(this.http.patch<MyDetails>(this.base(), changes, { headers: await this.headers() }));
    } catch (e) {
      if (e instanceof HttpErrorResponse && pausedRefusal(e.status, e.error)) throw new MyDetailsError('paused');
      if (e instanceof HttpErrorResponse && e.status === 400 && e.error?.problems && typeof e.error.problems === 'object') throw new MyDetailsError('problems', e.error.problems as Record<string, string>);
      if (e instanceof HttpErrorResponse && e.status === 409 && e.error?.error === 'CHANGED' && e.error.latest) throw new MyDetailsError('changed', {}, e.error.latest as MyDetails);
      throw e instanceof MyDetailsError ? e : new MyDetailsError('failed');
    }
  }
  async reveal(field: ShowField): Promise<RevealAnswer> {
    return firstValueFrom(this.http.post<RevealAnswer>(`${this.base()}/reveal`, { field }, { headers: await this.headers() }));
  }
}
