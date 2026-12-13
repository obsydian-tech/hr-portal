import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, computed, effect, inject, signal } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import {
  PpBreadcrumbs, PpButton, PpCard, PpDatedHistory, PpDescriptionList, PpDrawer, PpEmptyState, PpEmptyStateActions, PpLink, PpLozenge, PpMaskedField,
  PpPersonHeader, PpPersonStatus, PpRevealLog, PpSectionMessage, PpSectionMessageActions, PpSkeleton, PpSkeletonGroup, PpTabs, PpVerification, formatDate,
  type Crumb, type DatedLine, type DlItem, type PersonFact, type PersonStatusKey, type Reveal, type Status, type Tab,
} from '../../ds';
import { RecordError, RecordService, type PersonRecord, type RevealAnswer, type ShowField } from '../../core/people/record.service';
import { EmployeeDetailService } from '../../core/employees/employee-detail.service';
import { CHECK_WORD, DECISION_WORD, type Check, type EmployeeDetail, type EmployeeDocument } from '../../core/employees/employee-detail';
import { RISK_HEADING, RISK_NONE, RISK_WORD } from '../../core/employees/risk-words';

const KEY: Record<string, PersonStatusKey> = { NEW: 'new', ACTIVE: 'active', ON_NOTICE: 'on-notice', LEFT: 'left', WITHDRAWN: 'withdrawn' };
const NOT_HELD = 'Not on the record yet';
const SAST = 'Africa/Johannesburg';
const LABEL: Record<string, string> = {
  work_email: 'Email', phone: 'Mobile', personal_email: 'Personal email', first_name: 'Legal name', last_name: 'Legal name', preferred_name: 'Preferred name',
  date_of_birth: 'Date of birth', job_title: 'Job title', department: 'Department', manager_name: 'Manager', location: 'Location', work_type: 'Work type',
  staff_number: 'Staff number', id_number: 'ID number', tax_number: 'Tax number', bank_account: 'Bank account', salary: 'Salary',
};
const REASONS = ['Hire', 'Promotion', 'Transfer', 'Pay change', 'Other'];
const PERIOD: Record<string, string> = { month: 'CTC per month', annum: 'CTC per annum' };
const STEP_STATUS: Record<string, Status> = { Invited: 'neutral', Documents: 'information', 'In review': 'warning', Verified: 'success' };
const RESULT: Record<Check, 'reading' | 'matches' | 'check' | 'mismatch'> = { READING: 'reading', MATCHES: 'matches', NEEDS_A_LOOK: 'check', DOESNT_MATCH: 'mismatch' };
const TAB_IDS = ['overview', 'personal', 'job', 'documents'];

