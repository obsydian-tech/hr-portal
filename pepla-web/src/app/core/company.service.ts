import { Injectable, effect, inject, untracked } from '@angular/core';
import { environment } from '../../environments/environment';
import { AuthService } from './auth/auth.service';
import { CompanyName, type CompanyColour, type CompanyLogo } from './company-name';

/** NH-388 (MT-02): the signed-in person's company name, paused flag and colour (GET /v1/company), read once per sign-in or page load. */
@Injectable({ providedIn: 'root' })
export class CompanyService {
  private readonly auth = inject(AuthService);
  private readonly held = inject(CompanyName);
  readonly name = this.held.name;
  readonly paused = this.held.paused;
  private reads = 0;
  /** NH-395 AC-B4: at most one refresh per page load. */
  private refreshed = false;
  private readFor: unknown = null;

  constructor() {
    effect(() => {
      const user = this.auth.user();
      untracked(() => {
        if (!user) { this.clear(); return; }
        if (this.readFor === user.sub) return;
        this.readFor = user.sub;
        void this.load();
      });
    });
  }

  private clear(): void {
    this.reads++;
    this.readFor = null;
    this.name.set('');
    this.paused.set(false);
    this.held.colour.set(null);
    this.held.logo.set(null);
  }

  private async load(): Promise<void> {
    const mine = ++this.reads;
    this.name.set('');
    this.paused.set(false);
    this.held.colour.set(null);
    this.held.logo.set(null);
    try {
      const token = await this.auth.idToken();
      if (!token) return;
      const res = await fetch(`${environment.employeesApiUrl}/v1/company`, { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) return;
      const body = (await res.json()) as { name?: unknown; paused?: unknown; colour?: unknown; logo?: unknown } | null;
      if (mine !== this.reads || !this.auth.user()) return;
      if (typeof body?.name === 'string') this.name.set(body.name.trim());
      this.paused.set(body?.paused === true);
      const marked = await this.auth.tokenPaused();
      if (marked !== null && marked !== (body?.paused === true) && !this.refreshed) { this.refreshed = true; await this.auth.refresh(); }
      // NH-412: another person may have signed in during the waits above; nothing of this read may reach their screen.
      if (mine !== this.reads || !this.auth.user()) return;
      this.held.colour.set(body?.colour && typeof body.colour === 'object' ? (body.colour as CompanyColour) : null);
      this.held.logo.set(body?.logo && typeof body.logo === 'object' ? (body.logo as CompanyLogo) : null);
    } catch {
      /* the name stays empty; read again on the next sign-in or page load */
    }
  }
}
