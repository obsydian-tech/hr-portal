import { CompanyTitle } from '../../core/company-title';
import { AuthService } from '../../core/auth/auth.service';
import { isRecruiter } from '../../core/roles';
import { ApplicationRef, ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { Location } from '@angular/common';
import { Title } from '@angular/platform-browser';
import {
  PpBreadcrumbs, PpButton, PpCard, PpDl, PpLink, PpLozenge, PpMoveDialog, PpPersonHeader, PpPersonHeaderActions, PpProgressTracker, PpSectionMessage, PpSectionMessageActions, PpSkeleton, PpSkeletonGroup, PpTabs, PpTimeline,
  type Crumb, type IconName, type PersonFact, type Status, type Step, type Tab,
} from '../../ds';
import type { components } from '../../core/api/openapi';
import { historyDays } from './candidate-history';
import { stageTime } from './candidate-list';
import { HireApi, newKey, optionsOf, type CandidateEventRow, type RoleOptions } from './hire-api';
import { InterviewsTab, defaultInterview, type InterviewList, type SummaryState } from './interviews/interviews-tab';
import { summaryOf } from './interviews/panel-summary';
import { ScheduleDrawer } from './interviews/schedule.drawer';
import { CloseInterviewDialog, type CloseAction } from './interviews/close-interview.dialog';
import { FeedbackSheet } from './interviews/feedback.sheet';
import { DecideDrawer, type DecideChoice } from './interviews/decide.drawer';
import { INTERVIEW_WORDS } from './interviews/interview-words';
import { BreakpointObserver } from '@angular/cdk/layout';
import { toSignal } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { ModulesService } from '../../core/modules.service';
import { map } from 'rxjs';
import { shortDate } from './hire-format';
import { INTERVIEWS_TAB_READY, NOTES_TAB_READY, OFFER_TAB_READY } from './hire-flags';
import { NotHiredDialog, SAVE_FAIL } from './not-hired-dialog';
import { OfferView } from './offer-view';
import type { Offer } from './offer-words';
import { CvCard } from './cv-card';
import { ReopenDialog } from './reopen-dialog';
import { FLAG_WORDS, FlagsApi, type Flag } from './flags';
import { WhyDrawer, whyOpener } from './why';

type CandidateRecord = components['schemas']['CandidateRecord'];
type Stage = CandidateRecord['stage'];

const TITLE = 'Naleko People';
const HISTORY_FAIL = 'The history could not be loaded.';
const DAY = 86_400_000;
const STAGES = [['APPLIED', 'Applied'], ['SCREENING', 'Screening'], ['INTERVIEW', 'Interview'], ['OFFER', 'Offer'], ['HIRED', 'Hired']] as const;
const STAGE_NAME: Record<string, string> = Object.fromEntries(STAGES);
const OPEN_STAGES: readonly string[] = ['APPLIED', 'SCREENING', 'INTERVIEW', 'OFFER'];

/**
 * What the page draws, taken from the record once, field by field (REC-UI-02 step 3, rule R-2). Besides what it draws it keeps only
 * the employee id (`employeeId`, for the Hired block's link), the stage before Not hired (`before`, for Reopen) and who a waiting Not
 * hired waits on (`pending`). Nothing else of the record is kept: not the scores, the sentiments, the setting versions, the person
 * who added or decided, nor the old and later fields (`strong_no_count`, `reason_code`, `decided_by`, `legacy_stage`).
 */
interface View {
  id: string;
  name: string;
  first: string;
  roleTitle: string | null;
  department: string | null;
  level: string | null;
  source: string | null;
  appliedAt: string | null;
  location: string | null;
  email: string | null;
  phone: string | null;
  stage: Stage;
  stageEnteredAt: string | null;
  dueAt: string | null;
  slaStatus: NonNullable<CandidateRecord['sla_status']> | null;
  next: { from: string; to: string; blocked: boolean } | null;
  canMove: boolean;
  canDecide: boolean;
  employeeId: string | null;
  legacyHired: boolean;
  before: string | null;
  pending: { kind: 'HR' | 'HIRING_MANAGER'; personId: string | null } | null;
}

const text = (v: string | null | undefined): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);

function viewOf(r: CandidateRecord): View {
  const first = text(r.firstName);
  const last = text(r.lastName);
  const n = r.next_step;
  return {
    id: r.id, name: [first, last].filter(Boolean).join(' '), first: first ?? '',
    roleTitle: text(r.role_title), department: text(r.department), level: text(r.level), source: text(r.source), appliedAt: text(r.applied_at), location: text(r.location),
    email: text(r.email), phone: text(r.phone), stage: r.stage, stageEnteredAt: text(r.stage_entered_at), dueAt: text(r.due_at), slaStatus: r.sla_status ?? null,
    next: n ? { from: n.from, to: n.to, blocked: n.blocker?.code === 'INTERVIEWS_INCOMPLETE' } : null,
    canMove: r.can_move === true, canDecide: r.can_decide === true,
    employeeId: typeof r.employee_id === 'string' && r.employee_id !== '' ? r.employee_id : null,
    legacyHired: r.legacy_hired === true,
    before: typeof r.stage_before_not_hired === 'string' ? r.stage_before_not_hired : null,
    pending: r.not_hired_pending ? { kind: r.not_hired_pending.awaiting.kind, personId: r.not_hired_pending.awaiting.personId ?? null } : null,
  };
}

/**
 * One candidate (REC-UI-02 step 3, NH-228): who they are, where they are on the hiring path, what stops them moving on, their
 * contact details, and Move and Not hired. Overview only; the other tabs wait behind flags. Everything it holds lives in this page,
 * so nothing outlives it or a sign-out.
 */
