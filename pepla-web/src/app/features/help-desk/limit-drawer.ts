import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal, type OnInit } from '@angular/core';
import { HrQuestionsService, type HrOne } from '../../core/hr-questions.service';
import { PpButton, PpCheckbox, PpDrawer, PpDrawerFooter, PpInlineMessage, PpRadioGroup, PpSectionMessage, PpSectionMessageActions, PpSkeleton, PpSkeletonGroup, type Option } from '../../ds';
import { Q } from './hr-question-words';
import { CHANGED, errorOf } from './question-parts';

/** NH-466, who can see it. */
@Component({
  selector: 'app-hd-limit', imports: [PpButton, PpCheckbox, PpDrawer, PpDrawerFooter, PpInlineMessage, PpRadioGroup, PpSectionMessage, PpSectionMessageActions, PpSkeleton, PpSkeletonGroup], changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <pp-drawer [open]="isOpen()" (closed)="closed.emit()" [heading]="w.limit">
      <div class="pp-stack pp-gap-200">
        @if (state() === 'failed') { <pp-section-message tone="danger" [heading]="w.wrong"><pp-section-message-actions><button ppButton type="button" (click)="load()">{{ w.again }}</button></pp-section-message-actions></pp-section-message> }
        @else if (state() === 'loading') { <pp-skeleton-group label="Loading"><pp-skeleton shape="text" /></pp-skeleton-group> }
        @else {
          <pp-radio-group [attr.aria-label]="w.limit" [options]="ways" [value]="way()" (valueChange)="way.set($event ?? 'all')" />
          @if (way() === 'only') {
            <div role="group" [attr.aria-label]="w.onlyThese" class="pp-stack pp-gap-100">
              @for (c of people(); track c.person_id) { <pp-checkbox [label]="c.name" [description]="c.job_title ?? undefined" [value]="ticked().has(c.person_id)" (valueChange)="tick(c.person_id, !!$event)" /> }
            </div>
            <pp-inline-message>{{ w.already }}</pp-inline-message>
            @if (offMe()) { <pp-inline-message tone="warning" role="status">{{ w.notYou }}</pp-inline-message> }
          }
          @if (note(); as n) { <pp-inline-message tone="error" role="alert">{{ n }}</pp-inline-message> }
        }
      </div>
      <pp-drawer-footer>
        <button ppButton type="button" (click)="closed.emit()">{{ w.cancel }}</button>
        <button ppButton appearance="primary" type="button" [disabled]="state() !== 'ready' || (way() === 'only' && !ticked().size)" [busy]="saving()" (click)="save()">{{ w.save }}</button>
      </pp-drawer-footer>
    </pp-drawer>
  `,
  styles: ':host { overflow-wrap: anywhere; }',
})
export class LimitDrawer implements OnInit {
  private readonly api = inject(HrQuestionsService);
  readonly q = input.required<HrOne>();
  readonly closed = output<void>();
  readonly saved = output<HrOne | null>();
  readonly changed = output<HrOne>();
  readonly gone = output<void>();
  protected readonly w = Q;
  protected readonly ways: Option[] = [{ value: 'all', label: Q.everyone }, { value: 'only', label: Q.onlyThese }];
  protected readonly isOpen = signal(false);
  protected readonly state = signal<'loading' | 'ready' | 'failed'>('loading');
  protected readonly saving = signal(false);
  protected readonly note = signal<string | null>(null);
  protected readonly way = signal('all');
  protected readonly people = signal<NonNullable<HrOne['choose']>>([]);
  protected readonly ticked = signal<ReadonlySet<string>>(new Set());
  protected readonly offMe = computed(() => this.ticked().size > 0 && !this.people().some((p) => p.you && this.ticked().has(p.person_id)));

  ngOnInit() { void this.load(); setTimeout(() => this.isOpen.set(true)); }
  protected async load() {
    this.state.set('loading');
    try {
      const full = await this.api.one(this.q().id, true);
      this.people.set(full.choose ?? []);
      this.way.set(full.limited ? 'only' : 'all');
      this.ticked.set(new Set((full.choose ?? []).filter((c) => c.on_limit).map((c) => c.person_id)));
      this.state.set('ready');
    } catch (e) { if ([403, 404].includes(errorOf(e).status)) this.gone.emit(); else this.state.set('failed'); }
  }
  protected tick(id: string, on: boolean) { this.ticked.update((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; }); }
  protected async save() {
    if (this.saving()) return;
    this.note.set(null);
    this.saving.set(true);
    try {
      const next = await this.api.act(this.q().id, 'limit', { version: this.q().version, people: this.way() === 'all' ? null : [...this.ticked()] });
      this.saved.emit('id' in next ? (next as HrOne) : null);
    } catch (e) {
      const { status, error } = errorOf(e);
      if (status === 404 || status === 403) return this.gone.emit();
      if (error === 'STALE_VERSION') { this.changed.emit((e as { error: { question: HrOne } }).error.question); this.note.set(CHANGED); } else this.note.set(Q.notSaved);
    }
    this.saving.set(false);
  }
}
