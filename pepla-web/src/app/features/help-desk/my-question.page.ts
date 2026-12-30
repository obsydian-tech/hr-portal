import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { HelpDeskAskService, NO_RECORD_LINE, isMissing, isNoRecord, type MyOne } from '../../core/help-desk-ask.service';
import { PpButton, PpCard, PpCardBody, PpDescriptionList, PpEmptyState, PpField, PpInlineMessage, PpPageHeader, PpSectionMessage, PpSectionMessageActions, PpSkeleton, PpSkeletonGroup, PpTextarea, PpTimeline, type TimelineEvent } from '../../ds';
import { CHANGED, HdReaders, NOT_SENT, errorOf, longDay, newRequest, said, shortMoment, time, wordsProblem } from './question-parts';

/** NH-465 (HD-08), practice build: "Your question is with HR" once after sending, and one question after that. */
@Component({
  selector: 'app-hd-my-question',
  imports: [HdReaders, PpButton, PpCard, PpCardBody, PpDescriptionList, PpEmptyState, PpField, PpInlineMessage, PpPageHeader, PpSectionMessage, PpSectionMessageActions, PpSkeleton, PpSkeletonGroup, PpTextarea, PpTimeline, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pp-stack pp-gap-300">
      @if (sent(); as q) {
        <pp-page-header heading="Your question is with HR" />
        <pp-section-message tone="success" [heading]="'Sent on ' + day(q.asked_at) + ', ' + clock(q.asked_at)">{{ q.after_send }}</pp-section-message>
        <pp-card [heading]="q.title" [subheading]="q.topic ?? undefined" [level]="2">
          <div ppCardBody>{{ q.messages[0]?.words }}</div>
          @if (q.extra.length) { <pp-description-list layout="stacked" [items]="extra(q)" /> }
        </pp-card>
        <app-hd-readers [readers]="q.readers" />
        <a ppButton size="large" [block]="true" routerLink="/ask-hr/questions">See my questions</a>
      } @else {
        <pp-page-header [heading]="one()?.title || 'My questions'" [description]="one()?.topic ?? undefined" [breadcrumbs]="crumbs" />
        @if (noRecord()) { <pp-empty-state [heading]="noRecordLine" /> } @else if (missing() || failed()) {
          <pp-section-message tone="danger" heading="Something went wrong"><pp-section-message-actions>
            @if (missing()) { <a ppButton routerLink="/ask-hr/questions">My questions</a> } @else { <button ppButton type="button" (click)="load()">Try again</button> }
          </pp-section-message-actions></pp-section-message>
        } @else if (one(); as q) {
          <pp-card heading="Messages" [level]="2"><pp-timeline label="Messages" [events]="events()" />
            @if (q.extra.length) { <pp-description-list layout="stacked" [items]="extra(q)" /> }</pp-card>
          @if (q.after_send) { <p class="pp-text">{{ q.after_send }}</p> }
          @if (q.state === 'EMPLOYEE') {
            <pp-card heading="Is this sorted?" [level]="2"><div class="pp-inline pp-gap-150">
              <button ppButton type="button" size="large" [pressed]="choice() === 'sorted'" (click)="pick('sorted')">Yes, sorted</button>
              <button ppButton type="button" size="large" [pressed]="choice() === 'not_sorted'" (click)="pick('not_sorted')">Not sorted</button>
            </div></pp-card>
          }
          <app-hd-readers [readers]="q.readers" />
          <pp-field label="Write back to HR" [optional]="q.state === 'EMPLOYEE'" [error]="problem()"><textarea ppTextarea rows="3" autocomplete="off" [value]="words()" (input)="words.set($any($event.target).value)"></textarea></pp-field>
          @if (note(); as n) { <pp-inline-message tone="error" role="alert">{{ n }}</pp-inline-message> }
          <div><button ppButton type="button" size="large" [busy]="busy()" (click)="send()">Send</button></div>
        } @else {
          <pp-skeleton-group label="Loading" class="pp-stack pp-gap-150"><pp-skeleton shape="text" /><pp-skeleton shape="text" /></pp-skeleton-group>
        }
      }
    </div>
  `,
  styles: '.pp-button { box-sizing: border-box; } :host { overflow-wrap: anywhere; } .pp-stack > *, .pp-text { overflow-wrap: anywhere; min-width: 0; } [ppCardBody], :host ::ng-deep .pp-timeline__quote { white-space: pre-line; overflow-wrap: anywhere; }',
})
export class MyQuestionPage {
  private readonly api = inject(HelpDeskAskService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly crumbs = [{ label: 'My questions', link: '/ask-hr/questions' }];
  protected readonly day = longDay;
  protected readonly clock = time;
  protected readonly sent = signal<MyOne | null>(null);
  protected readonly one = signal<MyOne | null>(null);
  protected readonly missing = signal(false);
  protected readonly failed = signal(false);
  protected readonly noRecord = signal(false);
  protected readonly noRecordLine = NO_RECORD_LINE;
  protected readonly busy = signal(false);
  protected readonly words = signal('');
  protected readonly choice = signal<'sorted' | 'not_sorted' | null>(null);
  protected readonly note = signal<string | null>(null);
  protected readonly problem = signal<string | null>(null);
  private request = { of: '', id: '' };
  private id = '';
  private turn = 0;
  protected readonly events = computed<TimelineEvent[]>(() => (this.one()?.messages ?? []).map((m) => ({ actor: m.name ?? 'HR', summary: m.side === 'asker' ? 'asked' : 'replied', quote: m.words, when: shortMoment(m.at), at: m.at ?? '', exact: shortMoment(m.at) })));

  constructor() {
    const sub = inject(ActivatedRoute).paramMap.subscribe((m) => {
      this.id = m.get('id') ?? '';
      this.one.set(null);
      this.words.set('');
      this.choice.set(null);
      const { helpDeskSent, ...rest } = (history.state ?? {}) as { helpDeskSent?: MyOne };
      if (helpDeskSent?.id === this.id) {
        this.sent.set(helpDeskSent);
        history.replaceState(rest, '');
        setTimeout(() => { const h = this.host.nativeElement.querySelector<HTMLElement>('h1'); h?.setAttribute('tabindex', '-1'); h?.focus(); });
      } else { this.sent.set(null); void this.load(); }
    });
    inject(DestroyRef).onDestroy(() => { sub.unsubscribe(); this.turn++; });
  }
  protected extra(q: MyOne) { return q.extra.map((e) => ({ term: e.label, value: said(e) })); }
  protected async load(): Promise<void> {
    const turn = ++this.turn;
    this.failed.set(false);
    this.missing.set(false);
    this.noRecord.set(false);
    try { const q = await this.api.question(this.id); if (turn === this.turn) this.one.set(q); } catch (e) { if (turn === this.turn) { this.one.set(null); (isMissing(e) ? this.missing : isNoRecord(e) ? this.noRecord : this.failed).set(true); } }
  }
  protected pick(c: 'sorted' | 'not_sorted') { this.choice.set(c); this.problem.set(null); }
  protected async send(): Promise<void> {
    const q = this.one();
    if (!q || this.busy()) return;
    const words = this.words().trim();
    const choice = q.state === 'EMPLOYEE' ? this.choice() : null;
    const p = wordsProblem(words);
    if (p && (words || !choice)) { this.problem.set(p); setTimeout(() => this.host.nativeElement.querySelector<HTMLElement>('textarea')?.focus()); return; }
    this.problem.set(null);
    this.note.set(null);
    const of = JSON.stringify([choice, words]);
    if (this.request.of !== of) this.request = { of, id: newRequest() };
    this.busy.set(true);
    try {
      const body = { request_id: this.request.id, ...(words ? { words, seen: q.seen } : {}) };
      const next = choice ? await this.api.outcome(q.id, { ...body, outcome: choice, ...(choice === 'sorted' ? { version: q.version ?? 0 } : {}) }) : await this.api.reply(q.id, { ...body, words, seen: q.seen });
      this.one.set(next);
      this.words.set('');
      this.choice.set(null);
      this.request = { of: '', id: '' };
    } catch (e) {
      const { status, error } = errorOf(e);
      if (status === 409 && error === 'REQUEST_USED') this.request = { of: '', id: '' };
      if (status === 409 && error !== 'REQUEST_USED') { this.note.set(CHANGED); await this.load(); } else this.note.set(isNoRecord(e) ? NO_RECORD_LINE : NOT_SENT);
    }
    this.busy.set(false);
  }
}
