import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { AuthService } from '../auth/auth.service';

/** One person on a manager's team: only what GET /v1/me/team answers (name, job title, email, status, start date). */
export type TeamPerson = {
  first_name?: string | null; last_name?: string | null; preferred_name?: string | null; job_title?: string | null;
  email?: string | null; status?: string | null; start_date?: string | null;
};
export type MyTeam = { found: boolean; capped: boolean; people: TeamPerson[] };

/** NH-380: the manager's own direct team. The manager and the company are never named in the call: the server reads both from the sign-in. Nothing is kept between calls. */
@Injectable({ providedIn: 'root' })
export class MyTeamService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  async load(): Promise<MyTeam> {
    const token = await this.auth.idToken();
    if (!token) throw new Error('not signed in');
    const a = await firstValueFrom(this.http.get<MyTeam>(`${environment.employeesApiUrl}/v1/me/team`, { headers: { Authorization: `Bearer ${token}` } }));
    if (!a || typeof a !== 'object' || !Array.isArray(a.people)) throw new Error('unexpected answer');
    return a;
  }
}
