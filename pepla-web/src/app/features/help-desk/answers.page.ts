import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { CompanyService } from '../../core/company.service';
import { HelpDeskAnswersService, type AnswerList, type HelpTopic, type ListedAnswer } from '../../core/help-desk-answers.service';
import {
  PpButton, PpCell, PpDropdownMenu, PpEmptyState, PpField, PpIcon, PpLink, PpLozenge, PpMenuItem, PpPageHeader, PpPageHeaderActions, PpPagination, PpSearch, PpSectionMessage, PpSectionMessageActions, PpSelect,
  PpSkeleton, PpSkeletonGroup, PpTableDirective, PpTableWrap, PpTabs, formatDate, type IconName, type Option,
} from '../../ds';

const KIND: Record<string, { word: string; icon: IconName }> = { question: { word: 'Question', icon: 'circle-help' }, article: { word: 'Article', icon: 'notebook-pen' }, document: { word: 'Document', icon: 'file-text' }, link: { word: 'Link', icon: 'external-link' } };

/** NH-461 (HD-04), everything staff can find, and the drafts. */
@Component({
  selector: 'app-hd-answers',
  imports: [PpButton, PpCell, PpDropdownMenu, PpEmptyState, PpField, PpIcon, PpLink, PpLozenge, PpMenuItem, PpPageHeader, PpPageHeaderActions, PpPagination, PpSearch, PpSectionMessage, PpSectionMessageActions, PpSelect, PpSkeleton, PpSkeletonGroup, PpTableDirective, PpTableWrap, PpTabs, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pp-stack pp-gap-300">
      <pp-page-header heading="Company answers" [description]="line()">
        @if (!paused()) {
          <pp-page-header-actions>
            <pp-dropdown-menu label="Add" text="Add">
              <a ppMenuItem routerLink="/help-desk/answers/new/question">Question and answer</a>
              <a ppMenuItem routerLink="/help-desk/answers/new/article">Write an article</a>
              <a ppMenuItem routerLink="/help-desk/answers/new/link">Add a link</a>
              <a ppMenuItem routerLink="/help-desk/answers/spreadsheet">Upload a spreadsheet</a>
            </pp-dropdown-menu>
            <a ppButton icon="upload" routerLink="/help-desk/answers/new/document">Upload</a>
          </pp-page-header-actions>
        }
        <pp-tabs label="Kind of answer" [tabs]="tabs()" [selected]="f('kind') || 'all'" (selectedChange)="go({ kind: $event === 'all' ? null : $event })" />
      </pp-page-header>
      <div class="pp-inline pp-inline--bottom pp-gap-200">
        <pp-search label="Search" placeholder="Words in the answer" [value]="f('q')" (valueChange)="typed($event)" />
        <pp-field label="Topic"><pp-select [options]="topicOptions()" [value]="f('topic')" (valueChange)="go({ topic: $event || null })" /></pp-field>
        <pp-field label="Status"><pp-select [options]="states" [value]="f('state')" (valueChange)="go({ state: $event || null })" /></pp-field>
      </div>
      @switch (state()) {
        @case ('failed') { <pp-section-message tone="danger" heading="Something went wrong"><pp-section-message-actions><button ppButton type="button" (click)="load()">Try again</button></pp-section-message-actions></pp-section-message> }
        @case ('loading') { <pp-skeleton-group label="Loading" class="pp-stack pp-gap-150"><pp-skeleton shape="text" /><pp-skeleton shape="text" /></pp-skeleton-group> }
        @default {
          @if (!answer()?.total) { <pp-empty-state [compact]="true" heading="No answers" /> }
          @else {
            <pp-table-wrap>
              <table ppTable [stack]="true">
                <caption>Company answers</caption>
                <thead><tr><th scope="col">Title</th><th scope="col">Kind</th><th scope="col">Topic</th><th scope="col">Who sees it</th><th scope="col">Confirmed</th><th scope="col">Status</th></tr></thead>
                <tbody>
                  @for (i of answer()!.items; track i.id) {
                    <tr>
                      <td ppCell><span class="pp-inline pp-gap-100"><svg [ppIcon]="kind(i).icon" /><a ppLink [routerLink]="['/help-desk/answers', i.id]">{{ i.title }}</a></span></td>
                      <td ppCell label="Kind">{{ kind(i).word }}</td>
                      <td ppCell label="Topic">{{ topicName(i.topic_id) }}</td>
                      <td ppCell label="Who sees it">{{ i.audience.kind === 'all' ? 'Everyone' : i.audience.kind === 'hr' ? 'Only HR' : i.audience.department }}</td>
                      <td ppCell label="Confirmed">{{ i.state === 'PUBLISHED' && i.confirmed_at ? day(i.confirmed_at) : 'Not yet' }}</td>
                      <td ppCell label="Status">@if (i.state !== 'PUBLISHED') {<pp-lozenge>Draft</pp-lozenge>} @else if (i.due) {<pp-lozenge status="warning" icon="clock">Check again</pp-lozenge>} @else {Published}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </pp-table-wrap>
            <pp-pagination noun="answers" [total]="answer()!.total" [pageSize]="answer()!.page_size" [page]="answer()!.page" urlParam="page" />
          }
        }
      }
    </div>
  `,
})
export class AnswersPage {
  private readonly api = inject(HelpDeskAnswersService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  protected readonly paused = inject(CompanyService).paused;
  protected readonly state = signal<'loading' | 'ready' | 'failed'>('loading');
  protected readonly answer = signal<AnswerList | null>(null);
  private readonly topics = signal<HelpTopic[]>([]);
  private readonly filters = signal<Record<string, string>>({});
  protected readonly states: Option[] = [{ value: '', label: 'Published and drafts' }, { value: 'published', label: 'Published' }, { value: 'draft', label: 'Draft' }, { value: 'due', label: 'Check again' }];
  protected readonly topicOptions = computed<Option[]>(() => [{ value: '', label: 'All topics' }, ...this.topics().map((t) => ({ value: t.id, label: t.name }))]);
  protected readonly line = computed(() => { const a = this.answer(); return a ? `What employees find when they search. ${a.published} published, ${a.drafts} ${a.drafts === 1 ? 'draft' : 'drafts'}.` : undefined; });
  protected readonly tabs = computed(() => ([['all', 'All'], ['question', 'Questions and answers'], ['article', 'Articles'], ['document', 'Documents'], ['link', 'Links']] as const).map(([id, label]) => ({ id, label, count: this.answer()?.counts[id] })));
  private timer: ReturnType<typeof setTimeout> | undefined;
  private turn = 0;

  constructor() {
    const sub = this.route.queryParamMap.subscribe((m) => {
      this.filters.set(Object.fromEntries(['kind', 'topic', 'state', 'q', 'page'].map((k) => [k, m.get(k) ?? ''])));
      void this.load();
    });
    inject(DestroyRef).onDestroy(() => { sub.unsubscribe(); clearTimeout(this.timer); });
  }
  protected f(k: string): string { return this.filters()[k] ?? ''; }
  protected async load(): Promise<void> {
    const turn = ++this.turn;
    this.state.set('loading');
    try {
      const [a, topics] = await Promise.all([this.api.list(this.filters()), this.topics().length ? this.topics() : this.api.topics()]);
      if (turn !== this.turn) return;
      this.topics.set(topics);
      this.answer.set(a);
      this.state.set('ready');
    } catch { if (turn === this.turn) this.state.set('failed'); }
  }
  protected go(change: Record<string, string | null>) { void this.router.navigate([], { relativeTo: this.route, queryParams: { ...change, page: null }, queryParamsHandling: 'merge' }); }
  protected typed(v: string) { clearTimeout(this.timer); this.timer = setTimeout(() => this.go({ q: v.trim() ? v : null }), 300); }
  protected kind(i: ListedAnswer) { return KIND[i.kind] ?? KIND['article']!; }
  protected topicName(id: string) { return this.topics().find((t) => t.id === id)?.name ?? ''; }
  protected day(d: string) { return formatDate(d, { year: true }); }
}
