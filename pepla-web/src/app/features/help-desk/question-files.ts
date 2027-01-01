import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, input, output, signal } from '@angular/core';
import { QuestionFilesService, type FileUse, type ShownFile } from '../../core/question-files.service';
import { PpButton, PpField, PpFile, PpFileList, PpFileUpload, PpInlineMessage, PpLink } from '../../ds';
import { errorOf, limitOf, limitWords, newRequest } from './question-parts';

/** NH-468 (HD-11): adding files to a message, showing them under one, and opening them. */
const MB = 1024 * 1024;
const MOST_BYTES = 10 * MB;
const MOST = 5;
const DOTS = 8_000_000;
const JPG = 'image/jpeg';
const TYPES: Record<string, string> = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', jpg: JPG, jpeg: JPG, png: 'image/png' };
export const sizeText = (n: number) => (n >= MB ? `${Number((n / MB).toFixed(1))} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const W = {
  kind: "This file can't be used. Use a PDF, Word, JPG or PNG up to 10 MB.", big: (n: number) => `This file is ${sizeText(n)}. Choose a file up to 10 MB.`, password: 'We refuse files with a password.',
  refused: (name: string) => `${name} couldn't be accepted. Save it as a new PDF and upload it again.`, picture: 'This picture could not be read. Choose another file.', failed: 'The file could not be uploaded. Try again.', most: 'You can add up to 5 files.',
};
type Item = { key: number; blob: Blob; name: string; type: string; size: number; state: 'reading' | 'held' | 'going' | 'ready' | 'refused'; progress: number; words?: string; again?: boolean; upload?: string };

/** A photo of more than 8 million dots is drawn smaller, upright and on white. */
async function smaller(file: File): Promise<{ blob: Blob; name: string; type: string } | null> {
  const pic = await createImageBitmap(file);
  try {
    if (pic.width * pic.height <= DOTS) return null;
    const by = Math.sqrt(DOTS / (pic.width * pic.height));
    const c = document.createElement('canvas');
    c.width = Math.floor(pic.width * by); c.height = Math.floor(pic.height * by);
    const pen = c.getContext('2d')!;
    pen.fillStyle = '#fff'; pen.fillRect(0, 0, c.width, c.height);
    pen.imageSmoothingQuality = 'high';
    pen.drawImage(pic, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, JPG, 0.9));
    if (!blob) throw new Error('not drawn');
    return { blob, name: file.name.replace(/\.(jpe?g|png)$/i, '') + '.jpg', type: JPG };
  } finally { pic.close(); }
}

/** The files of one message that is being written. In this page's memory only. */
export class FileSet {
  readonly items = signal<Item[]>([]);
  readonly note = signal<string | null>(null);
  readonly full = computed(() => this.items().length >= MOST);
  private keys = 0;
  private busy = false;
  private going: { key: number; stop: () => void } | null = null;
  private waiting: ((stay: boolean) => void)[] = [];
  constructor(private readonly api: QuestionFilesService, private readonly use: () => FileUse, /** May they leave yet? */ private readonly may: () => boolean = () => true) {}

