import { ChangeDetectionStrategy, Component, ElementRef, ViewEncapsulation, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  PpButton, PpCard, PpCardAside, PpDropdownMenu, PpFlagRow, PpLink, PpLozenge, PpMenuItem, PpProposalList, PpSectionMessage, PpStat, PpStatRow, PpTableDirective, PpTableWrap,
} from '../../ds';
import { FLAG_WORDS, FlagsApi, hireAllowed, type Flag, type FlagAction } from './flags';
import { SAVE_FAIL } from './not-hired-dialog';
import { HireApi, type HireCandidate, type HireCounts } from './hire-api';
import { ProposalsApi } from './proposals';
import { WhyDrawer, whyOpener } from './why';

/** The kit Dashboard's words (DS 6f59033). */
const WORDS = {
  overdue: 'Overdue', overdueMeta: 'Past their stage time limit',
  dueSoon: 'Due soon', dueSoonMeta: 'Within a day of the limit',
  active: 'Active pipeline',
  actions: 'My actions today',
  needYou: (n: number) => `${n} things need you`,
  viewAll: (n: number) => `View all ${n}`,
  pipeline: 'Pipeline', table: 'Pipeline by stage', stage: 'Stage', health: 'Health', candidates: 'Candidates',
  onTrack: (n: number) => `${n} on track`, dueSoonPart: (n: number) => `${n} due soon`, overduePart: (n: number) => `${n} overdue`,
} as const;
const OPEN: ReadonlyArray<[string, string]> = [['APPLIED', 'Applied'], ['SCREENING', 'Screening'], ['INTERVIEW', 'Interview'], ['OFFER', 'Offer']];
const FIRST = 5;
/** The most pages of the candidate list read for the stats (100 a page). */
const MAX_PAGES = 20;

interface Stats { overdue: number; dueSoon: number; active: number; stages: Array<{ label: string; health: string; count: number }>; }

/**
 * Today's Recruitment section (REC-UI-05 step A, rule 1): the three stats, My actions today with one row per flag, and Pipeline by
 * stage. Placed by hr-home.page.ts for a Recruiter of a company with Recruitment on; nothing of it is kept outside this component.
 */
@Component({
  selector: 'app-recruitment-today',
  imports: [RouterLink, PpButton, PpCard, PpCardAside, PpDropdownMenu, PpFlagRow, PpLink, PpLozenge, PpMenuItem, PpProposalList, PpSectionMessage, PpStat, PpStatRow, PpTableDirective, PpTableWrap, WhyDrawer],
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None,
  // NH-345: the due words and Open offer made a row's buttons wider; keep them to half the row so the title keeps its width (AC-10 of REC-UI-05.1).
  styles: ['app-recruitment-today pp-flag-row.pp-proposal--compact { grid-template-columns: minmax(0, 1fr) fit-content(50%); }',
    '@container (max-width: 480px) { app-recruitment-today pp-flag-row.pp-proposal--compact { grid-template-columns: minmax(0, 1fr); } }'],
  host: { '[attr.hidden]': 'empty() ? "" : null' },
  template: `
    <div class="pp-stack pp-gap-250">
      @if (stats(); as s) {
        <pp-stat-row>
          <pp-stat [label]="w.overdue" [value]="s.overdue" [meta]="w.overdueMeta" metaTone="danger" />
          <pp-stat [label]="w.dueSoon" [value]="s.dueSoon" [meta]="w.dueSoonMeta" metaTone="attention" />
          <pp-stat [label]="w.active" [value]="s.active" />
        </pp-stat-row>
      }
      <div class="pp-columns pp-columns--wide-aside pp-gap-250">
        @if (flags().length || hasWaiting()) {
          <pp-card #card tabindex="-1" [heading]="w.actions" [level]="2" [subheading]="flags().length ? w.needYou(flags().length) : undefined">
            @if (flags().length > first && !all()) {
              <pp-card-aside><button ppButton appearance="link" size="small" type="button" (click)="all.set(true)">{{ w.viewAll(flags().length) }}</button></pp-card-aside>
            }
            <div class="pp-stack pp-gap-200">
              @if (flags().length) {
                <pp-proposal-list [label]="w.actions">
                  @for (f of shown(); track f.id) {
                    <pp-flag-row [mark]="fw.noticed" [title]="f.title" [meta]="f.meta">
                      <a ppLink [href]="'/hire/why/' + f.id" (click)="openWhy($event, f)">{{ fw.why }}</a>
                      @if (f.due; as d) { <pp-lozenge [status]="d.tone" [icon]="d.icon">{{ d.words }}</pp-lozenge> }
                      @if (f.offerId) {
                        <a ppButton size="small" [routerLink]="['/hire/offers', f.offerId]">{{ fw.openOffer }}</a>
                      } @else {
                        <a ppButton size="small" [routerLink]="['/hire/candidates', f.candidateId]">{{ fw.openCandidate }}</a>
                      }
                      <pp-dropdown-menu [label]="fw.more" [attr.data-flag]="f.id">
                        <button ppMenuItem [disabled]="busy() === f.id" (click)="act(f, 'acknowledge')">{{ fw.acknowledge }}</button>
                        <button ppMenuItem [disabled]="busy() === f.id" (click)="act(f, 'snooze')">{{ fw.snooze }}</button>
                        @if (f.ruleId !== 'RULE-SLA-001') { <button ppMenuItem [disabled]="busy() === f.id" (click)="act(f, 'dismiss')">{{ fw.dismiss }}</button> }
                      </pp-dropdown-menu>
                    </pp-flag-row>
                  }
                </pp-proposal-list>
              }
              @if (failed()) { <pp-section-message tone="danger" [heading]="saveFail" /> }
              @if (hasWaiting()) { <a ppLink routerLink="/hire/waiting">{{ fw.waiting }}</a> }
            </div>
          </pp-card>
        }
        @if (stats(); as s) {
          <pp-card [heading]="w.pipeline" [level]="2">
            <pp-table-wrap>
              <table ppTable>
                <caption class="pp-visually-hidden">{{ w.table }}</caption>
                <thead><tr><th scope="col">{{ w.stage }}</th><th scope="col">{{ w.health }}</th><th scope="col">{{ w.candidates }}</th></tr></thead>
                <tbody>
                  @for (r of s.stages; track r.label) { <tr><td>{{ r.label }}</td><td>{{ r.health }}</td><td>{{ r.count }}</td></tr> }
                </tbody>
              </table>
            </pp-table-wrap>
          </pp-card>
        }
      </div>
    </div>
    <app-why-drawer [(flag)]="why" />
  `,
})
export class RecruitmentToday {
  private readonly api = inject(HireApi);
  private readonly flagsApi = inject(FlagsApi);
  private readonly allowed = hireAllowed();
  protected readonly w = WORDS;
  protected readonly fw = FLAG_WORDS;
  protected readonly first = FIRST;
  protected readonly flags = signal<Flag[]>([]);
  protected readonly hasDrafts = signal(false);
  protected readonly hasProposals = signal(false);
  protected readonly hasWaiting = computed(() => this.hasDrafts() || this.hasProposals());
  private readonly proposals = inject(ProposalsApi);
  protected readonly stats = signal<Stats | null>(null);
  protected readonly all = signal(false);
  protected readonly why = signal<Flag | null>(null);
  protected readonly empty = computed(() => !this.stats() && !this.flags().length && !this.hasWaiting());
  protected readonly shown = computed(() => (this.all() ? this.flags() : this.flags().slice(0, FIRST)));
  protected readonly openWhy = whyOpener((f) => this.why.set(f));
  private started = false;
  protected readonly busy = signal<string | null>(null);
  protected readonly failed = signal(false);
  protected readonly saveFail = SAVE_FAIL;
  private readonly host = inject(ElementRef<HTMLElement>).nativeElement as HTMLElement;

