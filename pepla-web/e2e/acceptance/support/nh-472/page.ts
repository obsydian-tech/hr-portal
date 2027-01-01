import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { BrowserContext, Locator, Page } from '@playwright/test';
import { ON_DEV, expect } from '../fixtures';
import { REPO } from '../infra-harness';
import { COMPANY, P, enter, test as desk, type Person, type World } from '../nh-459/world';
import { REGISTER, type Played, type Step as AnyStep } from '../nh-466/world';
import { FOLK as THEIRS, Server as Base, card, fits, h1, hop, inOrder, list as choice, main, press, readable, squeeze, table, tab, tappable, textOf, words } from '../nh-466/page';
import { watchErrors } from '../rec-ui/harness';
import { A, KAGISO, NOMSA, NOW, PLAYER, THABO, WHO, ZINHLE, copy, here, like, theStory, type Row, type Step } from './world';

/**
 * NH-472 (HD-15) step A · Questions, Private matters and Open to staff: the words, the people and the server behind the pages (nh-472-page.spec.ts).
 * As NH-466's pages, they talk to the REAL helpDeskHr of this tree beside the browser, on this card's player, so a leaver is made by the event itself.
 * It is Monday 11 January 2027, 09:14 in South Africa. Every person, company and word is invented.
 */
export { COMPANY, P, card, choice, fits, h1, hop, inOrder, main, press, readable, squeeze, tab, table, tappable, textOf, words };

// ---------------------------------------------------------------- the words
type Place = 'first' | 'second';
const only = (place: Place, ccma: boolean) => `employees see only the ${place === 'first' ? 'second' : 'first'} person${ccma ? ' and the CCMA' : ''}.`;
export const W = {
  wrong: 'Something went wrong', again: 'Try again', failed: 'This could not be saved. Your changes are still here. Try again.', nobody: 'Nobody yet',
  /** As drawn. */
  back: { heading: '2 questions came back to the list', line: 'Zinhle Mthembu was answering them and left on 8 January 2027. Choose who answers them now.' },
  leaves: { heading: 'Kagiso Molefe leaves on 31 January 2027', line: 'Choose another second person before then. If nobody is named, employees see only the first person and the CCMA.' },
  /** The words Iggie has not seen yet (W-1 to W-7 and W-14, rule 7(a)). They stand here only, so a later change is one line. */
  W1: { heading: '1 question came back to the list', line: (n: string, d: string) => `${n} was answering it and left on ${d}. Choose who answers it now.`, one: (n: string) => `${n} was answering it and has left. Choose who answers it now.`, many: (n: string) => `${n} was answering them and has left. Choose who answers them now.` },
  W2: { heading: (n: string, d: string) => `${n} left on ${d}`, none: (n: string) => `${n} has left`, line: (p: Place, ccma = true) => `Choose another ${p} person. E${only(p, ccma).slice(1)}` },
  W3: (p: Place, ccma = true) => `Choose another ${p} person before then. If nobody is named, ${only(p, ccma)}`,
  W4: { heading: (n: string) => `${n} is now in HR`, line: 'Choose another person. At least one must be outside HR.' },
  W5: { heading: (n: string) => `${n} cannot sign in`, line: 'Choose another person.' },
  W6: { card: 'Questions nobody can open', line: 'Everyone who could open them has left or cannot sign in. Choose who in HR may open each one.', row: (d: string) => `Asked on ${d}`, field: 'Who in HR', save: 'Save changes' },
  W7: (d: string) => `A question asked on ${d} can only be opened by the person who asked it. Say who answers that topic, or give someone else the HR role.`,
  W14: 'Nobody in HR can sign in. Give someone the HR role first.',
  /** NH-470's own, which stand aside where a notice says the same. */
  theirs: { gone: /can no longer be one of the two/, outside: 'One of them must be outside HR.', by: (n: string, d: string) => `Confirmed by ${n}, ${d}` },
} as const;
export const AT = { questions: '/help-desk/questions', private: '/help-desk/settings/private', open: '/help-desk/settings/open' } as const;
const TITLE = { questions: 'Questions', private: 'Private matters', open: 'Open the help desk to staff' } as const;

// ---------------------------------------------------------------- people
const NAMES: Record<string, [string, string]> = { [ZINHLE]: ['Zinhle', 'Mthembu'], [NOMSA]: ['Nomsa', 'Dube'], [THABO]: ['Thabo', 'Mahlangu'], [KAGISO]: ['Kagiso', 'Molefe'], 'admin-a': ['Hennie', 'Steyn'] };
export const named = (id: string, more: Record<string, unknown> = {}): Row => like(id, { first_name: NAMES[id]![0], last_name: NAMES[id]![1], ...more });
export const FOLK: Row[] = [...THEIRS.filter((r) => r['person_id'] !== 'manager-a'), ...Object.keys(NAMES).map((id) => named(id)), here('hr-a', { first_name: 'Nandi', last_name: 'Buthelezi', job_title: 'Job of hr-a', work_email: 'hr-a@nh472.example' })];
const nameIn = (id: string) => (id === 'hr-a' ? 'Nandi Buthelezi' : NAMES[id]!.join(' '));
export const twin = (id: string, in_hr: boolean, more: Record<string, unknown> = {}) => copy(id, in_hr, { name: nameIn(id), ...more });

