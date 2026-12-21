import { Injectable, inject } from '@angular/core';
import { environment } from '../../../environments/environment';
import { AuthService } from '../auth/auth.service';

export type SetUpFacts = { details: boolean; logo: boolean; colour: boolean; people: boolean; hr: boolean };
const KEYS: (keyof SetUpFacts)[] = ['details', 'logo', 'colour', 'people', 'hr'];

/** NH-397: the set-up read. */
@Injectable({ providedIn: 'root' })
export class SetUpService {
  private readonly auth = inject(AuthService);
  async read(): Promise<SetUpFacts | null> {
    try {
      const token = await this.auth.idToken();
      if (!token) return null;
      const res = await fetch(`${environment.employeesApiUrl}/v1/admin/company/set-up`, { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) return null;
      const b: any = await res.json();
      return b && KEYS.every((k) => typeof b[k] === 'boolean') ? b : null;
    } catch { return null; }
  }
}
