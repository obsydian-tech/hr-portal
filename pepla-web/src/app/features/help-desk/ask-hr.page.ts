import { Location } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink, type ParamMap } from '@angular/router';
import { CompanyTitle } from '../../core/company-title';
import { HelpDeskAskService, NO_RECORD_LINE, handedTo, isNoRecord, safeUrl, sastDay, type AskFound, type AskHome, type AskRow, type Handed } from '../../core/help-desk-ask.service';
import { PpButton, PpButtonGroup, PpCard, PpEmptyState, PpIcon, PpLink, PpPageHeader, PpSearch, PpSectionMessage, PpSectionMessageActions, type IconName } from '../../ds';

const LABEL = 'What do you need help with?';
const ICONS: Record<string, IconName> = { leave: 'calendar-days', pay: 'landmark', letters: 'file-text', details: 'id-card', hours: 'clock', private: 'shield' };
const KIND: Record<string, { word: string; icon: IconName }> = {
  question: { word: 'Question and answer', icon: 'circle-help' }, article: { word: 'Article', icon: 'notebook-pen' }, document: { word: 'Document', icon: 'file-text' }, link: { word: 'Link, opens another website', icon: 'external-link' },
};
/** A search waits this long after the last key, and only from this many characters; Enter does not wait. */
const WAIT = 2_000;
const FROM = 3;
/** Marks the page's own move to its results, so the box keeps what is being typed. */
const OWN = 'ask-hr-results';
/** What the server takes: the first 100 characters, never half a picture sign. */
const sent = (words: string) => [...words.trim()].slice(0, 100).join('').trim();

