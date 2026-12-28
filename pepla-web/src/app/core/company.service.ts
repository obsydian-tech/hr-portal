import { Injectable, effect, inject, signal, untracked } from '@angular/core';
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
  /** NH-396: the company signed itself up and has not had its call yet. */
  readonly limited = signal(false);
  private reads = 0;
  /** NH-395 AC-B4: at most one refresh per page load. */
  private refreshed = false;
  private readFor: unknown = null;
  /** NH-432: the read now running for the person signed in, so a route guard can wait for it. */
  private wait: { sub: unknown; done: Promise<void>; settle: () => void } | null = null;

  constructor() {
    effect(() => {
      const user = this.auth.user();
      untracked(() => {
        if (!user) { this.clear(); return; }
        if (this.readFor === user.sub) return;
        void this.begin(user.sub);
      });
    });
  }

  /**
   * NH-432: settles when the paused answer for the person signed in now is known. Starts their read if none has started in
   * this page load, or joins the one running; never a second read. Settles however the read ends, and at once after a sign-out.
   */
  ensure(): Promise<void> {
    const user = this.auth.user();
    if (!user) return Promise.resolve();
    if (this.readFor !== user.sub) return this.begin(user.sub);
    return this.wait && this.wait.sub === user.sub ? this.wait.done : Promise.resolve();
  }

  private begin(sub: unknown): Promise<void> {
    this.readFor = sub;
    let settle!: () => void;
    const done = new Promise<void>((go) => (settle = go));
    const entry = { sub, done, settle };
    this.wait = entry;
    void this.load().finally(() => {
      entry.settle();
      if (this.wait === entry) this.wait = null;
    });
    return done;
  }

  private clear(): void {
    this.reads++;
    this.readFor = null;
    this.wait?.settle();
    this.wait = null;
    this.name.set('');
    this.paused.set(false);
    this.limited.set(false);
    this.held.colour.set(null);
    this.held.logo.set(null);
  }

  private async load(): Promise<void> {
    const mine = ++this.reads;
    this.name.set('');
    this.paused.set(false);
    this.limited.set(false);
    this.held.colour.set(null);
    this.held.logo.set(null);
    try {
      const token = await this.auth.idToken();
      if (!token) return;
      const res = await fetch(`${environment.employeesApiUrl}/v1/company`, { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) return;
      const body = (await res.json()) as { name?: unknown; paused?: unknown; colour?: unknown; logo?: unknown; limited?: unknown } | null;
      if (mine !== this.reads || !this.auth.user()) return;
      if (typeof body?.name === 'string') this.name.set(body.name.trim());
      this.paused.set(body?.paused === true);
      this.limited.set(body?.limited === true);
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
