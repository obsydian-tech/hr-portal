import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { PpButton, PpCard, PpCell, PpPageHeader, PpSectionMessage, PpSectionMessageActions, PpTableDirective, PpTableWrap } from '../../ds';
import { AuthService } from '../../core/auth/auth.service';
import { ROLE, rolesOf } from '../../core/roles';
import { CompanyService } from '../../core/company.service';
import { ModulesService } from '../../core/modules.service';
import { SetUpService, type SetUpFacts } from '../../core/admin/set-up.service';
import { SetUpList } from './set-up-list';

/** NH-397 step B. */
@Component({
  selector: 'app-set-up-page',
  imports: [PpButton, PpCard, PpCell, PpPageHeader, PpSectionMessage, PpSectionMessageActions, PpTableDirective, PpTableWrap, SetUpList],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pp-stack pp-gap-300">
      <pp-page-header [heading]="'Set up ' + company()" [description]="hr() ? 'You can open People now: you also have HR access.' : undefined" />
      @if (state() === 'failed') {
        <pp-section-message tone="danger">
          We could not load your set-up list. Try again.
          <pp-section-message-actions><button ppButton type="button" (click)="load()">Try again</button></pp-section-message-actions>
        </pp-section-message>
      } @else if (facts(); as f) {
        <app-set-up-list [facts]="f" [hr]="hr()" />
      }
      @if (only()) {
        <pp-section-message tone="information" heading="You have Employee Records">We will call you to talk about switching on more.</pp-section-message>
      }
      <pp-card heading="Modules" [level]="2">
        <div class="pp-stack pp-gap-150">
          <p class="pp-text">We switch modules on after a call with you. To ask for more, contact us.</p>
          <pp-table-wrap>
            <table ppTable>
              <thead><tr><th scope="col">Module</th><th scope="col">Status</th></tr></thead>
              <tbody>
                <tr><td ppCell>Employee Records</td><td ppCell>On</td></tr>
                @for (m of rows; track m[0]) { <tr><td ppCell>{{ m[1] }}</td><td ppCell>{{ has(m[0]) ? 'On' : 'Off' }}</td></tr> }
              </tbody>
            </table>
          </pp-table-wrap>
        </div>
      </pp-card>
    </div>
  `,
})
export class SetUpPage {
  private readonly svc = inject(SetUpService);
  private readonly modules = inject(ModulesService);
  protected readonly company = inject(CompanyService).name;
  private readonly auth = inject(AuthService);
  protected readonly rows: [string, string][] = [['onboarding', 'Onboarding'], ['recruitment', 'Recruitment'], ['ask_batsi', 'Ask Batsi'], ['help_desk', 'HR Help Desk']];
  protected readonly state = signal<'loading' | 'ready' | 'failed'>('loading');
  protected readonly facts = signal<SetUpFacts | null>(null);
  protected readonly hr = computed(() => rolesOf(this.auth.user()?.groups).roles.includes(ROLE.hrStaff));
  protected readonly only = computed(() => !this.rows.some((m) => this.modules.modules().has(m[0])));
  protected has(m: string): boolean { return this.modules.modules().has(m); }
  constructor() { void this.load(); }
  protected async load(): Promise<void> {
    this.state.set('loading');
    const f = await this.svc.read();
    if (!f) return this.state.set('failed');
    this.facts.set(f);
    this.state.set('ready');
  }
}
