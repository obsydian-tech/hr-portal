import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { AuthService } from '../auth/auth.service';
import type { StaffRow } from './staff-file';

export type UploadProblem = { row: number; column: string; code: string };
export type CheckAnswer = {
  total: number; ready: boolean; problems: UploadProblem[]; problems_total?: number; file_problems: string[];
  people: { row: number; name: string; email: string; job_title: string | null; department: string | null; manager: string | null; start_date: string }[];
};
export type Upload = { upload_id: string; status: 'SAVING' | 'SAVED' | 'SAVED_WITH_PROBLEMS' | 'STOPPED'; total: number; saved: number; failed: number; failed_rows: number[] };
export class UploadError extends Error { constructor(readonly status: number, readonly body: unknown) { super(`upload ${status}`); } }

/** NH-375: the three upload routes (step A). */
@Injectable({ providedIn: 'root' })
export class UploadService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly base = `${environment.employeesApiUrl}/v1/people/uploads`;
  private async headers(): Promise<HttpHeaders> {
    const token = await this.auth.idToken();
    if (!token) throw new Error('not signed in');
    return new HttpHeaders({ Authorization: `Bearer ${token}` });
  }
  private async call<T>(f: (h: HttpHeaders) => Promise<T>): Promise<T> {
    try { return await f(await this.headers()); } catch (e) { if (e instanceof HttpErrorResponse) throw new UploadError(e.status, e.error); throw e; }
  }
  check(rows: StaffRow[]): Promise<CheckAnswer> { return this.call((headers) => firstValueFrom(this.http.post<CheckAnswer>(`${this.base}/check`, { rows }, { headers }))); }
  add(rows: StaffRow[]): Promise<{ upload_id: string; total: number; queued_rows: number }> { return this.call((headers) => firstValueFrom(this.http.post<{ upload_id: string; total: number; queued_rows: number }>(this.base, { rows }, { headers }))); }
  current(): Promise<Upload | null> { return this.call(async (headers) => (await firstValueFrom(this.http.get<{ upload: Upload | null }>(`${this.base}/current`, { headers }))).upload); }
}
