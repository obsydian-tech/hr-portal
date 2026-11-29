import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { PpButton, PpButtonGroup, PpDraftCard, PpPageHeader, PpSectionMessage, PpSkeleton, PpSkeletonGroup } from '../../ds';
import { FLAG_WORDS } from './flags';
import { HireApi } from './hire-api';
import { INTERVIEW_WORDS } from './interviews/interview-words';
import { SAVE_FAIL } from './not-hired-dialog';

/** One reminder draft as the page keeps it: never the candidate's address, id, kind or status (rule 7). */
interface Draft { id: string; body: string; createdAt: string; title: string | null; }
const MAX = 5000;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function draftOf(d: unknown): Draft | null {
  if (!isObj(d) || typeof d['id'] !== 'string' || typeof d['body'] !== 'string') return null;
  return { id: d['id'], body: d['body'], createdAt: typeof d['createdAt'] === 'string' ? d['createdAt'] : '', title: typeof d['title'] === 'string' && d['title'].trim() ? d['title'] : null };
}

/**
 * Waiting for you (`/hire/waiting`, REC-UI-05 step A rule 7): Batsi's open reminder drafts, newest first, to edit or decline.
 * A draft is never emailed from here (U-12, U-18): the page has Edit and Decline only.
 */
@Component({
  selector: 'app-waiting-page',
  imports: [PpButton, PpButtonGroup, PpDraftCard, PpPageHeader, PpSectionMessage, PpSkeleton, PpSkeletonGroup],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pp-stack pp-gap-200">
      <pp-page-header [heading]="w.waiting" />
      @if (state() === 'loading') {
        <pp-skeleton-group label="Loading" class="pp-stack pp-gap-150"><pp-skeleton shape="card" /></pp-skeleton-group>
      } @else if (drafts().length) {
        <div class="pp-stack pp-gap-150">
          @for (d of drafts(); track d.id) {
            <pp-draft-card [mark]="w.suggested" [heading]="d.title ?? undefined" [body]="d.body" [editing]="editing() === d.id" [(text)]="text">
              @if (failed() === d.id) { <pp-section-message tone="danger" [heading]="saveFail" /> }
              <pp-button-group>
                @if (editing() === d.id) {
                  <button ppButton type="button" appearance="primary" [disabled]="!canSave()" [busy]="busy() === d.id" (click)="save(d)">{{ iw.save }}</button>
                  <button ppButton type="button" appearance="subtle" (click)="cancel()">{{ iw.cancel }}</button>
                } @else {
                  <button ppButton type="button" [disabled]="busy() === d.id" (click)="edit(d)">{{ words.edit }}</button>
                  <button ppButton type="button" appearance="subtle" [busy]="busy() === d.id" (click)="decline(d)">{{ words.decline }}</button>
                }
              </pp-button-group>
            </pp-draft-card>
          }
        </div>
        <p class="pp-text pp-text--small pp-text--subtle">{{ w.note }}</p>
      }
    </div>
  `,
})
export class WaitingPage {
  private readonly api = inject(HireApi);
  protected readonly w = FLAG_WORDS;
  protected readonly words = { edit: 'Edit', decline: 'Decline' } as const;
  /** D-T-05.5: the app's existing words, reused (the kit draws no edit state). */
  protected readonly iw = { save: INTERVIEW_WORDS.close['save']!, cancel: INTERVIEW_WORDS.close['cancel']! };
  protected readonly saveFail = SAVE_FAIL;
  protected readonly state = signal<'loading' | 'ready' | 'failed'>('loading');
  protected readonly drafts = signal<Draft[]>([]);
  protected readonly editing = signal<string | null>(null);
  protected readonly text = signal('');
  protected readonly busy = signal<string | null>(null);
  protected readonly failed = signal<string | null>(null);
  protected readonly canSave = () => { const t = this.text(); return t.trim() !== '' && t.length <= MAX && this.busy() === null; };

  constructor() { void this.load(); }

  private async load(): Promise<void> {
    const r = await this.api.call<{ drafts?: unknown[] }>('GET', '/v1/drafts');
    // A failed read shows nothing (no approved words for it, U-7).
    if (r?.status !== 200 || !isObj(r.body) || !Array.isArray(r.body['drafts'])) { this.state.set('failed'); return; }
    const list = (r.body['drafts'] as unknown[]).map(draftOf).filter((d): d is Draft => !!d);
    this.drafts.set(list.sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
    this.state.set('ready');
  }

  protected edit(d: Draft): void {
    this.failed.set(null);
    this.text.set(d.body);
    this.editing.set(d.id);
  }
  protected cancel(): void { this.editing.set(null); }

  protected async save(d: Draft): Promise<void> {
    if (!this.canSave()) return;
    const body = this.text();
    this.busy.set(d.id);
    this.failed.set(null);
    const r = await this.api.call('PATCH', `/v1/drafts/${encodeURIComponent(d.id)}`, { body });
    this.busy.set(null);
    if (r?.status !== 200) { this.failed.set(d.id); return; }
    const saved = draftOf(r.body);
    this.drafts.update((list) => list.map((x) => (x.id === d.id ? { ...x, body: saved?.body ?? body } : x)));
    this.editing.set(null);
  }

  /** The card leaves on the answer, not the click; no dialog (U-16). */
  protected async decline(d: Draft): Promise<void> {
    this.busy.set(d.id);
    this.failed.set(null);
    const r = await this.api.call('POST', `/v1/drafts/${encodeURIComponent(d.id)}/dismiss`, {});
    this.busy.set(null);
    if (r?.status !== 200) { this.failed.set(d.id); return; }
    this.drafts.update((list) => list.filter((x) => x.id !== d.id));
  }
}
