import { ChangeDetectionStrategy, Component, Directive, ElementRef, INJECTOR, TemplateRef, afterNextRender, computed, contentChild, inject, input, output, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { PpButton } from '../actions/button';
import { PpInlineMessage } from '../messages/messages';

/** The view of a section card: `<ng-template ppSectionView>…a pp-description-list…</ng-template>`. */
@Directive({ selector: 'ng-template[ppSectionView]' })
export class PpSectionView { readonly ref = inject(TemplateRef); }
/** The fields of a section card, drawn again each time Edit is pressed: `<ng-template ppSectionEdit>…pp-fields…</ng-template>`. */
@Directive({ selector: 'ng-template[ppSectionEdit]' })
export class PpSectionEdit { readonly ref = inject(TemplateRef); }

/**
 * One section of a person's record that shows its values and switches, in place, to its fields.
 * ```html
 * <pp-section-card heading="Contact" [editable]="true" (editing)="draft.set(view())" (save)="save(draft())" #card>
 *   <ng-template ppSectionView>…</ng-template>
 *   <ng-template ppSectionEdit>…</ng-template>
 * </pp-section-card>
 * ```
 * Edit puts focus on the first field. Save emits once and waits (the Save button is working) until the screen calls
 * `saved()`, `failed()` or `changedElsewhere()`. Cancel brings back the view and puts focus on Edit.
 * Spec: records/section-card.md
 */
@Component({
  selector: 'pp-section-card',
  imports: [NgTemplateOutlet, PpButton, PpInlineMessage],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="pp-card__header">
      <div class="pp-card__titles"><h3 class="pp-card__title">{{ heading() }}</h3></div>
      @if (mode() === 'view' && editable()) {
        <div class="pp-card__aside"><button ppButton size="small" icon="pencil" type="button" [attr.aria-label]="'Edit ' + lower()" (click)="edit()">Edit</button></div>
      }
    </header>
    @if (mode() === 'view') {
      @if (message() === 'changed') { <pp-inline-message class="pp-section-card__message" tone="warning">Someone else changed this. Here is the latest.</pp-inline-message> }
      @if (view(); as v) { <ng-container [ngTemplateOutlet]="v.ref" /> }
      @if (note()) { <p class="pp-section-card__note pp-text pp-text--small pp-text--subtle">{{ note() }}</p> }
    } @else {
      <form class="pp-section-card__form" [attr.aria-label]="heading()" novalidate (submit)="submit($event)">
        @if (message() === 'failed') { <pp-inline-message class="pp-section-card__message" tone="error" role="alert">This could not be saved. Your changes are still here. Try again.</pp-inline-message> }
        <div class="pp-section-card__fields">@if (fields(); as f) { <ng-container [ngTemplateOutlet]="f.ref" /> }</div>
        <div class="pp-section-card__actions">
          <button ppButton appearance="primary" type="submit" [busy]="saving()">Save</button>
          <button ppButton type="button" [disabled]="saving()" (click)="cancel()">Cancel</button>
        </div>
      </form>
    }
  `,
  host: { class: 'pp-card pp-section-card' },
})
export class PpSectionCard {
  readonly heading = input.required<string>();
  /** False for a person who may not edit (a record that has left): no Edit button at all. */
  readonly editable = input(true);
  /** One quiet line under the values, in the screen's words. */
  readonly note = input<string>();
  /** Edit was pressed: the screen sets its draft from the values it shows. */
  readonly editing = output<void>();
  /** Save was pressed, once. The screen reads its draft and then calls saved(), failed() or changedElsewhere(). */
  readonly save = output<void>();

  protected readonly view = contentChild(PpSectionView);
  protected readonly fields = contentChild(PpSectionEdit);
  protected readonly mode = signal<'view' | 'edit'>('view');
  protected readonly saving = signal(false);
  protected readonly message = signal<'failed' | 'changed' | null>(null);
  protected readonly lower = computed(() => this.heading().toLowerCase());
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected edit() {
    this.message.set(null);
    this.saving.set(false);
    this.editing.emit();
    this.mode.set('edit');
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>('form input, form select, form textarea')?.focus(), { injector: this.injector });
  }
  protected cancel() { this.message.set(null); this.saving.set(false); this.mode.set('view'); this.focusEdit(); }
  protected submit(e: Event) {
    e.preventDefault();
    if (this.saving()) return;
    this.saving.set(true);
    this.message.set(null);
    this.save.emit();
  }
  /** The save worked: the view comes back and focus goes to Edit. */
  saved() { if (this.mode() !== 'edit') return; this.saving.set(false); this.message.set(null); this.mode.set('view'); this.focusEdit(); }
  /** The save failed: everything typed stays, with a message at the top. */
  failed() { if (this.mode() !== 'edit') return; this.saving.set(false); this.message.set('failed'); }
  /** Someone else changed the record: the view comes back with a warning. The screen sets its view from `latest` before or when calling this. */
  changedElsewhere(_latest?: unknown) { this.saving.set(false); this.message.set('changed'); this.mode.set('view'); this.focusEdit(); }
  private readonly injector = inject(INJECTOR);
  private focusEdit() { afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>('.pp-card__aside button')?.focus(), { injector: this.injector }); }
}
