import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import {
  PpAvatar, PpButton, PpCell, PpEmptyState, PpPageHeader, PpPersonStatus, PpSectionMessage, PpSectionMessageActions, PpSkeleton, PpSkeletonGroup, PpTableDirective, PpTableWrap,
  formatDate, type PersonStatusKey,
} from '../../ds';
import { MyTeamService, type TeamPerson } from '../../core/people/my-team.service';

const KEY: Record<string, PersonStatusKey> = { NEW: 'new', ACTIVE: 'active', ON_NOTICE: 'on-notice' };
/** W-380.2 to W-380.4 are "to confirm" (NH-380 section 4). The no-record line is My details' own. */
const WORDS = { loading: 'Loading your team', empty: 'No one in your team yet', failed: 'Your team could not be loaded.', noRecord: "We can't find your record. Ask your HR team." } as const;

/** NH-380 step B: My team. A manager's own direct team, read from the server each time the page opens. Names and emails are plain text: a manager must not reach HR's record page from here. */
@Component({
  selector: 'app-my-team',
  imports: [PpAvatar, PpButton, PpCell, PpEmptyState, PpPageHeader, PpPersonStatus, PpSectionMessage, PpSectionMessageActions, PpSkeleton, PpSkeletonGroup, PpTableDirective, PpTableWrap],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pp-stack pp-gap-300">
      <pp-page-header heading="My team" [description]="countLine()" />
      @switch (state()) {
        @case ('loading') {
          <pp-skeleton-group [label]="words.loading" class="pp-stack pp-gap-150">
            @for (n of [1, 2, 3, 4, 5]; track n) { <pp-skeleton shape="text" /> }
          </pp-skeleton-group>
        }
        @case ('failed') {
          <pp-section-message tone="danger" [heading]="words.failed">
            <pp-section-message-actions><button ppButton type="button" size="large" (click)="load()">Try again</button></pp-section-message-actions>
          </pp-section-message>
        }
        @case ('no-record') { <pp-empty-state [compact]="true" [heading]="words.noRecord" /> }
        @default {
          @if (!people().length) {
            <pp-empty-state [compact]="true" [heading]="words.empty" />
          } @else {
            <pp-table-wrap>
              <table ppTable [stack]="true">
                <caption>My team</caption>
                <thead><tr><th scope="col">Name</th><th scope="col">Job title</th><th scope="col">Email</th><th scope="col">Status</th><th scope="col">Start date</th></tr></thead>
                <tbody>
                  @for (p of people(); track $index) {
                    <tr>
                      <td ppCell><span class="pp-inline pp-gap-100"><pp-avatar [name]="nameOf(p)" size="small" [decorative]="true" /><span>{{ nameOf(p) }}</span></span></td>
                      <td ppCell label="Job title">{{ p.job_title ?? '' }}</td>
                      <td ppCell label="Email">{{ p.email ?? '' }}</td>
                      <td ppCell label="Status"><pp-person-status [status]="key(p.status)" /></td>
                      <td ppCell label="Start date">{{ p.start_date ? date(p.start_date) : '' }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </pp-table-wrap>
          }
        }
      }
    </div>
  `,
})
export class MyTeamPage {
  private readonly team = inject(MyTeamService);
  protected readonly words = WORDS;
  protected readonly state = signal<'loading' | 'ready' | 'no-record' | 'failed'>('loading');
  protected readonly people = signal<TeamPerson[]>([]);
  /** Counted once the team has been read; none while loading, on a failure, with no record or with nobody on the team. */
  protected readonly countLine = computed(() => {
    const n = this.people().length;
    return this.state() !== 'ready' || !n ? '' : n === 1 ? '1 person' : `${n} people`;
  });
  private run = 0;

  constructor() { void this.load(); }

  protected async load(): Promise<void> {
    const mine = ++this.run;
    this.state.set('loading');
    this.people.set([]);
    try {
      const a = await this.team.load();
      if (mine !== this.run) return;
      this.people.set(a.found ? a.people : []);
      this.state.set(a.found ? 'ready' : 'no-record');
    } catch {
      if (mine !== this.run) return;
      this.state.set('failed');
    }
  }

  protected nameOf(p: TeamPerson): string { return [p.preferred_name || p.first_name, p.last_name].filter(Boolean).join(' '); }
  protected key(s: string | null | undefined): PersonStatusKey { return KEY[s ?? ''] ?? 'active'; }
  protected date(d: string): string { return formatDate(`${d}T00:00:00`, { year: true }); }
}
