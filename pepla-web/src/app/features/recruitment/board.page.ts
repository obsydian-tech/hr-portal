import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  PpButton, PpButtonGroup, PpCell, PpDropdownMenu, PpEmptyState, PpLink, PpMenuItem, PpMenuSection, PpPageHeader, PpPageHeaderActions,
  PpPipelineBoard, PpSearch, PpSectionMessage, PpSectionMessageActions, PpTableDirective, PpTableWrap, PpTabs,
  type PipelineCard, type PipelineCardAction, type PipelineMoveRequest, type PipelineStage, type Tab,
} from '../../ds';
import { HireApi, newKey, optionsOf, type HireCandidate, type HireCounts, type HireRole } from './hire-api';
import { ADD_CANDIDATE_READY } from './hire-flags';
import { AddCandidateDrawer } from './add-candidate.drawer';
import { NotHiredDialog, SAVE_FAIL, type NotHiredFor } from './not-hired-dialog';

const STAGE_NAMES: Record<string, string> = { APPLIED: 'Applied', SCREENING: 'Screening', INTERVIEW: 'Interview', OFFER: 'Offer', HIRED: 'Hired' };
const DAY = 86_400_000;

/** The hiring board of one role (REC-UI-01): five stages, Move with a reason, Not hired, Close role. The List view is REC-UI-02's. */
@Component({
  selector: 'app-board-page',
  imports: [AddCandidateDrawer, NotHiredDialog, RouterLink, PpButton, PpButtonGroup, PpCell, PpDropdownMenu, PpEmptyState, PpLink, PpMenuItem, PpMenuSection, PpPageHeader, PpPageHeaderActions, PpPipelineBoard, PpSearch, PpSectionMessage, PpSectionMessageActions, PpTableDirective, PpTableWrap, PpTabs],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`@media (pointer: coarse) { :host ::ng-deep .pp-pipeline__card a.pp-person__name { display: inline-flex; align-items: center; min-height: var(--size-touch-target); } }`],
  template: `
    <div class="pp-stack pp-gap-250">
      @if (status() === 'notfound') {
        <pp-section-message tone="danger" heading="This role could not be found." />
      } @else if (status() === 'failed') {
        <pp-section-message tone="danger" heading="Candidates could not be loaded.">
          <pp-section-message-actions><button ppButton type="button" (click)="load()">Try again</button></pp-section-message-actions>
        </pp-section-message>
      } @else if (role(); as r) {
        <pp-page-header [heading]="r.job_title" [description]="headerLine(r)" [breadcrumbs]="[{ label: 'Roles', link: '/hire/roles' }, { label: r.job_title, link: '/hire/pipeline' }]">
          <pp-page-header-actions>
            <pp-button-group aria-label="View"><button ppButton type="button" [pressed]="false" (click)="toList()">List</button><button ppButton type="button" [pressed]="true">Board</button></pp-button-group>
            @if (addCandidateReady) { <button ppButton appearance="primary" icon="user-plus" type="button" (click)="adder.openIt()">Add candidate</button> }
            <pp-dropdown-menu [label]="'More actions for ' + r.job_title"><pp-menu-section><button ppMenuItem icon="circle-x" (click)="close()">Close role</button></pp-menu-section></pp-dropdown-menu>
          </pp-page-header-actions>
        </pp-page-header>
        @if (failedSave()) { <pp-section-message tone="danger" [heading]="saveFail" /> }
        @if (openCandidates()) {
          <pp-section-message tone="warning" heading="Close role">Move each open candidate to Hired or Not hired before you close this role.</pp-section-message>
        }
        <pp-tabs label="Candidates" [tabs]="tabs()" [selected]="tab()" (selectedChange)="pickTab($event)" [panel]="false" />
        <div class="pp-inline pp-gap-100">
          <pp-search label="Search candidates by name, email or role" placeholder="Search by name, email or role" [value]="query()" (valueChange)="pickQuery($event)" />
          <button ppButton type="button" icon="sliders-horizontal">More filters</button>
          <button ppButton type="button" (click)="toggleNotHired()">Not hired {{ counts().not_hired }}</button>
        </div>
        @if (showNotHired()) {
          @if (!notHired().length) { <pp-empty-state [compact]="true" heading="No one yet" /> }
          @else {
            <pp-table-wrap><table ppTable [stack]="true"><caption class="pp-visually-hidden">Not hired</caption>
              <thead><tr><th scope="col">Candidate</th></tr></thead>
              <tbody>@for (c of notHired(); track c.id) { <tr><td ppCell label="Candidate">{{ c.name }}</td></tr> }</tbody></table></pp-table-wrap>
          }
          @if (oldRows()) { <a ppLink routerLink="/hire/candidates/old-system">Not hired by the old system</a> }
        }
        <pp-pipeline-board [label]="'Hiring stages for ' + r.job_title" [(stages)]="stages" [confirmMoves]="true" (moveRequested)="move($event)" [cardMenu]="cardMenu" (cardAction)="cardAction($event)" />
      }
    </div>
    <app-add-candidate #adder [startRole]="roleId" (added)="reload()" />
    <app-not-hired-dialog [who]="nhWho()" [failed]="nhFailed()" (record)="record($event)" (dismissed)="closeNh()" />`,
})
export class BoardPage implements OnInit {
  private readonly api = inject(HireApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  protected readonly saveFail = SAVE_FAIL;
  protected readonly addCandidateReady = ADD_CANDIDATE_READY;
  protected readonly status = signal<'loading' | 'ready' | 'failed' | 'notfound'>('loading');
  protected readonly role = signal<HireRole | null>(null);
  protected readonly stages = signal<PipelineStage[]>([]);
  protected readonly counts = signal<HireCounts>({ all: 0, mine: 0, overdue: 0, due_soon: 0, not_hired: 0 });
  protected readonly tab = signal('all');
  protected readonly query = signal('');
  protected readonly failedSave = signal(false);
  protected readonly openCandidates = signal(false);
  protected readonly showNotHired = signal(false);
  protected readonly notHired = signal<HireCandidate[]>([]);
  protected readonly oldRows = signal(false);
  protected readonly nhFor = signal<HireCandidate | null>(null);
  protected readonly nhFailed = signal(false);
  protected readonly nhWho = computed<NotHiredFor | null>(() => {
    const r = this.nhFor();
    if (!r) return null;
    const a = r.pending?.awaiting?.name;
    return { name: r.name, waiting: !!r.pending, line: a ? `${a} must confirm before this is final.` : null };
  });
  private screening = true;
  private rows: HireCandidate[] = [];
  protected roleId = '';
  private managers: Array<{ id: string; name: string }> = [];
  private roleBody: HireRole | null = null;
  protected readonly tabs = computed<Tab[]>(() => {
    const c = this.counts();
    return [{ id: 'all', label: 'All', count: c.all }, { id: 'mine', label: 'My candidates', count: c.mine }, { id: 'overdue', label: 'Overdue', count: c.overdue }, { id: 'due_soon', label: 'Due soon', count: c.due_soon }];
  });
  /** Each card's More actions: Not hired, and Cancel while a second confirmation is waiting. */
  protected readonly cardMenu = (c: PipelineCard) => {
    const row = this.rows.find((x) => x.id === c.id);
    const base = row?.pending ? [{ id: 'not-hired', label: 'Not hired' }, { id: 'cancel', label: 'Cancel' }] : [{ id: 'not-hired', label: 'Not hired' }];
    return row?.stage === 'OFFER' ? [{ id: 'make-offer', label: 'Make an offer' }, ...base] : base;
  };

  /** The role's own manager name when it has one, else the company's hiring managers by id, else none. */
  private managerName(r: HireRole) {
    const own = typeof r.hiring_manager_name === 'string' ? r.hiring_manager_name.trim() : '';
    if (own) return r.hiring_manager_name!;
    return (this.managers.find((m) => m.id === r.hiring_manager_id)?.name ?? '').trim() ? this.managers.find((m) => m.id === r.hiring_manager_id)!.name : '';
  }

  protected headerLine(r: HireRole) {
    const n = this.managerName(r);
    return `${this.counts().all} candidates` + (n ? ` · Hiring manager ${n}` : '');
  }

  async ngOnInit() {
    this.roleId = this.route.snapshot.queryParamMap.get('role') ?? '';
    await this.load();
  }

  protected async load() {
    this.status.set('loading');
    const [role, opts] = await Promise.all([
      this.api.call<HireRole>('GET', `/v1/roles/${encodeURIComponent(this.roleId)}`),
      this.api.call('GET', '/v1/roles/options').then(optionsOf),
    ]);
    if (role?.status === 404) return this.status.set('notfound');
    if (!role || role.status !== 200) return this.status.set('failed');
    // A failed options call keeps all five columns and shows no error line (REC-14 rule 24).
    this.screening = opts?.screening !== false;
    this.managers = opts?.hiring_managers ?? [];
    this.roleBody = role.body;
    await this.reload();
    // The header and the board appear together: the role is shown only once its candidates are in.
    if (this.status() === 'ready') this.role.set(role.body);
  }

  protected async reload() {
    const q = new URLSearchParams({ role_id: this.roleId, limit: '100' });
    const t = this.tab();
    if (t === 'overdue') q.set('sla_status', 'OVERDUE'); else if (t === 'due_soon') q.set('sla_status', 'DUE_SOON'); else if (t === 'mine') q.set('mine', 'true');
    const s = this.query().trim().slice(0, 100).trim();
    if (s) q.set('search', s);
    const r = await this.api.call<{ candidates: HireCandidate[]; counts: HireCounts }>('GET', `/v1/candidates?${q}`);
    if (!r || r.status !== 200) return this.status.set('failed');
    this.rows = r.body.candidates.map((c) => (c.not_hired_pending ? { ...c, pending: this.pendingFrom(c.not_hired_pending.awaiting) } : c));
    this.counts.set(r.body.counts);
    this.stages.set(this.build(this.rows));
    this.status.set('ready');
  }

  private build(rows: HireCandidate[]): PipelineStage[] {
    return Object.keys(STAGE_NAMES).filter((k) => this.screening || k !== 'SCREENING').map((k) => {
      const late = rows.filter((c) => c.stage === k && c.sla_status === 'OVERDUE').length;
      return {
        id: k,
        name: STAGE_NAMES[k]!,
        ...(late ? { alert: { text: `${late} overdue`, tone: 'danger' as const } } : {}),
        cards: rows.filter((c) => c.stage === k).map((c) => this.card(c, k)),
      };
    });
  }

  private card(c: HireCandidate, stage: string): PipelineCard {
    const days = Math.max(1, Math.round((Date.now() - Date.parse(c.stage_entered_at ?? '')) / DAY) + 1);
    const meta = stage === 'APPLIED' ? (c.source ?? 'Applied')
      : stage === 'SCREENING' ? `Day ${days}`
      : stage === 'INTERVIEW' ? (typeof c.interviews_required === 'number' && c.interviews_required >= 1 ? `${c.interviews_done ?? 0} of ${c.interviews_required} interviews` : `Day ${days}`)
      : stage === 'OFFER' ? (c.offer_sent === true ? 'Offer sent' : 'Offer')
      : STAGE_NAMES[stage]!;
    const card: PipelineCard = { id: c.id, name: c.name, meta, link: `/hire/candidates/${c.id}` };
    if (c.pending?.awaiting?.name) card.lozenge = { status: 'warning', icon: 'clock', text: `${c.pending.awaiting.name} must confirm before this is final.` };
    else if (c.pending?.awaiting?.hr) card.lozenge = { status: 'warning', icon: 'clock', text: 'An HR person must confirm before this is final.' };
    else if (c.sla_status && c.sla_status !== 'ON_TRACK' && c.due_at) card.deadline = { due: c.due_at };
    return card;
  }

  protected pickTab(id: string) { this.tab.set(id); void this.reload(); }
  protected pickQuery(v: string) { this.query.set(v ?? ''); void this.reload(); }

  /** The card moves only after the server agrees (D-MOVE-1). A refusal leaves it where it was. */
  protected async move(e: PipelineMoveRequest) {
    this.failedSave.set(false);
    const r = await this.api.call('PUT', `/v1/candidates/${e.card.id}/stage`, { to: e.to, reason: e.reason }, newKey());
    if (r?.status !== 200) { this.failedSave.set(true); return; }
    // Keep the page's own list in step, so a later redraw from it (Not hired pending, Cancel) never puts the card back.
    const row = this.rows.find((x) => x.id === e.card.id);
    if (row) row.stage = e.to;
    this.stages.update((all) => all.map((s) => {
      let cards = s.cards.filter((c) => c.id !== e.card.id);
      if (s.id === e.to) cards = [...cards.slice(0, e.index), e.card, ...cards.slice(e.index)];
      return { ...s, cards };
    }));
  }

  protected cardAction(e: PipelineCardAction) {
    const row = this.rows.find((x) => x.id === e.card.id);
    if (!row) return;
    if (e.action === 'cancel') { void this.cancelPending(row); return; }
    if (e.action === 'make-offer') { void this.router.navigate(['/hire/offers/new'], { queryParams: { candidate: row.id } }); return; }
    this.nhFailed.set(false);
    this.nhFor.set(row);
  }

  protected closeNh() {
    const row = this.nhFor();
    this.nhFor.set(null);
    const id = row?.id;
    if (id) setTimeout(() => document.querySelector<HTMLElement>(`[data-more="${CSS.escape(id)}"]`)?.focus());
  }

  protected async record(reason: string | null) {
    const row = this.nhFor();
    if (!row) return;
    this.nhFailed.set(false);
    const r = row.pending
      ? await this.api.call<{ pending?: boolean; awaiting?: { kind?: string; personId?: string } }>('POST', `/v1/candidates/${row.id}/not-hired/confirm`, {})
      : await this.api.call<{ pending?: boolean; awaiting?: { kind?: string; personId?: string } }>('POST', `/v1/candidates/${row.id}/not-hired`, { reason });
    if (r?.status !== 200) { this.nhFailed.set(true); return; }
    if (r.body?.pending === true) {
      row.pending = this.pendingFrom(r.body.awaiting);
      this.stages.set(this.build(this.rows));
      this.nhFor.set({ ...row });
      return;
    }
    this.nhFor.set(null);
    await this.reload();
  }

  /** Who a waiting decision waits on, as the card says it: the hiring manager's name when known, any HR person, or nobody named. */
  private pendingFrom(a: { kind?: string; personId?: string } | undefined) {
    const id = a?.kind === 'HIRING_MANAGER' ? a.personId : undefined;
    const name = !id ? undefined : this.roleBody?.hiring_manager_id === id && this.roleBody.hiring_manager_name ? this.roleBody.hiring_manager_name : this.managers.find((m) => m.id === id)?.name;
    return { awaiting: name ? { name } : a?.kind === 'HR' ? { hr: true } : {} };
  }

  private async cancelPending(row: HireCandidate) {
    const r = await this.api.call('POST', `/v1/candidates/${row.id}/not-hired/cancel`, {});
    if (r?.status !== 200) { this.failedSave.set(true); return; }
    delete row.pending;
    this.stages.set(this.build(this.rows));
  }

  protected async toggleNotHired() {
    if (this.showNotHired()) { this.showNotHired.set(false); return; }
    const [list, old] = await Promise.all([
      this.api.call<{ candidates?: HireCandidate[] }>('GET', `/v1/candidates?role_id=${encodeURIComponent(this.roleId)}&stage=NOT_HIRED&limit=100`),
      this.api.call<{ candidates?: unknown[] }>('GET', '/v1/candidates/old-system'),
    ]);
    this.notHired.set(list?.body?.candidates ?? []);
    this.oldRows.set(!!old?.body?.candidates?.length);
    this.showNotHired.set(true);
  }

  protected toList() { void this.router.navigate(['/hire/pipeline'], { queryParams: { role: this.roleId, view: 'list' } }); }

  protected async close() {
    this.failedSave.set(false);
    this.openCandidates.set(false);
    const r = await this.api.call<{ code?: string }>('POST', `/v1/roles/${encodeURIComponent(this.roleId)}/close`, {});
    if (r?.status === 409 && r.body?.code === 'OPEN_CANDIDATES') { this.openCandidates.set(true); return; }
    if (r?.status !== 200) { this.failedSave.set(true); return; }
    await this.router.navigateByUrl('/hire/roles');
  }
}
