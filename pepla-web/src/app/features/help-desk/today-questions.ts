import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { HelpDeskTodayService } from '../../core/help-desk-today.service';
import { PpButton, PpCard, PpCell, PpLink, PpLozenge, PpSectionMessage, PpSectionMessageActions, PpSkeleton, PpSkeletonGroup, PpStat, PpStatRow, PpTableDirective, PpTableWrap } from '../../ds';
import { Q } from './hr-question-words';
import { shortDay, todayHere } from './question-parts';

/** NH-467: the questions waiting, on HR's Today. The menu shows the same answer. */
@Component({
  selector: 'app-today-questions',
  imports: [PpButton, PpCard, PpCell, PpLink, PpLozenge, PpSectionMessage, PpSectionMessageActions, PpSkeleton, PpSkeletonGroup, PpStat, PpStatRow, PpTableDirective, PpTableWrap, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (today.can()) {
      @switch (today.state()) {
        @case ('loading') { <pp-skeleton-group label="Loading" class="pp-grid"><pp-skeleton shape="card" /></pp-skeleton-group> }
        @case ('failed') {
          <pp-section-message tone="danger" [heading]="w.wrong"><pp-section-message-actions><button ppButton type="button" (click)="today.refresh()">{{ w.again }}</button></pp-section-message-actions></pp-section-message>
        }
        @case ('ready') {
          @if (today.waiting(); as t) {
            <div class="pp-stack pp-gap-200">
              <pp-stat-row>
                <pp-stat label="Questions waiting" [value]="many()" [meta]="late()" metaTone="danger" link="/help-desk/questions" />
              </pp-stat-row>
              @if (t.questions.length) {
                <pp-card heading="Questions waiting" subheading="The longest wait is first" [level]="2">
                  <div class="pp-stack pp-gap-150">
                    <pp-table-wrap>
                      <table ppTable [stack]="true">
                        <caption class="pp-visually-hidden">Questions waiting</caption>
                        <thead><tr><th scope="col">Question</th><th scope="col">From</th><th scope="col">Topic</th><th scope="col">Reply by</th></tr></thead>
                        <tbody>
                          @for (i of t.questions; track i.id) {
                            <tr>
                              <td ppCell><a ppLink [routerLink]="['/help-desk/questions', i.id]">{{ i.title || w.title }}</a></td>
                              <td ppCell label="From">{{ i.from }}</td>
                              <td ppCell label="Topic">{{ i.topic ?? w.noTopic }}</td>
                              <td ppCell label="Reply by">
                                @if (i.late_days > 0) { <pp-lozenge status="danger" icon="clock-alert">{{ w.late(i.late_days) }}</pp-lozenge> }
                                @else if (isToday(i.reply_by)) { <pp-lozenge status="warning" icon="clock">{{ w.today }}</pp-lozenge> }
                                @else { {{ day(i.reply_by) }} }
                              </td>
                            </tr>
                          }
                        </tbody>
                      </table>
                    </pp-table-wrap>
                    <div><a ppLink routerLink="/help-desk/questions">See all {{ many() }}</a></div>
                  </div>
                </pp-card>
              }
            </div>
          }
        }
      }
    }
  `,
  styles: ':host { display: contents; } td { overflow-wrap: anywhere; } td .pp-link { min-width: 0; }',
})
export class TodayQuestions {
  protected readonly today = inject(HelpDeskTodayService);
  protected readonly w = Q;
  protected readonly day = shortDay;
  protected readonly many = computed(() => { const t = this.today.waiting(); return !t ? '' : t.capped && t.waiting >= 2000 ? '2,000+' : String(t.waiting); });
  protected readonly late = computed(() => { const n = this.today.waiting()?.late ?? 0; return n === 0 ? undefined : n === 1 ? '1 is late' : `${n} are late`; });
  protected isToday(at: string | null) { return at?.slice(0, 10) === todayHere(); }
}
