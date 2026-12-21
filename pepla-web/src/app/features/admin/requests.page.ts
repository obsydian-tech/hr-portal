import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { PpButton, PpPageHeader, PpRequestCard, PpSectionMessage, PpSectionMessageActions } from '../../ds';
import { RequestsService, type RequestListItem } from '../../core/people/requests.service';
import { detailOf } from '../hr/requests/request-words';

/** NH-397 step B: the owner's list of waiting change requests. */
@Component({
  selector: 'app-admin-requests',
  imports: [PpButton, PpPageHeader, PpRequestCard, PpSectionMessage, PpSectionMessageActions],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pp-stack pp-gap-300">
      <pp-page-header heading="Change requests" />
      @if (state() === 'failed') {
        <pp-section-message tone="danger" heading="Requests could not be loaded.">
          <pp-section-message-actions><button ppButton type="button" (click)="load()">Try again</button></pp-section-message-actions>
        </pp-section-message>
      } @else if (state() === 'ready') {
        @if (!items().length) { <p class="pp-text">No one yet</p> }
        <div class="pp-stack pp-gap-150">
          @for (r of items(); track r.request_id) {
            <pp-request-card [compact]="true" [title]="(r.display_name ?? '') + ' asked to change the ' + detail(r.request_type)" status="waiting" [asked]="r.created_at" source="My details" [actions]="['Open']" (action)="open(r)" />
          }
        </div>
      }
    </div>
  `,
})
export class AdminRequestsPage {
  private readonly svc = inject(RequestsService);
  private readonly router = inject(Router);
  protected readonly state = signal<'loading' | 'ready' | 'failed'>('loading');
  protected readonly items = signal<RequestListItem[]>([]);
  protected readonly detail = detailOf;
  constructor() { void this.load(); }
  protected async load(): Promise<void> {
    this.state.set('loading');
    try { this.items.set(await this.svc.listAll()); this.state.set('ready'); } catch { this.state.set('failed'); }
  }
  protected open(r: RequestListItem): void { void this.router.navigate(['/admin/requests', r.person_id, r.request_id]); }
}
