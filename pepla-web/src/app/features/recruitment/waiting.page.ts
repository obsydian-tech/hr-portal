import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { AuthService } from '../../core/auth/auth.service';
import { PpButton, PpButtonGroup, PpDraftCard, PpPageHeader, PpProposalWaiting, PpSectionMessage, PpSkeleton, PpSkeletonGroup } from '../../ds';
import { FLAG_WORDS } from './flags';
import { HireApi, newKey } from './hire-api';
import { INTERVIEW_WORDS } from './interviews/interview-words';
import { SAVE_FAIL } from './not-hired-dialog';
import { PROPOSAL_WORDS, ProposalsApi, type ProposalOutcome, type ProposalView } from './proposals';

/** One reminder draft as the page keeps it: never the candidate's address, id, kind or status (rule 7). */
interface Draft { id: string; body: string; createdAt: string; title: string | null; canSend: boolean; }
type Entry = { kind: 'draft'; at: string; d: Draft } | { kind: 'proposal'; at: string; p: ProposalView };
const MAX = 5000;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function draftOf(d: unknown): Draft | null {
  if (!isObj(d) || typeof d['id'] !== 'string' || typeof d['body'] !== 'string') return null;
  return { id: d['id'], body: d['body'], createdAt: typeof d['createdAt'] === 'string' ? d['createdAt'] : '', title: typeof d['title'] === 'string' && d['title'].trim() ? d['title'] : null, canSend: d['can_send'] === true };
}

/**
 * Waiting for you (`/hire/waiting`, REC-UI-05 rule 7 and step B): Batsi's open reminder drafts and open Recruitment proposals, one list, newest first.
 */
