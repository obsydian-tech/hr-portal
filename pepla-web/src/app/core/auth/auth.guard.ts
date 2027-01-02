import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { BarChoice } from '../bar-choice';
import { AuthService } from './auth.service';
import { allowed, landingFor, type Access } from '../nav';
import { ModulesService } from '../modules.service';
import { HelpDeskService } from '../help-desk.service';
import { FACTS } from '../help-desk-nav';
import { CompanyService } from '../company.service';
import { isManagerOnly, rolesOf } from '../roles';

/** One guard for routes (MOD-02 rule 5): the same test as the sidebar. A person who fails it goes to their first page. */
export function accessGuard(need: Access, opts: { returnUrl?: boolean } = {}): CanActivateFn {
  return async (_route, state) => {
    inject(BarChoice).fromAddress(state.url);
    const auth = inject(AuthService);
    const router = inject(Router);
    const modules = inject(ModulesService);
    // NH-432: only a route that asks for `unlessPaused` reads the company answer, so no other route's timing moves.
    const desk = inject(HelpDeskService);
    const company = need.unlessPaused ? inject(CompanyService) : null;
    await auth.restore();
    const user = auth.user();
    if (!user) return router.createUrlTree(['/sign-in'], state.url === '/' || opts.returnUrl === false ? {} : { queryParams: { returnUrl: state.url } });
    if (need.module) await modules.ensure(router.getCurrentNavigation()?.id ?? -2);
    const { roles, perms } = rolesOf(user.groups);
    const set = modules.modules();
    let paused = false;
    // NH-459: wait for the help desk's answer only when it decides this page for this person.
    const with_ = (facts: ReadonlySet<string>) => allowed(need, { roles, perms, modules: set, facts });
    if (with_(FACTS) !== with_(new Set())) {
      await desk.ensure(router.getCurrentNavigation()?.id ?? -2);
      if (auth.user()?.sub !== user.sub) return router.createUrlTree(['/sign-in']);
    }
    // Roles first: only a person who otherwise passes waits for the company read (allowed() tests unlessPaused before roles).
    if (company && allowed({ ...need, unlessPaused: false }, { roles, perms, modules: set })) {
      await company.ensure();
      // Someone else may have signed in during the wait (no page load); their answer is not this person's.
      if (auth.user()?.sub !== user.sub) return router.createUrlTree(['/sign-in']);
      paused = company.paused();
    }
    if (allowed(need, { roles, perms, modules: set, paused, facts: desk.facts() })) return true;
    // Only a manager-only account's first page depends on the modules (NH-301); nobody else waits on a read here.
    if (isManagerOnly(roles)) await modules.ensure(router.getCurrentNavigation()?.id ?? -2);
    return router.createUrlTree([landingFor(roles, perms, [...modules.modules()])]);
  };
}

/** HR pages: signed-out people go to sign-in, and come back to the page they asked for. */
export const hrGuard: CanActivateFn = accessGuard({ roles: ['hr_staff'] });

/** The sign-in page: someone already signed in goes on to their first page (the table in core/nav.ts). */
export const signedOutGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const mods = inject(ModulesService);
  const router = inject(Router);
  await auth.restore();
  const user = auth.user();
  if (!user) return true;
  const { roles, perms } = rolesOf(user.groups);
  if (isManagerOnly(roles)) await mods.ensure(-3);
  const to = landingFor(roles, perms, [...mods.modules()]);
  return to === '/sign-in' ? true : router.createUrlTree([to]);
};

/** CHAT-03: the Admin area. Only the `admin` role of the person's own company; the server refuses anyone else as well. */
export const adminGuard: CanActivateFn = accessGuard({ roles: ['admin'] });

/** ONB-17: the employee's own pages. HR goes to HR home; nobody signed in goes to sign-in. */
export const employeeGuard: CanActivateFn = accessGuard({ roles: ['employee'] }, { returnUrl: false });