/** NH-462 (HD-05): Ask HR. The home page, what a search finds (?view=answers) and one topic (?topic=). The typed words are never in the address. */
@Component({
  selector: 'app-hd-ask-hr',
  imports: [PpButton, PpButtonGroup, PpCard, PpEmptyState, PpIcon, PpLink, PpPageHeader, PpSearch, PpSectionMessage, PpSectionMessageActions, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: ':host ::ng-deep h1, :host ::ng-deep h2, :host ::ng-deep p, :host ::ng-deep a, :host ::ng-deep span { overflow-wrap: anywhere; min-width: 0; }',
  template: `
    <div class="pp-stack pp-gap-200">
      <pp-page-header [heading]="heading()" [description]="welcome()" [breadcrumbs]="view() === 'topic' && found()?.topic ? crumbs : []" />
      @if (state() === 'no-record') { <pp-empty-state [heading]="noRecord" /> } @else {
      <pp-search label="What do you need help with?" [placeholder]="example()" [value]="words()" [busy]="view() === 'results' && state() === 'loading'" (valueChange)="typed($event)" (keydown.enter)="send()" />
      @if (state() === 'failed') {
        <pp-section-message tone="danger" heading="Something went wrong"><pp-section-message-actions><button ppButton type="button" (click)="retry()">Try again</button></pp-section-message-actions></pp-section-message>
      }
      @if (view() === 'home') {
        @if (home(); as h) {
          @if (h.often.length) {
            <pp-card heading="People often ask" [level]="2">
              <div class="pp-stack pp-gap-150">
                @for (q of h.often; track q.id) { <div><a ppLink [routerLink]="['/ask-hr/answers', q.id]" [state]="handed()">{{ q.title }}</a></div> }
              </div>
            </pp-card>
          }
          <pp-card heading="Topics" [level]="2">
            <div class="pp-stack pp-gap-050">
              @for (t of topics(); track t.id) {
                <div><a ppLink [icon]="icon(t.id)" [routerLink]="t.id === 'private' ? '/ask-hr/private' : '/ask-hr'" [queryParams]="t.id === 'private' ? null : { topic: t.id }">{{ t.name }}</a></div>
              }
              @if (topics().length < h.topics.length) { <div><button ppButton type="button" appearance="subtle" icon="layout-grid" (click)="showAll()">See all {{ h.topics.length }} topics</button></div> }
            </div>
          </pp-card>
        }
        <pp-button-group [stackPhone]="true">
          <a ppButton appearance="primary" routerLink="/ask-hr/new" [state]="handed()">Ask HR a question</a>
          <a ppButton routerLink="/ask-hr/private">Something private</a>
        </pp-button-group>
      } @else {
        @if (found(); as f) {
          @if (view() === 'results') { <p class="pp-text" role="status">{{ count(f.total) }}</p> }
          @if (f.total) {
            @for (r of f.items; track r.id) {
              <pp-card>
                <div class="pp-stack pp-gap-100">
                  <div class="pp-inline pp-gap-100">
                    <svg [ppIcon]="kind(r).icon" />
                    @if (r.kind !== 'link') { <a ppLink [routerLink]="['/ask-hr/answers', r.id]" [queryParams]="r.kind === 'document' && r.page ? { page: r.page } : null" [state]="handed()">{{ r.title }}</a> }
                    @else if (url(r); as href) { <a ppLink [standalone]="true" [external]="true" [href]="href">{{ r.title }}</a> }
                    @else { <span>{{ r.title }}</span> }
                  </div>
                  <p class="pp-text">{{ kind(r).word }}{{ r.kind === 'document' && r.page ? ', page ' + r.page : '' }}</p>
                  @if (r.text) { <p class="pp-text">{{ r.text }}</p> }
                  @if (r.confirmed_by_name && r.confirmed_at) { <p class="pp-text">{{ r.kind === 'link' ? 'Checked' : 'Confirmed' }} by {{ r.confirmed_by_name }}, {{ day(r.confirmed_at) }}</p> }
                </div>
              </pp-card>
            }
          } @else if (view() === 'results') {
            <p class="pp-text">No answer for this yet</p>
            <p class="pp-text">Send it to HR. Your words are already filled in on the next page.</p>
          } @else {
            <p class="pp-text">No answers</p>
          }
          @if (f.total) {
            <div class="pp-stack pp-gap-100">
              <p class="pp-text">Not what you need?</p>
              <p class="pp-text">{{ view() === 'results' ? 'HR can answer you directly. We keep the words you typed.' : 'HR can answer you directly.' }}</p>
            </div>
          }
        }
        @if (state() !== 'loading') { <div><a ppButton appearance="primary" routerLink="/ask-hr/new" [state]="handed()">Ask HR a question</a></div> }
      }
      }
    </div>
  `,
})
export class AskHrPage {
  private readonly api = inject(HelpDeskAskService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly title = inject(CompanyTitle);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  protected readonly view = signal<'home' | 'results' | 'topic'>('home');
  protected readonly state = signal<'loading' | 'ready' | 'failed' | 'no-record'>('loading');
  protected readonly noRecord = NO_RECORD_LINE;
  protected readonly words = signal('');
  protected readonly home = signal<AskHome | null>(null);
  protected readonly found = signal<AskFound | null>(null);
  private readonly expanded = signal(false);
  private readonly topicId = signal<string | null>(null);
  protected readonly crumbs = [{ label: 'Ask HR', link: '/ask-hr' }];
  private lastQ = '';
  private turn = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  protected readonly heading = computed(() => (this.view() === 'topic' && this.found()?.topic?.name) || 'Ask HR');
  protected readonly welcome = computed(() => (this.view() === 'home' ? this.home()?.welcome : undefined));
  protected readonly example = computed(() => (this.view() === 'home' && this.home()?.topics.some((t) => t.id === 'leave') ? 'Try: annual leave' : LABEL));
  /** Six or fewer are all shown; more, the first five until "See all". */
  protected readonly topics = computed(() => { const all = this.home()?.topics ?? []; return this.expanded() || all.length <= 6 ? all : all.slice(0, 5); });
  protected readonly handed = computed(() => ({ helpDesk: this.entry(this.words()) }));

  constructor() {
    const sub = this.route.queryParamMap.subscribe((params) => this.show(params));
    inject(DestroyRef).onDestroy(() => { sub.unsubscribe(); clearTimeout(this.timer); this.turn++; });
  }

  private entry(words: string): Handed {
    return { sub: this.api.sub() ?? '', words: words.trim() ? words : '', topic_id: this.view() === 'topic' ? this.topicId() : null, after_item: null };
  }

  /** The address has changed, by a link, Back, a reload or the page's own move to its results. */
  private show(params: ParamMap): void {
    const nav = this.router.currentNavigation();
    const own = nav?.extras.info === OWN;
    clearTimeout(this.timer);
    const topic = params.get('topic');
    if (params.get('view') === 'answers') {
      const kept = handedTo(nav?.extras.state ?? history.state, this.api.sub())?.words ?? '';
      if (sent(kept)) {
        if (!own) this.words.set(kept);
        this.view.set('results');
        void this.search(sent(kept));
        if (!own) this.keep(this.words());
        return;
      }
    }
    if (!own) this.words.set('');
    if (topic !== null && params.get('view') === null) void this.openTopic(topic);
    else void this.openHome();
  }

  private async openHome(): Promise<void> {
    const turn = ++this.turn;
    this.view.set('home');
    this.found.set(null);
    this.lastQ = '';
    this.title.setPage('Ask HR');
    const kept = this.api.peek<AskHome>('home');
    if (kept) { this.home.set(kept); this.state.set('ready'); return; }
    this.home.set(null);
    this.state.set('loading');
    try {
      const home = await this.api.home();
      if (turn !== this.turn) return;
      this.home.set(home);
      this.state.set('ready');
    } catch (e) { if (turn === this.turn) this.state.set(isNoRecord(e) ? 'no-record' : 'failed'); }
  }

  private async search(q: string): Promise<void> {
    const turn = ++this.turn;
    this.lastQ = q;
    this.title.setPage('Ask HR');
    await this.load(turn, this.api.peek<AskFound>(`q:${q}`), () => this.api.search(q));
  }

  private async openTopic(id: string): Promise<void> {
    const turn = ++this.turn;
    this.view.set('topic');
    this.topicId.set(id);
    this.lastQ = '';
    this.found.set(null);
    await this.load(turn, this.api.peek<AskFound>(`t:${id}`), () => this.api.topic(id));
    if (turn !== this.turn || this.state() !== 'ready') return;
    const topic = this.found()?.topic;
    // A topic that no longer shows goes back to the home page.
    if (!topic) void this.router.navigate(['/ask-hr'], { replaceUrl: true });
    // After the router has named the page from its address.
    else setTimeout(() => { if (turn === this.turn) this.title.setPage(topic.name); });
  }

  private async load(turn: number, kept: AskFound | null, read: () => Promise<AskFound>): Promise<void> {
    this.found.set(kept);
    this.state.set(kept ? 'ready' : 'loading');
    if (kept) return;
    try {
      const found = await read();
      if (turn !== this.turn) return;
      this.found.set(found);
      this.state.set('ready');
    } catch (e) { if (turn === this.turn) this.state.set(isNoRecord(e) ? 'no-record' : 'failed'); }
  }

  /** Puts the words into this results entry, so Back and a reload bring them back. */
  private keep(words: string): void {
    const write = () => {
      if (this.location.path().startsWith('/ask-hr?view=answers')) this.location.replaceState('/ask-hr', 'view=answers', { ...(history.state as object | null), helpDesk: this.entry(words) });
    };
    write();
    setTimeout(write); // the router writes its own entry once the page is up
  }

  protected typed(value: string): void {
    this.words.set(value);
    clearTimeout(this.timer);
    if (!value) {
      // Clearing the box brings the home page back.
      if (this.view() === 'results' || this.router.currentNavigation()) void this.router.navigate(['/ask-hr'], { replaceUrl: true });
      return;
    }
    this.api.typedAgain(value);
    if ([...sent(value)].length >= FROM) this.timer = setTimeout(() => this.send(), WAIT);
  }

  /** The same words are not sent twice in a row. */
  protected send(): void {
    clearTimeout(this.timer);
    const q = sent(this.words());
    if (!q) return;
    this.api.typedAgain(this.words());
    if (this.route.snapshot.queryParamMap.get('view') !== 'answers') {
      const helpDesk: Handed = { sub: this.api.sub() ?? '', words: this.words(), topic_id: null, after_item: null };
      void this.router.navigate(['/ask-hr'], { queryParams: { view: 'answers' }, state: { helpDesk }, info: OWN });
      return;
    }
    const same = this.view() === 'results' && q === this.lastQ && this.state() !== 'failed';
    this.view.set('results');
    this.keep(this.words());
    if (!same) void this.search(q);
  }

  protected retry(): void {
    if (this.view() === 'home') void this.openHome();
    else if (this.view() === 'topic') void this.openTopic(this.topicId()!);
    else void this.search(this.lastQ);
  }

  protected showAll(): void {
    this.expanded.set(true);
    afterNextRender(() => this.host.nativeElement.querySelectorAll<HTMLElement>('pp-card a[href*="topic="], pp-card a[href="/ask-hr/private"]')[5]?.focus({ preventScroll: true }), { injector: this.injector });
  }

  protected icon(id: string): IconName { return ICONS[id] ?? 'circle-help'; }
  protected kind(r: AskRow) { return KIND[r.kind] ?? KIND['article']!; }
  protected url(r: AskRow) { return safeUrl(r.url); }
  protected day(iso: string) { return sastDay(iso); }
  protected count(total: number) { return total === 0 ? 'No answers' : total === 1 ? '1 answer' : `${total} answers`; }
}
