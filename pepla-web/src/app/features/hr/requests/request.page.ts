import { CompanyService } from '../../../core/company.service';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import {
  PpBreadcrumbs, PpButton, PpEmptyState, PpEmptyStateActions, PpInlineMessage, PpLink, PpMaskedField, PpRequestAskedFor, PpRequestCard, PpRequestNow,
  PpRevealLog, PpSectionMessage, PpSectionMessageActions, PpSkeleton, PpSkeletonGroup, formatDate, type Crumb, type Reveal,
} from '../../../ds';
import { DecideError, RequestReadError, RequestsService, type HrRequest } from '../../../core/people/requests.service';
import { RecordService, type ShowField } from '../../../core/people/record.service';
import { day, revealText } from '../../../core/people/reveal-format';
import { detailOf } from './request-words';
import { PasswordAgain } from '../../../core/auth/password-again';
import { pausedRefusal } from '../../../core/paused';

const SECURE = ['bank_account', 'id_number', 'tax_number'];
const FIELD: Record<string, string> = { bank_account: 'Bank account', id_number: 'ID number', tax_number: 'Tax number' };
const NOT_HELD = 'Not on the record yet';
const STATUS_WORD: Record<string, string> = { approved: 'Approved', declined: 'Declined', cancelled: 'Cancelled' };

/** W-374.1's names: named people first, then those we can't show (W-445.1), then "{n} more"; "a, b and c". */
function sameNames(s: { people: Array<{ name: string | null }>; more: number }): string {
  const named = s.people.map((p) => p.name).filter((n): n is string => !!n);
  const hidden = s.people.length - named.length || (s.people.length === 0 && s.more === 0 ? 1 : 0);
  const parts = [...named];
  if (hidden === 1) parts.push("1 person whose name we can't show");
  else if (hidden > 1) parts.push(`${hidden} people whose names we can't show`);
  if (s.more > 0) parts.push(`${s.more} more`);
  return parts.length < 2 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}
type Ref = { side: 'now' | 'asked'; id: string; requestId: string; field: ShowField };

class RequestRevealLog extends PpRevealLog {
  constructor(private readonly record: RecordService, private readonly requests: RequestsService) { super(); }
  override async log(r: Reveal): Promise<string> {
    const ref = r.ref as Ref;
    const a = ref.side === 'now' ? await this.record.reveal(ref.id, ref.field) : await this.requests.revealAsked(ref.id, ref.requestId);
    return revealText({ ...a, field: ref.field }, null);
  }
}