@Component({
  selector: 'app-waiting-page',
  imports: [PpButton, PpButtonGroup, PpDraftCard, PpPageHeader, PpProposalWaiting, PpSectionMessage, PpSkeleton, PpSkeletonGroup],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pp-stack pp-gap-200">
      <pp-page-header [heading]="w.waiting" />
      @if (state() === 'loading') {
        <pp-skeleton-group label="Loading" class="pp-stack pp-gap-150"><pp-skeleton shape="card" /></pp-skeleton-group>
      } @else if (entries().length) {
        <div class="pp-stack pp-gap-150">
          @for (e of entries(); track e.kind + (e.kind === 'draft' ? e.d.id : e.p.id)) {
            @if (e.kind === 'draft') {
              @let d = e.d;
              <pp-draft-card [mark]="w.suggested" [heading]="d.title ?? undefined" [body]="d.body" [editing]="editing() === d.id" [(text)]="text">
                @if (failed() === d.id) { <pp-section-message tone="danger" [heading]="saveFail" /> }
                <pp-button-group>
                  @if (editing() === d.id) {
                    <button ppButton type="button" appearance="primary" [disabled]="!canSave()" [busy]="busy() === d.id" (click)="save(d)">{{ iw.save }}</button>
                    <button ppButton type="button" appearance="subtle" (click)="cancel()">{{ iw.cancel }}</button>
                  } @else {
                    @if (d.canSend) {
                      <button ppButton type="button" appearance="agent" icon="check" [busy]="sending() === d.id" (click)="approve(d)">{{ words.approve }}</button>
                    }
                    <button ppButton type="button" [disabled]="busy() === d.id" (click)="edit(d)">{{ words.edit }}</button>
                    <button ppButton type="button" appearance="subtle" [disabled]="sending() === d.id" [busy]="busy() === d.id && sending() !== d.id" (click)="decline(d)">{{ words.decline }}</button>
                  }
                </pp-button-group>
              </pp-draft-card>
            } @else {
              @let p = e.p;
              @let o = outcome()[p.id];
              <pp-proposal-waiting [heading]="p.title" [mark]="w.suggested" [facts]="p.facts" [status]="o ? lozenge[o] : undefined"
                [message]="messageOf(p, o)" [decidable]="!o && !p.mine" [busy]="busy() === p.id"
                (approve)="decide(p, 'approve')" (decline)="decide(p, 'reject')" />
            }
          }
        </div>
        <p class="pp-text pp-text--small pp-text--subtle">{{ w.note }}</p>
      }
    </div>
  `,
})
export class WaitingPage {
  private readonly api = inject(HireApi);
  private readonly proposals = inject(ProposalsApi);
  private readonly auth = inject(AuthService);
  protected readonly w = FLAG_WORDS;
  protected readonly words = { approve: 'Approve', edit: 'Edit', decline: 'Decline' } as const;
  protected readonly lozenge = {
    approved: { status: 'success', text: PROPOSAL_WORDS.approved, icon: 'circle-check' },
    expired: { status: 'neutral', text: PROPOSAL_WORDS.expired, icon: 'clock-alert' },
    refused: { status: 'danger', text: PROPOSAL_WORDS.notThrough, icon: 'octagon-alert' },
    unknown: { status: 'danger', text: PROPOSAL_WORDS.notThrough, icon: 'octagon-alert' },
  } as const;
  /** D-T-05.5: the app's existing words, reused (the kit draws no edit state). */
  protected readonly iw = { save: INTERVIEW_WORDS.close['save']!, cancel: INTERVIEW_WORDS.close['cancel']! };
  protected readonly saveFail = SAVE_FAIL;
  protected readonly state = signal<'loading' | 'ready' | 'failed'>('loading');
  protected readonly drafts = signal<Draft[]>([]);
  protected readonly props = signal<ProposalView[]>([]);
  protected readonly outcome = signal<Record<string, ProposalOutcome>>({});
  protected readonly entries = computed<Entry[]>(() => [
    ...this.drafts().map((d) => ({ kind: 'draft' as const, at: d.createdAt, d })),
    ...this.props().map((p) => ({ kind: 'proposal' as const, at: p.createdAt, p })),
  ].sort((a, b) => b.at.localeCompare(a.at)));
  protected readonly editing = signal<string | null>(null);
  protected readonly text = signal('');
  protected readonly busy = signal<string | null>(null);
  protected readonly failed = signal<string | null>(null);
  /** The draft whose email is being sent; `busy` holds the same id meanwhile. */
  protected readonly sending = signal<string | null>(null);
  /** One Idempotency-Key per draft while the page is open, so a second press after a lost answer never sends twice (NH-344). */
  private readonly sendKeys = new Map<string, string>();
  protected readonly fullName = () => this.auth.user()?.fullName ?? '';
  protected readonly canSave = () => { const t = this.text(); return t.trim() !== '' && t.length <= MAX && this.busy() === null; };

  constructor() { void this.load(); }

  private async load(): Promise<void> {
    const [r, list] = await Promise.all([this.api.call<{ drafts?: unknown[] }>('GET', '/v1/drafts'), this.proposals.list()]);
    const ok = r?.status === 200 && isObj(r.body) && Array.isArray(r.body['drafts']);
    if (ok) this.drafts.set((r!.body['drafts'] as unknown[]).map(draftOf).filter((d): d is Draft => !!d));
    if (list) this.props.set(list);
    // A failed read shows nothing (no approved words for it, U-7).
    this.state.set(ok || list ? 'ready' : 'failed');
  }

  protected async decide(p: ProposalView, action: 'approve' | 'reject'): Promise<void> {
    if (this.busy() !== null) return;
    this.busy.set(p.id);
    const got = await this.proposals.decide(p.id, action);
    this.busy.set(null);
    if (got === 'declined') { this.props.update((list) => list.filter((x) => x.id !== p.id)); return; }
    this.outcome.update((o) => ({ ...o, [p.id]: got }));
  }

  /** The one line under a proposal's details: the answer's words, or the proposer's own line (U-22, U-23). */
  protected messageOf(p: ProposalView, o: ProposalOutcome | undefined): string | undefined {
    if (o === 'approved') return PROPOSAL_WORDS.approvedBy(this.fullName());
    if (o === 'refused') return PROPOSAL_WORDS.nothingChanged;
    if (o === 'unknown') return PROPOSAL_WORDS.mayNotHaveFinished(p.name);
    return !o && p.mine ? PROPOSAL_WORDS.ownCard : undefined;
  }

  protected edit(d: Draft): void {
    if (this.busy() !== null) return;
    this.failed.set(null);
    this.text.set(d.body);
    this.editing.set(d.id);
  }
  protected cancel(): void { if (this.busy() === null) this.editing.set(null); }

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

  /** NH-344: Approve sends the email, the path and the key only. The card leaves on the 200; no dialog. */
  protected async approve(d: Draft): Promise<void> {
    if (this.busy() !== null) return;
    this.busy.set(d.id);
    this.sending.set(d.id);
    this.failed.set(null);
    const key = this.sendKeys.get(d.id) ?? newKey();
    this.sendKeys.set(d.id, key);
    const r = await this.api.call('POST', `/v1/drafts/${encodeURIComponent(d.id)}/send`, undefined, key);
    this.busy.set(null);
    this.sending.set(null);
    if (r?.status !== 200) { this.failed.set(d.id); return; }
    this.drafts.update((list) => list.filter((x) => x.id !== d.id));
  }

  /** The card leaves on the answer, not the click; no dialog (U-16). */
  protected async decline(d: Draft): Promise<void> {
    if (this.busy() !== null) return;
    this.busy.set(d.id);
    this.failed.set(null);
    const r = await this.api.call('POST', `/v1/drafts/${encodeURIComponent(d.id)}/dismiss`, {});
    this.busy.set(null);
    if (r?.status !== 200) { this.failed.set(d.id); return; }
    this.drafts.update((list) => list.filter((x) => x.id !== d.id));
  }
}
