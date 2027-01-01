import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { CompanyService } from '../../core/company.service';
import { limitOf, limitWords } from './question-parts';
import { HelpDeskAnswersService, conflict, type SheetField, type SheetRow, type SheetVerdicts } from '../../core/help-desk-answers.service';
import {
  PpButton, PpCell, PpField, PpFile, PpFileList, PpFileUpload, PpInlineMessage, PpLozenge, PpPageHeader, PpPagination, PpSectionMessage, PpSelect, PpSectionMessageActions, PpIcon, 
  PpTableDirective, PpTableWrap, PpTextField, PpTextarea, type Option,
} from '../../ds';

const MB = 1024 * 1024;
const TYPES: [RegExp, string][] = [[/\.xlsx$/i, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'], [/\.csv$/i, 'text/csv']];
const NOT_SENT = 'The file could not be uploaded. Try again.';
const sizeText = (n: number) => (n >= MB ? `${Number((n / MB).toFixed(1))} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const LOZENGE: Record<string, string> = { 'question REQUIRED': 'No question', 'answer REQUIRED': 'No answer', 'topic NOT_FOUND': 'Topic not found', 'question TWICE': 'This question is on more than one row' };
type Line = SheetRow & { exists: boolean; problems: { field: SheetField; code: string }[]; open: Partial<Record<SheetField, true>>; /** The topic as the sheet had it. */ word: string };
const PAGE = 50;

/** NH-464 (HD-07): a spreadsheet of questions and answers, read, checked and added as drafts. */
@Component({
  selector: 'app-hd-spreadsheet',
  imports: [PpButton, PpCell, PpField, PpFile, PpFileList, PpFileUpload, PpInlineMessage, PpLozenge, PpPageHeader, PpPagination, PpSectionMessage, PpSectionMessageActions, PpSelect, PpIcon, PpTableDirective, PpTableWrap, PpTextField, PpTextarea],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: '.pp-stack > * { min-width: 0; } td span, p.pp-text, pp-field { white-space: pre-line; overflow-wrap: anywhere; } pp-file-list { overflow-wrap: anywhere; }',
  template: `
    <div class="pp-stack pp-gap-300">
      <pp-page-header heading="Check your questions and answers" [breadcrumbs]="crumbs" [description]="from()" />
      @if (!paused()) {
        @if (step() === 'file') {
          <div class="pp-stack pp-gap-150">
            <pp-field label="File" help="Excel or CSV. The first row needs the headings Question, Answer and Topic." [error]="error()">
              <pp-file-upload accept=".xlsx,.csv" (files)="picked($event)" />
            </pp-field>
            @if (sending(); as s) {
              <pp-file-list label="File"><pp-file [name]="s.name" [size]="size(s.size)" state="uploading" [progress]="progress()" (cancel)="stop()" /></pp-file-list>
            }
            @if (notChecked()) {
              <pp-section-message tone="danger" heading="The file could not be checked. Try again."><pp-section-message-actions><button ppButton type="button" [busy]="checking()" (click)="again()">Try again</button></pp-section-message-actions></pp-section-message>
            }
          </div>
        } @else if (step() === 'topics') {
          <pp-section-message tone="danger" heading="Something went wrong"><pp-section-message-actions><button ppButton type="button" [busy]="checking()" (click)="again()">Try again</button></pp-section-message-actions></pp-section-message>
        } @else {
          @if (unread().length) { <p class="pp-text">These columns were not read: {{ unread().join(', ') }}.</p> }
          @if (bad(); as n) { <pp-section-message tone="warning" [heading]="n === 1 ? '1 row needs fixing' : n + ' rows need fixing'">{{ others() }}</pp-section-message> }
          <pp-table-wrap>
            <table ppTable [stack]="true">
              <caption>Rows in the spreadsheet</caption>
              <thead><tr><th scope="col">Row</th><th scope="col">Question</th><th scope="col">Answer</th><th scope="col">Topic</th><th scope="col">Result</th></tr></thead>
              <tbody>
                @for (l of shown(); track l.row) {
                  <tr>
                    <td ppCell>{{ l.row }}</td>
                    <td ppCell label="Question">@if (l.open.question) {<input ppTextField autocomplete="off" [attr.aria-label]="'Question, row ' + l.row" [value]="l.question" (change)="typed(l, 'question', $any($event.target).value)" />} @else {<span>{{ l.question }}</span>}</td>
                    <td ppCell label="Answer">@if (l.open.answer) {<textarea ppTextarea rows="3" [attr.aria-label]="'Answer, row ' + l.row" [value]="l.answer" (change)="typed(l, 'answer', $any($event.target).value)"></textarea>} @else {<span>{{ l.answer }}</span>}</td>
                    <td ppCell label="Topic">@if (l.open.topic) {<pp-select [label]="'Topic, row ' + l.row" [options]="topicOptions(l)" [placeholder]="l.word ? undefined : '\u00a0'" [value]="l.topic || null" (valueChange)="typed(l, 'topic', $event ?? '')" />} @else {<span>{{ l.topic }}</span>}</td>
                    <td ppCell label="Result">
                      @if (l.exists) {Already in Company answers} @else if (!l.problems.length) {<pp-lozenge status="success">Ready</pp-lozenge>}
                      @else {<span class="pp-stack pp-gap-050">@for (p of l.problems; track $index) {<pp-lozenge status="warning">{{ lozenge(p) }}</pp-lozenge>}</span>}
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </pp-table-wrap>
          @if (lines().length > 50) { <pp-pagination noun="rows" [total]="lines().length" [pageSize]="50" [(page)]="page" /> }
          @if (notChecked()) {
            <pp-section-message tone="danger" heading="The file could not be checked. Try again."><pp-section-message-actions><button ppButton type="button" [busy]="checking()" (click)="again()">Try again</button></pp-section-message-actions></pp-section-message>
          }
          @if (full()) { <pp-inline-message tone="error" role="alert">There is not enough room. Company answers can hold 1,000.</pp-inline-message> }
          @if (notSaved()) { <pp-inline-message tone="error" role="alert">This could not be saved. Your changes are still here. Try again.</pp-inline-message> }
          <div class="pp-inline pp-gap-200">
            <button ppButton type="button" (click)="leave()">Cancel</button>
            @if (ready() && !full()) { <button ppButton appearance="primary" type="button" [busy]="checking() || adding()" [disabled]="notChecked()" (click)="add()">{{ ready() === 1 ? 'Add 1 as a draft' : 'Add ' + ready() + ' as drafts' }}</button> }
          </div>
        }
      }
    </div>
  `,
})
export class SpreadsheetPage {
  private readonly api = inject(HelpDeskAnswersService);
  private readonly router = inject(Router);
  protected readonly paused = inject(CompanyService).paused;
  protected readonly crumbs = [{ label: 'Company answers', link: '/help-desk/answers' }];
  protected readonly step = signal<'file' | 'topics' | 'rows'>('file');
  protected readonly error = signal<string | null>(null);
  protected readonly sending = signal<{ name: string; size: number } | null>(null);
  protected readonly progress = signal(0);
  protected readonly lines = signal<Line[]>([]);
  protected readonly unread = signal<string[]>([]);
  protected readonly checking = signal(false);
  protected readonly notChecked = signal(false);
  protected readonly notSaved = signal(false);
  protected readonly adding = signal(false);
  protected readonly page = signal(1);
  protected readonly size = sizeText;
  private readonly room = signal(1000);
  private readonly topics = signal<string[] | null>(null);
  private name = '';
  private turn = 0;
  private upload = 0;
  private aborter: AbortController | null = null;

  protected readonly bad = computed(() => this.lines().filter((l) => l.problems.length).length);
  protected readonly ready = computed(() => this.lines().filter((l) => !l.exists && !l.problems.length).length);
  protected readonly full = computed(() => this.ready() > this.room());
  protected readonly shown = computed(() => this.lines().slice((this.page() - 1) * PAGE, this.page() * PAGE));
  protected readonly from = computed(() => (this.step() === 'rows' ? `From ${this.name}. ${this.lines().length === 1 ? '1 row' : `${this.lines().length} rows`} read.` : undefined));
  protected readonly others = computed(() => {
    const n = this.ready(); const fix = 'Fix the rows here, or leave them out.';
    if (!n) return fix;
    if (this.lines().some((l) => l.exists)) return `${n} ${n === 1 ? 'is' : 'are'} ready. ${fix}`;
    return `${n === 1 ? 'The other one is' : `The other ${n} are`} ready. ${fix}`;
  });

  constructor() { inject(DestroyRef).onDestroy(() => { this.stop(); this.turn += 1; }); }

  protected stop(): void { this.upload += 1; this.aborter?.abort(); this.sending.set(null); this.turn += 1; this.checking.set(false); }
  protected leave(): void { void this.router.navigateByUrl('/help-desk/answers'); }
  protected lozenge(p: { field: string; code: string }): string { return p.code === 'TOO_LONG' ? 'This is too long' : LOZENGE[`${p.field} ${p.code}`] ?? p.code; }
  protected topicOptions(l: Line): Option[] {
    const names = this.topics() ?? [];
    return [...new Set([...(names.includes(l.word) || !l.word ? [] : [l.word]), ...names])].map((n) => ({ value: n, label: n }));
  }

  protected async picked(files: File[]): Promise<void> {
    const f = files[0];
    if (!f) return;
    this.stop(); this.turn += 1;
    const mine = this.upload;
    this.error.set(null); this.notChecked.set(false); this.checking.set(false);
    const refused = `${f.name} couldn't be accepted. Save it as a new Excel or CSV file and upload it again.`;
    const type = TYPES.find(([e]) => e.test(f.name))?.[1];
    if (!type) { this.error.set(refused); return; }
    if (f.size > 2 * MB) { this.error.set(`This file is ${Number((f.size / MB).toFixed(1))} MB. Choose a file up to 2 MB.`); return; }
    this.progress.set(0); this.sending.set({ name: f.name, size: f.size });
    this.aborter = new AbortController();
    let r;
    let limit: number | null = null;
    try { r = await this.api.readSheet(f, type, (p) => { if (mine === this.upload) this.progress.set(p); }, this.aborter.signal); } catch (e) { r = null; limit = limitOf(e); }
    if (mine !== this.upload) return;
    if (r?.state !== 'READY') {
      this.sending.set(null);
      const words: Record<string, string> = {
        NOT_A_SHEET: refused, BROKEN: refused, NO_ROWS: 'The file has no questions in it.', TOO_BIG: 'This file is too big. Split it into smaller files with up to 500 rows each.',
        NO_COLUMN: (r?.columns ?? []).map((c) => `The file needs a ${c} column.`).join('\n'),
      };
      this.error.set(limit ? limitWords(limit) : (r && words[r.code]) || NOT_SENT);
      return;
    }
    this.name = f.name;
    this.unread.set(r.unread);
    this.lines.set(r.rows.map((x) => ({ ...x, exists: false, problems: [], open: {}, word: x.topic })));
    await this.again();
    if (mine === this.upload) this.sending.set(null);
  }

  /** Checks all rows, and reads the topics when they are not here yet. An older answer is dropped. */
  protected async again(): Promise<void> {
    const mine = ++this.turn;
    this.checking.set(true); this.notChecked.set(false);
    const first = this.step() !== 'rows';
    const [topics, verdicts] = await Promise.allSettled([this.topics() ?? this.api.topics().then((t) => t.filter((x) => x.shown).map((x) => x.name)), this.api.checkRows(this.sent(this.lines()))]);
    if (mine !== this.turn) return;
    this.checking.set(false);
    if (topics.status === 'fulfilled') this.topics.set(topics.value);
    if (verdicts.status === 'rejected') { if (first) this.step.set('file'); this.notChecked.set(true); return; }
    this.judged(verdicts.value);
    if (topics.status === 'rejected') { this.step.set('topics'); return; }
    if (first) {
      const all = this.lines();
      if (all.length > PAGE) this.lines.set([...all.filter((l) => l.problems.length), ...all.filter((l) => !l.problems.length)]);
      this.step.set('rows');
    }
  }
  private sent(lines: Line[]): SheetRow[] { return [...lines].sort((a, b) => a.row - b.row).map(({ row, question, answer, topic }) => ({ row, question, answer, topic })); }
  private judged(v: SheetVerdicts): void {
    const by = new Map(v.rows.map((r) => [r.row, r]));
    this.room.set(v.room);
    this.lines.update((all) => all.map((l) => {
      const r = by.get(l.row);
      return r ? { ...l, exists: r.exists, problems: r.problems, open: { ...l.open, ...Object.fromEntries(r.problems.map((p) => [p.field, true])) } } : l;
    }));
  }
  protected typed(line: Line, field: SheetField, value: string): void {
    if (line[field] === value) return;
    this.lines.update((all) => all.map((l) => (l.row === line.row ? { ...l, [field]: value } : l)));
    this.notSaved.set(false);
    void this.again();
  }
  protected async add(): Promise<void> {
    if (this.adding() || this.checking() || this.notChecked()) return;
    this.adding.set(true); this.notSaved.set(false);
    try {
      await this.api.saveRows(this.sent(this.lines().filter((l) => !l.exists && !l.problems.length)));
      this.leave();
    } catch (e) {
      const c = conflict(e);
      if (c?.error === 'ROWS_CHANGED' && c.rows) this.judged({ rows: c.rows, room: c.room ?? this.room() });
      else if (c?.error === 'LIBRARY_FULL') this.room.set(c.room ?? 0);
      else this.notSaved.set(true);
      this.adding.set(false);
    }
  }
}
