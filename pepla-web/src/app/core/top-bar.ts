import { Injectable, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { filter, map } from 'rxjs';
import { AuthService } from './auth/auth.service';
import { CompanyService } from './company.service';
import { HelpDeskService } from './help-desk.service';
import { ModulesService } from './modules.service';
import { navEntries } from './nav';
import { placesFor } from './nav-bar';
import { rolesOf } from './roles';

/** One model of the top bar for every frame: the table, the person and the address. */
@Injectable({ providedIn: 'root' })
export class TopBar {
  private readonly auth = inject(AuthService);
  private readonly modules = inject(ModulesService);
  private readonly desk = inject(HelpDeskService);
  private readonly paused = inject(CompanyService).paused;
  private readonly router = inject(Router);
  private readonly url = toSignal(this.router.events.pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd), map((e) => e.urlAfterRedirects)), { initialValue: this.router.url });
  readonly places = computed(() => {
    const { roles, perms } = rolesOf(this.auth.user()?.groups);
    return placesFor(navEntries(), { roles, perms, modules: this.modules.modules(), facts: this.desk.facts(), paused: this.paused() }, {}, this.url());
  });
}
