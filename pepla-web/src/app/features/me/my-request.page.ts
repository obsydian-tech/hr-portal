import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { PpButton, PpCard, PpDescriptionList, PpEmptyState, PpModalDialog, PpModalFooter, PpPageHeader, PpRequestStatus, PpSkeleton, PpSkeletonGroup } from '../../ds';
import { MyRequestsService, type MyRequest } from '../../core/people/my-requests.service';
import { day } from '../../core/people/reveal-format';
import { W, sastDate, titleOf } from './request-words';

/** NH-373 step C (D-373.29a): one of the employee's own requests, found in their list (no call of its own). */
@Component({
  selector: 'app-my-request',
  imports: [RouterLink, PpButton, PpCard, PpDescriptionList, PpEmptyState, PpModalDialog, PpModalFooter, PpPageHeader, PpRequestStatus, PpSkeleton, PpSkeletonGroup],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pp-stack pp-gap-300">
      <div><a ppButton appearance="subtle" size="large" routerLink="/me">Back to My details</a></div>
      @switch (state()) {
        @case ('loading') { <pp-skeleton-group label="Loading your request"><pp-skeleton shape="card" /></pp-skeleton-group> }
        @case ('missing') { <pp-empty-state [heading]="w.notFound" /> }
        @default {
          @if (r(); as q) {
            <pp-page-header [heading]="titleOf(q.request_type)" />
            <pp-card>
              <div class="pp-stack pp-gap-200">
                <div><pp-request-status [status]="q.status" /></div>
                <pp-description-list>
                  <dt>Sent</dt><dd>Sent {{ q.created_at ? sastDate(q.created_at) : '' }}</dd>
                  @if (q.file_name) { <dt>Proof</dt><dd>{{ q.file_name }}</dd> }
                  @if (q.status === 'approved' && q.effective_from) { <dt>From</dt><dd>From {{ day(q.effective_from) }}</dd> }
                </pp-description-list>
                @if (q.status === 'declined' && q.reason) { <p class="pp-text">Reason: {{ q.reason }}</p> }
                @if (q.status === 'waiting') { <div><button ppButton size="large" type="button" (click)="asking.set(true)">{{ w.cancel }}</button></div> }
              </div>
            </pp-card>
            <pp-modal-dialog [open]="asking()" [heading]="w.cancelAsk" (closed)="asking.set(false)">
              <pp-modal-footer>
                <button ppButton type="button" (click)="asking.set(false)">{{ w.keep }}</button>
                <button ppButton appearance="primary" type="button" (click)="cancelIt(q)">{{ w.cancel }}</button>
              </pp-modal-footer>
            </pp-modal-dialog>
          }
        }
      }
    </div>
  `,
})
export class MyRequestPage {
  private readonly svc = inject(MyRequestsService);
  private readonly id = inject(ActivatedRoute).snapshot.paramMap.get('id') ?? '';
  protected readonly w = W;
  protected readonly titleOf = titleOf;
  protected readonly sastDate = sastDate;
  protected readonly day = day;
  protected readonly list = signal<MyRequest[] | null>(null);
  protected readonly asking = signal(false);
  protected readonly r = computed(() => this.list()?.find((q) => q.request_id === this.id) ?? null);
  protected readonly state = computed(() => (this.list() === null ? 'loading' : this.r() ? 'ready' : 'missing'));
  private cancelling = false;

  constructor() { void this.svc.list().then((l) => this.list.set(l), () => this.list.set([])); }
  protected async cancelIt(q: MyRequest): Promise<void> {
    if (this.cancelling) return;
    this.cancelling = true;
    try { this.list.set(await this.svc.cancel(q.request_id)); } catch { /* stays as it was */ } finally { this.cancelling = false; this.asking.set(false); }
  }
}