const WHEN = new Intl.DateTimeFormat('en-GB', { timeZone: SAST, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
function when(iso: string): string {
  const p = Object.fromEntries(WHEN.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p['day']} ${String(p['month']).replace('Sept', 'Sep')} ${p['year']}, ${p['hour']}:${p['minute']}`;
}
const day = (iso: string) => formatDate(`${iso}T12:00:00`, { year: true });
const sastToday = () => new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 10);
const sign = (c: string | null) => (!c || c === 'ZAR' ? 'R' : c);
const rands = (v: string) => { const [w = '0', c = '00'] = v.split('.'); return `${w.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')}.${c}`; };

class RecordRevealLog extends PpRevealLog {
  constructor(private readonly svc: RecordService) { super(); }
  override async log(r: Reveal): Promise<string> {
    const ref = r.ref as { id: string; field: ShowField; currency: string | null; after: (f: ShowField) => void };
    const a: RevealAnswer = await this.svc.reveal(ref.id, ref.field);
    ref.after(ref.field);
    if (ref.field === 'bank_account') return [a.bank, a.branch, a.type, a.account_number].filter(Boolean).join(' · ');
    if (ref.field === 'salary') {
      const order = (p: string) => (p === 'month' ? 0 : p === 'annum' ? 1 : 2);
      const lines = [...(a.amounts ?? [])].sort((x, y) => order(x.period) - order(y.period)).map((m) => `${PERIOD[m.period] ? PERIOD[m.period] + ' ' : ''}${sign(a.currency ?? ref.currency)} ${rands(m.value)}`);
      if (a.effective_from) lines.push(`From ${day(a.effective_from)}`);
      return lines.join(' · ');
    }
    if (!a.value) throw new Error('no value');
    return a.value;
  }
}

/** NH-370: one person's record. Overview, Personal, Job and pay, Documents. */
@Component({
  selector: 'app-person-record',
  imports: [
    RouterLink, PpBreadcrumbs, PpButton, PpCard, PpDatedHistory, PpDescriptionList, PpDrawer, PpEmptyState, PpEmptyStateActions, PpLink, PpLozenge, PpMaskedField,
    PpPersonHeader, PpPersonStatus, PpSectionMessage, PpSectionMessageActions, PpSkeleton, PpSkeletonGroup, PpTabs, PpVerification,
  ],
  providers: [{ provide: PpRevealLog, useFactory: () => new RecordRevealLog(inject(RecordService)) }],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pp-stack pp-gap-300">
      <pp-breadcrumbs [items]="crumbs()" />
      @switch (state()) {
        @case ('loading') {
          <pp-skeleton-group label="Loading this record" class="pp-stack pp-gap-200">
            <pp-skeleton shape="avatar" /><pp-skeleton shape="heading" width="40%" /><pp-skeleton shape="text" width="60%" /><pp-skeleton shape="card" />
          </pp-skeleton-group>
        }
        @case ('not-found') {
          <pp-empty-state heading="This person could not be found.">
            <pp-empty-state-actions><a ppLink [href]="listUrl()" (click)="back($event)">Back to People</a></pp-empty-state-actions>
          </pp-empty-state>
        }
        @case ('failed') {
          <pp-section-message tone="danger" heading="The record could not be loaded.">
            <pp-section-message-actions><button ppButton type="button" (click)="load()">Try again</button></pp-section-message-actions>
          </pp-section-message>
        }
        @default {
          @if (rec(); as r) {
            <pp-person-header [name]="name()" [role]="role()" [facts]="facts()">
              <pp-person-status ngProjectAs="pp-lozenge" [status]="key()" [large]="true" />
            </pp-person-header>
            <pp-tabs [label]="name()" [tabs]="tabs" [(selected)]="tab" urlParam="tab">
              @switch (tab()) {
                @case ('personal') {
                  <div class="pp-stack pp-gap-300">
                    <pp-card heading="Contact" [level]="2"><pp-description-list [items]="contact()" /></pp-card>
                    <pp-card heading="Identity" [level]="2">
                      <pp-description-list>
                        @for (i of identity(); track i.term) {
                          <dt>{{ i.term }}</dt>
                          <dd>
                            @if (i.hidden) { @if (i.held) { <pp-masked-field [field]="i.term" [record]="name()" [masked]="i.masked" [ref]="i.ref" [notice]="i.notice" /> } @else { <span>{{ notHeld }}</span> } }
                            @else if (i.value) { {{ i.value }} } @else { <span>{{ notHeld }}</span> }
                          </dd>
                        }
                      </pp-description-list>
                    </pp-card>
                    <pp-card heading="Bank account" [level]="2">
                      <pp-description-list>
                        <dt>Account</dt>
                        <dd>@if (r.hidden.bank_account.held) { <pp-masked-field field="Bank account" [record]="name()" [masked]="'•••• ' + r.hidden.bank_account.last4" [ref]="ref('bank_account')" [notice]="true" /> } @else { <span>{{ notHeld }}</span> }</dd>
                      </pp-description-list>
                    </pp-card>
                  </div>
                }
                @case ('job') {
                  <div class="pp-stack pp-gap-300">
                    <pp-card heading="Current job" [level]="2"><pp-description-list [items]="jobItems()" /></pp-card>
                    <pp-card heading="Pay" [level]="2">
                      <pp-description-list><dt>Salary</dt>
                        <dd>@if (r.hidden.salary.held) { <pp-masked-field field="Salary" noun="salary" [record]="name()" [masked]="sign(r.hidden.salary.currency) + ' •• •••'" [ref]="ref('salary')" [notice]="true" /> } @else { <span>{{ notHeld }}</span> }</dd>
                      </pp-description-list>
                    </pp-card>
                    <pp-card heading="Job history" [level]="2"><pp-dated-history label="Job history" [today]="today" [lines]="history()" /></pp-card>
                  </div>
                }
                @case ('documents') {
                  <div class="pp-stack pp-gap-200">
                    @switch (docs()) {
                      @case ('none') { <pp-empty-state [compact]="true" heading="No documents yet" /> }
                      @case ('loading') { <pp-skeleton-group label="Loading documents"><pp-skeleton shape="card" /></pp-skeleton-group> }
                      @case ('failed') {
                        <pp-section-message tone="danger" heading="Documents could not be loaded.">
                          <pp-section-message-actions><button ppButton type="button" (click)="loadDocs(true)">Try again</button></pp-section-message-actions>
                        </pp-section-message>
                      }
                      @default {
                        @for (g of detail()?.byType ?? []; track g.type) {
                          @for (d of g.documents; track d.id) {
                            <pp-verification [heading]="g.name" [subheading]="d.fileName + ' · Uploaded ' + dayOf(d.uploadedAt)" [result]="result[d.check]">
                              <div class="pp-stack pp-gap-100">
                                <a ppLink [routerLink]="['/hr/documents', d.id]">Open {{ g.name }}</a>
                                <p class="pp-text">Check: {{ checkWord[d.check] }}</p>
                                <p class="pp-text">HR decision: {{ decisionText(d) }}</p>
                              </div>
                            </pp-verification>
                          } @empty { <pp-card [heading]="g.name" [level]="3"><p class="pp-text pp-text--subtle">Not uploaded yet</p></pp-card> }
                        }
                      }
                    }
                  </div>
                }
                @default {
                  <div class="pp-stack pp-gap-300">
                    @if (r.person.status === 'NEW' && r.person.employee_id && detail(); as d) {
                      <pp-card heading="Onboarding" [level]="2">
                        <div class="pp-stack pp-gap-100">
                          @if (d.step; as s) { <div><pp-lozenge [status]="stepStatus[s]">{{ s }}</pp-lozenge></div> }
                          @if (d.risk; as k) { <p class="pp-text">{{ k.band ? riskWord[k.band].text : riskNone }}</p> }
                          <a ppLink [routerLink]="['/hr/employees', r.person.employee_id]">Open onboarding</a>
                        </div>
                      </pp-card>
                    }
                    <pp-card heading="Key facts" [level]="2"><pp-description-list [items]="keyFacts()" /></pp-card>
                    <pp-card heading="Recent changes" [level]="2">
                      @if (changes().length) { <ul class="pp-stack pp-gap-100">@for (c of changes(); track $index) { <li>{{ c }}</li> }</ul> } @else { <p class="pp-text">No changes yet</p> }
                      <button ppButton appearance="link" type="button" (click)="drawer.set(true)">Who pressed Show</button>
                    </pp-card>
                  </div>
                }
              }
            </pp-tabs>
            <pp-drawer [(open)]="drawer" heading="Who pressed Show">
              @if (shows().length) { <ul class="pp-stack pp-gap-100">@for (s of shows(); track $index) { <li>{{ s }}</li> }</ul> } @else { <p class="pp-text">No one has pressed Show yet</p> }
            </pp-drawer>
          }
        }
      }
    </div>
  `,
})
export class PersonRecordPage {
  private readonly svc = inject(RecordService);
  private readonly detailSvc = inject(EmployeeDetailService);
  private readonly title = inject(Title);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly id = toSignal(this.route.paramMap.pipe(map((m) => m.get('id') ?? '')), { initialValue: '' });
  private readonly query = toSignal(this.route.queryParamMap);
  private from: string | null = null;
  private readonly fromSet = signal<string | null>(null);

  protected readonly notHeld = NOT_HELD;
  protected readonly today = sastToday();
  protected readonly sign = sign;
  protected readonly riskWord = RISK_WORD;
  protected readonly riskNone = RISK_NONE;
  protected readonly checkWord = CHECK_WORD;
  protected readonly result = RESULT;
  protected readonly dayOf = (iso: string) => (iso ? day(new Intl.DateTimeFormat('en-CA', { timeZone: SAST }).format(new Date(iso))) : 'date not known');
  protected readonly stepStatus = STEP_STATUS;
  protected readonly tabs: Tab[] = [{ id: 'overview', label: 'Overview' }, { id: 'personal', label: 'Personal' }, { id: 'job', label: 'Job and pay' }, { id: 'documents', label: 'Documents' }];
  protected readonly tab = signal('overview');
  protected readonly state = signal<'loading' | 'ready' | 'not-found' | 'failed'>('loading');
  protected readonly rec = signal<PersonRecord | null>(null);
  protected readonly detail = signal<EmployeeDetail | null>(null);
  protected readonly docs = signal<'idle' | 'loading' | 'ready' | 'failed' | 'none'>('idle');
  protected readonly drawer = signal(false);
  private readonly local = signal<{ field: ShowField; at: string }[]>([]);
  private asked = '';

  protected readonly listUrl = computed(() => this.fromSet() ?? '/hr/people');
  protected readonly crumbs = computed<Crumb[]>(() => [{ label: 'People', link: this.listUrl().split('?')[0]! }, { label: this.name() || 'Record', link: `/hr/people/${this.id()}` }]);
  protected readonly name = computed(() => { const p = this.rec()?.person; return p ? `${p.preferred_name || p.first_name || ''} ${p.last_name ?? ''}`.trim() : ''; });
  protected readonly key = computed(() => KEY[this.rec()?.person.status ?? 'ACTIVE'] ?? 'active');
  protected readonly role = computed(() => { const p = this.rec()?.person; return [p?.job_title, p?.department].filter(Boolean).join(' · '); });
  protected readonly facts = computed<PersonFact[]>(() => {
    const p = this.rec()?.person; if (!p) return [];
    const f: PersonFact[] = [];
    if (p.manager_name) f.push({ icon: 'user-round', text: p.manager_name, hiddenLabel: 'Manager:' });
    if (p.start_date) f.push({ icon: 'calendar-days', text: `${p.start_date > this.today ? 'Starts' : 'Started'} ${day(p.start_date)}`, hiddenLabel: 'Start date:' });
    if (p.staff_number) f.push({ icon: 'hash', text: p.staff_number, hiddenLabel: 'Staff number:' });
    return f;
  });
  protected readonly keyFacts = computed<DlItem[]>(() => {
    const p = this.rec()?.person; if (!p) return [];
    return ([['Email', p.work_email], ['Location', p.location], ['Work type', p.work_type]] as [string, string | null][]).filter(([, v]) => v).map(([term, value]) => ({ term, value }));
  });
  protected readonly changes = computed(() => (this.rec()?.recent_changes ?? []).filter((c) => LABEL[c.field]).map((c) => `${when(c.at)} · ${LABEL[c.field]} changed`));
  protected readonly shows = computed(() => [
    ...this.local().map((s) => `${when(s.at)} · You showed the ${LABEL[s.field]}`),
    ...(this.rec()?.shows ?? []).map((s) => `${when(s.at)} · ${s.by} showed the ${LABEL[s.field] ?? s.field}`),
  ]);
  protected readonly contact = computed<DlItem[]>(() => {
    const p = this.rec()?.person; if (!p) return [];
    return [['Email', p.work_email], ['Mobile', p.phone], ['Personal email', p.personal_email]].map(([term, v]) => ({ term: term!, value: v ?? NOT_HELD }));
  });
  protected readonly identity = computed(() => {
    const r = this.rec(); if (!r) return [];
    const p = r.person; const h = r.hidden;
    return [
      { term: 'Legal name', value: `${p.first_name ?? ''} ${p.last_name ?? ''}`.trim() },
      { term: 'Preferred name', value: p.preferred_name ?? '' },
      { term: 'ID number', hidden: true, held: h.id_number.held, masked: `••••••••• ${h.id_number.last4}`, ref: this.ref('id_number'), notice: true },
      { term: 'Tax number', hidden: true, held: h.tax_number.held, masked: `•••••• ${h.tax_number.last4}`, ref: this.ref('tax_number'), notice: false },
      { term: 'Date of birth', value: p.date_of_birth ? day(p.date_of_birth) : '' },
    ] as { term: string; value?: string; hidden?: boolean; held?: boolean; masked: string; ref: unknown; notice: boolean }[];
  });
  protected readonly jobItems = computed<DlItem[]>(() => {
    const p = this.rec()?.person; if (!p) return [];
    return ([['Job title', p.job_title], ['Department', p.department], ['Manager', p.manager_name], ['Location', p.location], ['Work type', p.work_type]] as [string, string | null][]).filter(([, v]) => v).map(([term, value]) => ({ term, value }));
  });
  protected readonly history = computed<DatedLine[]>(() => (this.rec()?.jobs ?? []).map((j) => ({
    start: j.effective_from, end: j.effective_to ?? undefined, title: j.job_title ?? '',
    meta: [j.department, j.reason && REASONS.includes(j.reason) ? j.reason : null].filter(Boolean).join(' · '),
  })));

  constructor() {
    effect(() => { this.id(); void this.load(); });
    effect(() => { const t = this.query()?.get('tab'); this.tab.set(t && TAB_IDS.includes(t) ? t : 'overview'); });
    effect(() => { if (this.tab() === 'documents') void this.loadDocs(false); });
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    afterNextRender(() => host.addEventListener('click', (e) => this.crumbClick(e as MouseEvent), true));
  }

  protected ref(field: ShowField) {
    const r = this.rec();
    return { id: this.id(), field, currency: r?.hidden.salary.currency ?? null, after: (f: ShowField) => this.local.update((l) => [{ field: f, at: new Date().toISOString() }, ...l]) };
  }
  protected async load(): Promise<void> {
    const id = this.id();
    if (this.from === null) { this.from = (history.state as { from?: string } | null)?.from ?? ''; this.fromSet.set(this.from || null); }
    this.state.set('loading'); this.rec.set(null); this.detail.set(null); this.docs.set('idle'); this.asked = ''; this.local.set([]);
    try {
      const r = await this.svc.load(id);
      if (id !== this.id()) return;
      this.rec.set(r);
      this.title.setTitle('Record · Naleko People');
      this.state.set('ready');
      if (r.person.status === 'NEW' && r.person.employee_id) void this.loadDocs(false);
    } catch (e) {
      if (id !== this.id()) return;
      this.title.setTitle('Record · Naleko People');
      this.state.set(e instanceof RecordError && e.reason === 'not-found' ? 'not-found' : 'failed');
    }
  }
  protected async loadDocs(again: boolean): Promise<void> {
    const eid = this.rec()?.person.employee_id;
    if (!this.rec()) return;
    if (!eid) { this.docs.set('none'); return; }
    if (!again && this.asked === eid) return;
    this.asked = eid;
    this.docs.set('loading');
    try { this.detail.set(await this.detailSvc.load(eid)); this.docs.set('ready'); }
    catch { this.docs.set('failed'); this.asked = ''; }
  }
  protected decisionText(d: EmployeeDocument): string {
    if (!d.decision) return 'Not decided';
    return d.decidedAt ? `${DECISION_WORD[d.decision]}, ${this.dayOf(d.decidedAt)}` : DECISION_WORD[d.decision];
  }
  protected crumbClick(e: MouseEvent) {
    const a = (e.target as HTMLElement).closest('a');
    if (a && a.closest('nav[aria-label="Breadcrumb"]') && a.textContent?.trim() === 'People' && this.fromSet()) { e.preventDefault(); e.stopPropagation(); void this.router.navigateByUrl(this.fromSet()!); }
  }
  protected back(e: Event) { e.preventDefault(); void this.router.navigateByUrl(this.listUrl()); }
}
