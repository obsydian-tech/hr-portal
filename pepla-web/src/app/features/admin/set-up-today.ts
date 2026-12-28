import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { AuthService } from '../../core/auth/auth.service';
import { CompanyService } from '../../core/company.service';
import { SetUpService, type SetUpFacts } from '../../core/admin/set-up.service';
import { SetUpHidden } from '../../core/admin/set-up-hidden';
import { ROLE, rolesOf } from '../../core/roles';
import { PpSectionMessage } from '../../ds';
import { SetUpList } from './set-up-list';

/** NH-397 step B: the card on HR Today. */
@Component({
  selector: 'app-set-up-today',
  imports: [PpSectionMessage, SetUpList],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `@if (shown(); as f) { <div class="pp-stack pp-gap-200">@if (limited()) { <pp-section-message tone="success" heading="You have Employee Records">We will call you to talk about switching on more.</pp-section-message> } <app-set-up-list [facts]="f" [hr]="true" [hideable]="true" (hide)="hide()" /></div> }`,
})
export class SetUpToday {
  private readonly auth = inject(AuthService);
  private readonly paused = inject(CompanyService).paused;
  protected readonly limited = inject(CompanyService).limited;
  private readonly svc = inject(SetUpService);
  private readonly store = inject(SetUpHidden);
  private readonly facts = signal<SetUpFacts | null>(null);
  private readonly hidden = signal(false);
  private started = false;
  private sub(): string { return this.auth.user()?.sub ?? ''; }
  protected readonly shown = computed(() => {
    const f = this.facts();
    const open = !!f && !(f.details && (f.logo || f.colour) && f.people && f.hr);
    return open && !this.paused() && !this.hidden() ? f : null;
  });
  constructor() {
    effect(() => {
      const { roles } = rolesOf(this.auth.user()?.groups);
      if (!roles.includes(ROLE.admin) || !roles.includes(ROLE.hrStaff)) return;
      untracked(() => {
        if (this.started) return;
        this.started = true;
        this.hidden.set(this.store.isHidden(this.sub()));
        void this.svc.read().then((f) => this.facts.set(f));
      });
    });
  }
  protected hide(): void { this.store.hide(this.sub()); this.hidden.set(true); }
}
