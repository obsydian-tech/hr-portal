import { TestBed } from '@angular/core/testing';
import { HelpDeskSettingsService, type Found } from '../../core/help-desk-settings.service';
import { PersonSearch } from './person-search';

/** An input event made by the page's own document, so it is the right kind in every test worker. */
const typed = (el: HTMLElement) => { const e = el.ownerDocument.createEvent('Event'); e.initEvent('input', true, false); return e; };

const lerato = { person_id: 'lerato-a', name: 'Lerato Dlamini', job_title: 'Payroll', department: 'Finance', sign_in: true } as Found;

describe('PersonSearch (who answers a topic)', () => {
  it('forgets the picked person as soon as someone types over the name, so Save cannot keep the earlier person', async () => {
    TestBed.configureTestingModule({ providers: [{ provide: HelpDeskSettingsService, useValue: { find: async () => [lerato] } }] });
    const fixture = TestBed.createComponent(PersonSearch);
    const picks: (Found | null)[] = [];
    fixture.componentInstance.picked.subscribe((p) => picks.push(p));
    fixture.detectChanges();
    await fixture.whenStable();

    const box = fixture.nativeElement.querySelector('input') as HTMLInputElement;
    expect(box).toBeTruthy();
    box.value = 'Siz';
    box.dispatchEvent(typed(box));
    fixture.detectChanges();

    expect(picks.at(-1)).toBeNull();
  });
});
