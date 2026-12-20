import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CompanyService } from '../../core/company.service';
import { pausedRefusal } from '../../core/paused';
import { MAX_BYTES, columnWord, readStaffFile, templateCsv, type StaffFile } from '../../core/people/staff-file';
import { UploadError, UploadService, type CheckAnswer, type Upload } from '../../core/people/upload.service';
import {
  PpButton, PpCell, PpField, PpFileUpload, PpLink, PpPageHeader, PpProgressBar, PpSectionMessage, PpSectionMessageActions, PpTableDirective, PpTableWrap, formatDate,
} from '../../ds';

const WORDS: Record<string, string> = {
  REQUIRED: 'This is required', TOO_LONG: 'This is too long', EMAIL_FORMAT: 'Check the email address', PHONE_FORMAT: 'Use numbers and spaces only, like 081 234 5678.',
  DATE_FORMAT: 'Use a date like 2025-03-01', START_FUTURE: 'This date is in the future. Use Add a person for someone who has not started yet.', START_TOO_OLD: 'Check the year',
  EMERGENCY_INCOMPLETE: "Add the emergency contact's name and phone", STAFF_NUMBER_FORMAT: 'Use letters, numbers, spaces, dots, slashes or dashes',
  EMAIL_IN_PEOPLE: 'This person is already in People', EMAIL_LEFT: 'This person left. Use Rehire on their record.', EMAIL_IN_ONBOARDING: 'This person is already being onboarded',
  EMAIL_TWICE: 'This email is on more than one row', MANAGER_SELF: 'A person cannot be their own manager', MANAGER_LEFT: 'This manager has left',
  MANAGER_UNKNOWN: 'No one in the file or in People has this email', MANAGER_LOOP: 'These managers report to each other',
  STAFF_NUMBER_TAKEN: 'This staff number is already used in People', STAFF_NUMBER_TWICE: 'This staff number is on more than one row',
  NO_ROWS: 'The file has no people in it.', TOO_MANY_PEOPLE: 'This would take People past 5,000 people.', TOO_MANY_ROWS: 'This file has more than 1,000 people. Split it into smaller files.',
};
type Step = 'opening' | 'file' | 'adding' | 'done';

