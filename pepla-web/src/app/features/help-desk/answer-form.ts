import { ChangeDetectionStrategy, Component, ElementRef, OnInit, computed, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import { CompanyService } from '../../core/company.service';
import { CompanyTitle } from '../../core/company-title';
import { HelpDeskAnswersService, conflict, type Answer, type AnswerContent, type AnswerKind, type HelpTopic } from '../../core/help-desk-answers.service';
import { PpButton, PpField, PpInlineMessage, PpPageHeader, PpRadioGroup, PpSectionMessage, PpSectionMessageActions, PpSelect, PpSkeleton, PpSkeletonGroup, PpTextField, PpTextarea, formatDate, type Option } from '../../ds';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const longDay = (d: string) => `${Number(d.slice(8))} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
const today = () => new Date(Date.now() + 2 * 3600_000).toISOString().slice(0, 10);
const inAYear = () => { const t = today(); return `${Number(t.slice(0, 4)) + 1}${t.slice(4) === '-02-29' ? '-02-28' : t.slice(4)}`; };
const LINES: Partial<Record<AnswerKind, string>> = { article: 'For something that needs more than a short answer.', link: 'For something kept somewhere else, such as SharePoint, Google Drive or a website.' };
const NEW_HEADING: Record<AnswerKind, string> = { question: 'Question and answer', article: 'Write an article', link: 'Add a link' };
type Fields = 'title' | 'words' | 'summary' | 'url' | 'topic_id' | 'department';

/** NH-461 (HD-04), the one form behind a new question, article or link, and behind opening one. */
@Component({
  selector: 'app-hd-answer-form',
  imports: [PpButton, PpField, PpInlineMessage, PpPageHeader, PpRadioGroup, PpSectionMessage, PpSectionMessageActions, PpSelect, PpSkeleton, PpSkeletonGroup, PpTextField, PpTextarea],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pp-stack pp-gap-300">
      <pp-page-header [heading]="heading()" [description]="line()" [breadcrumbs]="crumbs" />
      @switch (state()) {
        @case ('loading') { <pp-skeleton-group label="Loading" class="pp-stack pp-gap-150"><pp-skeleton shape="text" /><pp-skeleton shape="text" /></pp-skeleton-group> }
        @case ('missing') { <pp-section-message tone="danger" heading="Something went wrong" /> }
        @case ('failed') {
          <pp-section-message tone="danger" heading="Something went wrong"><pp-section-message-actions><button ppButton type="button" (click)="load()">Try again</button></pp-section-message-actions></pp-section-message>
        }
        @default {
          @if (changed()) { <pp-inline-message tone="warning" role="status">Someone else changed this. Here is the latest.</pp-inline-message> }
          @if (confirmed()) { <p class="pp-text pp-text--subtle">{{ confirmed() }}</p> }
          <form class="pp-stack pp-gap-300" (submit)="$event.preventDefault()" novalidate>
            @if (kind() === 'link') {
              <pp-field label="Link" [error]="errors().url"><input ppTextField type="url" autocomplete="off" [value]="url()" (input)="url.set($any($event.target).value)" /></pp-field>
              <pp-field label="Title" [error]="errors().title"><input ppTextField autocomplete="off" [value]="title()" (input)="title.set($any($event.target).value)" /></pp-field>
              <pp-field label="What is it for?" help="One line. Employees see it under the title." [error]="errors().summary"><input ppTextField autocomplete="off" [value]="summary()" (input)="summary.set($any($event.target).value)" /></pp-field>
              <pp-inline-message>Employees open it with their own sign-in. We cannot search inside it.</pp-inline-message>
            } @else {
              <pp-field [label]="kind() === 'question' ? 'Question' : 'Title'" [error]="errors().title"><input ppTextField autocomplete="off" [value]="title()" (input)="title.set($any($event.target).value)" /></pp-field>
              <pp-field [label]="kind() === 'question' ? 'Answer' : 'Article'" [error]="errors().words"><textarea ppTextarea rows="10" [value]="words()" (input)="words.set($any($event.target).value)"></textarea></pp-field>
            }
            <pp-field label="Topic" [error]="errors().topic_id"><pp-select [options]="topicOptions()" [placeholder]="'\u00a0'" [value]="topic()" (valueChange)="topic.set($event)" /></pp-field>
            <pp-field label="Who can see it" group="radio"><pp-radio-group [options]="whoOptions" [value]="who()" (valueChange)="who.set($event ?? 'all')" /></pp-field>
            @if (who() === 'department') { <pp-field label="Department" [error]="errors().department"><pp-select [options]="departmentOptions()" placeholder="Choose a department" [value]="department()" (valueChange)="department.set($event)" /></pp-field> }
            <pp-field label="Check it again on"><pp-select [options]="dayOptions()" [value]="review()" (valueChange)="review.set($event ?? '')" /></pp-field>
            @if (failed()) { <pp-inline-message tone="error" role="alert">This could not be saved. Your changes are still here. Try again.</pp-inline-message> }
            @if (!paused()) {
              <div class="pp-inline pp-gap-200">
                <button ppButton type="button" [busy]="busy() === 'draft'" (click)="press('draft')">Save as a draft</button>
                <button ppButton appearance="primary" type="button" [busy]="busy() === 'publish'" (click)="press('publish')">Publish</button>
              </div>
            }
          </form>
        }
      }
    </div>
  `,
})
export class AnswerForm implements OnInit {
  readonly startKind = input<AnswerKind>();
  readonly itemId = input<string>();
  private readonly api = inject(HelpDeskAnswersService);
  private readonly router = inject(Router);
  private readonly names = inject(CompanyTitle);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  protected readonly paused = inject(CompanyService).paused;
  protected readonly crumbs = [{ label: 'Company answers', link: '/help-desk/answers' }];
  protected readonly state = signal<'loading' | 'ready' | 'failed' | 'missing'>('loading');
  protected readonly item = signal<Answer | null>(null);
  protected readonly kind = computed<AnswerKind>(() => this.item()?.kind ?? this.startKind() ?? 'article');
  protected readonly heading = computed(() => (this.itemId() ? (this.state() === 'ready' ? this.item()?.title : null) ?? 'Company answers' : NEW_HEADING[this.startKind()!]));
  protected readonly line = computed(() => (this.itemId() ? undefined : LINES[this.startKind()!]));
  protected readonly confirmed = computed(() => {
    const i = this.item();
    if (!this.itemId() || i?.state !== 'PUBLISHED' || !i.confirmed_by_name || !i.confirmed_at) return '';
    const day = formatDate(i.confirmed_at, { year: true });
    return i.kind === 'link' ? `Checked by ${i.confirmed_by_name}, ${day}` : `Confirmed by ${i.confirmed_by_name} in HR, ${day}`;
  });
  protected readonly title = signal('');
  protected readonly words = signal('');
  protected readonly summary = signal('');
  protected readonly url = signal('');
  protected readonly topic = signal<string | null>(null);
  protected readonly who = signal<string>('all');
  protected readonly department = signal<string | null>(null);
  protected readonly review = signal(inAYear());
  protected readonly errors = signal<Partial<Record<Fields, string>>>({});
  protected readonly busy = signal<'draft' | 'publish' | null>(null);
  protected readonly failed = signal(false);
  protected readonly changed = signal(false);
  private readonly topics = signal<HelpTopic[]>([]);
  private readonly departments = signal<string[]>([]);
  private readonly requestId = crypto.randomUUID();
  protected readonly whoOptions: Option[] = [{ value: 'all', label: 'Everyone' }, { value: 'department', label: 'One department' }, { value: 'hr', label: 'Only HR' }];
  protected readonly topicOptions = computed<Option[]>(() => this.topics().filter((t) => t.shown || t.id === this.item()?.topic_id).map((t) => ({ value: t.id, label: t.name })));
  protected readonly departmentOptions = computed<Option[]>(() => {
    const a = this.item()?.audience;
    const own = a?.kind === 'department' ? [a.department] : [];
    return [...new Set([...this.departments(), ...own])].map((d) => ({ value: d, label: d }));
  });
  protected readonly dayOptions = computed<Option[]>(() => {
    const year = inAYear();
    const own = this.item()?.review_on;
    return [{ value: year, label: `In a year, ${longDay(year)}` }, ...(this.itemId() && own && own > today() && own !== year ? [{ value: own, label: longDay(own) }] : [])];
  });

