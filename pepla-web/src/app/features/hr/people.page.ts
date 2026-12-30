import { CompanyService } from '../../core/company.service';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  PpAvatar, PpButton, PpCell, PpEmptyState, PpEmptyStateActions, PpField, PpLink, PpPageHeader, PpPageHeaderActions, PpPagination, PpPersonStatus, PpSearch, PpSectionMessage,
  PpSectionMessageActions, PpSelect, PpSkeleton, PpSkeletonGroup, PpTableDirective, PpTableWrap, formatDate, type Option, type PersonStatusKey,
} from '../../ds';
import { PeopleService, type ListPerson, type PeopleAnswer, type PeopleFilters } from '../../core/people/people.service';

const KEY: Record<string, PersonStatusKey> = { NEW: 'new', ACTIVE: 'active', ON_NOTICE: 'on-notice', LEFT: 'left', WITHDRAWN: 'withdrawn' };
const PAGE_SIZE = 50;

/** NH-369: People (HR). Every person in the company record, filtered and paged by the server. */
@Component({
  selector: 'app-people',
  imports: [
    RouterLink, PpLink, PpAvatar, PpButton, PpCell, PpEmptyState, PpEmptyStateActions, PpField, PpPageHeader, PpPageHeaderActions, PpPagination, PpPersonStatus, PpSearch, PpSectionMessage,
    PpSectionMessageActions, PpSelect, PpSkeleton, PpSkeletonGroup, PpTableDirective, PpTableWrap,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pp-stack pp-gap-300">
      <pp-page-header heading="People" [description]="countLine()">
        <pp-page-header-actions>
          @if (!paused()) { <a ppButton appearance="primary" href="/hr/employees/new" (click)="addPerson($event)">Add a person</a> }
        </pp-page-header-actions>
      </pp-page-header>

      <div class="pp-inline pp-inline--bottom pp-gap-200">
        <pp-search label="Search" placeholder="Name" [value]="q()" (valueChange)="typed($event)" />
        <pp-field label="Status"><pp-select [options]="statusOptions" [value]="status()" (valueChange)="pick('status', $event)" /></pp-field>
        <pp-field label="Department"><pp-select [options]="departmentOptions()" [value]="department()" (valueChange)="pick('department', $event)" /></pp-field>
      </div>
      <div class="pp-inline pp-gap-200">
        <button ppButton type="button" [busy]="exporting()" (click)="doExport()">Export</button>
        @if (!paused()) { <a ppButton routerLink="/hr/people/upload">Upload staff</a> }
        @if (exportFailed()) { <p class="pp-text" role="alert">People could not be exported. Try again.</p> }
      </div>

      @switch (state()) {
        @case ('failed') {
          <pp-section-message tone="danger" heading="People could not be loaded.">
            <pp-section-message-actions><button ppButton type="button" (click)="load()">Try again</button></pp-section-message-actions>
          </pp-section-message>
        }
        @case ('loading') {
          <pp-skeleton-group label="Loading people" class="pp-stack pp-gap-150">
            @for (n of [1, 2, 3, 4, 5]; track n) { <pp-skeleton shape="text" /> }
          </pp-skeleton-group>
        }
        @default {
          @if (!answer().total) {
            @if (filtered()) {
              <pp-empty-state [compact]="true" heading="No people match" body="Check the spelling, or try part of a name." />
            } @else {
              <pp-empty-state [compact]="true" heading="No one yet">
                @if (!paused()) { <pp-empty-state-actions><a ppButton routerLink="/hr/people/upload">Upload staff</a></pp-empty-state-actions> }
              </pp-empty-state>
            }
          } @else {
            <pp-table-wrap>
              <table ppTable [stack]="true">
                <caption>People</caption>
                <thead><tr><th scope="col">Name</th><th scope="col">Job title</th><th scope="col">Department</th><th scope="col">Manager</th><th scope="col">Status</th><th scope="col">Start date</th></tr></thead>
                <tbody>
                  @for (p of answer().people; track p.person_id) {
                    <tr>
                      <td ppCell><span class="pp-inline pp-gap-100"><pp-avatar [name]="nameOf(p)" size="small" [decorative]="true" /><a ppLink [routerLink]="['/hr/people', p.person_id]" [state]="{ from: fromUrl() }">{{ nameOf(p) }}</a></span></td>
                      <td ppCell label="Job title">{{ p.job_title ?? '' }}</td>
                      <td ppCell label="Department">{{ p.department ?? '' }}</td>
                      <td ppCell label="Manager">{{ p.manager_name ?? '' }}</td>
                      <td ppCell label="Status"><pp-person-status [status]="key(p.status)" /></td>
                      <td ppCell label="Start date">{{ p.start_date ? date(p.start_date) : '' }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </pp-table-wrap>
            <pp-pagination noun="people" [total]="answer().total" [pageSize]="pageSize" [page]="page()" urlParam="page" />
          }
        }
      }
    </div>
  `,
})
export class PeoplePage {
  protected readonly paused = inject(CompanyService).paused;
  private readonly people = inject(PeopleService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  protected readonly pageSize = PAGE_SIZE;
  protected readonly statusOptions: Option[] = [
    { value: 'not_left', label: 'Everyone but Left' }, { value: 'all', label: 'Everyone' }, { value: 'NEW', label: 'New employee' },
    { value: 'ACTIVE', label: 'Active' }, { value: 'ON_NOTICE', label: 'On notice' }, { value: 'LEFT', label: 'Left' }, { value: 'WITHDRAWN', label: 'Withdrawn' },
  ];
  protected readonly state = signal<'loading' | 'ready' | 'failed'>('loading');
  protected readonly answer = signal<PeopleAnswer>({ people: [], total: 0, page: 1, page_size: PAGE_SIZE, departments: [], counts: { people: 0, starting_soon: 0 }, capped: false });
  protected readonly q = signal('');
  protected readonly status = signal('not_left');
  protected readonly department = signal('');
  protected readonly page = signal(1);
  protected readonly exporting = signal(false);
  protected readonly exportFailed = signal(false);
  protected readonly filtered = computed(() => !!this.q() || this.status() !== 'not_left' || !!this.department());
  protected readonly departmentOptions = computed<Option[]>(() => [{ value: '', label: 'All departments' }, ...this.answer().departments.map((d) => ({ value: d, label: d }))]);
  protected readonly countLine = computed(() => {
    const c = this.answer().counts;
    const n = c.people === 1 ? '1 person' : `${c.people} people`;
    return c.starting_soon ? `${n} · ${c.starting_soon} starting soon` : n;
  });
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    const sub = this.route.queryParamMap.subscribe((m) => {
      this.q.set(m.get('q') ?? '');
      this.status.set(m.get('status') ?? 'not_left');
      this.department.set(m.get('department') ?? '');
      this.page.set(Math.max(1, parseInt(m.get('page') ?? '1', 10) || 1));
      void this.load();
    });
    inject(DestroyRef).onDestroy(() => { sub.unsubscribe(); clearTimeout(this.timer); });
  }

  private filters(): PeopleFilters {
    return { q: this.q().trim() || undefined, status: this.status() === 'not_left' ? undefined : this.status(), department: this.department() || undefined, page: this.page() };
  }

  protected async load(): Promise<void> {
    this.state.set('loading');
    try {
      const a = await this.people.list(this.filters());
      const last = Math.max(1, Math.ceil(a.total / PAGE_SIZE));
      if (!a.people.length && a.total > 0 && this.page() > last) { void this.go({ page: last }, true); return; }
      this.answer.set(a);
      this.state.set('ready');
    } catch {
      this.state.set('failed');
    }
  }

  private go(change: Record<string, string | number | null>, replace = false) {
    return this.router.navigate([], { relativeTo: this.route, queryParams: change, queryParamsHandling: 'merge', replaceUrl: replace });
  }
  protected typed(v: string) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.go({ q: v.trim() ? v : null, page: null }), 300);
  }
  protected pick(which: 'status' | 'department', v: string | null) {
    void this.go({ [which]: v && !(which === 'status' && v === 'not_left') ? v : null, page: null });
  }
  protected fromUrl(): string { return this.router.url; }
  protected addPerson(e: Event) { e.preventDefault(); void this.router.navigate(['/hr/employees/new']); }

  protected async doExport(): Promise<void> {
    if (this.exporting()) return;
    this.exporting.set(true);
    this.exportFailed.set(false);
    try {
      const { blob, name } = await this.people.export(this.filters());
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      this.exportFailed.set(true);
    } finally {
      this.exporting.set(false);
    }
  }

  protected nameOf(p: ListPerson): string { return [p.preferred_name || p.first_name, p.last_name].filter(Boolean).join(' '); }
  protected key(s: string): PersonStatusKey { return KEY[s] ?? 'active'; }
  protected date(d: string): string { return formatDate(`${d}T00:00:00`, { year: true }); }
}
