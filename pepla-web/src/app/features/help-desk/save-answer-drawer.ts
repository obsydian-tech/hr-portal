import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { Router } from '@angular/router';
import { HelpDeskAnswersService, conflict, type Answer, type AnswerContent, type HelpTopic } from '../../core/help-desk-answers.service';
import type { HrOne } from '../../core/hr-questions.service';
import { PpButton, PpDrawer, PpDrawerFooter, PpField, PpInlineMessage, PpRadioGroup, PpSectionMessage, PpSectionMessageActions, PpSelect, PpSkeleton, PpSkeletonGroup, PpTextField, PpTextarea, type Option } from '../../ds';
import { Q } from './hr-question-words';
import { foundIn } from './name-check';
import { clean, newRequest, todayHere } from './question-parts';

const HELP = 'Take out names and anything about one person.';
const LIMITED = 'This question is limited, so its reply cannot be saved as an answer.';
type Field = 'title' | 'words' | 'topic' | 'department';

/** A year from today in South Africa; 29 February becomes 28 (D-467.6). */
const inAYear = (): string => { const t = todayHere(); return `${Number(t.slice(0, 4)) + 1}${t.slice(4) === '-02-29' ? '-02-28' : t.slice(4)}`; };
/** The first line that has words, cut at a space within 200. */
function firstLine(text: string): string {
  const line = text.split('\n').map((l) => l.trim()).find(Boolean) ?? '';
  if (line.length <= 200) return line;
  const at = line.lastIndexOf(' ', 200);
  return line.slice(0, at > 0 ? at : 200).trim();
}