  ids(): string[] { return this.items().map((i) => i.upload!).filter(Boolean); }
  get any() { return this.items().length > 0; }
  refused() { return this.items().find((i) => i.state === 'refused') ?? null; }
  private put(key: number, change: Partial<Item>) { this.items.update((l) => l.map((i) => (i.key === key ? { ...i, ...change } : i))); this.settle(); }
  private state(key: number) { return this.items().find((i) => i.key === key)?.state; }
  private settle() { if (this.items().some((i) => i.state !== 'ready' && i.state !== 'refused')) return; for (const w of this.waiting.splice(0)) w(true); }
  /** When nothing is going any more: ready to send, or not. */
  async done(): Promise<boolean> {
    if (this.items().some((i) => i.state !== 'ready' && i.state !== 'refused')) { void this.run(); if (!(await new Promise<boolean>((ok) => { this.waiting.push(ok); }))) return false; }
    return !this.refused();
  }
  async add(files: File[]): Promise<void> {
    this.note.set(files.length + this.items().length > MOST ? W.most : null);
    const mine: [Item, File][] = files.slice(0, MOST - this.items().length).map((f) => [{ key: ++this.keys, blob: f, name: f.name, type: TYPES[f.name.split('.').at(-1)!.toLowerCase()] ?? '', size: f.size, state: 'reading', progress: 0 }, f]);
    this.items.update((l) => [...l, ...mine.map(([i]) => i)]);
    for (const [i, f] of mine) await this.look(i, f);
  }
  private async look(i: Item, f: File) {
    const no = (words: string) => this.put(i.key, { state: 'refused', words });
    if (!i.type || !f.name.includes('.') || !f.size) return no(W.kind);
    if (i.type.startsWith('image/')) {
      try { const s = await smaller(f); if (this.state(i.key) !== 'reading') return; if (s) { this.put(i.key, { ...s, size: s.blob.size }); i = { ...i, size: s.blob.size }; } } catch { return this.state(i.key) === 'reading' ? no(W.picture) : undefined; }
    }
    if (this.state(i.key) !== 'reading') return;
    if (i.size > MOST_BYTES) return no(W.big(i.size));
    this.put(i.key, { state: 'held' });
    void this.run();
  }
  remove(key: number) {
    if (this.going?.key === key) this.going.stop();
    this.items.update((l) => l.filter((i) => i.key !== key));
    this.note.set(null);
    this.settle();
  }
  retry(key: number) { this.put(key, { state: 'held', words: undefined, again: false, upload: undefined, progress: 0 }); void this.run(); }
  /** The server says that this one cannot be used any more. */
  lost(upload: string | undefined) { const i = this.items().find((x) => x.upload === upload); if (i) this.put(i.key, { state: 'refused', words: W.failed, again: true, upload: undefined }); return !!i; }
  clear() { for (const w of this.waiting.splice(0)) w(false); this.going?.stop(); this.items.set([]); this.note.set(null); this.settle(); }

  /** One after the other: the test system runs only ten functions at once. */
  async run(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    for (let i = this.next(); i; i = this.next()) await this.send(i);
    this.busy = false;
  }
  private next() { return this.may() ? this.items().find((i) => i.state === 'held') : undefined; }
  private async send(i: Item): Promise<void> {
    let stopped = false;
    let request: XMLHttpRequest | null = null;
    this.going = { key: i.key, stop: () => { stopped = true; request?.abort(); } };
    this.put(i.key, { state: 'going', progress: 0 });
    try {
      const l = await this.api.start(this.use(), { name: i.name, type: i.type, size: i.blob.size, request_id: newRequest() });
      if (stopped) return;
      await new Promise<void>((ok, no) => {
        request = new XMLHttpRequest();
        request.open('PUT', l.url);
        for (const [k, v] of Object.entries(l.headers)) request.setRequestHeader(k, v);
        request.upload.onprogress = (e) => { if (!stopped && e.lengthComputable) this.put(i.key, { progress: Math.round((e.loaded / e.total) * 100) }); };
        request.onload = () => (request!.status >= 200 && request!.status < 300 ? ok() : no(new Error('not sent')));
        request.onerror = request.onabort = request.ontimeout = () => no(new Error('not sent'));
        request.send(i.blob);
      });
      if (stopped) return;
      const c = await this.api.check(l.upload_id);
      if (stopped) return;
      if (c.state === 'READY') this.put(i.key, { state: 'ready', upload: l.upload_id, name: c.file?.name ?? i.name, size: c.file?.size ?? i.size });
      else this.put(i.key, { state: 'refused', words: c.code === 'WRONG_KIND' ? W.kind : c.code === 'PASSWORD' ? W.password : i.type.startsWith('image/') ? W.picture : W.refused(i.name) });
    } catch (e) {
      const limit = limitOf(e);
      if (stopped) return;
      if (limit) this.stopAll(limitWords(limit), i.key);
      else this.put(i.key, { state: 'refused', words: W.failed, again: true });
    } finally { this.going = null; }
  }
  /** NH-505: the day's limit. This file and every one still waiting (also a photo being made smaller) stand refused with the words; none of them is sent up. Files that are ready stay. */
  private stopAll(words: string, key: number) {
    this.items.update((l) => l.map((i) => (i.key === key || i.state === 'held' || i.state === 'reading' ? { ...i, state: 'refused' as const, words, again: false, upload: undefined } : i)));
    this.settle();
  }
}

