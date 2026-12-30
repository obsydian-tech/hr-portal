import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { PpButton, PpDrawer, PpDrawerFooter, PpField, PpFormSection, PpInlineMessage, PpSelect, PpTextField, PpTextFieldGroup, PpTextarea, type Option } from '../../ds';
import { HelpDeskSettingsService, type Answerer, type Found, type Group, type Kind, type Problem, type Setting, type Topic } from '../../core/help-desk-settings.service';
import { PersonSearch } from './person-search';
import { KINDS, W, at, same, show } from './topic-words';

type Line = { id?: string; label: string; kind: Kind; required: boolean; choices: string };
@Component({
  selector: 'app-hd-topic-drawer',
  imports: [PersonSearch, PpButton, PpDrawer, PpDrawerFooter, PpField, PpFormSection, PpInlineMessage, PpSelect, PpTextField, PpTextFieldGroup, PpTextarea],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <pp-drawer [open]="isOpen()" (closed)="closed.emit()" [large]="true" [heading]="topic()?.name ?? 'Add a topic'" description="Employees see a change once you save it.">
      <div class="pp-stack pp-gap-200">
        @if (note2() === 'failed') { <pp-inline-message data-note tone="error" role="alert">{{ w.failed }}</pp-inline-message> }
        @if (note2() === 'changed') { <pp-inline-message data-note tone="warning" role="alert">{{ w.changed }}</pp-inline-message> }
        <pp-field label="Name employees see" [error]="nameError()"><input ppTextField autocomplete="off" [value]="name()" (input)="name.set(val($event)); nameError.set(null)" /></pp-field>
        <pp-field label="Who answers" [error]="searching() ? null : whoError()"><pp-select [options]="choices()" [value]="who()" (valueChange)="pickWho($event)" /></pp-field>
        @if (searching()) { <app-hd-person-search [error]="whoError()" [value]="chosenOption()" (picked)="pick($event)" /> }
        <pp-field label="Reply within"><pp-text-field-group suffix="working days" [numeric]="true" [fit]="true"><input ppTextField inputmode="numeric" [value]="daysText()" (input)="daysText.set(val($event)); daysTouched = true" /></pp-text-field-group></pp-field>
        <fieldset ppFormSection heading="Extra questions" description="Asked after the main question. Up to 8.">
          @for (q of questions(); track q; let i = $index) {
            <div role="group" [attr.aria-label]="q.label || 'Extra questions'" class="pp-stack pp-gap-100">
              <pp-field label="Question"><input ppTextField autocomplete="off" [value]="q.label" (input)="q.label = val($event)" /></pp-field>
              <pp-field label="Answer"><pp-select [options]="kinds" [value]="q.kind" (valueChange)="kind(i, $event)" /></pp-field>
              @if (q.kind === 'choice') { <pp-field label="Choices"><textarea ppTextarea [value]="q.choices" (input)="q.choices = val($event)"></textarea></pp-field> }
              <pp-field label="Must answer"><pp-select [options]="yesNo" [value]="q.required ? 'yes' : 'no'" (valueChange)="q.required = $event === 'yes'" /></pp-field>
              @if (!q.id || q.id.startsWith('x-')) { <div><button ppButton appearance="subtle" size="small" icon="trash-2" type="button" (click)="remove(i)">Remove</button></div> }
            </div>
          }
          <div><button ppButton icon="plus" type="button" [disabled]="questions().length >= 8" (click)="add()">Add a question</button></div>
        </fieldset>
      </div>
      <pp-drawer-footer [note]="note()">
        <button ppButton type="button" (click)="closed.emit()">Cancel</button>
        <button ppButton appearance="primary" type="button" [busy]="saving()" (click)="save()">Save</button>
      </pp-drawer-footer>
    </pp-drawer>
  `,
})
export class TopicDrawer {
  private readonly api = inject(HelpDeskSettingsService);
  readonly topic = input<Topic | null>(null);
  readonly setting = input.required<Setting<{ topics: Topic[] }>>();
  readonly groups = input.required<Group[]>();
  readonly days = input(2);
  readonly note = input('');
  readonly closed = output<void>();
  readonly saved = output<void>();
  readonly reread = output<void>();
  protected readonly w = W;
  protected readonly kinds = KINDS as Option[];
  protected readonly yesNo: Option[] = [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }];
  protected readonly isOpen = signal(false);
  protected readonly name = signal('');
  protected readonly nameError = signal<string | null>(null);
  protected readonly whoError = signal<string | null>(null);
  protected readonly note2 = signal<'failed' | 'changed' | null>(null);
  protected readonly saving = signal(false);
  protected readonly who = signal('everyone');
  protected whoTouched = false;
  protected readonly picked = signal<Found | null>(null);
  protected readonly daysText = signal('');
  protected daysTouched = false;
  protected readonly questions = signal<Line[]>([]);
  private filled = -1;
  protected readonly now = computed<Answerer | null>(() => this.topic()?.answerers[0] ?? null);
  protected readonly choices = computed<Option[]>(() => {
    const a = this.now();
    const p = a?.kind === 'person' ? this.setting().people?.[a.id] : undefined;
    return [{ value: 'everyone', label: W.everyone }, ...this.groups().map((g) => ({ value: `group:${g.id}`, label: g.name })), ...(p ? [{ value: `person:${a!.id}`, label: [p.name, p.job_title].filter(Boolean).join(', ') }] : []), { value: 'search', label: W.aPerson }];
  });
  protected readonly searching = computed(() => this.who() === 'search');
  protected readonly chosenOption = computed<Option | null>(() => { const p = this.picked(); return p ? { value: p.person_id, label: p.name } : null; });

  constructor() {
    effect(() => { const v = this.setting().version; untracked(() => { if (v !== this.filled) this.fill(v); }); });
  }
  private fill(v: number) {
    this.filled = v;
    const t = this.topic();
    if (!t && this.isOpen()) return;
    this.name.set(t?.name ?? '');
    const a = t?.answerers[0];
    const key = a ? `${a.kind}:${a.id}` : 'everyone';
    this.who.set(this.choices().some((c) => c.value === key) ? key : 'everyone');
    this.whoTouched = false; this.daysTouched = false; this.picked.set(null);
    this.daysText.set(String(t?.reply_days ?? this.days()));
    this.questions.set((t?.extra_questions ?? []).map((q) => ({ ...q, choices: (q.choices ?? []).join('\n') })));
    this.isOpen.set(true);
  }
  private readonly seen = effect(() => { this.note2(); show(); });
  protected val(e: Event) { return (e.target as HTMLInputElement).value; }
  protected pickWho(v: string | null) { this.who.set(v ?? 'everyone'); this.whoTouched = true; this.whoError.set(null); }
  protected pick(p: Found | null) { this.picked.set(p); this.whoTouched = true; this.whoError.set(null); }
  protected kind(i: number, k: string | null) { this.questions.update((l) => l.map((q, n) => (n === i ? { ...q, kind: k as Kind } : q))); }
  protected remove(i: number) { this.questions.update((l) => l.filter((_q, n) => n !== i)); }
  protected add() { this.questions.update((l) => [...l, { label: '', kind: 'text', required: false, choices: '' }]); }

  protected async save() {
    if (this.saving()) return;
    const name = this.name().trim();
    this.note2.set(null); this.whoError.set(null);
    this.nameError.set(name === '' ? W.required : name.length > 60 ? W.tooLong : null);
    if (this.who() === 'search' && !this.picked()) this.whoError.set(W.required);
    if (this.nameError() || this.whoError()) return;
    const t = this.topic();
    const who = this.who();
    const answerers: Answerer[] = !this.whoTouched ? t?.answerers ?? [] : who === 'everyone' ? [] : who === 'search' ? [{ kind: 'person', id: this.picked()!.person_id }] : [{ kind: who.split(':')[0] as 'person', id: who.slice(who.indexOf(':') + 1) }];
    const text = this.daysText().trim();
    if (this.daysTouched && text !== '' && !/^\d+$/.test(text)) return this.note2.set('failed');
    const next: Topic = {
      ...(t?.id ? { id: t.id } : {}), name, shown: t?.shown ?? true, reply_days: !this.daysTouched ? t?.reply_days ?? null : text === '' ? null : Number(text), answerers,
      extra_questions: this.questions().map((q) => ({ ...(q.id ? { id: q.id } : {}), label: q.label, kind: q.kind, required: q.required, ...(q.kind === 'choice' ? { choices: q.choices.split('\n').map((c) => c.trim()).filter(Boolean) } : {}) })),
    };
    const all = this.setting().value.topics;
    const topics = t ? all.map((x) => (x.id === t.id ? next : x)) : [...all, next];
    const i = t ? all.findIndex((x) => x.id === t.id) : all.length;
    this.saving.set(true);
    const r = await this.api.save('topics', this.setting().version, { topics });
    this.saving.set(false);
    if (r.ok) return this.saved.emit();
    if (r.status === 409) { this.note2.set('changed'); return this.reread.emit(); }
    this.refused(r.problems, `topics.${i}`, name, all.filter((x) => x !== t));
  }
  private refused(p: Problem[], place: string, name: string, others: Topic[]) {
    if (at(p, `${place}.answerers`, 'NO_SIGN_IN')) return this.whoError.set(W.noSignIn);
    if (p.some((x) => x.path === `${place}.name`) && others.some((x) => same(x.name, name))) return this.nameError.set(W.topicTaken);
    // Another shown topic lower down holds the name: the server marks that one.
    if (p.some((x) => x.path.endsWith('.name')) && others.some((x) => same(x.name, name))) return this.nameError.set(W.topicTaken);
    this.note2.set('failed');
  }
}
