import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { HelpDeskAskService, type Handed } from '../../core/help-desk-ask.service';
import { ASK_ENTRY } from '../../core/help-desk-nav';
import { HelpDeskTodayService, type HrReplied } from '../../core/help-desk-today.service';
import { HelpDeskService } from '../../core/help-desk.service';
import { ModulesService } from '../../core/modules.service';
import { allowed } from '../../core/nav';
import { rolesOf } from '../../core/roles';
import { PpButton, PpCard, PpSearch } from '../../ds';

/** NH-467: what HR wrote, and Ask HR, at the top of an employee's Today. Nothing of it is kept in the browser. */
@Component({
  selector: 'app-start-help',
  imports: [PpButton, PpCard, PpSearch, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (open()) {
      <div class="pp-stack pp-gap-200">
        @for (r of replied(); track r.id) {
          <pp-card [heading]="r.kind === 'ask' ? 'HR has a question for you' : 'HR replied'" [level]="2">
            <div class="pp-stack pp-gap-150">
              <p class="pp-text">{{ r.title }}</p>
              <blockquote class="pp-text pp-text--subtle">{{ r.words }}</blockquote>
              <div><a ppButton size="large" [routerLink]="['/ask-hr/questions', r.id]">{{ r.kind === 'ask' ? 'Read the question' : 'Read the reply' }}</a></div>
            </div>
          </pp-card>
        }
        <pp-card heading="Ask HR" [level]="2">
          <pp-search label="What do you need help with?" placeholder="Try: payslip" [value]="words()" (valueChange)="words.set($event)" (keydown.enter)="search()" />
        </pp-card>
      </div>
    }
  `,
  styles: 'a.pp-button { box-sizing: border-box; } blockquote { margin: 0; white-space: pre-line; } :host { display: contents; } .pp-text { overflow-wrap: anywhere; min-width: 0; }',
})
export class StartHelp {
  private readonly auth = inject(AuthService);
  private readonly modules = inject(ModulesService);
  private readonly desk = inject(HelpDeskService);
  private readonly today = inject(HelpDeskTodayService);
  private readonly ask = inject(HelpDeskAskService);
  private readonly router = inject(Router);
  protected readonly words = signal('');
  protected readonly replied = signal<HrReplied[]>([]);
  protected readonly open = computed(() => {
    const { roles, perms } = rolesOf(this.auth.user()?.groups);
    return allowed(ASK_ENTRY, { roles, perms, modules: this.modules.modules(), facts: this.desk.facts() });
  });
  private readonly sub = computed(() => this.auth.user()?.sub ?? null);
  private turn = 0;

  constructor() {
    effect(() => {
      const open = this.open();
      const sub = this.sub();
      untracked(() => {
        const turn = ++this.turn;
        this.replied.set([]);
        // A failure says nothing here: "My questions" has it all.
        if (open && sub) this.today.replied().then((r) => { if (turn === this.turn) this.replied.set(r); }).catch(() => undefined);
      });
    });
    inject(DestroyRef).onDestroy(() => this.turn++);
  }

  protected search(): void {
    const words = this.words();
    if (!words.trim()) { void this.router.navigateByUrl('/ask-hr'); return; }
    const helpDesk: Handed = { sub: this.ask.sub() ?? '', words, topic_id: null, after_item: null };
    void this.router.navigate(['/ask-hr'], { queryParams: { view: 'answers' }, state: { helpDesk } });
  }
}