// ---------------------------------------------------------------- the server behind the pages
type User = { sub: string; email: string; groups: string[]; enabled?: boolean };
export class Server extends Base {
  begin(rows: Row[], people: Row[] = [], users?: User[]): void {
    const me = this as any;
    me.child = spawn(process.execPath, ['--no-warnings', '--import', REGISTER, PLAYER, '--live'], { cwd: REPO, stdio: ['pipe', 'pipe', 'inherit'] });
    me.lines = createInterface({ input: me.child.stdout })[Symbol.asyncIterator]();
    me.child.stdin.on('error', () => undefined);
    me.child.stdin.write(`${JSON.stringify({ ...theStory(rows, [...FOLK, ...people]), ...(users ? { users } : {}) })}\n`);
  }
  /** Work without a caller, as at night. */
  async night(step: Step): Promise<Played> { const r = await this.ask(step as AnyStep); expect(r.threw, 'the work of the night ends well').toBeUndefined(); return r; }
  async rowsAre(put: Row[]): Promise<void> { await this.ask({ put: { core_people: put } } as unknown as AnyStep); }
  override async install(context: BrowserContext): Promise<void> {
    await super.install(context);
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, OPTIONS', 'cache-control': 'no-store', 'content-type': 'application/json' };
    await context.route((u) => u.pathname.endsWith('/v1/admin/company/details'), (r) => (r.request().method() === 'OPTIONS' ? r.fulfill({ status: 204, headers })
      : r.fulfill({ status: 200, headers, body: JSON.stringify({ details: { name: COMPANY, country: 'ZA', registration_number: null, address: null, size: null }, version: 1, history: [] }) })));
  }
}
export const test = desk.extend<{ s: Server }>({
  s: async ({ w, page }, use) => {
    if (ON_DEV) return use(null as unknown as Server);
    const s = new Server();
    await s.install(w.page.context());
    const errors = watchErrors(page);
    await use(s);
    s.stop();
    if (test.info().status !== 'passed') return;
    expect(errors, 'nothing goes wrong in the page').toEqual([]);
    expect(s.strange, 'only calls the function has').toEqual([]);
  },
});
/** Signs somebody in (HR for Questions, an Administrator for the settings) and opens the page once the night's work is done. */
export async function go(w: World, s: Server, which: keyof typeof AT, rows: Row[], o: { people?: Row[]; users?: User[]; night?: Step[]; as?: Person; before?: () => void } = {}): Promise<void> {
  s.begin(rows, o.people, o.users);
  for (const step of o.night ?? []) await s.night(step);
  s.me = which === 'questions' ? WHO.hr : WHO.admin;
  w.desk.mode = { answers: true };
  await enter(w, o.as ?? (which === 'questions' ? P.hr : P.admin));
  await w.page.clock.setFixedTime(NOW);
  s.calls.length = 0;
  o.before?.();
  await hop(w.page, AT[which]);
  await expect(w.page).toHaveURL(AT[which]);
  await expect(h1(w.page)).toHaveText(TITLE[which]);
}
/** Leaves the page and comes back to it, as a person does. */
export async function reopen(page: Page, which: keyof typeof AT): Promise<void> {
  await hop(page, which === 'questions' ? '/help-desk/answers' : AT[which === 'open' ? 'private' : 'open']);
  await expect(h1(page)).not.toHaveText(TITLE[which]);
  await hop(page, AT[which]);
  await expect(h1(page)).toHaveText(TITLE[which]);
}

// ---------------------------------------------------------------- the page
/** One message: the smallest box on the page that holds exactly this heading and this line, in this order. */
export async function message(page: Page, heading: string, line: string, what = heading): Promise<Locator> {
  const box = main(page).locator('*').filter({ has: words(page.locator('*'), heading) }).filter({ has: words(page.locator('*'), line) }).last();
  await expect(box, `${what}: "${heading}" with "${line}"`).toBeVisible();
  expect(await textOf(box), `${what}: nothing else in it`).toBe(`${heading} ${line}`);
  return box;
}
/** The part of the stuck questions about the question of this day. */
export const stuckOn = (page: Page, day: string): Locator => card(page, W.W6.card).locator('*').filter({ has: words(page.locator('*'), W.W6.row(day)) }).filter({ has: page.getByRole('button', { name: W.W6.save, exact: true }) }).last();
export const tick = (l: Locator, name: string): Locator => l.getByRole('checkbox', { name, exact: true });
export { A };
