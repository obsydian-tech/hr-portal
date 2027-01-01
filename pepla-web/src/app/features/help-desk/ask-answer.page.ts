import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { CompanyTitle } from '../../core/company-title';
import { openFile } from './open-file';
import { HelpDeskAskService, NO_RECORD_LINE, handedTo, isNoRecord, safeUrl, sastDay, type AskOne, type Handed } from '../../core/help-desk-ask.service';
import { PpButton, PpButtonGroup, PpCard, PpEmptyState, PpInlineMessage, PpLink, PpPageHeader, PpSectionMessage, PpSectionMessageActions, type Crumb } from '../../ds';

/** NH-462 (HD-05): one answer. Text from HR is shown as text, never as page code. */
@Component({
  selector: 'app-hd-ask-answer',
  imports: [PpButton, PpButtonGroup, PpCard, PpEmptyState, PpInlineMessage, PpLink, PpPageHeader, PpSectionMessage, PpSectionMessageActions, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: ':host ::ng-deep h1, :host ::ng-deep p, :host ::ng-deep a, :host ::ng-deep span { overflow-wrap: anywhere; min-width: 0; } .pp-stack > p { white-space: pre-line; }',
  template: `
    <div class="pp-stack pp-gap-300">
      <pp-page-header [heading]="answer()?.title ?? 'Ask HR'" [breadcrumbs]="crumbs()" />
      @switch (state()) {
        @case ('failed') { <pp-section-message tone="danger" heading="Something went wrong"><pp-section-message-actions><button ppButton type="button" (click)="load()">Try again</button></pp-section-message-actions></pp-section-message> }
        @case ('no-record') { <pp-empty-state [heading]="noRecord" /> }
        @case ('missing') {
          <p class="pp-text">No answers</p>
          <div><a ppButton appearance="primary" routerLink="/ask-hr/new" [state]="handed()">Ask HR a question</a></div>
        }
        @case ('ready') {
          @if (answer(); as a) {
            <div class="pp-stack pp-gap-200">
              @for (p of paragraphs(); track $index) { <p class="pp-text">{{ p }}</p> }
              @if (a.file; as f) {
                <p class="pp-text">{{ f.name }}</p>
                @if (f.pages) { <p class="pp-text">{{ f.pages }} {{ f.pages === 1 ? 'page' : 'pages' }}</p> }
                <div><button ppButton icon="external-link" type="button" [busy]="opening()" (click)="openIt()">Open document</button></div>
                @if (openFailed()) { <pp-inline-message tone="error">The document could not be opened. Try again.</pp-inline-message> }
                @if (fileUrl(); as link) { <p class="pp-text">If no new tab opened, use this link. <a ppLink [href]="link" target="_blank" rel="noopener noreferrer">Open the file</a></p> }
              }
              @if (a.kind === 'link') {
                <p class="pp-text">{{ a.summary }}</p>
                @if (url(); as href) { <div><a ppLink [standalone]="true" [external]="true" [href]="href">{{ a.title }}</a></div> }
              }
            </div>
            @if (a.confirmed_by_name && a.confirmed_at) {
              <p class="pp-text">{{ a.kind === 'link' ? 'Checked' : 'Confirmed' }} by {{ a.confirmed_by_name }}{{ a.kind === 'link' ? '' : ' in HR' }}, {{ day(a.confirmed_at) }}</p>
            }
            <pp-card heading="Did this answer your question?" [level]="2">
              <div class="pp-stack pp-gap-150">
                <pp-button-group>
                  <button ppButton type="button" [pressed]="yes()" (click)="sayYes()">Yes</button>
                  <a ppButton routerLink="/ask-hr/new" [state]="after()">No, ask HR</a>
                </pp-button-group>
                <div role="status">@if (thanked()) { <p class="pp-text">Thanks for letting us know.</p> }</div>
                @if (yesFailed(); as f) { <p class="pp-text" role="alert">{{ f }}</p> }
              </div>
            </pp-card>
          }
        }
      }
    </div>
  `,
})
export class AskAnswerPage {
  private readonly api = inject(HelpDeskAskService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly title = inject(CompanyTitle);

  protected readonly state = signal<'loading' | 'ready' | 'missing' | 'failed' | 'no-record'>('loading');
  protected readonly noRecord = NO_RECORD_LINE;
  protected readonly answer = signal<AskOne | null>(null);
  protected readonly yes = signal(false);
  protected readonly yesFailed = signal<string | null>(null);
  /** NH-518: set once the save has come back; the line sits in a status region that is always on the page so it is announced. */
  protected readonly thanked = signal(false);
  protected readonly opening = signal(false);
  protected readonly openFailed = signal(false);
  protected readonly fileUrl = signal<string | null>(null);
  private page: number | null = null;
  /** What came with the person from the results or the topic. */
  private came: Handed | null = null;
  private id = '';
  private turn = 0;

  protected readonly paragraphs = computed(() => (this.answer()?.words ?? '').replace(/\r\n?/g, '\n').split(/\n[ \t]*\n/).map((p) => p.trim()).filter(Boolean));
  protected readonly url = computed(() => safeUrl(this.answer()?.url));
  protected readonly crumbs = computed<Crumb[]>(() => {
    const topic = this.answer()?.topic;
    // A tree, not text: as text "?topic=" would become part of the address.
    const to = topic ? (this.router.createUrlTree(['/ask-hr'], { queryParams: { topic: topic.id } }) as unknown as string) : '';
    return [{ label: 'Ask HR', link: '/ask-hr' }, ...(topic ? [{ label: topic.name, link: to }] : [])];
  });
  protected readonly handed = signal<{ helpDesk: Handed } | undefined>(undefined);
  protected readonly after = computed(() => {
    const a = this.answer();
    return { helpDesk: { sub: this.api.sub() ?? '', words: this.came?.words ?? '', topic_id: a?.topic?.id ?? null, after_item: a?.id ?? null } };
  });

  constructor() {
    const sub = this.route.paramMap.subscribe((params) => {
      this.id = params.get('id') ?? '';
      const n = Number(this.route.snapshot.queryParamMap.get('page'));
      this.page = Number.isInteger(n) && n > 0 ? n : null;
      this.came = handedTo(this.router.currentNavigation()?.extras.state ?? history.state, this.api.sub());
      this.handed.set({ helpDesk: { sub: this.api.sub() ?? '', words: this.came?.words ?? '', topic_id: null, after_item: null } });
      void this.load();
    });
    inject(DestroyRef).onDestroy(() => { sub.unsubscribe(); this.turn++; });
  }

  protected async load(): Promise<void> {
    const turn = ++this.turn;
    this.answer.set(null);
    this.yes.set(false);
    this.thanked.set(false);
    this.yesFailed.set(null);
    this.openFailed.set(false);
    this.fileUrl.set(null);
    this.state.set('loading');
    try {
      const answer = await this.api.open(this.id);
      if (turn !== this.turn) return;
      this.answer.set(answer);
      this.state.set('ready');
      setTimeout(() => { if (turn === this.turn) this.title.setPage(answer.title); });
    } catch (e) {
      // Missing, taken off, for others and another company's are one 404 and one page.
      if (turn === this.turn) this.state.set(e instanceof HttpErrorResponse && e.status === 404 ? 'missing' : isNoRecord(e) ? 'no-record' : 'failed');
    }
  }

  protected async sayYes(): Promise<void> {
    if (this.yes()) return;
    const turn = this.turn;
    this.yes.set(true);
    this.yesFailed.set(null);
    try { await this.api.helped(this.id); if (turn === this.turn) this.thanked.set(true); } catch (e) {
      if (turn !== this.turn) return;
      this.yes.set(false);
      this.yesFailed.set(isNoRecord(e) ? NO_RECORD_LINE : 'Something went wrong');
    }
  }

  protected async openIt(): Promise<void> {
    const a = this.answer();
    if (!a?.file || this.opening()) return;
    this.opening.set(true);
    this.openFailed.set(false);
    this.fileUrl.set(null);
    const hash = a.file.type === 'application/pdf' && this.page ? `#page=${this.page}` : '';
    try { this.fileUrl.set(await openFile(() => this.api.fileLink(a.id), hash)); } catch { this.openFailed.set(true); } finally { this.opening.set(false); }
  }
  protected day(iso: string) { return sastDay(iso); }
}
