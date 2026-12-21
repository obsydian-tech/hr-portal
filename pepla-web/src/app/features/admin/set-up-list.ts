import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { PpButton, PpChecklist, PpChecklistRow, PpLozenge } from '../../ds';
import type { SetUpFacts } from '../../core/admin/set-up.service';

/** NH-397: the Company set-up list, on the Set-up page and on Today. */
@Component({
  selector: 'app-set-up-list',
  imports: [RouterLink, PpButton, PpChecklist, PpChecklistRow, PpLozenge],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <pp-checklist heading="Company set-up" [done]="done()" [total]="5">
      @for (r of rows(); track r.label) {
        <li ppChecklistRow [label]="r.label" [state]="r.done ? 'done' : 'open'">
          @if (r.done) { <pp-lozenge status="success">Done</pp-lozenge> }
          @else if (r.button) { <a ppButton [routerLink]="r.go">{{ r.button }}</a> }
        </li>
      }
    </pp-checklist>
    @if (hideable()) { <div><button ppButton type="button" (click)="hide.emit()">Hide this list</button></div> }
  `,
})
export class SetUpList {
  readonly facts = input.required<SetUpFacts>();
  readonly hr = input(false);
  readonly hideable = input(false);
  readonly hide = output<void>();
  protected readonly rows = computed(() => {
    const f = this.facts();
    return [
      { label: 'Set your password', done: true, button: '', go: '' },
      { label: 'Company details', done: f.details, button: 'Start', go: '/admin/company' },
      { label: 'Logo and colour', done: f.logo || f.colour, button: 'Start', go: '/admin/logo-and-colour' },
      { label: 'Invite your team', done: f.people, button: this.hr() ? 'Invite' : '', go: '/hr/people' },
      { label: 'Give someone HR access', done: f.hr, button: 'Start', go: '/admin/users' },
    ];
  });
  protected readonly done = computed(() => this.rows().filter((r) => r.done).length);
}
