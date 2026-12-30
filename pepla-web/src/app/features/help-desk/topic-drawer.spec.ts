import { TestBed } from '@angular/core/testing';
import { HelpDeskSettingsService, type Setting, type Topic } from '../../core/help-desk-settings.service';
import { TopicDrawer } from './topic-drawer';

/** An input event made by the page's own document, so it is the right kind in every test worker. */
const typed = (el: HTMLElement) => { const e = el.ownerDocument.createEvent('Event'); e.initEvent('input', true, false); return e; };

const topic: Topic = { id: 't-pay', name: 'Pay', shown: true, reply_days: 7, answerers: [], extra_questions: [] };
const setting: Setting<{ topics: Topic[] }> = { version: 3, value: { topics: [topic] }, saved_at: null, saved_by_name: null };

async function open() {
  const saves: unknown[] = [];
  TestBed.configureTestingModule({ providers: [{ provide: HelpDeskSettingsService, useValue: { save: async (_w: string, _v: number, value: unknown) => { saves.push(value); return { ok: true }; } } }] });
  const fixture = TestBed.createComponent(TopicDrawer);
  fixture.componentRef.setInput('topic', topic);
  fixture.componentRef.setInput('setting', setting);
  fixture.componentRef.setInput('groups', []);
  const saved: unknown[] = [];
  fixture.componentInstance.saved.subscribe(() => saved.push(1));
  for (let i = 0; i < 3; i++) { fixture.detectChanges(); await fixture.whenStable(); }
  const root = document.body;
  const days = [...root.querySelectorAll('input')].find((i) => i.getAttribute('inputmode') === 'numeric') as HTMLInputElement;
  const save = [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Save') as HTMLButtonElement;
  const type = async (text: string) => { days.value = text; days.dispatchEvent(typed(days)); save.click(); fixture.detectChanges(); await fixture.whenStable(); };
  return { saves, saved, type };
}

describe('TopicDrawer, "Reply within"', () => {
  for (const text of ['abc', '5 days', '2,5']) {
    it(`does not save "${text}" as "no time of its own": nothing is sent, the drawer stays open`, async () => {
      const { saves, saved, type } = await open();
      await type(text);
      expect(saves).toEqual([]);
      expect(saved).toEqual([]);
    });
  }
  it('still saves a whole number of days', async () => {
    const { saves, saved, type } = await open();
    await type('5');
    expect(saves.length).toBe(1);
    expect((saves[0] as { topics: Topic[] }).topics[0].reply_days).toBe(5);
    expect(saved.length).toBe(1);
  });
});