/** NH-467: HR's reply saved as a company answer. */
@Component({
  selector: 'app-hd-save-answer',
  imports: [PpButton, PpDrawer, PpDrawerFooter, PpField, PpInlineMessage, PpRadioGroup, PpSectionMessage, PpSectionMessageActions, PpSelect, PpSkeleton, PpSkeletonGroup, PpTextField, PpTextarea],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <pp-drawer [open]="isOpen()" (closed)="closed.emit()" heading="Save this as a company answer" description="The next person who searches finds it without asking.">
      <div class="pp-stack pp-gap-200">
        @if (state() === 'failed') { <pp-section-message tone="danger" [heading]="w.wrong"><pp-section-message-actions><button ppButton type="button" (click)="load()">{{ w.again }}</button></pp-section-message-actions></pp-section-message> }
        @else if (state() === 'loading') { <pp-skeleton-group label="Loading"><pp-skeleton shape="text" /></pp-skeleton-group> }
        @else {
          <pp-field label="Question" [error]="errors().title"><input ppTextField data-title autocomplete="off" [readOnly]="!!busy()" [value]="title()" (input)="title.set($any($event.target).value)" /></pp-field>
          <pp-field label="Answer" [help]="help" [error]="errors().words"><textarea ppTextarea data-words rows="8" autocomplete="off" [readOnly]="!!busy()" [value]="words()" (input)="words.set($any($event.target).value)"></textarea></pp-field>
          <pp-field [label]="w.topic" [error]="errors().topic"><pp-select [options]="topicOptions()" [placeholder]="'\u00a0'" [value]="topic()" (valueChange)="topic.set($event)" /></pp-field>
          <pp-field label="Who can see it" group="radio"><pp-radio-group [options]="whoOptions" [value]="who()" (valueChange)="who.set($any($event) ?? 'all')" /></pp-field>
          @if (who() === 'department') { <pp-field label="Department" [error]="errors().department"><pp-select [options]="departmentOptions()" placeholder="Choose a department" [value]="department()" (valueChange)="department.set($event)" /></pp-field> }
          @if (found(); as f) { <pp-inline-message tone="warning" role="alert">{{ help }} Found: {{ f }}. Press again if this is right.</pp-inline-message> }
          @if (note(); as n) { <pp-inline-message tone="error" role="alert">{{ n }}</pp-inline-message> }
        }
      </div>
      <pp-drawer-footer>
        <button ppButton type="button" [disabled]="state() !== 'ready'" [busy]="busy() === 'draft'" (click)="press('draft')">Save as a draft</button>
        <button ppButton appearance="primary" type="button" [disabled]="state() !== 'ready'" [busy]="busy() === 'publish'" (click)="press('publish')">Publish</button>
      </pp-drawer-footer>
    </pp-drawer>
  `,
  styles: ':host { overflow-wrap: anywhere; }',
})
export class SaveAnswerDrawer implements OnInit {
  private readonly api = inject(HelpDeskAnswersService);
  private readonly router = inject(Router);
  readonly q = input.required<HrOne>();
  readonly closed = output<void>();
  /** The draft is there, also when publishing it then fails. */
  readonly drafted = output<void>();
  protected readonly w = Q;
  protected readonly help = HELP;
  protected readonly isOpen = signal(false);
  protected readonly state = signal<'loading' | 'ready' | 'failed'>('loading');
  protected readonly title = signal('');
  protected readonly words = signal('');
  protected readonly topic = signal<string | null>(null);
  protected readonly who = signal<'all' | 'department' | 'hr'>('all');
  protected readonly department = signal<string | null>(null);
  protected readonly errors = signal<Partial<Record<Field, string>>>({});
  protected readonly found = signal<string | null>(null);
  protected readonly note = signal<string | null>(null);
  protected readonly busy = signal<'draft' | 'publish' | null>(null);
  private readonly topics = signal<HelpTopic[]>([]);
  private readonly departments = signal<string[]>([]);
  protected readonly topicOptions = computed<Option[]>(() => this.topics().filter((t) => t.shown).map((t) => ({ value: t.id, label: t.name })));
  protected readonly departmentOptions = computed<Option[]>(() => this.departments().map((d) => ({ value: d, label: d })));
  protected readonly whoOptions: Option[] = [{ value: 'all', label: 'Everyone' }, { value: 'department', label: 'One department' }, { value: 'hr', label: 'Only HR' }];
  /** The names to look for, as they were when the drawer opened. */
  private names: string[] = [];
  /** The press that was warned: the same button with the same text goes on. */
  private warned = '';
  private item: Answer | null = null;
  private readonly requestId = newRequest();
  /** The drawer's element sits in an overlay, outside this component's own. */
  private field(selector: string) { return document.querySelector<HTMLElement>(`.pp-drawer ${selector}`); }

  ngOnInit() {
    const q = this.q();
    this.names = q.names_to_check ?? [];
    this.title.set(firstLine(q.messages.find((m) => m.side === 'asker')?.words ?? q.title));
    this.words.set(q.messages.filter((m) => m.side === 'hr' && m.kind !== 'ask').at(-1)?.words ?? '');
    void this.load();
    setTimeout(() => this.isOpen.set(true));
  }
  protected async load(): Promise<void> {
    this.state.set('loading');
    try {
      const [topics, departments] = await Promise.all([this.api.topics(), this.api.departments().catch(() => [])]);
      this.topics.set(topics);
      this.departments.set(departments);
      const now = this.q().topic?.id;
      this.topic.set(topics.some((t) => t.shown && t.id === now) ? now! : null);
      this.state.set('ready');
    } catch { this.state.set('failed'); }
  }

  private check(): boolean {
    const e: Partial<Record<Field, string>> = {};
    const text = (k: Field, v: string, most: number) => { if (!v) e[k] = 'This is required'; else if (v.length > most) e[k] = 'This is too long'; };
    text('title', clean(this.title(), true), 200);
    text('words', clean(this.words()), 20_000);
    if (!this.topic()) e.topic = 'This is required';
    if (this.who() === 'department' && !this.department()) e.department = 'This is required';
    this.errors.set(e);
    if (!Object.keys(e).length) return true;
    setTimeout(() => this.field('[aria-invalid="true"]')?.focus());
    return false;
  }
  /** False when something was found that this press has not been told about yet. */
  private named(what: 'draft' | 'publish'): boolean {
    // The words as they will be saved: a hidden sign inside a name must not carry it past the check.
    const inTitle = foundIn(clean(this.title(), true), this.names);
    const inWords = foundIn(clean(this.words()), this.names);
    const all = [...new Set([...inTitle, ...inWords])];
    const press = JSON.stringify([what, this.title(), this.words()]);
    if (!all.length || this.warned === press) return true;
    this.warned = press;
    this.note.set(null);
    this.found.set(all.join(', '));
    setTimeout(() => this.field(inTitle.length ? '[data-title]' : '[data-words]')?.focus());
    return false;
  }
  private content(): AnswerContent {
    const who = this.who();
    return {
      kind: 'question', title: clean(this.title(), true), words: clean(this.words()), topic_id: this.topic()!,
      audience: who === 'department' ? { kind: 'department', department: this.department()! } : { kind: who }, review_on: inAYear(),
    };
  }
  protected async press(what: 'draft' | 'publish'): Promise<void> {
    if (this.busy() || this.state() !== 'ready' || !this.check() || !this.named(what)) return;
    this.busy.set(what);
    this.found.set(null);
    this.note.set(null);
    try {
      const body = this.content();
      if (!this.item) await this.first(body); else this.item = await this.api.save(this.item.id, this.item.version, body);
      this.drafted.emit();
      if (what === 'publish') this.item = await this.api.act(this.item!.id, 'publish', this.item!.version);
      this.closed.emit();
      await this.router.navigateByUrl('/help-desk/answers');
    } catch (e) {
      const error = conflict(e)?.error;
      if (error === 'STALE_VERSION' && this.item) this.item = await this.api.get(this.item.id).catch(() => this.item);
      this.note.set(error === 'QUESTION_LIMITED' ? LIMITED : Q.notSaved);
      this.busy.set(null);
    }
  }
  /** The first save. An answer that was lost makes the next try a repeat: from then on the draft exists, and it is changed, never made again. */
  private async first(body: AnswerContent): Promise<void> {
    let id: string;
    try {
      const r = await this.api.create({ ...body, from_question: this.q().id }, this.requestId);
      this.item = r.body!;
      if (r.status === 201) return;
      id = r.body!.id;
    } catch (e) {
      const c = conflict(e);
      if (c?.error !== 'REQUEST_USED' || !c.id) throw e;
      id = c.id;
      this.item = await this.api.get(id);
    }
    this.item = await this.api.save(id, this.item!.version, body);
  }
}
