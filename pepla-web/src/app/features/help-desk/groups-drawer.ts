import { ChangeDetectionStrategy, Component, effect, inject, input, output, signal, untracked } from '@angular/core';
import { PpButton, PpDrawer, PpDrawerFooter, PpField, PpInlineMessage, PpTextField } from '../../ds';
import { HelpDeskSettingsService, type Found, type Group, type Setting } from '../../core/help-desk-settings.service';
import { PersonSearch } from './person-search';
import { W, at, same, show } from './topic-words';

type Line = { id?: string; name: string; members: { person_id: string; since?: string; name: string }[]; nameError?: string; who?: string };
@Component({
  selector: 'app-hd-groups-drawer', imports: [PersonSearch, PpButton, PpDrawer, PpDrawerFooter, PpField, PpInlineMessage, PpTextField], changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <pp-drawer [open]="open()" (closed)="closed.emit()" [large]="true" [heading]="w.groups">
      <div class="pp-stack pp-gap-300">
        @if (note() === 'failed') { <pp-inline-message data-note tone="error" role="alert">{{ w.failed }}</pp-inline-message> }
        @if (note() === 'changed') { <pp-inline-message data-note tone="warning" role="alert">{{ w.changed }}</pp-inline-message> }
        @if (inUse()) { <pp-inline-message data-note tone="error" role="alert">{{ w.inUse }}</pp-inline-message> }
        @for (g of lines(); track g; let i = $index) {
          <div role="group" [attr.aria-label]="g.name || w.addGroup" class="pp-stack pp-gap-100">
            <pp-field label="Name" [error]="g.nameError"><input ppTextField autocomplete="off" [value]="g.name" (input)="g.name = val($event); touch()" /></pp-field>
            <strong [id]="'hd-in-' + i">{{ w.inGroup }}</strong>
            <ul [attr.aria-labelledby]="'hd-in-' + i">@for (m of g.members; track m.person_id) { <li class="pp-inline">{{ m.name }} <button ppButton appearance="subtle" size="small" type="button" [attr.aria-label]="'Remove ' + m.name" (click)="takeOut(g, m.person_id)">Remove</button></li> }</ul>
            <app-hd-person-search [label]="w.addPerson" [error]="g.who ?? null" (picked)="add(g, $event)" />
            <div><button ppButton size="small" type="button" [attr.aria-label]="'Remove ' + g.name" (click)="remove(i)">Remove</button></div>
          </div>
        }
        <div><button ppButton icon="plus" type="button" [disabled]="lines().length >= 15" (click)="more()">{{ w.addGroup }}</button></div>
      </div>
      <pp-drawer-footer><button ppButton type="button" (click)="closed.emit()">Cancel</button><button ppButton appearance="primary" type="button" [busy]="saving()" (click)="save()">Save</button></pp-drawer-footer>
    </pp-drawer>
  `,
})
export class GroupsDrawer {
  private readonly api = inject(HelpDeskSettingsService);
  readonly open = input(false);
  readonly groups = input.required<Setting<{ groups: Group[] }>>();
  readonly closed = output<void>();
  readonly saved = output<void>();
  readonly reread = output<void>();
  protected readonly w = W;
  protected readonly lines = signal<Line[]>([]);
  protected readonly note = signal<'failed' | 'changed' | null>(null);
  protected readonly inUse = signal(false);
  protected readonly saving = signal(false);
  constructor() {
    effect(() => { const [o, g] = [this.open(), this.groups()]; untracked(() => { if (!o) { this.note.set(null); this.inUse.set(false); return; } this.lines.set(g.value.groups.map((x) => ({ ...x, members: x.members.map((m) => ({ ...m, name: g.people?.[m.person_id]?.name ?? '' })) }))); }); });
  }
  private readonly seen = effect(() => { this.note(); this.inUse(); show(); });
  protected val(e: Event) { return (e.target as HTMLInputElement).value; }
  protected touch() { this.lines.update((l) => [...l]); }
  protected more() { this.lines.update((l) => [...l, { name: '', members: [] }]); }
  protected remove(i: number) { this.lines.update((l) => l.filter((_g, n) => n !== i)); }
  protected takeOut(g: Line, id: string) { g.members = g.members.filter((m) => m.person_id !== id); this.touch(); }
  protected add(g: Line, p: Found | null) { if (p && !g.members.some((m) => m.person_id === p.person_id)) { g.members = [...g.members, { person_id: p.person_id, name: p.name }]; this.touch(); } }
  protected async save() {
    if (this.saving()) return;
    const lines = this.lines();
    this.note.set(null); this.inUse.set(false);
    for (const g of lines) { g.who = undefined; const n = g.name.trim(); g.nameError = n === '' ? W.required : n.length > 60 ? W.tooLong : lines.some((x) => x !== g && lines.indexOf(x) < lines.indexOf(g) && same(x.name, n)) ? W.groupTaken : undefined; }
    this.touch();
    if (lines.some((g) => g.nameError)) return;
    this.saving.set(true);
    const r = await this.api.save('groups', this.groups().version, { groups: lines.map((g) => ({ ...(g.id ? { id: g.id } : {}), name: g.name.trim(), members: g.members.map((m) => ({ person_id: m.person_id, ...(m.since ? { since: m.since } : {}) })) })) });
    this.saving.set(false);
    if (r.ok) return this.saved.emit();
    if (r.status === 409) { this.note.set('changed'); return this.reread.emit(); }
    if (at(r.problems, 'groups', 'GROUP_IN_USE')) return this.inUse.set(true);
    lines.forEach((g, i) => { if (at(r.problems, `groups.${i}.members`, 'NO_SIGN_IN')) g.who = W.noSignIn; });
    this.touch();
    if (!lines.some((g) => g.who)) this.note.set('failed');
  }
}
