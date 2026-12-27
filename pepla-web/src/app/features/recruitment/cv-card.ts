import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { PpButton, PpCard, PpCardFooter, PpField, PpFile, PpFileList, PpFileUpload, PpModalDialog, PpModalFooter, PpSectionMessage, PpSectionMessageActions } from '../../ds';
import { HireApi } from './hire-api';
import { shortDate } from './hire-format';
import { SAVE_FAIL } from './not-hired-dialog';

/** What `GET /v1/candidates/{id}/cv` and the save answer with: the facts only, never a key or a link (NH-321 step A). */
interface Cv { file_name: string; content_type: string; size: number; added_at: string; added_by_name: string; }

const MB = 1024 * 1024;
const LIMIT = 5 * MB;
const PDF = 'application/pdf';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const sizeText = (bytes: number) => (bytes >= MB ? `${Number((bytes / MB).toFixed(1))} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
const notCv = (name: string) => `${name} couldn't be accepted. Save it as a new PDF and upload it again.`;
const oldWord = (name: string) => `${name} is an old Word file. Save it as a PDF and try again.`;
const TOO_BIG = 'Too big. The limit is 5 MB.';

/**
 * The candidate's CV on the record's Overview (NH-321 step B, D-321.18 to D-321.20).
 *
 * The card is drawn only when the CV read answers 200, or fails. A 404 or 403 draws nothing and says nothing. Recruiters add, replace and
 * remove; the role's hiring manager only opens. The page asks for a link on a press and never ahead. Cancel on an upload stops it and
 * nothing else: it never sends a DELETE, never touches the CV that was there, and never shows the save-failed words.
 */
@Component({
  selector: 'app-cv-card',
  imports: [PpButton, PpCard, PpCardFooter, PpField, PpFile, PpFileList, PpFileUpload, PpModalDialog, PpModalFooter, PpSectionMessage, PpSectionMessageActions],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[hidden]': 'state() === "none"' },
  template: `
    @if (state() !== 'none') {
      <pp-card heading="CV" [level]="2">
        @if (state() === 'failed') {
          <pp-section-message tone="danger" heading="The CV could not be loaded.">
            <pp-section-message-actions><button ppButton type="button" [size]="size()" (click)="read()">Try again</button></pp-section-message-actions>
          </pp-section-message>
        } @else {
          <div class="pp-stack pp-gap-150">
            @if (cv() || sending() || refused()) {
              <pp-file-list label="CV">
                @if (sending(); as s) {
                  <pp-file [name]="s.name" [size]="sizeOf(s.size)" state="uploading" [progress]="progress()" (cancel)="cancel()" />
                } @else if (refused(); as f) {
                  <pp-file [name]="f.name" [size]="sizeOf(f.size)" state="error" [error]="f.words" [removable]="false" [retryable]="false" />
                }
                @if (cv(); as c) {
                  @if (!sending()) {
                    <pp-file [name]="c.file_name" [size]="sizeOf(c.size)" [statusText]="added()" statusTone="neutral" [removable]="recruiter()" (remove)="asking.set(true)" />
                  }
                }
              </pp-file-list>
            }
            @if (!cv() && !sending()) {
              <p class="pp-text">No CV yet.</p>
              @if (recruiter()) {
                <pp-field [error]="fieldError()">
                  <pp-file-upload [compact]="true" [large]="phone()" title="Upload a PDF or Word file" accept=".pdf,.docx" (files)="pick($event)" />
                </pp-field>
              }
            }
            @if (cv() && fieldError(); as words) { <pp-section-message tone="danger" [heading]="words" /> }
            @if (saveFailed()) { <pp-section-message tone="danger" [heading]="saveFail" /> }
          </div>
          @if (cv() && !sending()) {
            <pp-card-footer>
              <button ppButton type="button" [size]="size()" (click)="open()">Open</button>
              @if (recruiter()) {
                <button ppButton type="button" [size]="size()" (click)="choose()">Replace</button>
                <div hidden><pp-file-upload #replace [compact]="true" accept=".pdf,.docx" (files)="pick($event)" /></div>
              }
            </pp-card-footer>
          }
        }
      </pp-card>
    }
    <pp-modal-dialog [open]="asking()" [heading]="'Remove ' + (cv()?.file_name ?? '') + '?'" tone="danger" [closable]="true" (closed)="asking.set(false)">
      <pp-modal-footer>
        <button ppButton type="button" (click)="asking.set(false)">Cancel</button>
        <button ppButton appearance="danger" type="button" (click)="remove()">Remove</button>
      </pp-modal-footer>
    </pp-modal-dialog>`,
})
export class CvCard {
  readonly candidateId = input.required<string>();
  readonly recruiter = input(false);
  readonly phone = input(false);

  private readonly api = inject(HireApi);
  protected readonly saveFail = SAVE_FAIL;
  protected readonly state = signal<'none' | 'ready' | 'failed'>('none');
  protected readonly cv = signal<Cv | null>(null);
  /** The file on its way: its name and size, kept while it uploads. */
  protected readonly sending = signal<{ name: string; size: number } | null>(null);
  protected readonly progress = signal(0);
  /** A file that was refused by the server or failed on its way: shown as a row with its words. */
  protected readonly refused = signal<{ name: string; size: number; words: string } | null>(null);
  /** A file the page refused before any call: the words sit on the upload field. */
  protected readonly fieldError = signal<string | null>(null);
  protected readonly saveFailed = signal(false);
  protected readonly asking = signal(false);
  protected readonly size = computed<'large' | 'medium'>(() => (this.phone() ? 'large' : 'medium'));
  protected readonly added = computed(() => { const c = this.cv(); return c ? `Added ${shortDate(c.added_at)} by ${c.added_by_name}` : ''; });
  protected readonly sizeOf = sizeText;
  private readonly picker = viewChild('replace', { read: ElementRef });

  /** Moves on for each read, upload and candidate, so an answer that comes late is dropped, never shown on the next one. */
  private reading = 0;
  private uploading = 0;
  private request: XMLHttpRequest | null = null;
  /** True from the moment the save call is sent until its answer: Cancel is ignored then, because the server saves anyway. */
  private saving = false;
  private opening = false;
  private removing = false;

  constructor() {
    effect(() => {
      this.candidateId();
      untracked(() => { this.stopUpload(); this.state.set('none'); this.cv.set(null); this.asking.set(false); this.clearWords(); void this.read(); });
    });
    inject(DestroyRef).onDestroy(() => this.stopUpload());
  }

  private path(rest = '') { return `/v1/candidates/${encodeURIComponent(this.candidateId())}/cv${rest}`; }
  private clearWords() { this.refused.set(null); this.fieldError.set(null); this.saveFailed.set(false); }

  protected async read() {
    const run = ++this.reading;
    const r = await this.api.call<{ cv?: Cv | null }>('GET', this.path());
    if (run !== this.reading) return;
    if (r?.status === 200) { this.cv.set(r.body?.cv ?? null); this.state.set('ready'); }
    else this.state.set(r?.status === 404 || r?.status === 403 ? 'none' : 'failed');
  }

  protected choose() { (this.picker()?.nativeElement as HTMLElement | undefined)?.querySelector('input')?.click(); }

  /** The checks before any call (D-321.20): the type by name and browser type, then the size. */
  protected pick(files: File[]) {
    const f = files[0];
    if (!f || this.sending()) return;
    this.clearWords();
    const name = f.name.toLowerCase();
    if (name.endsWith('.doc')) { this.fieldError.set(oldWord(f.name)); return; }
    const type = name.endsWith('.pdf') && f.type === PDF ? PDF : name.endsWith('.docx') && (f.type === DOCX || f.type === '') ? DOCX : null;
    if (!type || f.size < 1) { this.fieldError.set(notCv(f.name)); return; }
    if (f.size > LIMIT) { this.fieldError.set(TOO_BIG); return; }
    void this.upload(f, type);
  }

  /** Link, then the file to the file store, then the save. Each step looks first at whether this upload was cancelled or replaced. */
  private async upload(f: File, type: string) {
    const run = ++this.uploading;
    const path = this.path();
    const failed = (words: string) => { this.sending.set(null); this.refused.set({ name: f.name, size: f.size, words }); };
    this.progress.set(0);
    this.sending.set({ name: f.name, size: f.size });

    const link = await this.api.call<{ upload_url?: string; key?: string }>('POST', `${path}/upload-link`, { file_name: f.name, content_type: type, file_size: f.size });
    if (run !== this.uploading) return;
    if (link?.status !== 200 || !link.body?.upload_url || !link.body.key) return failed(SAVE_FAIL);

    const sent = await this.send(link.body.upload_url, f, type);
    if (run !== this.uploading) return;
    if (!sent) return failed(SAVE_FAIL);

    this.saving = true;
    const saved = await this.api.call<{ cv?: Cv; code?: string }>('PUT', path, { key: link.body.key, file_name: f.name });
    if (run !== this.uploading) return;
    this.saving = false;
    if (saved?.status !== 200 || !saved.body?.cv) return failed(saved?.status === 400 && saved.body?.code === 'NOT_A_CV_FILE' ? notCv(f.name) : SAVE_FAIL);
    this.sending.set(null);
    this.cv.set(saved.body.cv);
  }

  /** The file goes straight to the file store, with no sign-in token, so the progress can be read. */
  private send(url: string, f: File, type: string): Promise<boolean> {
    return new Promise((done) => {
      const x = new XMLHttpRequest();
      this.request = x;
      x.open('PUT', url);
      x.setRequestHeader('Content-Type', type);
      x.upload.onprogress = (e) => { if (e.lengthComputable && this.request === x) this.progress.set(Math.round((e.loaded / e.total) * 100)); };
      x.onload = () => done(x.status >= 200 && x.status < 300);
      x.onerror = x.onabort = x.ontimeout = () => done(false);
      x.send(f);
    });
  }

  /** Stops whatever step the upload is on (the link, the file or the save) and drops its answer. */
  private stopUpload() {
    this.uploading++;
    this.saving = false;
    this.request?.abort();
    this.request = null;
    this.sending.set(null);
  }

  /** Cancel upload: stops the upload and nothing more. No call is made, the earlier CV stays, and no words are shown. Once the save is sent it does nothing, and the row follows the save's answer. */
  protected cancel() { if (!this.saving) this.stopUpload(); }

  /** The tab opens on the press (Safari blocks one opened after a wait), loses its opener, and is sent to the link when it arrives. */
  protected async open() {
    if (this.opening) return;
    this.opening = true;
    this.saveFailed.set(false);
    const tab = window.open('', '_blank');
    if (tab) tab.opener = null;
    const id = this.candidateId();
    const r = await this.api.call<{ url?: string }>('POST', this.path('/open'));
    this.opening = false;
    if (r?.status === 200 && r.body?.url && tab) { tab.location.href = r.body.url; return; }
    tab?.close();
    if (id === this.candidateId()) this.saveFailed.set(true);
  }

  protected async remove() {
    if (this.removing) return;
    this.removing = true;
    this.asking.set(false);
    this.clearWords();
    const id = this.candidateId();
    const r = await this.api.call('DELETE', this.path());
    this.removing = false;
    if (id !== this.candidateId()) return;
    if (r?.status === 200) this.cv.set(null); else this.saveFailed.set(true);
  }
}
