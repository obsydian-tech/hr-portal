import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { AuthService } from '../auth/auth.service';

export type PersonStatus = 'NEW' | 'ACTIVE' | 'ON_NOTICE' | 'LEFT' | 'WITHDRAWN';
export type ListPerson = {
  person_id: string; first_name: string | null; last_name: string | null; preferred_name: string | null; job_title: string | null;
  department: string | null; manager_name: string | null; status: PersonStatus; start_date: string | null;
};
export type PeopleAnswer = {
  people: ListPerson[]; total: number; page: number; page_size: number; departments: string[];
  counts: { people: number; starting_soon: number }; capped: boolean;
};
export type PeopleFilters = { q?: string; status?: string; department?: string; page?: number };

/** NH-369: HR's People list (GET /v1/people) and its export (GET /v1/people/export). */
@Injectable({ providedIn: 'root' })
export class PeopleService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  private async headers(): Promise<HttpHeaders> {
    const token = await this.auth.idToken();
    if (!token) throw new Error('not signed in');
    return new HttpHeaders({ Authorization: `Bearer ${token}` });
  }
  private params(f: PeopleFilters, withPage: boolean): HttpParams {
    let p = new HttpParams();
    if (f.q) p = p.set('q', f.q);
    if (f.status) p = p.set('status', f.status);
    if (f.department) p = p.set('department', f.department);
    if (withPage && f.page && f.page > 1) p = p.set('page', String(f.page));
    return p;
  }
  async list(f: PeopleFilters): Promise<PeopleAnswer> {
    return firstValueFrom(this.http.get<PeopleAnswer>(`${environment.employeesApiUrl}/v1/people`, { headers: await this.headers(), params: this.params(f, true) }));
  }
  async export(f: PeopleFilters): Promise<{ blob: Blob; name: string }> {
    const r = await firstValueFrom(this.http.get(`${environment.employeesApiUrl}/v1/people/export`, { headers: await this.headers(), params: this.params(f, false), responseType: 'blob', observe: 'response' }));
    const cd = r.headers.get('Content-Disposition') ?? '';
    const name = /filename="([^"]+)"/.exec(cd)?.[1] ?? `people-${sastToday()}.csv`;
    return { blob: r.body!, name };
  }
}

/** Today's date in South Africa (SAST, UTC+2), YYYY-MM-DD. Used when the browser cannot read the file-name header (the API does not expose it). */
function sastToday(): string {
  return new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 10);
}