  /** NH-347 rule 3: one request per pick; the row leaves on a 200 Dismiss or Snooze; any other answer keeps it and shows SAVE_FAIL. */
  protected async act(f: Flag, action: FlagAction): Promise<void> {
    if (this.busy() === f.id) return;
    this.busy.set(f.id);
    const ok = await this.flagsApi.act(f.id, action);
    this.busy.set(null);
    this.failed.set(!ok);
    const moreOf = (id: string) => this.host.querySelector<HTMLElement>(`pp-dropdown-menu[data-flag="${CSS.escape(id)}"] button`);
    if (!ok || action === 'acknowledge') { setTimeout(() => moreOf(f.id)?.focus()); return; }
    const shownBefore = this.shown();
    const i = shownBefore.findIndex((x) => x.id === f.id);
    this.flags.update((l) => l.filter((x) => x.id !== f.id));
    const after = this.shown();
    const next = after[i] ?? after[i - 1] ?? null;
    setTimeout(() => {
      if (next) moreOf(next.id)?.focus();
      else if (this.hasWaiting()) this.host.querySelector<HTMLElement>('pp-card')?.focus();
      else document.getElementById('main')?.focus();
    });
  }

  constructor() {
    effect(() => {
      if (!this.allowed() || this.started) return;
      this.started = true;
      untracked(() => { void this.load(); });
    });
  }

  private async load(): Promise<void> {
    await Promise.all([
      this.flagsApi.flags().then((f) => this.flags.set(f ?? [])),
      this.api.call<{ drafts?: unknown[] }>('GET', '/v1/drafts').then((r) => this.hasDrafts.set(r?.status === 200 && Array.isArray(r.body?.drafts) && r.body.drafts.length > 0)),
      this.proposals.list(false).then((l) => this.hasProposals.set(!!l?.length)),
      this.readStats().then((s) => this.stats.set(s)),
    ]);
  }

  /** Every page of the candidate list the board reads (rule 2): the server's counts, and the stage table from the rows. */
  private async readStats(): Promise<Stats | null> {
    const rows: HireCandidate[] = [];
    let counts: HireCounts | null = null;
    let token: string | undefined;
    for (let read = 0; read < MAX_PAGES; read++) {
      const q = `limit=100${token ? `&nextToken=${encodeURIComponent(token)}` : ''}`;
      const r = await this.api.call<{ candidates?: HireCandidate[]; counts?: HireCounts; nextToken?: string }>('GET', `/v1/candidates?${q}`);
      if (r?.status !== 200 || !r.body || !Array.isArray(r.body.candidates)) return null;
      rows.push(...r.body.candidates);
      counts ??= r.body.counts ?? null;
      token = typeof r.body.nextToken === 'string' && r.body.nextToken !== '' ? r.body.nextToken : undefined;
      if (!token) break;
    }
    if (!counts) return null;
    const stages = OPEN.map(([code, label]) => {
      const inStage = rows.filter((c) => c.stage === code);
      const n = (s: string) => inStage.filter((c) => c.sla_status === s).length;
      const parts = [n('ON_TRACK') && WORDS.onTrack(n('ON_TRACK')), n('DUE_SOON') && WORDS.dueSoonPart(n('DUE_SOON')), n('OVERDUE') && WORDS.overduePart(n('OVERDUE'))].filter(Boolean);
      return { label, health: parts.join(', '), count: inStage.length };
    });
    return { overdue: counts.overdue, dueSoon: counts.due_soon, active: stages.reduce((a, s) => a + s.count, 0), stages };
  }
}
