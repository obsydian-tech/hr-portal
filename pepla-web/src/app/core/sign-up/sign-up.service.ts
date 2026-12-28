import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';

export interface SignUpAnswers { companyName: string; country: string; name: string; email: string; terms: boolean }
export type SignUpField = 'companyName' | 'country' | 'name' | 'email' | 'terms';
export type StartResult = 'sent' | 'reserved' | 'checkFailed' | 'tooMany' | 'closed' | 'failed' | { field: SignUpField };
export type ConfirmResult =
  | { kind: 'created'; token: string }
  | { kind: 'wrong'; left: number }
  | { kind: 'locked' | 'expired' | 'closed' | 'inUse' | 'failed' };

const FIELDS: SignUpField[] = ['companyName', 'name', 'email', 'terms'];

/** NH-396: the two public sign-up routes. No Authorization header: the person has no sign-in yet. */
@Injectable({ providedIn: 'root' })
export class SignUpService {
  private readonly http = inject(HttpClient);

  async start(a: SignUpAnswers, check: string): Promise<StartResult> {
    const body = { companyName: a.companyName.trim(), country: a.country, name: a.name.trim(), email: a.email.trim(), terms: a.terms, check };
    try {
      const r = await firstValueFrom(this.http.post<{ status?: string }>(`${environment.employeesApiUrl}/v1/sign-up/start`, body));
      return r?.status === 'sent' ? 'sent' : 'failed';
    } catch (e) {
      if (!(e instanceof HttpErrorResponse)) return 'failed';
      const error = e.error?.error;
      if (e.status === 400 && error === 'NAME_RESERVED') return 'reserved';
      if (e.status === 400 && FIELDS.includes(e.error?.field)) return { field: e.error.field };
      if (error === 'CHECK_FAILED') return 'checkFailed';
      if (error === 'TOO_MANY') return 'tooMany';
      if (error === 'CLOSED_TODAY') return 'closed';
      return 'failed';
    }
  }

  async confirm(email: string, code: string): Promise<ConfirmResult> {
    try {
      const r = await firstValueFrom(this.http.post<{ status?: string; token?: string }>(`${environment.employeesApiUrl}/v1/sign-up/confirm`, { email: email.trim(), code }));
      return r?.status === 'created' && typeof r.token === 'string' ? { kind: 'created', token: r.token } : { kind: 'failed' };
    } catch (e) {
      if (!(e instanceof HttpErrorResponse)) return { kind: 'failed' };
      const { status, triesLeft, error } = e.error ?? {};
      if (status === 'wrong' && typeof triesLeft === 'number') return { kind: 'wrong', left: triesLeft };
      if (status === 'locked') return { kind: 'locked' };
      if (status === 'expired') return { kind: 'expired' };
      if (error === 'CLOSED_TODAY') return { kind: 'closed' };
      if (error === 'ADDRESS_IN_USE') return { kind: 'inUse' };
      return { kind: 'failed' };
    }
  }
}
