import { ChangeDetectionStrategy, Component, Directive, ElementRef, INJECTOR, TemplateRef, afterNextRender, computed, contentChild, inject, input, model } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { PpButton } from '../actions/button';

/** The fields of one item: `<ng-template ppRepeatItem let-item let-i="index">…pp-fields…</ng-template>`. */
@Directive({ selector: 'ng-template[ppRepeatItem]' })
export class PpRepeatItem { readonly ref = inject(TemplateRef); }

/**
 * A group of fields the person can add to and remove from, such as emergency contacts. The part holds the list and the buttons;
 * the fields of each item come from the screen's template.
 * ```html
 * <pp-repeat-group item="emergency contact" label="Emergency contacts" [(items)]="contacts" [create]="newContact" [max]="3">
 *   <ng-template ppRepeatItem let-c><pp-field label="Name"><input ppTextField [value]="c.name" /></pp-field></ng-template>
 * </pp-repeat-group>
 * ```
 * There is always at least one item. Add puts focus on the new item's first field; Remove puts focus on the heading before it.
 * Spec: forms/repeat-group.md
 */
@Component({
  selector: 'pp-repeat-group',
  imports: [NgTemplateOutlet, PpButton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @for (it of items(); track it; let i = $index) {
      <fieldset class="pp-repeat-group__item">
        <legend class="pp-repeat-group__legend" tabindex="-1">{{ title() }} {{ i + 1 }}</legend>
        @if (items().length > 1) {
          <button ppButton appearance="subtle" size="small" icon="trash-2" type="button" class="pp-repeat-group__remove" [attr.aria-label]="'Remove ' + item() + ' ' + (i + 1)" (click)="remove(i)">Remove</button>
        }
        @if (template(); as t) { <ng-container [ngTemplateOutlet]="t.ref" [ngTemplateOutletContext]="{ $implicit: it, index: i }" /> }
      </fieldset>
    }
    <div class="pp-repeat-group__footer">
      @if (max() !== undefined && items().length >= max()!) {
        <p class="pp-repeat-group__limit">You can add up to {{ max() }}.</p>
      } @else {
        <button ppButton icon="plus" type="button" (click)="add()">Add another {{ item() }}</button>
      }
    </div>
  `,
  host: { class: 'pp-repeat-group', role: 'group', '[attr.aria-label]': 'label()' },
})
export class PpRepeatGroup<T = unknown> {
  /** What one item is, in lower case: "emergency contact". */
  readonly item = input.required<string>();
  /** The group's name for a screen reader: "Emergency contacts". */
  readonly label = input.required<string>();
  readonly items = model.required<T[]>();
  /** Makes the empty item Add puts at the end. */
  readonly create = input.required<() => T>();
  /** The most items allowed. At the limit the Add button gives way to a line that says so. */
  readonly max = input<number>();
  protected readonly template = contentChild(PpRepeatItem);
  protected readonly title = computed(() => { const s = this.item(); return s.charAt(0).toUpperCase() + s.slice(1); });
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(INJECTOR);

  protected add() {
    const m = this.max();
    if (m !== undefined && this.items().length >= m) return;
    this.items.update((l) => [...l, this.create()()]);
    afterNextRender(() => {
      const sets = this.host.nativeElement.querySelectorAll<HTMLElement>(':scope > fieldset.pp-repeat-group__item');
      sets[sets.length - 1]?.querySelector<HTMLElement>('input, select, textarea')?.focus();
    }, { injector: this.injector });
  }
  protected remove(i: number) {
    if (this.items().length < 2) return;
    this.items.update((l) => l.filter((_, k) => k !== i));
    afterNextRender(() => {
      const legends = this.host.nativeElement.querySelectorAll<HTMLElement>(':scope > fieldset.pp-repeat-group__item > legend.pp-repeat-group__legend');
      legends[Math.max(0, i - 1)]?.focus();
    }, { injector: this.injector });
  }
}
