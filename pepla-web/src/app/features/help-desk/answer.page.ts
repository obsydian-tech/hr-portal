import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { AnswerForm } from './answer-form';

/** Keyed on the address: going from one item straight to another builds the form again. */
@Component({ selector: 'app-hd-answer', imports: [AnswerForm], changeDetection: ChangeDetectionStrategy.OnPush, template: `@for (id of ids(); track id) { <app-hd-answer-form [itemId]="id" /> }` })
export class AnswerPage {
  private readonly params = toSignal(inject(ActivatedRoute).paramMap);
  protected readonly ids = computed(() => [this.params()?.get('id')].filter((id): id is string => !!id));
}
