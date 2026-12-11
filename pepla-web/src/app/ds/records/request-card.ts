import { ChangeDetectionStrategy, Component, Directive, TemplateRef, computed, contentChild, inject, input, output, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { PpButton } from '../actions/button';
import { PpLink } from '../actions/link';
import { PpField, PpTextarea } from '../forms/field';
import { formatDate, toDate } from '../format';
import { PpInlineMessage } from '../messages/messages';
import { PpRequestStatus, RequestStatusKey } from '../status/record-status';

/** Draws the "Now" value when it is a Hidden field: `<ng-template ppRequestNow>…pp-masked-field…</ng-template>`. */
@Directive({ selector: 'ng-template[ppRequestNow]' })
export class PpRequestNow { readonly ref = inject(TemplateRef); }
/** Draws the "Asked for" value when it is a Hidden field: `<ng-template ppRequestAskedFor>…</ng-template>`. */
@Directive({ selector: 'ng-template[ppRequestAskedFor]' })
export class PpRequestAskedFor { readonly ref = inject(TemplateRef); }

/**
 * A change request: HR decides it, the employee follows it.
 * Full (`decide` true for HR): title, status, "Asked … · from …", Now, Asked for, Proof, a slot for checks (`[checks]`), a slot for one note (`[note]`)
 * and the decision: Approve and Decline with a reason. Compact (`compact`): title, status, one line and the actions the screen names.
 * After Approve or Decline the buttons are working until the screen calls `done()` or `failed()`.
 * Spec: records/request-card.md
 */
@Component({
  selector: 'pp-request-card',
  imports: [NgTemplateOutlet, PpButton, PpLink, PpField, PpTextarea, PpInlineMessage, PpRequestStatus],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="pp-card__header">
      <div class="pp-card__titles">
        <h3 class="pp-card__title">{{ title() }}</h3>
        @if (!compact() && askedLine()) { <p class="pp-card__subtitle">{{ askedLine() }}</p> }
      </div>
      <div class="pp-card__aside"><pp-request-status [status]="status()" /></div>
    </header>
    @if (compact()) {
      @if (line() ?? askedLine(); as l) { <p class="pp-request-card__line">{{ l }}</p> }
      @if (status() === 'declined' && reason()) { <p class="pp-request-card__reason">Reason: {{ reason() }}</p> }
      @if (actions().length) {
        <div class="pp-request-card__actions">
          @for (a of actions(); track a; let first = $first) {
            <button ppButton size="small" [appearance]="first ? 'default' : 'subtle'" type="button" [busy]="acting().includes(a)" (click)="act(a)">{{ a }}</button>
          }
        </div>
      }
    } @else {
      <dl class="pp-dl">
        <dt>Now</dt><dd>@if (nowSlot(); as s) { <ng-container [ngTemplateOutlet]="s.ref" /> } @else { {{ now() }} }</dd>
        <dt>Asked for</dt><dd>@if (askedForSlot(); as s) { <ng-container [ngTemplateOutlet]="s.ref" /> } @else { {{ askedFor() }} }</dd>
        @if (proof()) { <dt>Proof</dt><dd><a ppLink [attr.href]="proofHref()">{{ proof() }}</a></dd> }
      </dl>
      @if (status() === 'declined' && reason()) { <p class="pp-request-card__reason">Reason: {{ reason() }}</p> }
      <div class="pp-request-card__checks"><ng-content select="[checks]" /></div>
      <div class="pp-request-card__notes"><ng-content select="[note]" /></div>
      @if (decide()) {
        <form class="pp-request-card__decide" aria-label="Decide this request" novalidate (submit)="$event.preventDefault()">
          @if (failedMessage()) { <pp-inline-message tone="error" role="alert">This could not be saved. Your changes are still here. Try again.</pp-inline-message> }
          <pp-field label="Reason, if you decline" [error]="reasonError()">
            <textarea ppTextarea rows="2" [value]="typed()" (input)="typed.set($any($event.target).value)"></textarea>
          </pp-field>
          <div class="pp-request-card__actions">
            <button ppButton appearance="primary" type="button" [busy]="working() !== null" (click)="approve()">Approve</button>
            <button ppButton type="button" [busy]="working() !== null" (click)="declineIt()">Decline</button>
          </div>
        </form>
      }
    }
  `,
  host: { '[class]': '"pp-card pp-request-card" + (compact() ? " pp-card--compact pp-request-card--compact" : "")' },
})
export class PpRequestCard {
  readonly title = input.required<string>();
  readonly status = input.required<RequestStatusKey>();
  /** When it was asked: a Date or an ISO string. */
  readonly asked = input<Date | string>();
  /** Where it came from, plain text of the screen's ("My details"). Left out of the line when empty. */
  readonly source = input<string>();
  readonly now = input<string>();
  readonly askedFor = input<string>();
  readonly proof = input<string>();
  readonly proofHref = input('#');
  /** The reason a declined request was given. */
  readonly reason = input<string>();
  /** HR may decide: the reason box and Approve and Decline show. */
  readonly decide = input(false);
  readonly compact = input(false);
  /** The compact card's one line, when it is not the "Asked …" line. */
  readonly line = input<string>();
  /** The compact card's buttons, in order: the first is the main one. */
  readonly actions = input<string[]>([]);

  /** Approve was pressed, once. */
  readonly approved = output<void>();
  /** Decline was pressed with a reason: the trimmed reason. */
  readonly declined = output<string>();
  /** A compact card's action, by its name. */
  readonly action = output<string>();

  protected readonly nowSlot = contentChild(PpRequestNow);
  protected readonly askedForSlot = contentChild(PpRequestAskedFor);
  protected readonly typed = signal('');
  protected readonly acting = signal<string[]>([]);
  protected readonly working = signal<'approve' | 'decline' | null>(null);
  protected readonly failedMessage = signal(false);
  protected readonly reasonError = signal<string | null>(null);
  protected readonly askedLine = computed(() => {
    const a = this.asked();
    if (!a) return '';
    const when = formatDate(toDate(a), { time: true, year: true });
    return `Asked ${when}${this.source() ? ` · from ${this.source()}` : ''}`;
  });

  protected act(a: string) { if (this.acting().includes(a)) return; this.acting.update((l) => [...l, a]); this.action.emit(a); }
  protected approve() {
    if (this.working()) return;
    this.working.set('approve');
    this.failedMessage.set(false);
    this.approved.emit();
  }
  protected declineIt() {
    if (this.working()) return;
    const r = this.typed().trim();
    if (!r) { this.reasonError.set('Write a reason to decline.'); return; }
    this.reasonError.set(null);
    this.working.set('decline');
    this.failedMessage.set(false);
    this.declined.emit(r);
  }
  /** The decision went through: the buttons stop working (the screen then changes the status). */
  done() { this.working.set(null); this.acting.set([]); }
  /** The decision failed: the buttons are usable again, the reason is still in the box. */
  failed() { this.working.set(null); this.acting.set([]); this.failedMessage.set(true); }
}