@Component({
  selector: 'app-candidate-record-page',
  imports: [RouterLink, PpLink, CvCard, WhyDrawer, OfferView, ReopenDialog, DecideDrawer, FeedbackSheet, InterviewsTab, NotHiredDialog, ScheduleDrawer, CloseInterviewDialog, PpBreadcrumbs, PpButton, PpCard, PpDl, PpLozenge, PpMoveDialog, PpPersonHeader, PpPersonHeaderActions, PpProgressTracker, PpSectionMessage, PpSectionMessageActions, PpSkeleton, PpSkeletonGroup, PpTabs, PpTimeline],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (capturing() && phone()) {
      <app-feedback-sheet [candidateId]="id()" [late]="lateFeedback" [item]="capturing()" [first]="v()?.first ?? ''" [last]="lastName()" [roleTitle]="v()?.roleTitle ?? null" [deciderName]="deciderName()" [phone]="true" (closed)="captureClosed(false)" (saved)="captureClosed(true)" />
    } @else if (deciding() && phone()) {
      <app-decide [phone]="true" [name]="v()?.name ?? ''" [roleTitle]="v()?.roleTitle ?? null" [summary]="summaryState()" [required]="interviewsRequired()" [canOffer]="canOffer()" [blocked]="!!v()?.next?.blocked"
        [book]="bookState()" [canBook]="recruiter()" [canNotHire]="showNotHired()" (confirmed)="decided($event)" (dismissed)="closeDecide()" />
    } @else {
    <div class="pp-stack pp-gap-200">
      <pp-breadcrumbs [items]="crumbs()" />
      @switch (status()) {
        @case ('loading') {
          <pp-skeleton-group label="Loading this candidate" class="pp-stack pp-gap-200">
            <pp-skeleton shape="avatar" />
            <pp-skeleton shape="heading" width="40%" />
            <pp-skeleton shape="text" width="60%" />
            <pp-skeleton shape="card" />
          </pp-skeleton-group>
        }
        @case ('notfound') { <pp-section-message tone="danger" heading="This candidate could not be found." /> }
        @case ('failed') {
          <pp-section-message tone="danger" heading="This candidate could not be loaded.">
            <pp-section-message-actions><button ppButton type="button" (click)="tryAgain()">Try again</button></pp-section-message-actions>
          </pp-section-message>
        }
        @default {
          @if (v(); as c) {
            <pp-person-header [name]="c.name" [role]="roleLine()" [facts]="facts()">
              @if (lozenge(); as l) { <pp-lozenge [status]="l.status" [icon]="l.icon">{{ l.words }}</pp-lozenge> }
              <pp-person-header-actions>
                @if (showNotHired() || showConfirmNotHired()) { <button ppButton type="button" (click)="askNotHired()">Not hired</button> }
                @if (showReopen()) { <button ppButton type="button" (click)="askReopen()">Reopen</button> }
                @if (c.canMove) { <button ppButton [appearance]="showDecide() || showMakeOffer() ? 'default' : 'primary'" icon="arrow-right-left" type="button" (click)="askMove()">Move</button> }
                @if (showDecide()) { <button ppButton #decideBtn appearance="primary" type="button" (click)="pressDecide()">{{ decideWord }}</button> }
                @if (showMakeOffer()) { <button ppButton appearance="primary" type="button" (click)="makeOffer()">Make an offer</button> }
              </pp-person-header-actions>
            </pp-person-header>
            @if (saveFailed()) { <pp-section-message tone="danger" [heading]="saveFail" /> }
            @if (decideRefused()) { <pp-section-message tone="danger" [heading]="blockedWords" /> }
            <pp-progress-tracker label="Hiring stages" [steps]="steps()" [vertical]="phone()" />
            <pp-tabs [label]="c.name" [tabs]="tabs()" [selected]="tab()" (selectedChange)="chooseTab($event)" [panel]="false" />
            @if (tab() === 'interviews') {
              <div role="tabpanel" [attr.aria-labelledby]="tabId('interviews')">
                <app-interviews-tab [state]="interviews()" [list]="interviewRows()" [required]="interviewsRequired()" [chosen]="chosenInterview()" [atInterview]="c.stage === 'INTERVIEW' && recruiter()"
                  (choose)="chooseInterview($event)" (retry)="tryInterviewsAgain()" (schedule)="openSchedule($event)" (reschedule)="openReschedule($event)" (act)="openClose($event)" (capture)="openCapture($event)"
                  [summary]="summaryState()" (retryScores)="readScores()" [canDecide]="showDecide()" (decide)="pressDecide()" />
              </div>
            } @else if (tab() === 'offer') {
              <div role="tabpanel" class="pp-stack pp-gap-200" [attr.aria-labelledby]="tabId('offer')">
                @if (offer(); as x) {
                  <app-offer-view [offerId]="x.offer_id" [initial]="x" [showHeader]="false" (changed)="offerChanged($event)">
                    @if (hired(); as h) {
                      <pp-section-message tone="success" heading="Employee record created">@if (h.line) { {{ h.line }} }
                        @if (recruiter()) { <pp-section-message-actions><a ppButton size="small" icon="arrow-right" [routerLink]="['/hr/employees', h.id]">Open in Onboarding</a></pp-section-message-actions> }
                      </pp-section-message>
                    }
                  </app-offer-view>
                }
              </div>
            } @else if (tab() === 'notes') {
              <div role="tabpanel" class="pp-stack pp-gap-200" [attr.aria-labelledby]="tabId('notes')">
                @if (notes() === 'failed') {
                  <pp-section-message tone="danger" [heading]="historyFail">
                    <pp-section-message-actions><button ppButton type="button" (click)="tryNotesAgain()">Try again</button></pp-section-message-actions>
                  </pp-section-message>
                } @else {
                  <pp-timeline [label]="'History for ' + c.name" [days]="history().days" [events]="history().loose" [loading]="notes() !== 'ready'" empty="No history yet." />
                }
              </div>
            } @else {
            <div class="pp-columns pp-columns--wide-aside pp-gap-200">
              <div class="pp-stack pp-gap-200">
                @if (heardLine(); as line) {
                  <div class="pp-inline pp-inline--between">
                    <span class="pp-text" role="status">{{ line }}</span>
                    @if (canReply()) {
                      <button ppButton type="button" [size]="phone() ? 'large' : 'medium'" [busy]="replying()" [attr.aria-disabled]="replying() ? 'true' : null" (click)="candidateReplied()">Candidate replied</button>
                    }
                  </div>
                }
                @if (hired(); as h) {
                  <pp-section-message tone="success" heading="Employee record created">@if (h.line) { {{ h.line }} }
                    @if (recruiter()) { <pp-section-message-actions><a ppButton size="small" icon="arrow-right" [routerLink]="['/hr/employees', h.id]">Open in Onboarding</a></pp-section-message-actions> }
                  </pp-section-message>
                }
                @if (c.next; as n) {
                  <pp-card heading="Next step" [level]="2" [subheading]="stageName(n.from) + ' to ' + stageName(n.to)">
                    @if (n.blocked && c.first) {
                      <pp-section-message tone="warning" [heading]="c.first + ' cannot move on yet'">Every required interview must be done first.</pp-section-message>
                    }
                  </pp-card>
                }
                <pp-card heading="Candidate details" [level]="2">
                  @if (details().length) {
                    <dl ppDl>@for (d of details(); track d[0]) { <dt>{{ d[0] }}</dt><dd>{{ d[1] }}</dd> }</dl>
                  }
                </pp-card>
                <app-cv-card [candidateId]="c.id" [recruiter]="recruiter()" [phone]="phone()" />
              </div>
              <div class="pp-stack pp-gap-200">
                @for (f of batsi(); track f.id) {
                  <pp-section-message tone="agent" [heading]="f.title">{{ f.meta }}
                    <div><a ppLink [href]="whyBase() + '/' + f.id" (click)="openWhy($event, f)">{{ fw.why }}</a></div>
                  </pp-section-message>
                }
              </div>
            </div>
            }
          }
        }
      }
    </div>
    }
    @if (deciding() && !phone()) {
      <app-decide [name]="v()?.name ?? ''" [roleTitle]="v()?.roleTitle ?? null" [summary]="summaryState()" [required]="interviewsRequired()" [canOffer]="canOffer()" [blocked]="!!v()?.next?.blocked"
        [book]="bookState()" [canBook]="recruiter()" [canNotHire]="showNotHired()" (confirmed)="decided($event)" (dismissed)="closeDecide()" />
    }
    @if (capturing() && !phone()) {
      <app-feedback-sheet [candidateId]="id()" [late]="lateFeedback" [item]="capturing()" [first]="v()?.first ?? ''" [last]="lastName()" [roleTitle]="v()?.roleTitle ?? null" [deciderName]="deciderName()" (closed)="captureClosed(false)" (saved)="captureClosed(true)" />
    }
    <app-schedule-drawer [candidateId]="id()" [name]="v()?.name ?? ''" [first]="v()?.first ?? ''" [roleTitle]="v()?.roleTitle ?? null"
      [interviews]="interviewRows()" [reread]="rereadInterviews" [rereadRecord]="rereadRecord"
      (saved)="scheduled($event)" (dismissed)="drawerClosed()" />
    <app-close-interview-dialog [candidateId]="id()" [reread]="rereadInterviews" (saved)="closeSaved($event)" (dismissed)="openerBack()" />
    <pp-move-dialog [stages]="stageList()" [request]="moving()" (confirmed)="move($event)" (dismissed)="moving.set(null); moveFromDecide = false" />
    <app-not-hired-dialog [who]="notHiredFor()" [failed]="notHiredFailed()" (record)="recordNotHired($event)" (dismissed)="notHiredOpen.set(false)" />
    <app-reopen-dialog [open]="reopenOpen()" [failed]="reopenFailed()" [busy]="reopenBusy()" (confirmed)="reopen($event)" (dismissed)="closeReopen()" />
    <app-why-drawer [(flag)]="why" />`,
})
export class CandidateRecordPage {
  /** The candidate's id from the address. */
  readonly id = input.required<string>();
  /** `tab` and `interview` from the address (INT-UI-01 M-6). The page writes them back with `replaceState`, so these only change when the address is opened. */
  readonly tabInAddress = input<string | undefined>(undefined, { alias: 'tab' });
  readonly interviewInAddress = input<string | undefined>(undefined, { alias: 'interview' });
  /** `schedule=new` opens the Schedule drawer (INT-UI-02 rule 2c). */
  readonly scheduleInAddress = input<string | undefined>(undefined, { alias: 'schedule' });
  /** INT-UI-06: `decide=1` opens Decide once the record and the interviews read are both ready. */
  readonly decideInAddress = input<string | undefined>(undefined, { alias: 'decide' });
  /** REC-UI-05 rule 5: Batsi's notes on this candidate, from the caller's own tiles answer only. */
  private readonly flagsApi = inject(FlagsApi);
  protected readonly batsi = signal<Flag[]>([]);
  protected readonly why = signal<Flag | null>(null);
  protected readonly fw = FLAG_WORDS;
  /** NH-346: under `/hire/mine` (not a Recruiter) the Why page is the manager's own. */
  protected readonly whyBase = () => (this.recruiter() ? '/hire/why' : '/hire/mine/why');
  protected readonly openWhy = whyOpener((f) => this.why.set(f), this.whyBase);
  protected readonly deciding = signal(false);
  protected readonly decideRefused = signal(false);
  protected moveFromDecide = false;
  private decideWanted: string | null = null;
  protected readonly decideWord = INTERVIEW_WORDS.decide['button']!;
  protected readonly blockedWords = INTERVIEW_WORDS.decide['blocked']!;
  private readonly authSvc = inject(AuthService);
  /** NH-301: the four HR-only controls show for a Recruiter only. */
  protected readonly recruiter = computed(() => isRecruiter(this.authSvc.user()?.groups));
  /** NH-310: Decide follows the record's can_decide. A person who is not a Recruiter sees it only when the drawer would hold a choice (D-310.8). */
  protected readonly showDecide = computed(() => { const c = this.v(); return !!c && c.canDecide && c.stage === 'INTERVIEW' && (this.recruiter() || this.canOffer() || this.showNotHired()); });
  /** NH-354: waiting until the offers read of this run answers; done when it answered for this candidate; failed otherwise. */
  protected readonly offerRead = signal<'waiting' | 'done' | 'failed'>('waiting');
  protected readonly showMakeOffer = computed(() => {
    const c = this.v();
    if (!c || c.stage !== 'OFFER' || !this.recruiter()) return false;
    if (this.offerRead() === 'failed') return true;
    if (this.offerRead() !== 'done') return false;
    const o = this.offer();
    return !o || !['DRAFT', 'WAITING_APPROVAL', 'APPROVED', 'SENT'].includes(o.state as string);
  });
  protected makeOffer() { void this.router.navigate(['/hire/offers/new'], { queryParams: { candidate: this.id() } }); }
  private readonly router = inject(Router);
  protected readonly canOffer = computed(() => { const c = this.v(); return !!c && c.canMove && c.next?.to === 'OFFER'; });
  protected readonly bookState = computed<'wait' | 'ready' | 'none'>(() => (this.interviews() === 'ready' ? 'ready' : this.interviews() === 'failed' ? 'none' : 'wait'));
  protected pressDecide() {
    if (!this.showDecide()) return;
    this.saveFailed.set(false);
    this.decideRefused.set(false);
    if (this.tab() !== 'interviews') this.tab.set('interviews');
    this.deciding.set(true);
    this.writeAddress();
  }
  protected closeDecide() {
    this.deciding.set(false);
    this.writeAddress();
    afterNextRender(() => this.decideButton()?.nativeElement.focus(), { injector: this.injector });
  }
  protected decided(choice: DecideChoice) {
    const c = this.v();
    this.deciding.set(false);
    this.writeAddress();
    if (!c) return;
    if (choice === 'move') { this.moveFromDecide = true; this.moving.set({ name: c.name, from: c.stage, to: 'OFFER' }); }
    else if (choice === 'book') { this.scheduleByAddress = true; this.writeAddress(); this.drawer().openSchedule(null); }
    else this.askNotHired();
  }
  /** decide=1 opens Decide when the record says so and the tab's read answered; anything else is removed from the address. */
  private decideFromAddress(final: boolean) {
    const wanted = this.decideWanted;
    if (wanted === null) return;
    const ok = wanted === '1' && this.status() === 'ready' && this.tab() === 'interviews' && this.showDecide();
    if (ok && !final && this.interviews() !== 'ready') return;
    this.decideWanted = null;
    if (ok && this.interviews() === 'ready') { this.deciding.set(true); this.writeAddress(); return; }
    const [path, query = ''] = this.location.path().split('?');
    const q = new URLSearchParams(query);
    if (!q.has('decide')) return;
    q.delete('decide');
    this.location.replaceState(path, q.toString());
  }
  /** NH-311 (O-2): the header's Decide button, found by reference (ppButton is a directive, so it is read as an ElementRef). */
  private readonly decideButton = viewChild('decideBtn', { read: ElementRef });
  private readonly injector = inject(Injector);
  private readonly drawer = viewChild.required(ScheduleDrawer);
  private readonly closeDialog = viewChild.required(CloseInterviewDialog);
  protected openClose(e: { action: CloseAction; id: string }) {
    const x = this.interviewRows().find((i) => i.id === e.id);
    this.opener = document.activeElement?.closest('[role="menu"]') ? this.menuPlace() : (this.placeIn() ?? this.menuPlace());
    if (x) this.closeDialog().open(e.action, x);
  }
  protected readonly phone = toSignal(inject(BreakpointObserver).observe('(max-width: 767px)').pipe(map((r) => r.matches)), { initialValue: false });
  protected readonly capturing = signal<InterviewList['interviews'][number] | null>(null);
  protected readonly lastName = computed(() => { const n = this.v()?.name ?? ''; const f = this.v()?.first ?? ''; return n.startsWith(f) ? n.slice(f.length).trim() : n; });
  protected openCapture(id: string) { this.opener = this.placeIn(); const x = this.interviewRows().find((i) => i.id === id); if (x) this.capturing.set(x); }
  /** Feedback that landed after its sheet had gone (NH-483): read again only if the page still shows the candidate it was for. */
  private left = false;
  private readonly leaving = inject(DestroyRef).onDestroy(() => { this.left = true; });
  protected readonly lateFeedback = (who: string) => { if (!this.left && who === this.id()) void this.rereadInterviews(); };
  protected async captureClosed(saved: boolean) {
    this.capturing.set(null);
    if (!saved) this.opener = null;
    if (saved) { this.dropNotes(); await this.readInterviews(); }
    setTimeout(() => {
      const b = [...this.host.querySelectorAll('button')].find((e) => (e.textContent ?? '').trim() === 'Capture feedback') as HTMLElement | undefined;
      (b ?? (this.host.querySelector('ul[aria-label="Interviews"] > li[aria-current="true"]') as HTMLElement | null))?.focus();
    }, 50);
  }
  protected closeSaved(id: string) {
    this.dropNotes();
    this.chosenInterview.set(id);
    this.writeAddress();
    setTimeout(() => (this.host.querySelector('ul[aria-label="Interviews"] > li[aria-current="true"]') as HTMLElement | null)?.focus());
  }
  /** The address asked for the drawer and it is open: `schedule=new` stays in the address until it closes. */
  private scheduleByAddress = false;
  private scheduleWanted: string | null = null;

  private readonly modulesSvc = inject(ModulesService);
  protected readonly hired = computed(() => {
    const c = this.v();
    if (!c || c.stage !== 'HIRED' || !c.employeeId || c.legacyHired || !this.modulesSvc.modules().has('onboarding')) return null;
    return { id: c.employeeId, line: c.name ? `Onboarding opened for ${c.name}.` : '' };
  });
  private readonly api = inject(HireApi);
  private readonly title = inject(Title);
  private readonly pageTitle = inject(CompanyTitle);
  private readonly location = inject(Location);
  private readonly app = inject(ApplicationRef);
  protected readonly saveFail = SAVE_FAIL;
  protected readonly status = signal<'loading' | 'ready' | 'notfound' | 'failed'>('loading');
  protected readonly v = signal<View | null>(null);
  protected readonly options = signal<RoleOptions | null>(null);
  protected readonly tab = signal('overview');
  /** REC-UI-02 step 7: the candidate's newest offer, once both reads answered for this candidate; null hides the Offer tab. */
  protected readonly offer = signal<Offer | null>(null);
  private offerWanted = false;
  protected readonly historyFail = HISTORY_FAIL;
  /** The Notes tab's history (REC-UI-02 step 4): `idle` until Notes is chosen, then read once and kept until the candidate changes or a Move, Not hired, booking, reschedule, close or feedback is saved. */
  protected readonly notes = signal<'idle' | 'loading' | 'ready' | 'failed'>('idle');
  private readonly noteRows = signal<readonly CandidateEventRow[]>([]);
  protected readonly history = computed(() => historyDays(this.noteRows(), this.v()?.first ?? ''));
  /** The Interviews tab (INT-UI-01): read once when the tab is first shown for this candidate, and only after the record has answered. */
  protected readonly interviews = signal<'idle' | 'loading' | 'ready' | 'failed'>('idle');
  protected readonly interviewRows = signal<InterviewList['interviews']>([]);
  protected readonly interviewsRequired = signal<{ done: number; total: number } | null>(null);
  /** NH-302: who decides, from the interviews read (null when the server names nobody). */
  protected readonly deciderName = signal<string | null>(null);
  protected readonly chosenInterview = signal<string | null>(null);
  private interviewRun = 0;
  /** INT-UI-05: the scores read, at most once per interviews read (rule 4); a failure or a refusal is kept like an answer (D11). */
  private readonly scores = signal<'idle' | 'loading' | 'failed' | 'done'>('idle');
  private readonly scoreEntries = signal<unknown>(null);
  private scoresRun = 0;
  private dropScores() { this.scoresRun++; this.scores.set('idle'); this.scoreEntries.set(null); }
  protected async readScores() {
    const run = ++this.scoresRun;
    this.scores.set('loading');
    const r = await this.api.call<{ interviews?: unknown }>('GET', `/v1/candidates/${encodeURIComponent(this.id())}/scores`);
    if (run !== this.scoresRun) return;
    if (r && r.status === 200) { this.scoreEntries.set(r.body && typeof r.body === 'object' ? r.body.interviews : null); this.scores.set('done'); }
    else if (r && (r.status === 403 || r.status === 404)) { this.scoreEntries.set(null); this.scores.set('done'); }
    else this.scores.set('failed');
  }
  protected readonly summaryState = computed<SummaryState>(() => {
    const st = this.scores();
    if (st === 'loading' || st === 'idle') return st === 'loading' ? { kind: 'loading' } : { kind: 'none' };
    if (st === 'failed') return { kind: 'failed' };
    const id = this.chosenInterview();
    const s = id ? summaryOf(this.scoreEntries(), id) : null;
    return s ? { kind: 'ready', summary: s } : { kind: 'none' };
  });
  private readonly scoresWhenDone = effect(() => {
    if (this.interviews() !== 'ready' || this.scores() !== 'idle') return;
    const id = this.chosenInterview();
    if (this.interviewRows().some((x) => x.id === id && x.status === 'COMPLETED')) untracked(() => void this.readScores());
  });
  /** Each read of the history gets its own run: an answer that comes back after the candidate changed or the history was dropped is thrown away. */
  private noteRun = 0;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  protected readonly saveFailed = signal(false);
  protected readonly moving = signal<{ name: string; from: string; to: string } | null>(null);
  protected readonly notHiredOpen = signal(false);
  protected readonly notHiredFailed = signal(false);
  /** Each address gets its own run: an answer that comes back after the address changed is dropped. */
  private run = 0;

  /** Screening is left out when the company has it off; a failed options read keeps all five (REC-14 rule 24). */
  private readonly stageIds = computed(() => STAGES.filter(([id]) => id !== 'SCREENING' || this.options()?.screening !== false));
  protected readonly stageList = computed(() => this.stageIds().map(([id, name]) => ({ id, name })));
  protected readonly stageName = (id: string) => STAGE_NAME[id] ?? id;

  /** The level's name from the options read, never its key; left out when that read failed or does not know the key. */
  private readonly levelName = computed(() => {
    const key = this.v()?.level;
    return key ? (this.options()?.levels.find((l) => l.key === key)?.label ?? null) : null;
  });
  protected readonly roleLine = computed(() => {
    const c = this.v();
    return c ? [c.roleTitle, c.department, this.levelName()].filter(Boolean).join(' · ') : '';
  });
  protected readonly facts = computed<PersonFact[]>(() => {
    const c = this.v();
    if (!c) return [];
    const out: PersonFact[] = [];
    if (c.source) out.push({ icon: 'users', text: c.source });
    if (c.appliedAt && !Number.isNaN(Date.parse(c.appliedAt))) out.push({ icon: 'calendar-days', text: `Applied ${shortDate(c.appliedAt)}` });
    if (c.location) out.push({ icon: 'map-pin', text: c.location });
    return out;
  });
  protected readonly details = computed<Array<[string, string]>>(() => {
    const c = this.v();
    if (!c) return [];
    const rows: Array<[string, string | null]> = [['Email', c.email], ['Phone', c.phone], ['Level', this.levelName()], ['Source', c.source]];
    return rows.filter((r): r is [string, string] => r[1] !== null);
  });
  protected readonly crumbs = computed<Crumb[]>(() => {
    const name = this.status() === 'ready' ? this.v()?.name : '';
    const base = this.recruiter() ? '/hire/candidates' : '/hire/mine/candidates';
    return [{ label: 'Candidates', link: this.recruiter() ? '/hire/candidates' : '/hire/mine' }, ...(name ? [{ label: name, link: `${base}/${encodeURIComponent(this.v()!.id)}` }] : [])];
  });
  protected readonly tabs = computed<Tab[]>(() => [
    { id: 'overview', label: 'Overview', icon: 'layout-dashboard' as IconName },
    ...(INTERVIEWS_TAB_READY ? [{ id: 'interviews', label: 'Interviews', icon: 'messages-square' as IconName }] : []),
    ...(OFFER_TAB_READY && this.recruiter() && this.offer() ? [{ id: 'offer', label: 'Offer', icon: 'file-text' as IconName }] : []),
    ...(NOTES_TAB_READY ? [{ id: 'notes', label: 'Notes', icon: 'pencil' as IconName }] : []),
  ]);

  /** The status beside the name: the lists' own stage-time words while open, then "Hired" or "Not hired". */
  protected readonly lozenge = computed<{ words: string; status: Status; icon: IconName } | null>(() => {
    const c = this.v();
    if (!c) return null;
    if (c.stage === 'HIRED') return { words: 'Hired', status: 'success', icon: 'circle-check' };
    if (c.stage === 'NOT_HIRED') return { words: 'Not hired', status: 'neutral', icon: 'circle-x' };
    if (c.pending && OPEN_STAGES.includes(c.stage)) {
      if (c.pending.kind === 'HR') return { words: 'An HR person must confirm before this is final.', status: 'warning', icon: 'clock' };
      const who = this.options()?.hiring_managers?.find((m) => m.id === c.pending!.personId)?.name;
      if (who) return { words: `${who} must confirm before this is final.`, status: 'warning', icon: 'clock' };
    }
    const t = stageTime({ due_at: c.dueAt, sla_status: c.slaStatus });
    if (!t) return null;
    return t.tone === 'danger' ? { words: t.words, status: 'danger', icon: 'clock-alert' } : t.tone === 'warning' ? { words: t.words, status: 'warning', icon: 'clock' } : { words: t.words, status: 'neutral', icon: 'clock' };
  });

  protected readonly steps = computed<Step[]>(() => {
    const c = this.v();
    if (!c) return [];
    const ids = this.stageIds().map(([id]) => id as string);
    const at = ids.indexOf(c.stage);
    return this.stageIds().map(([id, label], i): Step => {
      if (c.stage === 'HIRED') return { label, state: 'done', ...(id === 'HIRED' && c.stageEnteredAt ? { meta: `Hired ${shortDate(c.stageEnteredAt)}` } : {}) };
      if (c.stage === 'NOT_HIRED' || at < 0) return { label, state: 'upcoming' };
      if (i < at) return { label, state: 'done' };
      if (i > at) return { label, state: 'upcoming' };
      return { label, state: 'current', ...(this.daysIn(c) !== null ? { meta: this.daysIn(c)! } : {}) };
    });
  });
  private daysIn(c: View): string | null {
    const t = c.stageEnteredAt ? Date.parse(c.stageEnteredAt) : NaN;
    if (Number.isNaN(t)) return null;
    const n = Math.max(0, Math.floor((Date.now() - t) / DAY));
    return `${n} ${n === 1 ? 'day' : 'days'} in stage`;
  }

  /** Not hired is for open stages only: `can_decide` is also true on a Not hired record, where it means "may reopen". */
  protected readonly showNotHired = computed(() => { const c = this.v(); return !!c && c.canDecide && OPEN_STAGES.includes(c.stage) && !c.pending; });
  /** NH-297: the hiring manager a waiting Not hired waits for confirms it here. The server is the guard; this only gives them the way in. */
  protected readonly showConfirmNotHired = computed(() => { const c = this.v(); return !!c && c.canDecide && !this.recruiter() && OPEN_STAGES.includes(c.stage) && c.pending?.kind === 'HIRING_MANAGER'; });
  protected readonly showReopen = computed(() => { const c = this.v(); return !!c && c.canDecide && c.stage === 'NOT_HIRED' && !!c.before && OPEN_STAGES.includes(c.before); });
  protected readonly reopenOpen = signal(false);
  protected readonly reopenFailed = signal(false);
  protected readonly reopenBusy = signal(false);
  protected askReopen() { this.saveFailed.set(false); this.reopenFailed.set(false); this.reopenOpen.set(true); }
  protected closeReopen() { this.reopenOpen.set(false); this.reopenFailed.set(false); }
  /** POST /v1/candidates/{id}/reopen with { reason } only (spec step 9 rule 3). */
  protected async reopen(reason: string) {
    const c = this.v();
    if (!c || this.reopenBusy()) return;
    const run = this.run;
    this.reopenBusy.set(true);
    this.reopenFailed.set(false);
    const r = await this.api.call('POST', `/v1/candidates/${encodeURIComponent(c.id)}/reopen`, { reason });
    this.reopenBusy.set(false);
    if (run !== this.run) return;
    if (r?.status !== 200) { this.reopenFailed.set(true); if (r?.status === 409) await this.reread(); return; }
    this.reopenOpen.set(false);
    this.dropNotes();
    await this.reread();
    setTimeout(() => (this.host.querySelector('.pp-person-header button') as HTMLElement | null)?.focus(), 30);
  }
  /** REC-UI-07: the date the server sent for when the candidate was last heard from; the page never writes one itself. */
  protected readonly heardAt = signal<string | null>(null);
  protected readonly heardLine = computed(() => { const t = this.heardAt(); return t !== null && !Number.isNaN(Date.parse(t)) ? `Last heard from ${shortDate(t)}` : null; });
  protected readonly canReply = computed(() => { const c = this.v(); return !!c && OPEN_STAGES.includes(c.stage); });
  protected readonly replying = signal(false);
  /** POST /v1/candidates/{id}/replied: no body, no key. The answer's date is shown; an answer for a candidate no longer on the page is thrown away. */
  protected async candidateReplied() {
    const c = this.v();
    if (!c || this.replying()) return;
    this.saveFailed.set(false);
    this.replying.set(true);
    const run = this.run;
    const r = await this.api.call<{ last_heard_from?: { at?: unknown } }>('POST', `/v1/candidates/${encodeURIComponent(c.id)}/replied`);
    if (run !== this.run) return;
    this.replying.set(false);
    const at = r?.status === 200 ? r.body?.last_heard_from?.at : undefined;
    if (typeof at === 'string' && !Number.isNaN(Date.parse(at))) { this.heardAt.set(at); return; }
    this.saveFailed.set(true);
    if (r?.status === 404 || r?.status === 409) await this.reread();
  }
  protected readonly notHiredFor = computed(() => {
    const c = this.v();
    if (!this.notHiredOpen() || !c) return null;
    return this.showConfirmNotHired() ? { name: c.name, waiting: true, line: this.lozenge()?.words ?? null } : { name: c.name, waiting: false, line: null };
  });

  constructor() {
    effect(() => {
      const id = this.id();
      const tab = this.tabInAddress();
      const interview = this.interviewInAddress();
      const schedule = this.scheduleInAddress();
      const decide = this.decideInAddress();
      untracked(() => { this.scheduleWanted = schedule ?? null; this.decideWanted = decide ?? null; void this.open(id, tab, interview); });
    });
    effect(() => {
      if (this.tab() === 'notes' && this.status() === 'ready' && this.notes() === 'idle') untracked(() => void this.readNotes());
    });
    effect(() => {
      if (this.tab() === 'interviews' && this.status() === 'ready' && this.interviews() === 'idle') untracked(() => void this.readInterviews());
    });
  }

  /** pp-tabs makes each tab's id itself; a tab's panel is labelled by it. */
  protected tabId(name: string): string | null { return this.host.querySelector(`[role="tab"][id$="-${name}"]`)?.id ?? null; }

  /** Choosing a tab writes `tab` into the address with no new history entry; `interview` stays only on the Interviews tab (INT-UI-01 M-6). */
  protected chooseTab(id: string) {
    this.tab.set(id);
    this.writeAddress();
  }

  protected chooseInterview(id: string) {
    this.chosenInterview.set(id);
    this.writeAddress();
  }

  private writeAddress() {
    const [path, query = ''] = this.location.path().split('?');
    const q = new URLSearchParams(query);
    q.set('tab', this.tab());
    const chosen = this.chosenInterview();
    if (this.tab() === 'interviews' && chosen) q.set('interview', chosen); else q.delete('interview');
    if (this.scheduleByAddress) q.set('schedule', 'new'); else q.delete('schedule');
    if (this.deciding()) q.set('decide', '1'); else q.delete('decide');
    this.location.replaceState(path, q.toString());
  }

  protected tryInterviewsAgain() {
    this.retryBack = this.focusPlace();
    const chosen = this.chosenInterview();
    this.dropInterviews();
    this.chosenInterview.set(chosen);
    // The page is zoneless: draw the loading look now, so the failure line is gone the moment "Try again" is clicked.
    this.app.tick();
  }

  private dropInterviews() {
    this.dropScores();
    this.interviewRun++;
    this.interviewRows.set([]);
    this.interviewsRequired.set(null);
    this.deciderName.set(null);
    this.chosenInterview.set(null);
    this.interviews.set('idle');
  }

  /** The interviews read for the candidate on the page. An answer that comes back after the address changed is thrown away. */
  private async readInterviews(back: string | null = this.focusPlace()) {
    const run = ++this.interviewRun;
    this.dropScores();
    const id = this.id();
    const wanted = this.chosenInterview();
    this.interviews.set('loading');
    const list = await this.api.candidateInterviews(id);
    if (run !== this.interviewRun) return;
    if (!list) { this.interviews.set('failed'); this.focusBack(back, run); this.scheduleFromAddress(); this.decideFromAddress(true); return; }
    this.interviewRows.set(list.interviews);
    this.deciderName.set(typeof list.decider_name === 'string' ? list.decider_name : null);
    this.interviewsRequired.set(list.required && typeof list.required === 'object' ? { done: list.required.done, total: list.required.total } : null);
    this.chosenInterview.set(defaultInterview(list.interviews, wanted));
    this.interviews.set('ready');
    this.focusBack(back, run);
    if (this.tab() === 'interviews') this.writeAddress();
    this.scheduleFromAddress();
    this.decideFromAddress(true);
  }

  /** `schedule=new` opens the drawer once the tab has drawn its answer at the Interview stage; anything else is removed from the address. */
  private scheduleFromAddress() {
    const wanted = this.scheduleWanted;
    if (wanted === null) return;
    this.scheduleWanted = null;
    if (wanted === 'new' && this.tab() === 'interviews' && this.interviews() === 'ready' && this.v()?.stage === 'INTERVIEW') {
      this.scheduleByAddress = true;
      this.writeAddress();
      this.drawer().openSchedule(null);
    } else this.dropSchedule();
  }
  private dropSchedule() {
    this.scheduleWanted = null;
    this.scheduleByAddress = false;
    const [path, query = ''] = this.location.path().split('?');
    const q = new URLSearchParams(query);
    if (!q.has('schedule')) return;
    q.delete('schedule');
    this.location.replaceState(path, q.toString());
  }

  protected openSchedule(type: string | null) { this.opener = this.placeIn(); this.drawer().openSchedule(type); }
  protected openReschedule(id: string) {
    this.opener = this.placeIn();
    const x = this.interviewRows().find((i) => i.id === id);
    if (x) this.drawer().openReschedule(x);
  }
  protected readonly rereadInterviews = async () => {
    // A close dialog shut while its save is on the way never reports `saved`, it only reads again (NH-457 F-1).
    this.dropNotes();
    await this.readInterviews();
    return this.interviews() === 'ready' ? this.interviewRows() : null;
  };
  protected readonly rereadRecord = () => this.reread();
  protected async scheduled(e: { id: string; fresh: boolean }) {
    this.scheduleByAddress = false;
    this.dropNotes();
    this.chosenInterview.set(e.id);
    if (e.fresh) { this.chosenInterview.set(defaultInterview(this.interviewRows(), e.id)); this.writeAddress(); return; }
    await this.readInterviews();
  }
  protected drawerClosed() {
    const byAddress = this.scheduleByAddress;
    this.dropSchedule();
    this.writeAddress();
    if (byAddress) setTimeout(() => (this.host.querySelector('[role="tab"][id$="-interviews"]') as HTMLElement | null)?.focus());
    else this.openerBack();
  }

  // NH-491: keyboard focus after the Interviews tab is read again.
  private opener: string | null = null;
  /** The drawer or dialog was shut without a save: focus goes back to what opened it, once; then the opener is forgotten (spec check F-1). */
  protected openerBack() { const o = this.opener; this.opener = null; this.focusBack(o, this.interviewRun, true); }
  /** The close menu on desktop: its items are drawn outside the tab, so the place is the menu's own button. */
  private menuPlace(): string | null { const b = this.panel()?.querySelector('button[aria-label^="More actions"]'); const n = b?.getAttribute('aria-label')?.trim(); return n ? 'name:' + n : null; }
  private retryBack: string | null = null;
  private panel(): HTMLElement | null { const t = this.tabId('interviews'); return t ? this.host.querySelector(`[role="tabpanel"][aria-labelledby="${t}"]`) : null; }
  private placeOf(el: Element): string | null {
    const li = el.closest('ul[aria-label="Interviews"] > li');
    if (li) { const i = [...li.parentElement!.children].indexOf(li); const id = this.interviewRows()[i]?.id; return id ? 'row:' + id : null; }
    const menu = el.closest('pp-dropdown-menu');
    const b = (menu?.querySelector('button') ?? el.closest('button, a')) as HTMLElement | null;
    const name = (b?.getAttribute('aria-label') ?? b?.textContent ?? '').trim();
    return name ? 'name:' + name : null;
  }
  /** What has focus in the tab now, or null. */
  private placeIn(): string | null { const a = document.activeElement; const p = this.panel(); return a && p?.contains(a) ? this.placeOf(a) : null; }
  /** Where focus should come back to after a read: what has it in the tab; else, when it is lost or in a drawer or dialog, what opened that. */
  private focusPlace(): string | null {
    if (this.retryBack !== null) { const r = this.retryBack; this.retryBack = null; return r; }
    const inTab = this.placeIn();
    if (inTab) return inTab;
    const a = document.activeElement;
    if (!a || a === document.body) { const o = this.opener; if (!document.querySelector('.pp-drawer[role="dialog"], .pp-modal-dialog')) this.opener = null; return o; }
    return a.closest('.cdk-overlay-container') ? this.opener : null;
  }
  protected focusBack(place: string | null, run = this.interviewRun, later = false) {
    if (!place) return;
    if (later) {
      // A drawer or dialog just shut: wait until focus has fallen to nothing; stop if the person put focus somewhere else.
      let tries = 0;
      const tick = () => {
        const a = document.activeElement;
        if (a && a !== document.body && a.isConnected) {
          if (!a.closest('.pp-drawer, .pp-modal-dialog, .cdk-overlay-container') || ++tries > 20) return;
          setTimeout(tick, 100);
          return;
        }
        this.putBack(place, run, false);
      };
      setTimeout(tick, 50);
      return;
    }
    afterNextRender(() => this.putBack(place, run, true), { injector: this.injector });
  }
  private putBack(place: string, run: number, notWhileOpen: boolean) {
    if (this.left || run !== this.interviewRun || this.tab() !== 'interviews' || this.status() !== 'ready') return;
    const a = document.activeElement;
    if (a && a !== document.body && a.isConnected) return;
    if (notWhileOpen && document.querySelector('.pp-drawer[role="dialog"], .pp-modal-dialog')) return;
    const p = this.panel();
    if (!p) return;
    let t: HTMLElement | null = null;
    if (place.startsWith('row:')) { const i = this.interviewRows().findIndex((x) => x.id === place.slice(4)); t = i >= 0 ? (p.querySelectorAll('ul[aria-label="Interviews"] > li')[i] as HTMLElement | undefined) ?? null : null; }
    else { const n = place.slice(5); t = ([...p.querySelectorAll('button, a')] as HTMLElement[]).find((e) => (e.getAttribute('aria-label') ?? e.textContent ?? '').trim() === n) ?? null; }
    t ??= p.querySelector('ul[aria-label="Interviews"] > li[aria-current="true"]');
    t ??= ([...p.querySelectorAll('button')] as HTMLElement[]).find((e) => (e.textContent ?? '').trim() === 'Try again') ?? null;
    if (t) { t.focus(); this.opener = null; }
  }

  protected tryNotesAgain() { this.dropNotes(); }

  /** Forgets the kept history and any answer still on its way; if Notes is showing, the effect above reads it again at once. */
  private dropNotes() {
    this.noteRun++;
    this.noteRows.set([]);
    this.notes.set('idle');
  }

  private async readNotes() {
    const run = ++this.noteRun;
    const id = this.id();
    this.notes.set('loading');
    const rows = await this.api.candidateEvents(id);
    if (run !== this.noteRun) return;
    this.noteRows.set(rows ?? []);
    this.notes.set(rows ? 'ready' : 'failed');
  }

  protected tryAgain() { void this.open(this.id(), this.tab(), this.chosenInterview() ?? undefined); }

  /** Opens an address: nothing of the last candidate stays, the title goes back to "Candidate", and the record and the options are read. */
  private async open(id: string, tab?: string, interview?: string) {
    const run = ++this.run;
    this.opener = null;
    this.retryBack = null;
    this.offer.set(null);
    this.offerRead.set('waiting');
    this.offerWanted = tab === 'offer';
    this.tab.set(tab && this.tabs().some((t) => t.id === tab) ? tab : 'overview');
    this.dropNotes();
    this.dropInterviews();
    this.chosenInterview.set(interview ?? null);
    this.v.set(null);
    this.heardAt.set(null);
    this.replying.set(false);
    this.status.set('loading');
    this.saveFailed.set(false);
    this.decideRefused.set(false);
    this.deciding.set(false);
    // NH-483: no panel of the last candidate stays open. The first address has nothing to shut (the panels are not drawn yet).
    this.capturing.set(null);
    this.scheduleByAddress = false;
    if (run > 1) { this.drawer().shut(); this.closeDialog().shut(); }
    this.moveFromDecide = false;
    this.moving.set(null);
    this.notHiredOpen.set(false);
    this.reopenOpen.set(false);
    this.reopenFailed.set(false);
    this.pageTitle.setPage(`Candidate`);
    this.batsi.set([]);
    this.why.set(null);
    // Batsi's notes load on their own: a slow or failed flags answer never holds the record, and the notes draw when they arrive.
    void this.flagsApi.flags(!this.recruiter()).then((flags) => { if (run === this.run) this.batsi.set((flags ?? []).filter((f) => f.candidateId === id)); });
    const [rec, opts] = await Promise.all([this.read(id), this.api.call('GET', '/v1/roles/options').then(optionsOf)]);
    if (run !== this.run) return;
    this.options.set(opts);
    this.show(rec);
    if (this.status() === 'ready' && OFFER_TAB_READY) void this.readOffer(id, run);
    if (this.scheduleWanted !== null && (this.status() !== 'ready' || this.tab() !== 'interviews')) this.dropSchedule();
    this.decideFromAddress(false);
  }

  /** One list of this candidate's offers, then the first one; shown only when both answers are this candidate's (rule 6). */
  private async readOffer(id: string, run: number) {
    const list = await this.api.call<{ offers?: Array<{ offer_id?: string; candidate_id?: string }> }>('GET', `/v1/offers?candidate_id=${encodeURIComponent(id)}`);
    if (run !== this.run) return;
    if (!list || list.status !== 200) { this.offerRead.set('failed'); return; }
    const first = list.body?.offers?.[0];
    if (!first) { this.offerRead.set('done'); return; }
    if (first.candidate_id !== id || typeof first.offer_id !== 'string') { this.offerRead.set('failed'); return; }
    const one = await this.api.call<Offer>('GET', `/v1/offers/${encodeURIComponent(first.offer_id)}`);
    if (run !== this.run) return;
    if (!one || one.status !== 200 || one.body?.candidate_id !== id) { this.offerRead.set('failed'); return; }
    this.offer.set(one.body);
    this.offerRead.set('done');
    // The tab must exist before its region names it (aria-labelledby is read from the drawn tab).
    if (this.offerWanted && this.tab() === 'overview') setTimeout(() => { if (run === this.run && this.offer()) { this.tab.set('offer'); this.app.tick(); } });
  }
  protected offerChanged(x: Offer) {
    this.offer.set(x);
    void this.reread();
  }

  private read(id: string) { return this.api.call<CandidateRecord>('GET', `/v1/candidates/${encodeURIComponent(id)}`); }

  private show(rec: Awaited<ReturnType<CandidateRecordPage['read']>>) {
    if (rec?.status === 404) { this.status.set('notfound'); return; }
    if (!rec || rec.status !== 200 || !rec.body || typeof rec.body !== 'object') { this.status.set('failed'); return; }
    const c = viewOf(rec.body);
    this.v.set(c);
    this.heardAt.set(typeof rec.body.last_heard_from?.at === 'string' ? rec.body.last_heard_from.at : null);
    this.status.set('ready');
    this.pageTitle.setPage(c.name ? `${c.name}` : `Candidate`);
  }

  /** After a Move or Not hired the record is read once more, and only then does the page change. */
  private async reread() {
    const run = this.run;
    const id = this.id();
    const rec = await this.read(id);
    if (run !== this.run) return;
    this.show(rec);
  }

  protected askMove() {
    const c = this.v();
    if (!c) return;
    this.saveFailed.set(false);
    this.decideRefused.set(false);
    this.moveFromDecide = false;
    this.moving.set({ name: c.name, from: c.stage, to: c.stage });
  }

  /** The same request as the board's Move (REC-UI-01): `PUT /v1/candidates/{id}/stage` with `{ to, reason }` and a new Idempotency-Key. */
  protected async move(e: { to: string; reason: string }) {
    const c = this.v();
    this.moving.set(null);
    if (!c) return;
    const run = this.run;
    const r = await this.api.call('PUT', `/v1/candidates/${encodeURIComponent(c.id)}/stage`, { to: e.to, reason: e.reason }, newKey());
    if (run !== this.run) return;
    const fromDecide = this.moveFromDecide;
    this.moveFromDecide = false;
    if (r?.status !== 200) {
      const code = r && r.body && typeof r.body === 'object' ? (r.body as { code?: unknown }).code : null;
      if (fromDecide && r?.status === 409 && code === 'INTERVIEWS_INCOMPLETE') { this.decideRefused.set(true); await this.reread(); return; }
      this.saveFailed.set(true);
      if (fromDecide && r?.status === 403) await this.reread();
      return;
    }
    this.dropNotes();
    await this.reread();
  }

  protected askNotHired() {
    this.saveFailed.set(false);
    this.decideRefused.set(false);
    this.notHiredFailed.set(false);
    this.notHiredOpen.set(true);
  }

  /** The same request as the board's Not hired (REC-UI-01): `POST /v1/candidates/{id}/not-hired` with the reason's code. */
  protected async recordNotHired(reason: string | null) {
    const c = this.v();
    if (!c) return;
    this.notHiredFailed.set(false);
    const run = this.run;
    const confirming = this.showConfirmNotHired();
    if (!confirming && !reason) return;
    const r = confirming
      ? await this.api.call('POST', `/v1/candidates/${encodeURIComponent(c.id)}/not-hired/confirm`, {})
      : await this.api.call('POST', `/v1/candidates/${encodeURIComponent(c.id)}/not-hired`, { reason });
    if (run !== this.run) return;
    if (r?.status !== 200) { this.notHiredFailed.set(true); return; }
    this.notHiredOpen.set(false);
    this.dropNotes();
    await this.reread();
  }
}
