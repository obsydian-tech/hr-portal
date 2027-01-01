import { ChangeDetectionStrategy, Component, DestroyRef, inject, input, output, signal } from '@angular/core';
import { HelpDeskAnswersService, type DocFile } from '../../core/help-desk-answers.service';
import { limitOf, limitWords } from './question-parts';
import { PpField, PpFile, PpFileList, PpFileUpload } from '../../ds';

const MB = 1024 * 1024;
const MOST = 10 * MB;
const TYPES: Record<string, string> = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
export const HINT = 'PDF or Word. We refuse files with a password.';
const bytes = (n: number) => (n < MB ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / MB).toFixed(1)} MB`);
/** "6 pages, 310 KB", "1 page, 12 KB", Word: "310 KB". */
export const facts = (f: DocFile) => (f.type === TYPES['pdf'] && f.pages ? `${f.pages} ${f.pages === 1 ? 'page' : 'pages'}, ${bytes(f.size)}` : bytes(f.size));
export type Chosen = { upload_id: string; file: DocFile };
type Picked = { name: string; size: number; state: 'sending' | 'ready'; progress: number; file?: DocFile };

/** NH-463 (HD-06): the "File" of a document. Each file picked is a new upload; an answer for an older one is dropped. */
@Component({
  selector: 'app-hd-doc-file',
  imports: [PpField, PpFile, PpFileList, PpFileUpload],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <pp-field label="File" group="list" [error]="error() || required()">
      @if (picked(); as p) {
        <pp-file-list label="File">
          @if (p.state === 'sending') {
            <pp-file [name]="p.name" [size]="size(p.size)" state="uploading" [progress]="p.progress" (cancel)="drop()" />
          } @else {
            <pp-file [name]="p.name" [size]="facts(p.file!)" state="done" statusText="Checked and ready" (remove)="drop()" />
          }
        </pp-file-list>
      }
      @if (refused(); as f) {
        <pp-file-list label="File"><pp-file [name]="f.name" [size]="size(f.size)" state="error" [retryable]="false" (remove)="drop()" /></pp-file-list>
      }
      <pp-file-upload [hint]="hint" accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" (files)="pick($event[0])" />
    </pp-field>
  `,
})
export class DocFileField {
  /** "This is required", set by the form when it is saved without a ready file. */
  readonly required = input<string>('');
  readonly chosen = output<Chosen | null>();
  readonly sending = output<boolean>();
  /** True while a file that did not get in stands in "File": the form saves nothing until a good file is picked or it is removed. */
  readonly refusing = output<boolean>();
  private readonly api = inject(HelpDeskAnswersService);
  protected readonly hint = HINT;
  protected readonly facts = facts;
  protected readonly picked = signal<Picked | null>(null);
  protected readonly error = signal('');
  protected readonly refused = signal<{ name: string; size: number } | null>(null);
  private turn = 0;
  private xhr: XMLHttpRequest | null = null;

  constructor() { inject(DestroyRef).onDestroy(() => { this.turn++; this.xhr?.abort(); }); }
  protected size(n: number) { return bytes(n); }

  protected drop(): void {
    this.turn++;
    this.xhr?.abort();
    this.allow();
    this.picked.set(null);
    this.chosen.emit(null);
    this.sending.emit(false);
  }

  private allow(): void {
    this.error.set('');
    this.refused.set(null);
    this.refusing.emit(false);
  }

  private refuse(f: File, why: string): void {
    this.picked.set(null);
    this.error.set(why);
    this.refused.set({ name: f.name, size: f.size });
    this.refusing.emit(true);
  }

  protected async pick(f: File | undefined): Promise<void> {
    if (!f) return;
    const turn = ++this.turn;
    this.xhr?.abort();
    this.allow();
    this.picked.set(null);
    this.chosen.emit(null);
    this.sending.emit(false);
    const end = /\.(pdf|docx)$/i.exec(f.name)?.[1]?.toLowerCase();
    if (!end || (f.type && f.type !== TYPES[end])) { this.refuse(f, `${f.name} couldn't be accepted. Save it as a new PDF and upload it again.`); return; }
    if (f.size > MOST) { this.refuse(f, `This file is ${(f.size / MB).toFixed(1)} MB. Choose a file up to 10 MB.`); return; }
    this.picked.set({ name: f.name, size: f.size, state: 'sending', progress: 0 });
    this.sending.emit(true);
    try {
      const sent = await this.api.upload(f.name, TYPES[end]!, f.size, crypto.randomUUID());
      if (turn !== this.turn) return;
      await this.put(sent.url, sent.headers, f, turn);
      if (turn !== this.turn) return;
      const c = await this.api.check(sent.upload_id);
      if (turn !== this.turn) return;
      if (c.state === 'READY') {
        this.picked.set({ name: f.name, size: f.size, state: 'ready', progress: 100, file: c.file });
        this.chosen.emit({ upload_id: sent.upload_id, file: c.file });
      } else this.refuse(f, `${f.name} couldn't be accepted. Save it as a new PDF and upload it again.`);
    } catch (e) {
      if (turn !== this.turn) return;
      const limit = limitOf(e);
      this.refuse(f, limit ? limitWords(limit) : 'The file could not be uploaded. Try again.');
    } finally { if (turn === this.turn) this.sending.emit(false); }
  }

  private put(url: string, headers: Record<string, string>, f: File, turn: number): Promise<void> {
    return new Promise((done, fail) => {
      const x = new XMLHttpRequest();
      this.xhr = x;
      x.open('PUT', url);
      for (const [k, v] of Object.entries(headers ?? {})) x.setRequestHeader(k, v);
      x.upload.onprogress = (e) => { if (turn === this.turn && e.lengthComputable) this.picked.update((p) => (p ? { ...p, progress: Math.round((e.loaded / e.total) * 100) } : p)); };
      x.onload = () => (x.status >= 200 && x.status < 300 ? done() : fail(new Error(`store ${x.status}`)));
      x.onerror = x.onabort = () => fail(new Error('store'));
      x.send(f);
    });
  }
}
