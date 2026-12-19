import { Injectable, effect, inject, untracked } from '@angular/core';
import { environment } from '../../../environments/environment';
import { AuthService } from '../auth/auth.service';
import { CompanyName, safeLogo, type CompanyLogo } from '../company-name';

export type LogoOutcome =
  | { kind: 'saved'; logo: CompanyLogo | null }
  | { kind: 'problem'; words: string }
  | { kind: 'changed'; logo: CompanyLogo | null }
  | { kind: 'failed' }
  | { kind: 'stale' };

/** NH-393: the three logo routes. The company is the sign-in's, never sent. */
@Injectable({ providedIn: 'root' })
export class CompanyLogoService {
  private readonly auth = inject(AuthService);
  private readonly held = inject(CompanyName);
  private signIn = 0;
  private seen: string | null = this.auth.user()?.sub ?? null;

  constructor() {
    effect(() => { const sub = this.auth.user()?.sub ?? null; untracked(() => { if (sub !== this.seen) { this.seen = sub; this.signIn++; } }); });
  }

  private url(path = ''): string { return `${environment.employeesApiUrl}/v1/admin/company/logo${path}`; }

  async save(file: File): Promise<LogoOutcome> {
    const mine = this.signIn; const sub = this.auth.user()?.sub;
    const live = () => mine === this.signIn && !!sub && this.auth.user()?.sub === sub;
    try {
      const token = await this.auth.idToken();
      if (!token) return { kind: 'failed' };
      const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
      const link = await fetch(this.url('/upload-link'), { method: 'POST', headers, body: JSON.stringify({ contentType: file.type, fileSize: file.size }) });
      if (!live()) return { kind: 'stale' };
      if (!link.ok) return { kind: 'failed' };
      const l = (await link.json()) as { url: string; uploadId: string; headers: Record<string, string> };
      const put = await fetch(l.url, { method: 'PUT', headers: l.headers, body: file });
      if (!live()) return { kind: 'stale' };
      if (!put.ok) return { kind: 'failed' };
      const res = await fetch(this.url(), { method: 'POST', headers, body: JSON.stringify({ uploadId: l.uploadId }) });
      if (!live()) return { kind: 'stale' };
      const body = (await res.json().catch(() => null)) as { logo?: unknown; problems?: { logo?: string } } | null;
      if (!live()) return { kind: 'stale' };
      if (res.status === 200) { const logo = safeLogo(body?.logo); this.held.logo.set(logo); return { kind: 'saved', logo }; }
      if (res.status === 400 && typeof body?.problems?.logo === 'string') return { kind: 'problem', words: body.problems.logo };
      if (res.status === 409) return { kind: 'changed', logo: safeLogo(body?.logo) };
      return { kind: 'failed' };
    } catch { return mine === this.signIn ? { kind: 'failed' } : { kind: 'stale' }; }
  }

  async remove(): Promise<LogoOutcome> {
    const mine = this.signIn; const sub = this.auth.user()?.sub;
    try {
      const token = await this.auth.idToken();
      if (!token) return { kind: 'failed' };
      const res = await fetch(this.url(), { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
      if (mine !== this.signIn || !sub || this.auth.user()?.sub !== sub) return { kind: 'stale' };
      if (res.status === 200) { this.held.logo.set(null); return { kind: 'saved', logo: null }; }
      return { kind: 'failed' };
    } catch { return mine === this.signIn ? { kind: 'failed' } : { kind: 'stale' }; }
  }
}
