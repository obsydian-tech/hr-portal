import { ChangeDetectionStrategy, Component, effect, inject, input, output, signal, untracked } from '@angular/core';
import { PpButton, PpDatePicker, PpDrawer, PpDrawerFooter, PpField, PpInlineMessage, isoDate, type Option } from '../../ds';
import { HelpDeskSettingsService, type Found, type Setting, type StandIn } from '../../core/help-desk-settings.service';
import { PersonSearch } from './person-search';
import { D, todayZa } from './desk-words';
import { at, show } from './topic-words';

type Who = { id: string; name: string } | null;
/** NH-470 practice build. */
@Component({
  selector: 'app-hd-stand-in-drawer', imports: [PersonSearch, PpButton, PpDatePicker, PpDrawer, PpDrawerFooter, PpField, PpInlineMessage], changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <pp-drawer [open]="open()" (closed)="closed.emit()" [heading]="entry() ? 'When HR is away' : 'Add a stand-in'">
      <div class="pp-stack pp-gap-200">
        @if (note() === 'failed') { <pp-inline-message data-note tone="error" role="alert">{{ w.failed }}</pp-inline-message> }
        @if (note() === 'changed') { <pp-inline-message data-note tone="warning" role="alert">{{ w.changed }}</pp-inline-message> }
        <app-hd-person-search label="Who is away" [error]="errors().away ?? null" [value]="opt(away())" (picked)="pick('away', $event)" />
        <app-hd-person-search label="Who stands in" [error]="errors().by ?? null" [value]="opt(by())" (picked)="pick('by', $event)" />
        <pp-field label="From" [error]="errors().from"><pp-date-picker [value]="from()" (valueChange)="from.set($event)" (problem)="bad('from', $event)" /></pp-field>
        <pp-field label="To" [error]="errors().to"><pp-date-picker [value]="to()" (valueChange)="to.set($event)" (problem)="bad('to', $event)" /></pp-field>
        <p class="pp-text">{{ w.standInHint }}</p>
        @if (entry()) { <div><button ppButton icon="trash-2" type="button" [disabled]="saving()" (click)="remove()">Remove</button></div> }
      </div>
      <pp-drawer-footer><button ppButton type="button" (click)="closed.emit()">Cancel</button><button ppButton appearance="primary" type="button" [busy]="saving()" (click)="save()">Save</button></pp-drawer-footer>
    </pp-drawer>
  `,
})
export class StandInDrawer {
  private readonly api = inject(HelpDeskSettingsService);
  readonly open = input(false);
  readonly entry = input<StandIn | null>(null);
  readonly setting = input.required<Setting<{ stand_ins: StandIn[] }>>();
  readonly closed = output<void>();
  readonly saved = output<void>();
  readonly reread = output<void>();
  protected readonly w = D;
  protected readonly away = signal<Who>(null);
  protected readonly by = signal<Who>(null);
  protected readonly from = signal<Date | null>(null);
  protected readonly to = signal<Date | null>(null);
  protected readonly errors = signal<Partial<Record<'away' | 'by' | 'from' | 'to', string>>>({});
  protected readonly note = signal<'failed' | 'changed' | null>(null);
  protected readonly saving = signal(false);
  constructor() {
    effect(() => { const o = this.open(); untracked(() => { if (o) this.fill(); }); });
    effect(() => { if (this.note()) show(); });
  }
  private fill() {
    const e = this.entry();
    const who = (id: string): Who => ({ id, name: this.setting().people?.[id]?.name ?? '' });
    const day = (d: string) => new Date(`${d}T00:00:00`);
    this.away.set(e ? who(e.away_id) : null); this.by.set(e ? who(e.person_id) : null); this.from.set(e ? day(e.from) : null); this.to.set(e ? day(e.to) : null);
    this.errors.set({}); this.note.set(null);
  }
  protected opt(p: Who): Option | null { return p ? { value: p.id, label: p.name } : null; }
  protected pick(k: 'away' | 'by', p: Found | null) { this[k].set(p ? { id: p.person_id, name: p.name } : null); this.errors.update((e) => ({ ...e, [k]: undefined })); }
  protected bad(k: 'from' | 'to', words: string | null) { this.errors.update((e) => ({ ...e, [k]: words ?? undefined })); }
  private others() {
    const e = this.entry();
    const old = new Date(Date.now() + 2 * 3600_000 - 30 * 86_400_000).toISOString().slice(0, 10);
    return this.setting().value.stand_ins.filter((s) => s.to >= old && !(e && s.away_id === e.away_id && s.person_id === e.person_id && s.from === e.from));
  }
  protected save() {
    const [a, b, f, t] = [this.away(), this.by(), this.from(), this.to()];
    const e: ReturnType<typeof this.errors> = { ...(this.errors().from && !f ? { from: this.errors().from } : {}), ...(this.errors().to && !t ? { to: this.errors().to } : {}) };
    if (!a) e.away = D.required;
    if (!b) e.by = D.required;
    if (a && b && a.id === b.id) e.by = D.two;
    if (!f) e.from ??= D.required;
    if (!t) e.to ??= D.required;
    const [from, to] = [f ? isoDate(f) : '', t ? isoDate(t) : ''];
    if (f && t && to < from) e.to = D.dates;
    this.errors.set(e); this.note.set(null);
    if (Object.values(e).some(Boolean)) return;
    void this.send([...this.others(), { away_id: a!.id, person_id: b!.id, from, to }], true);
  }
  protected remove() { void this.send(this.others(), false); }
  private async send(stand_ins: StandIn[], mine: boolean) {
    if (this.saving()) return;
    this.saving.set(true);
    const r = await this.api.save('stand-ins', this.setting().version, { stand_ins });
    this.saving.set(false);
    if (r.ok) return this.saved.emit();
    if (r.status === 409) { this.note.set('changed'); return this.reread.emit(); }
    const p = `stand_ins.${stand_ins.length - 1}`;
    const e: ReturnType<typeof this.errors> = {};
    if (mine) {
      if (at(r.problems, p, 'SAME_PERSON')) e.by = D.two;
      if (at(r.problems, `${p}.person_id`, 'NO_SIGN_IN')) e.by = D.noSignIn;
      if (at(r.problems, p, 'BAD_DATES')) e.to = D.dates;
      if (at(r.problems, 'stand_ins', 'OVERLAP')) e.from = D.overlap;
    }
    this.errors.set(e);
    if (!Object.keys(e).length) this.note.set('failed');
  }
}
export { todayZa };