/** NH-373 step D (D-373.29, D-373B.7 to D-373B.19): one change request, for HR to decide. */
@Component({
  selector: 'app-hr-request',
  imports: [
    PasswordAgain, RouterLink, PpBreadcrumbs, PpButton, PpEmptyState, PpEmptyStateActions, PpInlineMessage, PpLink, PpMaskedField, PpRequestAskedFor, PpRequestCard, PpRequestNow,
    PpSectionMessage, PpSectionMessageActions, PpSkeleton, PpSkeletonGroup,
  ],
  providers: [{ provide: PpRevealLog, useFactory: () => new RequestRevealLog(inject(RecordService), inject(RequestsService)) }],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pp-stack pp-gap-300">
      <pp-breadcrumbs [items]="crumbs()" />
      @switch (state()) {
        @case ('loading') {
          <pp-skeleton-group label="Loading this request" class="pp-stack pp-gap-200"><pp-skeleton shape="heading" width="40%" /><pp-skeleton shape="card" /></pp-skeleton-group>
        }
        @case ('not-found') {
          <pp-empty-state heading="We can't find this request.">
            <pp-empty-state-actions>@if (admin) { <a ppLink routerLink="/admin/requests">Back to Change requests</a> } @else { <a ppLink routerLink="/hr/people">Back to People</a> }</pp-empty-state-actions>
          </pp-empty-state>
        }
        @case ('failed') {
          <pp-section-message tone="danger" heading="This request could not be loaded.">
            <pp-section-message-actions><button ppButton type="button" (click)="load()">Try again</button></pp-section-message-actions>
          </pp-section-message>
        }
        @default {
          @if (data(); as a) {
            @if (changed()) { <pp-inline-message tone="information" role="status">Someone else changed this. Here is the latest.</pp-inline-message> }
            @if (closed()) { <pp-inline-message tone="warning" role="status">This person has left, so the change can't be approved. You can still decline it.</pp-inline-message> }
            @if (own()) { <pp-inline-message tone="information">You can't decide your own request. Another HR person or the owner can.</pp-inline-message> }
            <pp-request-card #card [title]="title()" [status]="a.request.status" [asked]="a.request.created_at ?? undefined" source="My details"
              [now]="nowText()" [askedFor]="askedText()" [proof]="a.request.file_name ?? undefined" [reason]="a.request.reason ?? undefined" [decide]="canDecide()"
              (approved)="approve(card)" (declined)="decide(card, 'decline', $event)" (click)="proof($event)">
              @if (secure()) {
                <ng-template ppRequestNow>
                  @if (admin && a.request.now.held) { <span>•••• {{ a.request.now.last4 }}</span> }
                  @else if (a.request.now.held) { <pp-masked-field [field]="fieldName()" [record]="a.request.person_name" [masked]="'•••• ' + a.request.now.last4" [ref]="ref('now')" [notice]="true" /> }
                  @else { <span>{{ notHeld }}</span> }
                </ng-template>
                <ng-template ppRequestAskedFor>
                  @if (a.request.status === 'waiting') { <pp-masked-field [field]="fieldName()" [record]="a.request.person_name" [masked]="'•••• ' + a.request.asked.last4" [ref]="ref('asked')" [notice]="true" /> }
                  @else { <span>•••• {{ a.request.asked.last4 }}</span> }
                </ng-template>
              }
              @if (checkLines(); as cl) {
                <div checks class="pp-stack pp-gap-100">
                  @if (cl.decided) { <p class="pp-text pp-text--small">Checks when this was decided</p> }
                  @for (l of cl.lines; track $index) { <pp-inline-message [tone]="l.tone">{{ l.text }}</pp-inline-message> }
                </div>
              }
              <p note class="pp-text pp-text--small">{{ note() }}</p>
            </pp-request-card>
            @if (decidedLine(); as d) { <p class="pp-text">{{ d }}</p> }
            @if (payroll()) { <pp-inline-message tone="information">Update this in your payroll.</pp-inline-message> }
            @if (proofFailed()) { <pp-inline-message tone="error" role="alert">The proof could not be opened. Try again.</pp-inline-message> }
            @if (fileUrl(); as link) { <p class="pp-text">If no new tab opened, use this link. <a ppLink [href]="link" target="_blank" rel="noopener noreferrer">Open the file</a></p> }
          }
        }
      }
    </div>
    <app-password-again [(open)]="asking" heading="Approve new account?" [line]="payLine()" action="Approve" [run]="withPassword" (cancelled)="asked?.done()" />
  `,
})
export class HrRequestPage {
  private readonly svc = inject(RequestsService);
  private readonly route = inject(ActivatedRoute);
  private readonly id = toSignal(this.route.paramMap.pipe(map((m) => m.get('id') ?? '')), { initialValue: '' });
  private readonly requestId = toSignal(this.route.paramMap.pipe(map((m) => m.get('requestId') ?? '')), { initialValue: '' });
  protected readonly notHeld = NOT_HELD;
  protected readonly admin = inject(ActivatedRoute).snapshot.data['frame'] === 'admin';
  protected readonly state = signal<'loading' | 'ready' | 'not-found' | 'failed'>('loading');
  protected readonly data = signal<HrRequest | null>(null);
  protected readonly changed = signal(false);
  private readonly closedHit = signal(false);
  private readonly ownHit = signal(false);
  protected readonly fileUrl = signal<string | null>(null);
  protected readonly proofFailed = signal(false);
  private proofTimer: ReturnType<typeof setTimeout> | undefined;

  private clearProofTimer(): void {
    if (this.proofTimer !== undefined) clearTimeout(this.proofTimer);
    this.proofTimer = undefined;
  }

  protected readonly crumbs = computed<Crumb[]>(() => {
    const a = this.data();
    const here = { label: 'Change request', link: this.admin ? `/admin/requests/${this.id()}/${this.requestId()}` : `/hr/people/${this.id()}/requests/${this.requestId()}` };
    if (this.admin) return [{ label: 'Change requests', link: '/admin/requests' }, here];
    return a && this.state() === 'ready' ? [{ label: 'People', link: '/hr/people' }, { label: a.request.person_name, link: `/hr/people/${this.id()}` }, here] : [{ label: 'People', link: '/hr/people' }, here];
  });
  protected readonly title = computed(() => { const a = this.data(); return a ? `${a.request.person_name} asked to change the ${detailOf(a.request.request_type)}` : ''; });
  protected readonly secure = computed(() => SECURE.includes(this.data()?.request.request_type ?? ''));
  protected readonly fieldName = computed(() => FIELD[this.data()?.request.request_type ?? ''] ?? '');
  protected readonly own = computed(() => !!this.data()?.request.own || this.ownHit());
  protected readonly closed = computed(() => {
    const a = this.data();
    return !!a && a.request.status === 'waiting' && !this.own() && (this.closedHit() || a.person.status === 'LEFT' || a.person.status === 'WITHDRAWN');
  });
  protected readonly paused = inject(CompanyService).paused;
  protected readonly canDecide = computed(() => !this.paused() && this.data()?.request.status === 'waiting' && !this.own());
  protected readonly note = computed(() => (this.data()?.request.request_type === 'bank_account'
    ? 'Batsi did not read this letter. Compare it with the account yourself.'
    : 'Nobody else read this document. Compare it with the request yourself.'));
  protected readonly payroll = computed(() => { const r = this.data()?.request; return r?.status === 'approved' && r.request_type === 'bank_account'; });
  protected readonly decidedLine = computed(() => {
    const r = this.data()?.request;
    if (!r || (r.status !== 'approved' && r.status !== 'declined') || !r.decided_by_name) return null;
    const when = r.decided_at ? formatDate(r.decided_at, { year: true }) : '';
    return `${r.status === 'approved' ? 'Approved' : 'Declined'} by ${r.decided_by_name}${when ? ` on ${when}` : ''}`;
  });
  /** NH-445 (D-445.3 to D-445.6, D-445.11): the bank checks as lines, bank requests only, never for HR's own request. Warnings never block a decision. */
  protected readonly checkLines = computed<{ decided: boolean; lines: Array<{ tone: 'warning' | 'information'; text: string }> } | null>(() => {
    const r = this.data()?.request;
    const c = r?.checks;
    if (!r || !c || r.request_type !== 'bank_account' || r.status === 'cancelled' || this.own()) return null;
    const lines: Array<{ tone: 'warning' | 'information'; text: string }> = [];
    const warn = (text: string) => lines.push({ tone: 'warning', text });
    if (c.same_account.result === 'found') warn(`The same account number is on another person's record: ${sameNames(c.same_account)}.`);
    if (c.status.result === 'found') {
      if (c.status.status === 'ON_NOTICE') warn('This person is on notice.');
      else if (c.status.status === 'LEFT' || c.status.status === 'WITHDRAWN') warn('This person has left.');
    }
    if (c.recent.result === 'found') {
      for (const e of c.recent.requests) warn(`Another bank change was asked for on ${formatDate(e.at, { year: true })}: ${STATUS_WORD[e.status] ?? e.status}.`);
    }
    // NH-558: an approved change of the last 12 months, unless its line is already there.
    const y = c.year;
    if (y?.result === 'found' && y.at && !(c.recent.result === 'found' && c.recent.requests.some((e) => e.request_id === y.request_id))) warn(`Another bank change was asked for on ${formatDate(y.at, { year: true })}: Approved.`);
    if (c.same_account.result === 'not_checked') warn('We could not check whether another person has this account.');
    if (c.recent.result === 'not_checked') warn('We could not check for other bank changes in the last 30 days.');
    if (c.same_account.result === 'none' && c.status.result === 'none' && c.recent.result === 'none' && (!y || y.result === 'none')) lines.push({ tone: 'information', text: 'No warnings from the bank checks.' });
    if (!lines.length) return null;
    return { decided: !!c.kept_at, lines };
  });
  protected readonly nowText = computed(() => this.valueText('now'));
  protected readonly askedText = computed(() => this.valueText('asked'));

  constructor() {
    inject(DestroyRef).onDestroy(() => this.clearProofTimer());
    void this.load();
  }

  protected async load(): Promise<void> {
    this.state.set('loading');
    try {
      this.data.set(await this.svc.one(this.id(), this.requestId()));
      this.state.set('ready');
    } catch (e) {
      this.data.set(null);
      this.state.set(e instanceof RequestReadError && e.reason === 'not-found' ? 'not-found' : 'failed');
    }
  }

  protected ref(side: 'now' | 'asked'): Ref {
    return { side, id: this.id(), requestId: this.requestId(), field: this.data()!.request.request_type as ShowField };
  }

  private valueText(side: 'now' | 'asked'): string {
    const r = this.data()?.request;
    if (!r) return '';
    const v = side === 'now' ? r.now : r.asked;
    if (SECURE.includes(r.request_type)) return v.last4 ? `•••• ${v.last4}` : NOT_HELD;
    if (r.request_type === 'legal_name') return [v.first_name, v.last_name].filter(Boolean).join(' ') || NOT_HELD;
    return v.date ? day(v.date) : NOT_HELD;
  }

  /** NH-558: approving a new bank account asks for the password first. */
  protected readonly asking = signal(false);
  protected asked: PpRequestCard | null = null;
  protected readonly payLine = computed(() => { const r = this.data()?.request; return r ? `${r.person_name}'s pay will go to •••• ${r.asked.last4 ?? ''}.` : ''; });
  protected readonly withPassword = (idToken: string) => this.decide(this.asked!, 'approve', undefined, idToken);
  protected approve(card: PpRequestCard): void {
    if (this.data()?.request.request_type !== 'bank_account') { void this.decide(card, 'approve'); return; }
    this.asked = card;
    this.asking.set(true);
  }

  protected async decide(card: PpRequestCard, decision: 'approve' | 'decline', reason?: string, freshToken?: string): Promise<'done' | 'password'> {
    const a = this.data();
    if (!a) return 'done';
    this.changed.set(false);
    try {
      const after = await this.svc.decide(this.id(), this.requestId(), { decision, ...(decision === 'decline' ? { reason } : {}), version: a.person.version }, freshToken);
      this.data.set(after);
      card.done();
    } catch (e) {
      const code = e instanceof DecideError ? e.code : '';
      if (code === 'PASSWORD_NEEDED' && freshToken) return 'password';
      if (e instanceof DecideError && pausedRefusal(e.status, { error: e.code })) { this.paused.set(true); card.done(); }
      else if (code === 'CHANGED') { card.done(); await this.load(); this.changed.set(true); }
      else if (code === 'NOT_WAITING') { card.done(); await this.load(); }
      else if (code === 'RECORD_CLOSED') { card.done(); this.closedHit.set(true); }
      else if (code === 'OWN_REQUEST') { card.done(); this.ownHit.set(true); }
      else card.failed();
    }
    return 'done';
  }

  /** The card's Proof link: a fresh 5-minute link per click, opened in a new tab (D-373B.9). */
  protected async proof(ev: MouseEvent): Promise<void> {
    const a = (ev.target as HTMLElement | null)?.closest('a');
    if (!a || a.closest('dd')?.previousElementSibling?.textContent?.trim() !== 'Proof') return;
    ev.preventDefault();
    this.clearProofTimer();
    this.fileUrl.set(null);
    this.proofFailed.set(false);
    try {
      const url = await this.svc.proofLink(this.id(), this.requestId());
      window.open(url, '_blank', 'noopener,noreferrer');
      this.fileUrl.set(url);
      this.clearProofTimer();
      // The link lives 5 minutes; drop it and its line then.
      this.proofTimer = setTimeout(() => this.fileUrl.set(null), 5 * 60 * 1000);
    } catch {
      this.fileUrl.set(null);
      this.proofFailed.set(true);
    }
  }
}
