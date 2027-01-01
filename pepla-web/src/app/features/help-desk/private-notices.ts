import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { Notice } from '../../core/help-desk-settings.service';
import { PpSectionMessage } from '../../ds';
import { closedDay } from './question-parts';

/** NH-472: what an Administrator should know about the two people for private matters, on "Private matters" and on "Open to staff". */
@Component({
  selector: 'app-hd-private-notices',
  imports: [PpSectionMessage],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'pp-stack pp-gap-200' },
  template: `@for (n of notices(); track n.person_id) { <pp-section-message tone="warning" [heading]="title(n)" [level]="2">{{ line(n) }}</pp-section-message> }`,
})
export class PrivateNotices {
  readonly notices = input.required<Notice[]>();
  /** Employees are shown the CCMA too. */
  readonly ccma = input(false);
  protected title(n: Notice): string {
    const day = closedDay(n.on);
    switch (n.code) {
      case 'LEAVES': return `${n.name} leaves on ${day}`;
      case 'LEFT': return day ? `${n.name} left on ${day}` : `${n.name} has left`;
      case 'JOINED_HR': return `${n.name} is now in HR`;
      default: return `${n.name} cannot sign in`;
    }
  }
  protected line(n: Notice): string {
    if (n.code === 'JOINED_HR') return 'Choose another person. At least one must be outside HR.';
    if (n.code === 'NO_SIGN_IN') return 'Choose another person.';
    const seen = `only the ${n.place === 'first' ? 'second' : 'first'} person${this.ccma() ? ' and the CCMA' : ''}.`;
    return n.code === 'LEAVES' ? `Choose another ${n.place} person before then. If nobody is named, employees see ${seen}` : `Choose another ${n.place} person. Employees see ${seen}`;
  }
}
