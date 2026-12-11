import { ChangeDetectionStrategy, Component, OnInit, ViewEncapsulation, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { PpButton, PpCard, PpDeadline, PpEmptyState, PpField, PpFlagRow, PpLink, PpLozenge, PpPageHeader, PpProposalList, PpSearch, PpSectionMessage, PpSectionMessageActions, PpSelect, PpTabs, PpTaskRow, type Tab } from '../../ds';
import { FLAG_WORDS, FlagsApi, type Flag } from './flags';
import { WhyDrawer, whyOpener } from './why';
import { CandidateList, STAGE, type CandidateRow } from './candidate-list';
import { HireApi } from './hire-api';
import { typeWords } from './interviews/interview-words';

type Item = { interview_id: string; candidate_first: string | null; candidate_last: string | null; role_title: string | null; type: string | null; at: string | null; due_at: string | null };
type Read<T> = { state: 'loading' } | { state: 'failed' } | { state: 'ready'; rows: T[]; mine?: number };
const ACTIVE = ['APPLIED', 'SCREENING', 'INTERVIEW', 'OFFER'];
const date = (iso: string) => new Intl.DateTimeFormat('en-ZA', { day: 'numeric', month: 'short', timeZone: 'Africa/Johannesburg' }).format(new Date(iso)).replace(/\./g, '');

/** NH-301 step B. The hiring manager's page. */
@Component({
  selector: 'app-mine-page',
  imports: [PpButton, PpCard, PpDeadline, PpEmptyState, PpField, PpFlagRow, PpLink, PpLozenge, PpPageHeader, PpProposalList, PpSearch, PpSectionMessage, PpSectionMessageActions, PpSelect, PpTabs, PpTaskRow, CandidateList, RouterLink, WhyDrawer],
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None,
  styles: ['app-mine-page pp-flag-row.pp-proposal--compact { grid-template-columns: minmax(0, 1fr) fit-content(50%); }',
    '@container (max-width: 480px) { app-mine-page pp-flag-row.pp-proposal--compact { grid-template-columns: minmax(0, 1fr); } }'],
  template: `
    <div class="pp-stack pp-gap-200">
      <pp-page-header heading="My hiring dashboard" [description]="line()" />
      <pp-tabs label="Your hiring" [tabs]="tabs()" [selected]="tab()" (selectedChange)="tab.set($event)" urlParam="tab" [panel]="false" />
      @if (tab() === 'tasks') {
        @if (tasks().state === 'failed') {
          <pp-section-message tone="danger" heading="My tasks could not be loaded."><pp-section-message-actions><button ppButton type="button" (click)="readTasks()">Try again</button></pp-section-message-actions></pp-section-message>
        } @else if (tasks().state === 'ready') {
          <pp-card heading="My tasks" [subheading]="taskCount() ? taskLine() : undefined" [level]="2">
            @if (!taskCount()) { <pp-empty-state [compact]="true" heading="No one yet" /> }
            <pp-proposal-list label="My tasks">
              @for (t of taskRows(); track t.interview_id) {
                <pp-task-row [title]="'Interview feedback: ' + name(t)" [meta]="meta(t)">
                  @if (t.due_at) { <time ppDeadline [due]="t.due_at" [inline]="true"></time> }
                  <a ppButton size="small" [routerLink]="['/hire/feedback', t.interview_id]">Capture feedback</a>
                </pp-task-row>
              }
              @for (f of flags(); track f.id) {
                <pp-flag-row [mark]="fw.noticed" [title]="f.title" [meta]="f.meta">
                  <a ppLink [href]="'/hire/mine/why/' + f.id" (click)="openWhy($event, f)">{{ fw.why }}</a>
                  @if (f.due; as d) { <pp-lozenge [status]="d.tone" [icon]="d.icon">{{ d.words }}</pp-lozenge> }
                  <a ppButton size="small" [routerLink]="['/hire/mine/candidates', f.candidateId]">{{ fw.openCandidate }}</a>
                </pp-flag-row>
              }
            </pp-proposal-list>
          </pp-card>
        }
      } @else if (tab() === 'candidates') {
        @if (cands().state === 'failed') {
          <pp-section-message tone="danger" heading="Candidates could not be loaded."><pp-section-message-actions><button ppButton type="button" (click)="readCands()">Try again</button></pp-section-message-actions></pp-section-message>
        } @else if (cands().state === 'ready') {
          <div class="pp-inline pp-inline--bottom pp-gap-150">
            <pp-search label="Search by name, email or role" placeholder="Search by name, email or role" size="small" [value]="search()" (valueChange)="pickSearch($event)" />
            <pp-field label="Role" [inline]="true"><pp-select size="small" [fit]="true" [options]="roleOptions()" [value]="role()" (valueChange)="role.set($event || 'all')" /></pp-field>
            <pp-field label="Stage" [inline]="true"><pp-select size="small" [fit]="true" [options]="stageOptions" [value]="stage()" (valueChange)="stage.set($event || 'all')" /></pp-field>
          </div>
          <app-candidate-list [rows]="shown()" openBase="/hire/mine/candidates" />
        }
      } @else {
        @if (decisions().state === 'failed') {
          <pp-section-message tone="danger" heading="Candidates could not be loaded."><pp-section-message-actions><button ppButton type="button" (click)="readDecisions()">Try again</button></pp-section-message-actions></pp-section-message>
        } @else if (decisions().state === 'ready') {
          <pp-card heading="Your candidates waiting for a decision" [level]="2">
            @if (!decisionRows().length) { <pp-empty-state [compact]="true" heading="No one yet" /> }
            <pp-proposal-list label="Decisions">
              @for (c of decisionRows(); track c.id) {
                <pp-task-row [title]="c.name" [meta]="c.role_title ?? undefined" [link]="['/hire/mine/candidates', c.id]" [queryParams]="{ tab: 'decisions' }">
                  <a ppButton size="small" [routerLink]="['/hire/mine/candidates', c.id]" [queryParams]="{ tab: 'interviews', decide: '1' }">Decide</a>
                </pp-task-row>
              }
            </pp-proposal-list>
          </pp-card>
        }
      }
    </div>
    <app-why-drawer [(flag)]="why" />`,
})
export class MinePage implements OnInit {
  private readonly api = inject(HireApi);
  private readonly auth = inject(AuthService);
  private readonly flagsApi = inject(FlagsApi);
  protected readonly fw = FLAG_WORDS;
  /** NH-346: Batsi's flags on this manager's own candidates, after the feedback rows. Empty when the tiles read fails (no words). */
  protected readonly flags = signal<Flag[]>([]);
  protected readonly why = signal<Flag | null>(null);
  protected readonly openWhy = whyOpener((f) => this.why.set(f), () => '/hire/mine/why');
  private flagRun = 0;
  protected readonly tab = signal('tasks');
  protected readonly tasks = signal<Read<Item>>({ state: 'loading' });
  protected readonly cands = signal<Read<CandidateRow>>({ state: 'loading' });
  protected readonly decisions = signal<Read<CandidateRow>>({ state: 'loading' });
  protected readonly search = signal('');
  protected readonly role = signal('all');
  protected readonly stage = signal('all');
  protected readonly stageOptions = [{ value: 'all', label: 'All stages' }, ...Object.entries(STAGE).map(([value, label]) => ({ value, label }))];
  protected readonly taskRows = computed(() => { const t = this.tasks(); return t.state === 'ready' ? t.rows : []; });
  protected readonly decisionRows = computed(() => { const t = this.decisions(); return t.state === 'ready' ? t.rows : []; });
  protected readonly candRows = computed(() => { const t = this.cands(); return t.state === 'ready' ? t.rows : []; });
  protected readonly roleOptions = computed(() => [{ value: 'all', label: 'All roles' }, ...[...new Map(this.candRows().filter((r) => r.role_id).map((r) => [r.role_id as string, r.role_title ?? ''])).entries()].map(([value, label]) => ({ value, label }))]);
  /** What the server found for the text in the box (name, email or role, as on the HR list); null while the box is empty or the answer is not in. */
  private readonly found = signal<CandidateRow[] | null>(null);
  private searchRun = 0;
  protected readonly shown = computed(() => {
    const q = this.search().trim().toLowerCase();
    const base = this.found() ?? this.candRows().filter((r) => !q || r.name.toLowerCase().includes(q) || String(r.role_title ?? '').toLowerCase().includes(q));
    return base.filter((r) => (this.role() === 'all' || r.role_id === this.role()) && (this.stage() === 'all' || r.stage === this.stage()));
  });
  private readonly active = computed(() => this.candRows().filter((r) => ACTIVE.includes(r.stage)).length);
  protected readonly line = computed(() => {
    const n = this.active();
    return `Hello, ${this.auth.user()?.givenName ?? ''}. You have ${n} active candidate${n === 1 ? '' : 's'}.`;
  });
  protected readonly taskCount = computed(() => this.taskRows().length + this.flags().length);
  protected readonly taskLine = computed(() => { const n = this.taskCount(); return n === 1 ? '1 thing needs you' : `${n} things need you`; });
  protected readonly tabs = computed<Tab[]>(() => {
    const t = this.tasks(), c = this.cands(), d = this.decisions();
    return [
      { id: 'tasks', label: 'My tasks', ...(t.state === 'ready' ? { count: t.rows.length + this.flags().length } : {}) },
      { id: 'candidates', label: 'My candidates', ...(c.state === 'ready' ? { count: c.mine ?? c.rows.length } : {}) },
      { id: 'decisions', label: 'Decisions', ...(d.state === 'ready' ? { count: d.rows.length } : {}) },
    ];
  });

  ngOnInit() { void Promise.all([this.readTasks(), this.readCands(), this.readDecisions()]); }
  protected name(t: Item) { return [t.candidate_first, t.candidate_last].filter(Boolean).join(' '); }
  protected meta(t: Item) {
    const type = typeWords(t.type);
    return `${[t.role_title, type ? `${type} interview` : 'Interview'].filter(Boolean).join(' · ')}${t.at ? ` on ${date(t.at)}` : ''}`;
  }

  async readTasks() {
    this.tasks.set({ state: 'loading' });
    this.flags.set([]);
    void this.readFlags();
    const r = await this.api.call<{ items: Item[] }>('GET', '/v1/feedback-due');
    this.tasks.set(r?.status === 200 && Array.isArray(r.body?.items) ? { state: 'ready', rows: r.body.items } : { state: 'failed' });
  }
  /** The tiles read never holds the feedback rows; a failed one adds nothing. */
  private async readFlags() {
    const run = ++this.flagRun;
    const flags = await this.flagsApi.flags(true);
    if (run === this.flagRun) this.flags.set(flags ?? []);
  }
  private async all(path: string): Promise<{ rows: CandidateRow[]; mine: number } | null> {
    const rows: CandidateRow[] = [];
    let token: string | undefined; let mine = 0;
    for (let i = 0; i < 50; i++) {
      const r = await this.api.call<{ candidates: CandidateRow[]; counts: { mine: number }; nextToken?: string }>('GET', `${path}${token ? `&nextToken=${encodeURIComponent(token)}` : ''}`);
      if (r?.status !== 200 || !Array.isArray(r.body?.candidates)) return null;
      rows.push(...r.body.candidates); mine = r.body.counts?.mine ?? mine;
      token = r.body.nextToken || undefined;
      if (!token) break;
    }
    return { rows, mine };
  }
  /** The latest typing wins: an older answer that arrives late is dropped. */
  protected async pickSearch(v: string | null) {
    const text = (v ?? '').trim();
    this.search.set(v ?? '');
    const run = ++this.searchRun;
    this.found.set(null);
    if (!text) return;
    const r = await this.all(`/v1/candidates?mine=true&search=${encodeURIComponent(text)}&limit=100`);
    if (run === this.searchRun && r) this.found.set(r.rows);
  }
  async readCands() { this.cands.set({ state: 'loading' }); const r = await this.all('/v1/candidates?mine=true&limit=100'); this.cands.set(r ? { state: 'ready', rows: r.rows, mine: r.mine } : { state: 'failed' }); }
  async readDecisions() { this.decisions.set({ state: 'loading' }); const r = await this.all('/v1/candidates?mine=true&awaiting_decision=true&limit=100'); this.decisions.set(r ? { state: 'ready', rows: r.rows } : { state: 'failed' }); }
}
