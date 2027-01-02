import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';
import { AuthService } from './auth/auth.service';
import { QUESTIONS_ACCESS } from './help-desk-nav';
import { HelpDeskService } from './help-desk.service';
import { ModulesService } from './modules.service';
import { allowed } from './nav';
import { rolesOf } from './roles';
import type { components } from './api/openapi';

export type HrWaiting = components['schemas']['HelpDeskHrToday'];
export type HrReplied = components['schemas']['HelpDeskTodayReplied'];
const MINUTE = 60_000;
/** The pages that ask again when they open. */
const ASKERS = ['/hr', '/help-desk/questions'];

/**
 * NH-467: Today's two calls. One answer of GET /hr/today serves the menu and HR's Today. It is asked after sign-in, when Today or
 * Questions opens and the answer is more than a minute old, and after this person changed something. No timer.
 */
@Injectable({ providedIn: 'root' })
export class HelpDeskTodayService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly modules = inject(ModulesService);
  private readonly desk = inject(HelpDeskService);
  private readonly router = inject(Router);
  private readonly base = `${environment.employeesApiUrl}/v1/help-desk`;

  readonly waiting = signal<HrWaiting | null>(null);
  readonly state = signal<'loading' | 'ready' | 'failed' | 'refused'>('loading');
  /** Does this person have "Questions" in their menu? */
  readonly can = computed(() => {
    const { roles, perms } = rolesOf(this.auth.user()?.groups);
    return !!this.auth.user() && allowed(QUESTIONS_ACCESS, { roles, perms, modules: this.modules.modules(), facts: this.desk.facts() });
  });
  /** What stands beside "Questions": nothing at 0, after a failure or while it is not known. */
  readonly badge = computed(() => {
    const w = this.can() ? this.waiting() : null;
    if (!w?.waiting) return null;
    // PpNav's count is typed as a number; "2,000+" is the one answer that is not.
    const count = (w.capped && w.waiting >= 2000 ? '2,000+' : w.waiting) as number;
    return { count, countLabel: `${count} waiting` };
  });

  private sub: string | null = null;
  private okAt = 0;
  private nav = 0;
  private failedNav = -1;
  private reads = 0;
  private busy = false;

  constructor() {
    this.router.events.subscribe((e) => {
      if (!(e instanceof NavigationEnd)) return;
      this.nav = e.id;
      if (ASKERS.includes(e.urlAfterRedirects.split('?')[0]!)) this.ensure();
    });
    effect(() => {
      const user = this.auth.user();
      const can = this.can();
      untracked(() => {
        if ((user?.sub ?? null) !== this.sub) this.forget(user?.sub ?? null);
        if (can && !this.okAt && !this.busy) this.ensure();
      });
    });
  }

  private forget(sub: string | null): void {
    this.sub = sub;
    this.reads++;
    this.busy = false;
    this.okAt = 0;
    this.failedNav = -1;
    this.waiting.set(null);
    this.state.set('loading');
  }

  private ensure(): void {
    if ((this.auth.user()?.sub ?? null) !== this.sub) this.forget(this.auth.user()?.sub ?? null);
    if (!this.can() || this.busy) return;
    if (this.okAt && Date.now() - this.okAt < MINUTE) return;
    if (this.nav === this.failedNav) return;
    void this.refresh();
  }

  /** Asks now, whatever is on its way: after "Try again" and after this person changed something. */
  async refresh(): Promise<void> {
    if (!this.can()) return;
    const mine = ++this.reads;
    this.busy = true;
    if (!this.waiting()) this.state.set('loading');
    let next: HrWaiting | null = null;
    let refused = false;
    try {
      next = await firstValueFrom(this.http.get<HrWaiting>(`${this.base}/hr/today`, await this.options()));
    } catch (e) {
      refused = e instanceof HttpErrorResponse && e.status === 403;
    }
    if (mine !== this.reads) return;
    this.busy = false;
    this.okAt = next || refused ? Date.now() : 0;
    if (!next && !refused) this.failedNav = this.nav;
    this.waiting.set(next);
    this.state.set(next ? 'ready' : refused ? 'refused' : 'failed');
  }

  /** The employee's Today: what HR wrote that is still worth showing. Nothing of it is kept here. */
  async replied(): Promise<HrReplied[]> {
    const r = await firstValueFrom(this.http.get<{ replied?: HrReplied[] }>(`${this.base}/today`, { ...(await this.options()), params: { with: 'replied' } }));
    return r.replied ?? [];
  }

  private async options() {
    const token = await this.auth.idToken();
    if (!token) throw new Error('not signed in');
    return { headers: new HttpHeaders({ Authorization: `Bearer ${token}` }) };
  }
}