@Component({
  selector: 'app-hd-add-files',
  imports: [PpField, PpFile, PpFileList, PpFileUpload, PpInlineMessage],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (!set().full()) { <pp-field label="Add a file" group="list" [optional]="true"><pp-file-upload hint="PDF, Word or a photo" button="Choose file" [large]="true" accept=".pdf,.docx,.jpg,.jpeg,.png" [multiple]="true" (files)="set().add($event)" /></pp-field> }
    @if (set().note(); as n) { <pp-inline-message tone="error" role="alert">{{ n }}</pp-inline-message> }
    @if (set().items().length) {
      <pp-file-list label="Attached">
        @for (i of set().items(); track i.key) {
          <pp-file [name]="i.name" [size]="size(i.size)" [state]="i.state === 'going' ? 'uploading' : i.state === 'refused' ? 'error' : 'done'" [progress]="i.progress" [error]="i.words" [retryable]="!!i.again" buttonSize="large"
            [statusText]="i.state === 'ready' ? 'Ready to send' : ''" [attr.data-held]="i.state === 'held' || i.state === 'reading' ? '' : null" (cancel)="set().remove(i.key)" (remove)="set().remove(i.key)" (retry)="set().retry(i.key)" />
        }
      </pp-file-list>
    }`,
  host: { class: 'pp-stack pp-gap-150' },
  styles: ':host { overflow-wrap: anywhere; min-width: 0; } :host ::ng-deep .pp-file__name { white-space: normal; overflow-wrap: anywhere; } :host ::ng-deep pp-file[data-held] .pp-file__status { display: none; } /* the sticky footer sits above the page edge, so a button scrolled into view must stop higher than the design system leaves it */ :host ::ng-deep .pp-file button { scroll-margin-block-end: calc(var(--size-control-large) + var(--space-600) * 2); }',
})
export class HdAddFiles {
  readonly set = input.required<FileSet>();
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly size = sizeText;
  /** The first file that was refused gets the focus. */
  focus() { setTimeout(() => this.host.nativeElement.querySelector<HTMLElement>('.pp-file--error button')?.focus()); }
}

@Component({
  selector: 'app-hd-files',
  imports: [PpButton, PpFile, PpFileList, PpInlineMessage, PpLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @for (f of files(); track f.id) {
      <div class="pp-inline pp-gap-150"><pp-file-list label="Attached" class="pp-grow"><pp-file [name]="f.name" [size]="size(f.size)" [statusText]="from()" statusTone="neutral" [removable]="false" [attr.data-bare]="from() ? null : ''" /></pp-file-list>
      <button ppButton type="button" size="large" [busy]="opening() === f.id" (click)="open(f)">Open the file</button></div>
      @if (failed() === f.id) { <pp-inline-message tone="error" role="alert">The document could not be opened. Try again.</pp-inline-message> }
      @if (link(); as l) { @if (l.id === f.id) { <p class="pp-text">If no new tab opened, use this link. <a ppLink [external]="true" [href]="l.url">Open the file</a></p> } }
    }`,
  host: { class: 'pp-stack pp-gap-150' },
  styles: ':host { overflow-wrap: anywhere; min-width: 0; } .pp-inline > * { min-width: 0; } :host ::ng-deep pp-file[data-bare] .pp-file__status { display: none; } :host ::ng-deep .pp-file__name { white-space: normal; overflow-wrap: anywhere; }',
})
export class HdFiles {
  private readonly api = inject(QuestionFilesService);
  readonly question = input.required<string>();
  readonly files = input.required<ShownFile[]>();
  readonly from = input.required<string>();
  readonly hr = input(false);
  /** HR's side: it may not be read any more. */
  readonly gone = output<void>();
  protected readonly size = sizeText;
  protected readonly opening = signal<string | null>(null);
  protected readonly failed = signal<string | null>(null);
  protected readonly link = signal<{ id: string; url: string } | null>(null);
  protected async open(f: ShownFile): Promise<void> {
    if (this.opening()) return;
    this.failed.set(null); this.link.set(null); this.opening.set(f.id);
    const tab = window.open('', '_blank');
    if (tab) tab.opener = null;
    try {
      const { url } = await this.api.link(this.hr(), this.question(), f.id);
      if (tab) tab.location.href = url;
      this.link.set({ id: f.id, url });
    } catch (e) {
      tab?.close();
      if (this.hr() && [403, 404].includes(errorOf(e).status)) { this.opening.set(null); return this.gone.emit(); }
      this.failed.set(f.id);
    }
    this.opening.set(null);
  }
}
