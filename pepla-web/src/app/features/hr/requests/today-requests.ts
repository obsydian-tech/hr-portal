import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { PpButton, PpCard, PpRequestCard, PpSectionMessage, PpSectionMessageActions } from '../../../ds';
import { RequestReadError, RequestsService, type RequestListItem } from '../../../core/people/requests.service';
import { detailOf } from './request-words';

const FIRST = 5;

/** NH-373 step D (D-373B.3, D-373B.4): HR Today's "Change requests" card. Hidden when there are none or the route refuses. */
@Component({
  selector: 'app-today-requests',
  imports: [PpButton, PpCard, PpRequestCard, PpSectionMessage, PpSectionMessageActions],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (state() === 'failed') {
      <pp-card heading="Change requests" [level]="2">
        <pp-section-message tone="danger" heading="Requests could not be loaded.">
          <pp-section-message-actions><button ppButton type="button" (click)="load()">Try again</button></pp-section-message-actions>
        </pp-section-message>
      </pp-card>
    } @else if (state() === 'ready' && items().length) {
      <pp-card heading="Change requests" [level]="2">
        <div class="pp-stack pp-gap-150">
          @for (r of shown(); track r.request_id) {
            <pp-request-card [compact]="true" [title]="titleOf(r)" status="waiting" [asked]="r.created_at" source="My details" [actions]="['Open']" (action)="open(r)" />
          }
          @if (!all() && items().length > first) {
            <div><button ppButton type="button" (click)="all.set(true)">Show all ({{ items().length }})</button></div>
          }
        </div>
      </pp-card>
    }
  `,
})
export class TodayRequests {
  private readonly svc = inject(RequestsService);
  private readonly router = inject(Router);
  protected readonly first = FIRST;
  protected readonly state = signal<'loading' | 'ready' | 'hidden' | 'failed'>('loading');
  protected readonly items = signal<RequestListItem[]>([]);
  protected readonly all = signal(false);
  protected readonly shown = computed(() => (this.all() ? this.items() : this.items().slice(0, FIRST)));

  constructor() { void this.load(); }

  protected async load(): Promise<void> {
    this.state.set('loading');
    try {
      this.items.set(await this.svc.listAll());
      this.state.set('ready');
    } catch (e) {
      this.state.set(e instanceof RequestReadError && e.reason === 'hidden' ? 'hidden' : 'failed');
    }
  }
  protected titleOf(r: RequestListItem): string { return `${r.display_name ?? ''} asked to change the ${detailOf(r.request_type)}`; }
  protected open(r: RequestListItem): void { void this.router.navigate(['/hr/people', r.person_id, 'requests', r.request_id]); }
}
