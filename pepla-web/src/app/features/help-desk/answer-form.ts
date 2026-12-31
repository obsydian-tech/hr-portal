import { ChangeDetectionStrategy, Component, ElementRef, OnInit, computed, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import { CompanyService } from '../../core/company.service';
import { CompanyTitle } from '../../core/company-title';
import { HelpDeskAnswersService, conflict, type Answer, type AnswerContent, type AnswerKind, type HelpTopic, type ListedAnswer } from '../../core/help-desk-answers.service';
import { DocFileField, facts, type Chosen } from './doc-file';
import { openFile } from './open-file';
import { PpButton, PpField, PpFile, PpFileList, PpLink, PpInlineMessage, PpPageHeader, PpRadioGroup, PpSectionMessage, PpSectionMessageActions, PpSelect, PpSkeleton, PpSkeletonGroup, PpTextField, PpTextarea, formatDate, type Option } from '../../ds';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const longDay = (d: string) => `${Number(d.slice(8))} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
const today = () => new Date(Date.now() + 2 * 3600_000).toISOString().slice(0, 10);
const inAYear = () => { const t = today(); return `${Number(t.slice(0, 4)) + 1}${t.slice(4) === '-02-29' ? '-02-28' : t.slice(4)}`; };
const LINES: Partial<Record<AnswerKind, string>> = { article: 'For something that needs more than a short answer.', link: 'For something kept somewhere else, such as SharePoint, Google Drive or a website.', document: 'Employees can search the words inside it.' };
/** W-1 (spec NH-463 section 9). */
const NO_WORDS = 'Employees can open it, but the search cannot see inside.';
const NEW_HEADING: Record<AnswerKind, string> = { question: 'Question and answer', article: 'Write an article', link: 'Add a link', document: 'Add a document' };
type Fields = 'title' | 'words' | 'summary' | 'url' | 'topic_id' | 'department' | 'file';

/** NH-461 (HD-04), the one form behind a new question, article or link, and behind opening one. */
@Component({
  selector: 'app-hd-answer-form',
  imports: [DocFileField, PpButton, PpField, PpFile, PpFileList, PpLink, PpInlineMessage, PpPageHeader, PpRadioGroup, PpSectionMessage, PpSectionMessageActions, PpSelect, PpSkeleton, PpSkeletonGroup, PpTextField, PpTextarea],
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
            } @else if (kind() === 'document') {
              @if (item()?.file; as f) {
                <div class="pp-stack pp-gap-150">
                  <pp-file-list label="Document"><pp-file [name]="f.name" [size]="facts(f)" state="done" statusText="Checked and ready" [removable]="false" /></pp-file-list>
                  <div><button ppButton icon="external-link" type="button" [busy]="opening()" (click)="open()">Open document</button></div>
                  @if (openFailed()) { <pp-inline-message tone="error">The document could not be opened. Try again.</pp-inline-message> }
                  @if (fileUrl(); as link) { <p class="pp-text">If no new tab opened, use this link. <a ppLink [href]="link" target="_blank" rel="noopener noreferrer">Open the file</a></p> }
                </div>
              }
              <app-hd-doc-file [required]="errors().file ?? ''" (chosen)="chosenFile.set($event); clearFile()" (sending)="sending.set($event)" (refusing)="refusal($event)" />
              @if (itemId() && chosenFile()?.file?.has_words === false) { <pp-inline-message role="status">{{ noWords }}</pp-inline-message> }
              <pp-field label="Title" [error]="errors().title"><input ppTextField autocomplete="off" [value]="title()" (input)="title.set($any($event.target).value)" /></pp-field>
              @if (!itemId()) {
                <pp-field label="Replaces" [optional]="true"><pp-select [options]="replaceOptions()" [placeholder]="'\u00a0'" [value]="replaces()" (valueChange)="replace($event)" /></pp-field>
                @if (target() === 'failed') {
                  <pp-section-message tone="danger" heading="Something went wrong"><pp-section-message-actions><button ppButton type="button" (click)="replace(replaces())">Try again</button></pp-section-message-actions></pp-section-message>
                }
              }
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
                <button ppButton type="button" [busy]="busy() === 'draft'" [disabled]="target() === 'loading'" (click)="press('draft')">Save as a draft</button>
                <button ppButton appearance="primary" type="button" [busy]="busy() === 'publish'" [disabled]="target() === 'loading'" (click)="press('publish')">Publish</button>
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
  protected readonly line = computed(() => (this.itemId() ? undefined : this.startKind() === 'document' && this.chosenFile()?.file.has_words === false ? NO_WORDS : LINES[this.startKind()!]));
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
  protected readonly facts = facts;
  protected readonly chosenFile = signal<Chosen | null>(null);
  protected readonly sending = signal(false);
  private readonly refused = signal(false);
  protected readonly noWords = NO_WORDS;
  protected readonly opening = signal(false);
  protected readonly openFailed = signal(false);
  protected readonly fileUrl = signal<string | null>(null);
  private readonly docs = signal<ListedAnswer[]>([]);
  protected readonly replaces = signal<string | null>(null);
  /** The document "Replaces" names, as read when it was chosen. */
  protected readonly target = signal<Answer | 'loading' | 'failed' | null>(null);
  protected readonly replaceOptions = computed<Option[]>(() => this.docs().map((d) => ({ value: d.id, label: d.title })));
  protected readonly whoOptions: Option[] = [{ value: 'all', label: 'Everyone' }, { value: 'department', label: 'One department' }, { value: 'hr', label: 'Only HR' }];
  protected readonly topicOptions = computed<Option[]>(() => this.topics().filter((t) => { const r = this.target(); return t.shown || t.id === this.item()?.topic_id || (r && typeof r === 'object' && t.id === r.topic_id); }).map((t) => ({ value: t.id, label: t.name })));
  protected readonly departmentOptions = computed<Option[]>(() => {
    const t = this.target();
    const own = [this.item()?.audience, t && typeof t === 'object' ? t.audience : undefined].flatMap((a) => (a?.kind === 'department' ? [a.department] : []));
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
      const [topics, departments, item, docs] = await Promise.all([this.api.topics(), this.api.departments(), id ? this.api.get(id).catch((e) => { if (e?.status === 404) return missing; throw e; }) : null, !id && this.startKind() === 'document' ? this.api.documents() : []]);
      if (item === missing) { this.state.set('missing'); return; }
      this.topics.set(topics);
      this.departments.set(departments);
      this.docs.set(docs);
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
      kind: this.kind(), title: this.title().trim(), ...(this.kind() === 'link' ? { summary: this.summary().trim(), url: this.url().trim() } : this.kind() === 'document' ? (this.chosenFile() ? { upload_id: this.chosenFile()!.upload_id } : {}) : { words: this.words() }), topic_id: this.topic() ?? '',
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
    } else if (this.kind() === 'document') { if (this.sending() || this.refused() || (!this.item() && !this.chosenFile())) e.file = 'This is required'; }
    else text('words', this.words(), 20_000);
    if (!this.topic()) e.topic_id = 'This is required';
    if (this.who() === 'department' && !this.department()) e.department = 'This is required';
    this.errors.set(e);
    if (!Object.keys(e).length) return true;
    setTimeout(() => (e.file ? this.host.querySelector<HTMLElement>('app-hd-doc-file input, app-hd-doc-file button') : this.host.querySelector<HTMLElement>('[aria-invalid="true"]'))?.focus());
    return false;
  }
  protected async press(what: 'draft' | 'publish'): Promise<void> {
    if (this.busy() || this.target() === 'loading' || this.target() === 'failed' || !this.check()) return;
    this.busy.set(what);
    this.failed.set(false);
    this.changed.set(false);
    try {
      const body = this.content();
      const t = this.target();
      if (t && typeof t === 'object') {
        // "Replaces": that document's next version. A draft waits, and staff keep the file they have (D-463.4).
        this.target.set(await this.api.save(t.id, t.version, body));
        if (what === 'publish') { const n = this.target() as Answer; await this.api.act(n.id, 'publish', n.version); }
        await this.router.navigateByUrl('/help-desk/answers');
        return;
      }
      const wasLive = this.item()?.state === 'PUBLISHED';
      if (!this.item()) await this.first(body); else this.item.set(await this.api.save(this.item()!.id, this.item()!.version, body));
      const now = this.item()!;
      if (what === 'publish') this.item.set(await this.api.act(now.id, 'publish', now.version));
      else if (wasLive) this.item.set(await this.api.act(now.id, 'unpublish', now.version));
      await this.router.navigateByUrl('/help-desk/answers');
    } catch (e) {
      const t = this.target();
      if (conflict(e)?.error === 'STALE_VERSION' && t && typeof t === 'object') {
        // Only the version is read again: what was typed stays.
        try { this.target.set(await this.api.get(t.id)); this.changed.set(true); } catch { this.failed.set(true); }
      } else if (conflict(e)?.error === 'STALE_VERSION' && this.item()) {
        try { this.fill(await this.api.get(this.item()!.id)); this.changed.set(true); } catch { this.failed.set(true); }
      } else this.failed.set(true);
    } finally { this.busy.set(null); }
  }
  protected async replace(id: string | null): Promise<void> {
    this.replaces.set(id);
    if (!id) { this.target.set(null); return; }
    this.target.set('loading');
    try {
      const d = await this.api.get(id);
      if (this.replaces() !== id) return;
      this.target.set(d);
      this.topic.set(d.topic_id);
      this.who.set(d.audience.kind);
      this.department.set(d.audience.kind === 'department' ? d.audience.department : null);
    } catch { if (this.replaces() === id) this.target.set('failed'); }
  }
  protected clearFile(): void { if (this.errors().file && this.chosenFile()) this.errors.update(({ file: _f, ...rest }) => rest); }
  /** A press while a file is refused marks "File" as required behind its sentence: that mark goes with the refusal. */
  protected refusal(on: boolean): void {
    if (this.refused() && !on) this.errors.update(({ file: _f, ...rest }) => rest);
    this.refused.set(on);
  }
  protected async open(): Promise<void> {
    if (this.opening() || !this.item()) return;
    this.opening.set(true);
    this.openFailed.set(false);
    this.fileUrl.set(null);
    try { this.fileUrl.set(await openFile(() => this.api.fileLink(this.item()!.id))); } catch { this.openFailed.set(true); } finally { this.opening.set(false); }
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
