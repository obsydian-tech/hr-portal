import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { HelpDeskAskService, NO_RECORD_LINE, isNoRecord, type AskForm, type ExtraQuestion } from '../../core/help-desk-ask.service';
import { PpButton, PpDatePicker, PpEmptyState, PpField, PpForm, PpFormFooter, PpInlineMessage, PpPageHeader, PpRadioGroup, PpSectionMessage, PpSectionMessageActions, PpSelect, PpSkeleton, PpSkeletonGroup, PpTextField, PpTextFieldGroup, PpTextarea, isoDate } from '../../ds';
import { QuestionFilesService } from '../../core/question-files.service';
import { FileSet, HdAddFiles } from './question-files';
import { CHANGED, HdReaders, NOT_A_NUMBER, NOT_SENT, clean, errorOf, newRequest, numberOf, wordsProblem } from './question-parts';

const LONGEST: Record<string, number> = { text: 200, long_text: 2000 };

/** NH-465 (HD-08): an employee asks HR. */
@Component({
  selector: 'app-hd-ask-new',
  imports: [HdAddFiles, HdReaders, PpButton, PpDatePicker, PpEmptyState, PpField, PpForm, PpFormFooter, PpInlineMessage, PpPageHeader, PpRadioGroup, PpSectionMessage, PpSectionMessageActions, PpSelect, PpSkeleton, PpSkeletonGroup, PpTextField, PpTextFieldGroup, PpTextarea],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pp-stack pp-gap-300">
      <pp-page-header heading="Ask HR a question" />
      @if (noRecord()) { <pp-empty-state [heading]="noRecordLine" /> } @else {
      <form ppForm novalidate (submit)="send($event)">
        @if (secret() !== 'yes') {
          <pp-field label="Your question" [error]="errors()['words']"><textarea ppTextarea [readOnly]="busy()" rows="4" autocomplete="off" [value]="words()" (input)="words.set($any($event.target).value)"></textarea></pp-field>
          @if (form()) {
            <pp-field label="Topic" [optional]="true"><pp-select [options]="topics()" [value]="topic()" (valueChange)="turnTo($event ?? '')" /></pp-field>
            @for (q of extra(); track topic() + q.id) {
              @switch (q.kind) {
                @case ('long_text') { <pp-field [label]="q.label" [optional]="!q.required" [error]="errors()[q.id]"><textarea ppTextarea [readOnly]="busy()" rows="3" [value]="$any(answer(q)) ?? ''" (input)="put(q, $any($event.target).value)"></textarea></pp-field> }
                @case ('date') { <pp-field [label]="q.label" [optional]="!q.required" [error]="errors()[q.id]"><pp-date-picker [value]="$any(answer(q)) ?? null" (valueChange)="put(q, $event); wrongDay(q, null)" (problem)="wrongDay(q, $event)" /></pp-field> }
                @case ('number') { <pp-field [label]="q.label" [optional]="!q.required" [error]="errors()[q.id]"><pp-text-field-group><input ppTextField inputmode="decimal" [value]="$any(answer(q)) ?? ''" (input)="put(q, $any($event.target).value)" /></pp-text-field-group></pp-field> }
                @case ('choice') { <pp-field [label]="q.label" [optional]="!q.required" [error]="errors()[q.id]"><pp-select [options]="choices(q)" [value]="$any(answer(q)) ?? ''" (valueChange)="put(q, $event)" /></pp-field> }
                @case ('yes_no') { <pp-field [label]="q.label" group="radio" [optional]="!q.required" [error]="errors()[q.id]"><pp-radio-group [options]="yesNo" [value]="$any(answer(q)) ?? null" (valueChange)="put(q, $event)" /></pp-field> }
                @default { <pp-field [label]="q.label" [optional]="!q.required" [error]="errors()[q.id]"><pp-text-field-group><input ppTextField type="text" [value]="$any(answer(q)) ?? ''" (input)="put(q, $any($event.target).value)" /></pp-text-field-group></pp-field> }
              }
            }
            <app-hd-add-files [set]="files" />
          }
        }
        @if (form() || secret() === 'yes') {
          <pp-field label="Is this private, or about someone in HR?" group="radio" [error]="errors()['secret']"><pp-radio-group [options]="secrets" [value]="secret()" (valueChange)="choose($event)" /></pp-field>
        }
        @if (failed()) {
          <pp-section-message tone="danger" heading="Something went wrong"><pp-section-message-actions><button ppButton type="button" (click)="load()">Try again</button></pp-section-message-actions></pp-section-message>
        } @else if (!form()) {
          <pp-skeleton-group label="Loading" class="pp-stack pp-gap-150"><pp-skeleton shape="text" /><pp-skeleton shape="text" /></pp-skeleton-group>
        }
        @if (secret() === 'yes') {
          <pp-form-footer><button ppButton type="button" size="large" icon="shield" (click)="toPrivate()">Something private</button></pp-form-footer>
        } @else if (readers(); as r) {
          @if (secret() === 'no') { <app-hd-readers [readers]="r" /> }
          @if (note(); as n) { <pp-inline-message tone="error" role="alert">{{ n }}</pp-inline-message> }
          @if (secret() === 'no') { <pp-form-footer><button ppButton appearance="primary" size="large" type="submit" [busy]="busy()">Send to HR</button></pp-form-footer> }
        }
      </form>
      }
    </div>
  `,
  styles: ':host { overflow-wrap: anywhere; } .pp-stack > * { min-width: 0; }',
})
export class AskNewPage {
  private readonly api = inject(HelpDeskAskService);
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly from = this.api.carried();
  protected readonly secrets = [{ value: 'no', label: 'No, send it to HR' }, { value: 'yes', label: 'Yes', description: 'We show you who to speak to instead' }];
  protected readonly yesNo = [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }];
  protected readonly form = signal<AskForm | null>(null);
  protected readonly failed = signal(false);
  protected readonly noRecord = signal(false);
  protected readonly noRecordLine = NO_RECORD_LINE;
  protected readonly busy = signal(false);
  protected readonly words = signal(this.from.words ?? '');
  protected readonly topic = signal('');
  protected readonly secret = signal<string | null>(null);
  protected readonly note = signal<string | null>(null);
  protected readonly errors = signal<Record<string, string>>({});
  private readonly typed = signal<Record<string, unknown>>({});
  protected readonly files = new FileSet(inject(QuestionFilesService), () => ({ for: 'question' }), () => this.secret() === 'no');
  private readonly part = viewChild(HdAddFiles);
  private request = { of: '', id: '' };
  private wanted = this.from.topic_id ?? '';
  protected readonly topics = computed(() => [{ value: '', label: 'No topic' }, ...(this.form()?.topics ?? []).map((t) => ({ value: t.id, label: t.name }))]);
  private readonly chosen = computed(() => this.form()?.topics.find((t) => t.id === this.topic()) ?? null);
  protected readonly extra = computed(() => this.chosen()?.extra_questions ?? []);
  protected readonly readers = computed(() => (this.chosen() ?? this.form()?.none)?.readers ?? null);

  constructor() { inject(DestroyRef).onDestroy(() => this.files.clear()); void this.load(); }
  protected async load(): Promise<void> {
    this.failed.set(false);
    try {
      const f = await this.api.form();
      this.form.set(f);
      if (this.wanted && f.topics.some((t) => t.id === this.wanted)) this.turnTo(this.wanted);
      this.wanted = '';
      if (!f.topics.some((t) => t.id === this.topic())) this.turnTo('');
    } catch (e) { this.form.set(null); this.days.set({}); if (isNoRecord(e)) this.noRecord.set(true); else this.failed.set(true); }
  }
  private key(q: ExtraQuestion) { return `${this.topic()} ${q.id}`; }
  protected answer(q: ExtraQuestion) { return this.typed()[this.key(q)]; }
  protected put(q: ExtraQuestion, v: unknown) { this.typed.update((t) => ({ ...t, [this.key(q)]: v })); }
  private readonly days = signal<Record<string, string | null>>({});
  protected wrongDay(q: ExtraQuestion, line: string | null) { this.days.update((d) => ({ ...d, [this.key(q)]: line })); }
  /** Another topic: its date boxes are new and empty, so no old line about a date may stay behind. */
  protected turnTo(topic: string) { this.topic.set(topic); this.days.set({}); }
  protected choices(q: ExtraQuestion) { return [{ value: '', label: '' }, ...(q.choices ?? []).map((c) => ({ value: c, label: c }))]; }

  protected choose(v: string | null) {
    this.secret.set(v);
    if (v !== 'yes') return void this.files.run();
    this.files.clear();
    this.forget();
    const { helpDesk: _gone, ...rest } = (history.state ?? {}) as Record<string, unknown>;
    history.replaceState(rest, '');
  }
  private forget() { this.api.forget(this.from.words ?? '', this.words()); this.words.set(''); this.typed.set({}); this.days.set({}); }
  protected toPrivate() { void this.router.navigate(['/ask-hr/private'], { replaceUrl: true }); }

  private value(q: ExtraQuestion): unknown {
    const v = this.answer(q);
    if (v === null || v === undefined || (typeof v === 'string' && !v.trim())) return undefined;
    if (q.kind === 'date') return v instanceof Date ? isoDate(v) : undefined;
    if (q.kind === 'number') return clean(String(v), true) ? numberOf(String(v)) : undefined;
    if (q.kind === 'yes_no') return v === 'yes';
    return typeof v === 'string' && q.kind !== 'choice' ? clean(v, q.kind === 'text') || undefined : v;
  }
  /** What stands on the screen, read, cleaned and checked. null when a line was put under something (NH-515). */
  private read(): { words: string; topic_id: string; extra: Record<string, unknown> } | null {
    const bad: Record<string, string> = {};
    const words = clean(this.words());
    const w = wordsProblem(words);
    if (w) bad['words'] = w;
    const extra: Record<string, unknown> = {};
    for (const q of this.extra()) {
      const day = q.kind === 'date' ? this.days()[this.key(q)] : null;
      if (day) { bad[q.id] = day; continue; }
      const v = this.value(q);
      if (v === undefined) { if (q.required) bad[q.id] = 'This is required'; continue; }
      if (v === null) { bad[q.id] = NOT_A_NUMBER; continue; }
      if (typeof v === 'string' && [...v].length > (LONGEST[q.kind] ?? Infinity)) bad[q.id] = 'This is too long';
      extra[q.id] = v;
    }
    if (!this.secret()) bad['secret'] = 'This is required';
    this.errors.set(bad);
    if (!Object.keys(bad).length) return { words, topic_id: this.topic(), extra };
    setTimeout(() => this.host.nativeElement.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
    return null;
  }
  protected async send(e: Event): Promise<void> {
    e.preventDefault();
    if (this.busy() || this.secret() === 'yes' || !this.readers() || !this.read()) return;
    this.busy.set(true);
    this.note.set(null);
    if (!(await this.files.done()) || this.secret() !== 'no') { this.busy.set(false); this.part()?.focus(); return; }
    // The form may have changed while the files went up. A date still being typed is handed over when its box loses the focus.
    const at = document.activeElement;
    if (at instanceof HTMLElement && at.closest('pp-date-picker') && this.host.nativeElement.contains(at)) at.blur();
    const now = this.read();
    if (!now) { this.busy.set(false); return; }
    const content = { files: this.files.ids(), ...now };
    const of = JSON.stringify(content);
    if (this.request.of !== of) this.request = { of, id: newRequest() };
    try {
      const q = await this.api.send({ ...content, request_id: this.request.id, seen: (this.chosen() ?? this.form()!.none).seen, ...(this.from.after_item ? { after_item: this.from.after_item } : {}) });
      this.forget();
      this.files.clear();
      await this.router.navigate(['/ask-hr/questions', q.id], { replaceUrl: true, state: { helpDeskSent: q } });
    } catch (err) {
      const { status, error, field } = errorOf(err);
      if (status === 400 && field === 'files') { this.files.lost((err as { error?: { upload_id?: string } }).error?.upload_id); this.request = { of: '', id: '' }; this.part()?.focus(); }
      else if ((status === 409 && error === 'FORM_CHANGED') || (status === 400 && field === 'topic_id')) {
        if (status === 400) this.turnTo('');
        this.note.set(CHANGED);
        await this.load();
      } else if (isNoRecord(err)) this.note.set(NO_RECORD_LINE);
      else { if (error === 'REQUEST_USED') this.request = { of: '', id: '' }; this.note.set(NOT_SENT); }
    }
    this.busy.set(false);
  }
}
