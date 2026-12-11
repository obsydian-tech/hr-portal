import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { IconName } from '../core/icon.registry';
import { PpLozenge, Status } from './lozenge';

export type PersonStatusKey = 'new' | 'active' | 'on-notice' | 'left' | 'withdrawn';
export type RequestStatusKey = 'waiting' | 'approved' | 'declined' | 'cancelled';
type Look = { word: string; status: Status; icon: IconName };

/** The record's five person statuses (status/lozenge.md, "Record statuses"). None is red: leaving is not an error. */
export const PERSON_STATUS: Record<PersonStatusKey, Look> = {
  new: { word: 'New employee', status: 'information', icon: 'user-plus' },
  active: { word: 'Active', status: 'success', icon: 'circle-check' },
  'on-notice': { word: 'On notice', status: 'warning', icon: 'clock' },
  left: { word: 'Left', status: 'neutral', icon: 'circle-slash' },
  withdrawn: { word: 'Withdrawn', status: 'neutral', icon: 'circle-x' },
};
/** The four request statuses of the request card. */
export const REQUEST_STATUS: Record<RequestStatusKey, Look> = {
  waiting: { word: 'Waiting for HR', status: 'information', icon: 'info' },
  approved: { word: 'Approved', status: 'success', icon: 'circle-check' },
  declined: { word: 'Declined', status: 'neutral', icon: 'circle-x' },
  cancelled: { word: 'Cancelled', status: 'neutral', icon: 'circle-slash' },
};

/**
 * A person's status on the record: `<pp-person-status status="new" step="Documents to check" />`.
 * `step` (the onboarding step, the screen's words) shows in subtle text after "New employee" only.
 * Spec: status/lozenge.md, "Record statuses"
 */
@Component({
  selector: 'pp-person-status',
  imports: [PpLozenge],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<pp-lozenge [status]="look().status" [icon]="look().icon" [large]="large()">{{ look().word }}</pp-lozenge>@if (step() && status() === 'new') { <span class="pp-text pp-text--small pp-text--subtle">{{ step() }}</span> }`,
  host: { class: 'pp-inline pp-gap-100' },
})
export class PpPersonStatus {
  readonly status = input.required<PersonStatusKey>();
  readonly step = input<string>();
  /** The record's header uses the large lozenge. */
  readonly large = input(false);
  protected readonly look = computed(() => PERSON_STATUS[this.status()]);
}

/** A request's status: `<pp-request-status status="waiting" />`. Spec: status/lozenge.md, "Record statuses" */
@Component({
  selector: 'pp-request-status',
  imports: [PpLozenge],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<pp-lozenge [status]="look().status" [icon]="look().icon">{{ look().word }}</pp-lozenge>`,
  host: { class: 'pp-inline' },
})
export class PpRequestStatus {
  readonly status = input.required<RequestStatusKey>();
  protected readonly look = computed(() => REQUEST_STATUS[this.status()]);
}
