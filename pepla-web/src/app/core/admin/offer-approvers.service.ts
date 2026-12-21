import { Injectable, inject } from '@angular/core';
import { environment } from '../../../environments/environment';
import { AuthService } from '../auth/auth.service';

export type ApproverLine = { id: string; name: string; email: string; roles: string[]; ticks: string[]; approve_offers: boolean; approve_offers_locked: boolean };
export type SaveResult = { ok: true; line: ApproverLine } | { ok: false; status: number; error?: string };

const PATH = '/v1/admin/company/offer-approvers';
const isLine = (x: any): x is ApproverLine => !!x && typeof x.id === 'string' && typeof x.name === 'string' && typeof x.email === 'string'
  && Array.isArray(x.roles) && Array.isArray(x.ticks) && typeof x.approve_offers === 'boolean' && typeof x.approve_offers_locked === 'boolean';

@Injectable({ providedIn: 'root' })
export class OfferApproversService {
  private readonly auth = inject(AuthService);

  async list(): Promise<ApproverLine[] | null> {
    try {
      const token = await this.auth.idToken();
      if (!token) return null;
      const res = await fetch(`${environment.employeesApiUrl}${PATH}`, { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) return null;
      const body: any = await res.json();
      if (!body || !Array.isArray(body.people) || !body.people.every(isLine)) return null;
      return body.people;
    } catch {
      return null;
    }
  }

  async save(id: string, change: { hr: boolean } | { approve_offers: boolean }): Promise<SaveResult> {
    try {
      const token = await this.auth.idToken();
      if (!token) return { ok: false, status: 0 };
      const res = await fetch(`${environment.employeesApiUrl}${PATH}/${encodeURIComponent(id)}`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(change),
      });
      if (!res.ok) { const e: any = await res.json().catch(() => null); return { ok: false, status: res.status, error: typeof e?.error === 'string' ? e.error : undefined }; }
      const body: unknown = await res.json();
      return isLine(body) ? { ok: true, line: body } : { ok: false, status: 0 };
    } catch {
      return { ok: false, status: 0 };
    }
  }
}
