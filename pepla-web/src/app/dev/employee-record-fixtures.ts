import { ChangeDetectionStrategy, Component, input, linkedSignal, signal, viewChild } from '@angular/core';
import { PP_ALL } from '../ds/all';
import { PpRequestCard } from '../ds/records/request-card';
import { PpSectionCard } from '../ds/records/section-card';
import { DatedLine } from '../ds/records/dated-history';

interface Contact { phone: string; email: string }
interface Person { name: string; phone: string }

/**
 * The employee record parts with fixed sample data, on /dev/parity (NH-364). Each fixture is a
 * `<section data-nh364="…">` whose first child is the part; the buttons in the "hooks" lines stand in for the screen
 * calling the part back (saved, failed, done), and the output records what the part emitted.
 */
@Component({
  selector: 'app-employee-record-fixtures',
  imports: [...PP_ALL],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './employee-record-fixtures.html',
})
export class EmployeeRecordFixtures {
  // Section card
  protected readonly card = viewChild.required<PpSectionCard>('secCard');
  protected readonly view = signal<Contact>({ phone: '082 555 0134', email: 'thandi.m@example.com' });
  protected readonly draft = signal<Contact>({ phone: '', email: '' });
  protected readonly cardEmitted = signal<Contact[]>([]);
  protected startEdit() { this.draft.set({ ...this.view() }); }
  protected saveCard() { this.cardEmitted.update((l) => [...l, { ...this.draft() }]); }
  protected cardSaved() { this.view.set({ ...this.draft() }); this.card().saved(); }
  protected cardFailed() { this.card().failed(); }
  protected cardChanged() { this.view.set({ phone: '083 444 0199', email: 't.mokoena@example.com' }); this.card().changedElsewhere(); }
  protected set(field: keyof Contact, e: Event) { this.draft.update((d) => ({ ...d, [field]: (e.target as HTMLInputElement).value })); }

  // Repeat groups
  protected readonly newPerson = (): Person => ({ name: '', phone: '' });
  protected readonly one = signal<Person[]>([{ name: 'Sipho Mokoena', phone: '' }]);
  protected readonly three = signal<Person[]>([{ name: 'Sipho Mokoena', phone: '' }, { name: 'Lerato Mokoena', phone: '' }, { name: 'Ayanda Mokoena', phone: '' }]);
  protected readonly two = signal<Person[]>([{ name: 'Sipho Mokoena', phone: '' }, { name: 'Lerato Mokoena', phone: '' }]);
  protected setPerson(p: Person, field: keyof Person, e: Event) { p[field] = (e.target as HTMLInputElement).value; }

  // Dated history
  protected readonly jobs: DatedLine[] = [
    { start: '2025-03-01', end: '2026-08-31', title: 'Junior baker', meta: 'Bakery · Hired' },
    { start: '2027-01-01', title: 'Head baker', meta: 'Bakery · Promotion' },
    { start: '2026-09-01', title: 'Baker', meta: 'Bakery · Promotion' },
  ];
  protected readonly pay: Array<DatedLine & { amount: string }> = [
    { start: '2025-03-01', end: '2026-08-31', title: 'Monthly salary', amount: 'R 19 800' },
    { start: '2026-09-01', title: 'Monthly salary', amount: 'R 24 300' },
  ];
  protected amount(line: DatedLine) { return (line as DatedLine & { amount: string }).amount; }

  // Request cards
  protected readonly requestCard = viewChild.required<PpRequestCard>('reqCard');
  protected readonly requestEmitted = signal<Array<string | { decline: string }>>([]);
  protected readonly compactEmitted = signal<string[]>([]);
  protected readonly asked = new Date(2026, 11, 10, 9, 14);
  protected readonly compactActions = ['View', 'Cancel request'];
  protected approve() { this.requestEmitted.update((l) => [...l, 'approve']); }
  protected decline(reason: string) { this.requestEmitted.update((l) => [...l, { decline: reason }]); }
  protected compact(name: string) { this.compactEmitted.update((l) => [...l, name]); }
  protected json(v: unknown[]) { return v.length ? JSON.stringify(v) : ''; }
}

interface Relative { name: string; relationship: string; phone: string }
const PEOPLE: Relative[] = [
  { name: 'Sizwe Mokoena', relationship: 'Brother', phone: '083 555 0192' },
  { name: 'Nomsa Mokoena', relationship: 'Mother', phone: '082 555 0143' },
];

/** The design system's "Emergency contacts" examples, for the parity check. */
@Component({
  selector: 'app-parity-repeat',
  imports: [...PP_ALL],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <pp-repeat-group class="pp-measure-form" item="emergency contact" label="Emergency contacts" [(items)]="list" [create]="blank" [max]="max()">
      <ng-template ppRepeatItem let-p>
        <pp-field label="Name"><input ppTextField [value]="p.name" /></pp-field>
        <pp-form-row>
          <pp-field label="Relationship"><input ppTextField [value]="p.relationship" /></pp-field>
          <pp-field label="Phone"><input ppTextField type="tel" [value]="p.phone" /></pp-field>
        </pp-form-row>
      </ng-template>
    </pp-repeat-group>`,
})
export class ParityRepeat {
  readonly count = input(1);
  readonly max = input<number>();
  protected readonly blank = (): Relative => ({ name: '', relationship: '', phone: '' });
  protected readonly list = linkedSignal<Relative[]>(() => PEOPLE.slice(0, this.count()).map((p) => ({ ...p })));
}
