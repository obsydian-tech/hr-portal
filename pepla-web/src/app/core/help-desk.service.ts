import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { environment } from '../../environments/environment';
import { AuthService } from './auth/auth.service';
import { ANSWERS, OPEN } from './help-desk-nav';
import { ModulesService } from './modules.service';
import { ROLE, rolesOf } from './roles';

const MINUTE = 60_000;
type Answer = { open: boolean; answers: boolean };

/** NH-459 (D-459.1): is the help desk open to this person, and do they answer a topic? GET /v1/help-desk/today says both. */
@Injectable({ providedIn: 'root' })
export class HelpDeskService {
  private readonly auth = inject(AuthService);
  private readonly modules = inject(ModulesService);
  private readonly router = inject(Router);
  private readonly answer = signal<Answer | null>(null);
  private sub: string | null = null;
  private okAt = 0;
  private failedNav = -1;
  private nav = -2;
  private reads = 0;
  private inflight: Promise<void> | null = null;

  readonly facts = computed<ReadonlySet<string>>(() => {
    const a = this.auth.user() ? this.answer() : null;
    return new Set([...(a?.open ? [OPEN] : []), ...(a?.answers ? [ANSWERS] : [])]);
  });

  constructor() {
    this.router.events.subscribe((e) => { if (e instanceof NavigationEnd) { this.nav = e.id; void this.ensure(e.id); } });
    effect(() => {
      const user = this.auth.user();
      this.modules.modules();
      untracked(() => {
        if ((user?.sub ?? null) !== this.sub) this.clear(user?.sub ?? null);
        void this.ensure(this.nav);
      });
    });
  }

  private clear(sub: string | null): void {
    this.sub = sub;
    this.reads++;
    this.inflight = null;
    this.answer.set(null);
    this.okAt = 0;
    this.failedNav = -1;
  }

  ensure(navId: number): Promise<void> {
    const user = this.auth.user();
    if ((user?.sub ?? null) !== this.sub) this.clear(user?.sub ?? null);
    if (!user || !this.modules.modules().has('help_desk')) return Promise.resolve();
    const { roles } = rolesOf(user.groups);
    if (roles.includes(ROLE.hrStaff) || !roles.some((r) => r === ROLE.employee || r === ROLE.manager || r === ROLE.admin)) return Promise.resolve();
    if (this.inflight) return this.inflight;
    if (this.okAt && Date.now() - this.okAt < MINUTE) return Promise.resolve();
    if (navId === this.failedNav) return Promise.resolve();
    const mine: Promise<void> = this.load(navId).finally(() => { if (this.inflight === mine) this.inflight = null; });
    this.inflight = mine;
    return mine;
  }

  private async load(navId: number): Promise<void> {
    const mine = ++this.reads;
    let next: Answer | null = null;
    try {
      const token = await this.auth.idToken();
      if (!token) throw new Error('no sign-in');
      const res = await fetch(`${environment.employeesApiUrl}/v1/help-desk/today`, { headers: { Authorization: `Bearer ${token}` } });
      if (res.status === 200) next = { open: true, answers: ((await res.json().catch(() => null)) as { answers?: unknown } | null)?.answers === true };
      else if (res.status === 501) next = { open: true, answers: false };
      else if (res.status === 403) next = { open: false, answers: false };
    } catch { /* no answer: closed, asked again on the next page */ }
    if (mine !== this.reads) return;
    this.answer.set(next);
    this.okAt = next ? Date.now() : 0;
    if (!next) this.failedNav = navId;
  }
}