/** NH-375 step B: HR uploads current staff from one CSV file (/hr/people/upload). */
@Component({
  selector: 'app-people-upload',
  imports: [RouterLink, PpButton, PpCell, PpField, PpFileUpload, PpLink, PpPageHeader, PpProgressBar, PpSectionMessage, PpSectionMessageActions, PpTableDirective, PpTableWrap],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pp-stack pp-gap-300">
      <pp-page-header heading="Upload staff" />
      @switch (step()) {
        @case ('file') {
          <p class="pp-text">Add the people who already work here from one file. Every row is checked before anything is saved.</p>
          <ul class="pp-text">
            <li>Save your sheet as a CSV file.</li>
            <li>One person per row, up to 1,000 rows.</li>
            <li>ID, tax and bank numbers are not uploaded. Each person adds them later with proof.</li>
            <li>Nobody gets an email.</li>
          </ul>
          <div><button ppButton type="button" appearance="link" (click)="template()">Download the template</button></div>
          <pp-field label="Staff file" [error]="fileError()"><pp-file-upload accept=".csv,text/csv" (files)="picked($event)" /></pp-field>
          @if (tooMany()) { <p class="pp-text" role="alert">This file has more than 1,000 people. Split it into smaller files.</p> }
          @if (file()?.missing?.length) { @for (m of file()!.missing; track m) { <p class="pp-text" role="alert">The file needs a {{ m }} column.</p> } }
          @if (failed() === 'check') {
            <pp-section-message tone="danger" heading="The file could not be checked. Try again."><pp-section-message-actions><button ppButton type="button" (click)="check()">Try again</button></pp-section-message-actions></pp-section-message>
          }
          @if (failed() === 'add') {
            <pp-section-message tone="danger" heading="The people could not be added. Try again."><pp-section-message-actions><button ppButton type="button" (click)="add()">Try again</button></pp-section-message-actions></pp-section-message>
          }
          @if (running()) { <p class="pp-text" role="alert">Another upload is still running. Wait for it to finish.</p> }
          @if (answer(); as a) {
            @if (unreadLine()) { <p class="pp-text">{{ unreadLine() }}</p> }
            @if (file()?.sensitive) { <p class="pp-text">ID, tax, bank and pay details are never uploaded.</p> }
            @for (f of a.file_problems; track f) { <p class="pp-text" role="alert">{{ words(f) }}</p> }
            @if (a.problems.length) {
              <p class="pp-text">{{ rowsLine() }}</p>
              <pp-table-wrap>
                <table ppTable [stack]="true">
                  <caption>Rows to fix</caption>
                  <thead><tr><th scope="col">Row</th><th scope="col">Column</th><th scope="col">What to fix</th></tr></thead>
                  <tbody>
                    @for (p of a.problems; track $index) {
                      <tr><td ppCell label="Row">{{ p.row }}</td><td ppCell label="Column">{{ col(p.column) }}</td><td ppCell label="What to fix">{{ words(p.code) }}</td></tr>
                    }
                  </tbody>
                </table>
              </pp-table-wrap>
              @if (more()) { <p class="pp-text">and {{ more() }} more</p> }
            }
            @if (!a.ready) {
              <p class="pp-text">Fix these rows in your file, then choose it again. Nothing has been saved.</p>
            } @else {
              <p class="pp-text">{{ a.total === 1 ? '1 person is ready to add.' : a.total + ' people are ready to add.' }}</p>
              <pp-table-wrap>
                <table ppTable [stack]="true">
                  <caption>People to add</caption>
                  <thead><tr><th scope="col">Name</th><th scope="col">Email</th><th scope="col">Job title</th><th scope="col">Department</th><th scope="col">Manager</th><th scope="col">Start date</th></tr></thead>
                  <tbody>
                    @for (p of a.people; track p.row) {
                      <tr><td ppCell>{{ p.name }}</td><td ppCell label="Email">{{ p.email }}</td><td ppCell label="Job title">{{ p.job_title ?? '' }}</td><td ppCell label="Department">{{ p.department ?? '' }}</td><td ppCell label="Manager">{{ p.manager ?? '' }}</td><td ppCell label="Start date">{{ date(p.start_date) }}</td></tr>
                    }
                  </tbody>
                </table>
              </pp-table-wrap>
              <div class="pp-inline pp-gap-200">
                <button ppButton appearance="primary" type="button" [busy]="busy()" (click)="add()">{{ a.total === 1 ? 'Add 1 person' : 'Add ' + a.total + ' people' }}</button>
                <p class="pp-text">They are added as Active. Nobody gets an email.</p>
              </div>
            }
          }
        }
        @case ('adding') {
          @if (upload(); as u) {
            <pp-progress-bar label="Adding people" [value]="u.saved" [max]="u.total" [valueText]="u.saved + ' of ' + u.total" />
            <p class="pp-text">Adding people... {{ u.saved }} of {{ u.total }}</p>
          }
        }
        @case ('done') {
          @if (upload(); as u) {
            <p class="pp-text">{{ doneLine() }}</p>
            <div><a ppLink routerLink="/hr/people">Go to People</a></div>
          }
        }
      }
    </div>
  `,
})
export class PeopleUploadPage {
  private readonly api = inject(UploadService);
  protected readonly paused = inject(CompanyService).paused;
  protected readonly step = signal<Step>('opening');
  protected readonly file = signal<StaffFile | null>(null);
  protected readonly fileError = signal<string | null>(null);
  protected readonly tooMany = signal(false);
  protected readonly answer = signal<CheckAnswer | null>(null);
  protected readonly failed = signal<'check' | 'add' | null>(null);
  protected readonly running = signal(false);
  protected readonly busy = signal(false);
  protected readonly upload = signal<Upload | null>(null);
  private timer: ReturnType<typeof setTimeout> | undefined;
  private gone = false;
  protected readonly unreadLine = computed(() => (this.file()?.unread.length ? `These columns were not read: ${this.file()!.unread.join(', ')}.` : ''));
  protected readonly rowsLine = computed(() => { const k = new Set(this.answer()?.problems.map((p) => p.row)).size; return k === 1 ? '1 row needs fixing.' : `${k} rows need fixing.`; });
  protected readonly more = computed(() => { const a = this.answer(); return a ? Math.max(0, (a.problems_total ?? a.problems.length) - a.problems.length) : 0; });
  protected readonly doneLine = computed(() => {
    const u = this.upload()!;
    if (u.status === 'SAVED') return `${u.saved} people added.`;
    if (u.status === 'SAVED_WITH_PROBLEMS') return `${u.saved} of ${u.total} people added. These rows could not be saved: ${u.failed_rows.join(', ')}.`;
    return `${u.saved} of ${u.total} people added. The rest could not be saved. Check People before you upload again.`;
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => { this.gone = true; clearTimeout(this.timer); });
    void this.open();
  }

  private async open(): Promise<void> {
    try {
      const u = await this.api.current();
      if (u && u.status === 'SAVING') { this.upload.set(u); this.step.set('adding'); this.poll(); return; }
    } catch { /* the file step */ }
    this.step.set('file');
  }

  protected words(code: string): string { return WORDS[code] ?? code; }
  protected col(k: string): string { return columnWord(k); }
  protected date(d: string): string { return /^\d{4}-\d{2}-\d{2}$/.test(d) ? formatDate(`${d}T00:00:00`, { year: true }) : d; }

  protected template(): void {
    const url = URL.createObjectURL(new Blob([templateCsv()], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = 'staff-upload-template.csv'; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  protected async picked(files: File[]): Promise<void> {
    const f = files[0];
    this.answer.set(null); this.failed.set(null); this.running.set(false); this.tooMany.set(false); this.file.set(null);
    if (!f) return;
    if (f.size > MAX_BYTES || !/\.csv$/i.test(f.name)) { this.fileError.set('Choose a CSV file of 1 MB or less.'); return; }
    this.fileError.set(null);
    const read = readStaffFile(await f.text());
    this.file.set(read);
    if (read.tooMany) { this.tooMany.set(true); return; }
    if (read.missing.length) return;
    await this.check();
  }

  protected async check(): Promise<void> {
    const f = this.file();
    if (!f) return;
    this.failed.set(null);
    try {
      this.answer.set(await this.api.check(f.rows));
    } catch (e) {
      if (e instanceof UploadError && pausedRefusal(e.status, e.body)) { this.paused.set(true); return; }
      this.failed.set('check');
    }
  }

  protected async add(): Promise<void> {
    const f = this.file();
    if (!f || this.busy()) return;
    this.busy.set(true); this.failed.set(null); this.running.set(false);
    try {
      const r = await this.api.add(f.rows);
      this.upload.set({ upload_id: r.upload_id, status: 'SAVING', total: r.total, saved: 0, failed: 0, failed_rows: [] });
      this.step.set('adding');
      this.poll();
    } catch (e) {
      if (e instanceof UploadError && pausedRefusal(e.status, e.body)) { this.paused.set(true); this.answer.set(null); }
      else if (e instanceof UploadError && e.status === 409) { this.running.set(true); this.answer.set(null); }
      else if (e instanceof UploadError && e.status === 422) { const b = e.body as Partial<CheckAnswer>; this.answer.set({ total: 0, ready: false, people: [], problems: b.problems ?? [], problems_total: b.problems_total, file_problems: b.file_problems ?? [] }); }
      else { this.failed.set('add'); }
    } finally {
      this.busy.set(false);
    }
  }

  private poll(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(async () => {
      if (this.gone) return;
      try {
        const u = await this.api.current();
        if (u) this.upload.set(u);
        if (u && u.status !== 'SAVING') { this.step.set('done'); return; }
      } catch { /* try again on the next tick */ }
      this.poll();
    }, 3000);
  }
}