  ngOnInit() { void this.load(); }

  protected async load(): Promise<void> {
    this.state.set('loading');
    try {
      const id = this.itemId();
      const missing = Symbol('missing');
      const [topics, departments, item] = await Promise.all([this.api.topics(), this.api.departments(), id ? this.api.get(id).catch((e) => { if (e?.status === 404) return missing; throw e; }) : null]);
      if (item === missing) { this.state.set('missing'); return; }
      this.topics.set(topics);
      this.departments.set(departments);
      if (item) this.fill(item as Answer);
      this.state.set('ready');
    } catch { this.state.set('failed'); }
  }
  private fill(i: Answer): void {
    this.item.set(i);
    this.title.set(i.title); this.words.set(i.words ?? ''); this.summary.set(i.summary ?? ''); this.url.set(i.url ?? ''); this.topic.set(i.topic_id);
    this.who.set(i.audience.kind); this.department.set(i.audience.kind === 'department' ? i.audience.department : null);
    this.review.set(i.state === 'PUBLISHED' && i.review_on > today() ? i.review_on : inAYear());
    if (this.itemId()) this.names.setPage(i.title);
  }
  private content(): AnswerContent {
    const who = this.who();
    return {
      kind: this.kind(), title: this.title().trim(), ...(this.kind() === 'link' ? { summary: this.summary().trim(), url: this.url().trim() } : { words: this.words() }), topic_id: this.topic() ?? '',
      audience: who === 'department' ? { kind: 'department', department: this.department()! } : { kind: who as 'all' | 'hr' }, review_on: this.review(),
    };
  }
  private check(): boolean {
    const e: Partial<Record<Fields, string>> = {};
    const text = (k: Fields, v: string, most: number) => { if (!v.trim()) e[k] = 'This is required'; else if (v.trim().length > most) e[k] = 'This is too long'; };
    text('title', this.title(), 200);
    if (this.kind() === 'link') {
      text('summary', this.summary(), 200);
      text('url', this.url(), 2000);
      if (!e.url) { let ok = /^https:\/\/\S+$/.test(this.url().trim()); try { const u = new URL(this.url().trim()); ok &&= !u.username && !u.password; } catch { ok = false; } if (!ok) e.url = 'Enter a link that starts with https://'; }
    } else text('words', this.words(), 20_000);
    if (!this.topic()) e.topic_id = 'This is required';
    if (this.who() === 'department' && !this.department()) e.department = 'This is required';
    this.errors.set(e);
    if (!Object.keys(e).length) return true;
    setTimeout(() => this.host.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
    return false;
  }
  protected async press(what: 'draft' | 'publish'): Promise<void> {
    if (this.busy() || !this.check()) return;
    this.busy.set(what);
    this.failed.set(false);
    this.changed.set(false);
    try {
      const body = this.content();
      const wasLive = this.item()?.state === 'PUBLISHED';
      if (!this.item()) await this.first(body); else this.item.set(await this.api.save(this.item()!.id, this.item()!.version, body));
      const now = this.item()!;
      if (what === 'publish') this.item.set(await this.api.act(now.id, 'publish', now.version));
      else if (wasLive) this.item.set(await this.api.act(now.id, 'unpublish', now.version));
      await this.router.navigateByUrl('/help-desk/answers');
    } catch (e) {
      if (conflict(e)?.error === 'STALE_VERSION' && this.item()) {
        try { this.fill(await this.api.get(this.item()!.id)); this.changed.set(true); } catch { this.failed.set(true); }
      } else this.failed.set(true);
    } finally { this.busy.set(null); }
  }
  /** The first save. An answer that was lost makes the next try a repeat: from then on the item exists, and it is changed, never made again. */
  private async first(body: AnswerContent): Promise<void> {
    let id: string;
    try {
      const r = await this.api.create(body, this.requestId);
      this.item.set(r.body!);
      if (r.status === 201) return;
      id = r.body!.id;
    } catch (e) {
      const c = conflict(e);
      if (c?.error !== 'REQUEST_USED' || !c.id) throw e;
      id = c.id;
      this.item.set(await this.api.get(id));
    }
    this.item.set(await this.api.save(id, this.item()!.version, body));
  }
}
