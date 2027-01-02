import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { HelpDeskTodayService } from '../../core/help-desk-today.service';
import { ROLE, rolesOf } from '../../core/roles';
import { HrQuestionsService, TAB, type Tab, type HrLine, type HrList } from '../../core/hr-questions.service';
import {
  PpAvatar, PpButton, PpCell, PpEmptyState, PpField, PpInlineMessage, PpLink, PpLozenge, PpPageHeader, PpPageHeaderActions, PpPagination, PpSearch, PpSectionMessage, PpSectionMessageActions, PpSelect, PpSkeleton, PpSkeletonGroup,
  PpTableDirective, PpTableWrap, PpTabs, type Option,
} from '../../ds';
import { AddQuestionDrawer } from './add-question-drawer';
import { Q, byWords } from './hr-question-words';
import { shortDay, todayHere } from './question-parts';

/** NH-466 (HD-09), all the questions. */
@Component({
  selector: 'app-hd-questions',
  imports: [AddQuestionDrawer, PpAvatar, PpButton, PpCell, PpEmptyState, PpField, PpInlineMessage, PpLink, PpLozenge, PpPageHeader, PpPageHeaderActions, PpPagination, PpSearch, PpSectionMessage, PpSectionMessageActions, PpSelect, PpSkeleton, PpSkeletonGroup, PpTableDirective, PpTableWrap, PpTabs, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pp-stack pp-gap-300">
      <pp-page-header [heading]="w.title" [description]="line()">
        @if (hr) { <pp-page-header-actions><button ppButton icon="plus" type="button" (click)="adding.set(true)">Add a question for someone</button></pp-page-header-actions> }
      </pp-page-header>
      @if (adding()) { <app-hd-add-question (closed)="adding.set(false)" (added)="added()" /> }
      <pp-tabs [label]="w.title" [panel]="false" [tabs]="tabs()" [selected]="tab()" (selectedChange)="go({ tab: $event === 'hr' ? null : $event })" />
      <div class="pp-inline pp-inline--bottom pp-gap-200">
        <pp-search label="Search" placeholder="Name or words" [value]="q()" (valueChange)="typed($event)" />
        <pp-field [label]="w.topic"><pp-select [options]="topicOptions()" [value]="f('topic')" (valueChange)="go({ topic: $event || null })" /></pp-field>
        <pp-field [label]="w.answeredBy"><pp-select [options]="byOptions()" [value]="f('answered_by')" (valueChange)="go({ answered_by: $event || null })" /></pp-field>
      </div>
      @switch (state()) {
        @case ('failed') { <pp-section-message tone="danger" [heading]="w.wrong"><pp-section-message-actions><button ppButton type="button" (click)="load()">{{ w.again }}</button></pp-section-message-actions></pp-section-message> }
        @case ('loading') { <pp-skeleton-group label="Loading" class="pp-stack pp-gap-150"><pp-skeleton shape="text" /><pp-skeleton shape="text" /></pp-skeleton-group> }
        @default {
          @if (!list()!.searched_all) { <pp-inline-message tone="warning">{{ w.cut }}</pp-inline-message> }
          @if (!list()!.questions.length) { <pp-empty-state [compact]="true" [heading]="w.none" /> }
          @else {
            <pp-table-wrap>
              <table ppTable [stack]="true">
                <caption>{{ caption() }}</caption>
                <thead><tr><th scope="col">Question</th><th scope="col">From</th><th scope="col">Topic</th><th scope="col">Answered by</th><th scope="col">Asked</th><th scope="col">{{ last() }}</th></tr></thead>
                <tbody>
                  @for (i of list()!.questions; track i.id) {
                    <tr>
                      <td ppCell><span class="pp-inline pp-gap-100"><a ppLink [routerLink]="['/help-desk/questions', i.id]">{{ i.title || w.title }}</a>@if (i.limited) {<pp-lozenge icon="lock">{{ w.limited }}</pp-lozenge>}</span></td>
                      <td ppCell label="From"><span class="pp-inline pp-gap-100">@if (i.from) {<pp-avatar size="small" [name]="i.from" [decorative]="true" />}{{ i.from }}</span></td>
                      <td ppCell label="Topic">{{ i.topic?.name ?? w.noTopic }}</td>
                      <td ppCell label="Answered by">{{ by(i.answered_by) }}</td>
                      <td ppCell label="Asked">{{ day(i.asked_at) }}</td>
                      <td ppCell [label]="last()">
                        @if (tab() !== 'hr') { {{ day(i.changed_at) }} }
                        @else if (i.late_days > 0) { <pp-lozenge status="danger" icon="clock-alert">{{ w.late(i.late_days) }}</pp-lozenge> }
                        @else if (isToday(i)) { <pp-lozenge status="warning" icon="clock">{{ w.today }}</pp-lozenge> }
                        @else { {{ day(i.reply_by) }} }
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </pp-table-wrap>
            @if (list()!.total > list()!.page_size) { <pp-pagination noun="questions" [total]="list()!.total" [pageSize]="list()!.page_size" [page]="list()!.page" urlParam="page" /> }
          }
        }
      }
    </div>
  `,
  styles: ':host, td { overflow-wrap: anywhere; } td .pp-inline, td .pp-link { min-width: 0; }',
})
export class QuestionsPage {
  private readonly api = inject(HrQuestionsService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly today = inject(HelpDeskTodayService);
  protected readonly hr = rolesOf(inject(AuthService).user()?.groups).roles.includes(ROLE.hrStaff);
  protected readonly adding = signal(false);
  protected readonly w = Q;
  protected readonly by = byWords;
  protected readonly day = shortDay;
  protected readonly state = signal<'loading' | 'ready' | 'failed'>('loading');
  protected readonly list = signal<HrList | null>(null);
  private readonly params = signal<Record<string, string>>({});
  /** The typed words stay in this page's memory, never in the address. */
  protected readonly q = signal('');
  protected readonly tab = computed(() => (([TAB.employee, TAB.closed] as string[]).includes(this.f('tab')) ? this.f('tab') : TAB.hr));
  protected readonly last = computed(() => ({ hr: 'Reply by', employee: Q.lastMessage, closed: Q.closed })[this.tab()]!);
  protected readonly caption = computed(() => ({ hr: 'Questions waiting for HR', employee: 'Questions waiting for the employee', closed: 'Closed questions' })[this.tab()]!);
  private many(n: number) { return this.list()?.capped && n >= 2000 ? '2,000+' : String(n); }
  protected readonly line = computed(() => { const l = this.list(); return l ? `${this.many(l.counts.hr)} waiting for HR` : undefined; });
  protected readonly tabs = computed(() => {
    const c = this.list()?.counts;
    const one = (id: Exclude<Tab, 'closed'>, label: string) => (c && this.list()!.capped && c[id] >= 2000 ? { id, label: `${label} 2,000+` } : { id, label, count: c?.[id] });
    return [one(TAB.hr, 'Waiting for HR'), one(TAB.employee, 'Waiting for the employee'), { id: 'closed', label: Q.closed }];
  });
  protected readonly topicOptions = computed<Option[]>(() => [{ value: '', label: Q.allTopics }, ...(this.list()?.choices.topics ?? []).map((t) => ({ value: t.id, label: t.name ?? Q.noTopic }))]);
  protected readonly byOptions = computed<Option[]>(() => [{ value: '', label: Q.anyone }, ...(this.list()?.choices.answered_by ?? []).map((a) => ({ value: `${a.kind}:${a.id}`, label: a.name ?? Q.nobody }))]);
  private timer: ReturnType<typeof setTimeout> | undefined;
  private turn = 0;

  constructor() {
    const sub = this.route.queryParamMap.subscribe((m) => { this.params.set(Object.fromEntries(['tab', 'topic', 'answered_by', 'page'].map((k) => [k, m.get(k) ?? '']))); void this.load(); });
    inject(DestroyRef).onDestroy(() => { sub.unsubscribe(); clearTimeout(this.timer); this.turn++; });
  }
  protected added(): void { void this.load(); void this.today.refresh(); }
  protected f(k: string): string { return this.params()[k] ?? ''; }
  protected isToday(i: HrLine) { return i.reply_by?.slice(0, 10) === todayHere(); }
  protected async load(): Promise<void> {
    const turn = ++this.turn;
    this.state.set('loading');
    try {
      const l = await this.api.list({ ...this.params(), q: this.q() });
      if (turn !== this.turn) return;
      this.list.set(l);
      this.state.set('ready');
    } catch { if (turn === this.turn) this.state.set('failed'); }
  }
  protected go(change: Record<string, string | null>) { return this.router.navigate([], { relativeTo: this.route, queryParams: { ...change, page: null }, queryParamsHandling: 'merge' }); }
  protected typed(v: string) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      const next = [...v.trim()].length < 2 ? '' : v.trim().slice(0, 60);
      if (next === this.q()) return;
      this.q.set(next);
      if (this.f('page')) void this.go({}); else void this.load();
    }, 300);
  }
}
