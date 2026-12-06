import type { EngineContext } from '../learn.engines';

/** the kit's `site-platform.js`, step for step, for the four Platform demos. */
export type PlatEngine = 'mod' | 'tpl' | 'hol' | 'roles';

const ON = 'pp-site-state__item--on';
const $ = <T extends HTMLElement = HTMLElement>(s: string, r: ParentNode): T => r.querySelector<T>(s)!;
const $$ = <T extends HTMLElement = HTMLElement>(s: string, r: ParentNode): T[] => Array.from(r.querySelectorAll<T>(s));
function setState(stack: Element, key: string): void {
  $$('.pp-site-state__item', stack).forEach((i) => {
    const on = i.getAttribute('data-state') === key;
    i.classList.toggle(ON, on);
    if (on) i.removeAttribute('aria-hidden'); else i.setAttribute('aria-hidden', 'true');
  });
}
const stepIn = (e: Element, on?: boolean): void => { e.classList.toggle('pp-site-step--in', on !== false); };
const live = (sec: HTMLElement): void => sec.setAttribute('data-site-live', '');
const again = (sec: HTMLElement): HTMLElement => $('.pp-site-demo__again', sec);
const regain = new WeakSet<HTMLElement>();
const showAgain = (sec: HTMLElement, on: boolean): void => {
  const b = again(sec);
  b.classList.toggle('pp-site-demo__again--in', on);
  if (on && regain.has(sec)) { regain.delete(sec); b.focus({ preventScroll: true }); }
};
const flip = (row: HTMLElement, on: boolean): void => { $<HTMLInputElement>('.pp-toggle__input', row).checked = on; setState($('.pp-site-state', row), on ? 'on' : 'off'); };

function mod({ sec, clock, on, start }: EngineContext): void {
  const rows = $$('.pp-site-modules__row[data-m]', sec), chips = $$('.pp-site-sidebar__item--module', sec), l = $('.pp-site-log', sec);
  const play = () => {
    live(sec); clock.stop(); rows.forEach((r) => flip(r, false)); chips.forEach((c) => c.classList.toggle('pp-site-sidebar__item--in', false)); stepIn(l, false); showAgain(sec, false);
    rows.forEach((r, i) => clock.at(800 + i * 900, () => { flip(r, true); chips[i]!.classList.add('pp-site-sidebar__item--in'); }));
    clock.at(800 + rows.length * 900 + 200, () => { stepIn(l); showAgain(sec, true); });
  };
  on(again(sec), 'click', () => { regain.add(sec); play(); });
  start(play);
}

function list({ sec, clock, on, start }: EngineContext, gap: number, end: number): void {
  const rows = $$('.pp-site-list__row', sec), l = $('.pp-site-log', sec), last = rows.length - 1;
  const play = () => {
    live(sec); clock.stop(); [...rows, l].forEach((e) => stepIn(e, false)); showAgain(sec, false);
    rows.forEach((r, i) => clock.at(500 + i * gap + (i === last ? 900 : 0), () => stepIn(r)));
    clock.at(end, () => { stepIn(l); showAgain(sec, true); });
  };
  on(again(sec), 'click', () => { regain.add(sec); play(); });
  start(play);
}
const tpl = (c: EngineContext): void => list(c, 450, 4000);
const hol = (c: EngineContext): void => list(c, 500, 3800);

const ROLES: Array<[string, string, Array<[string, string | null, string]>]> = [
  ['Administrator', 'Sets up the company, users and roles.', [['Settings and users', 'success', 'Full'], ['All modules switched on', 'success', 'Full'], ['Audit log', 'success', 'View']]],
  ['HR', 'Runs people processes across the modules.', [['All employee records', 'success', 'Full'], ['Recruitment, Onboarding, Leave, Compliance', 'success', 'Full'], ['Salary and ID details', 'warning', 'Hidden, each Show logged']]],
  ['Manager', 'Looks after a team.', [['Team members’ records', 'success', 'Team only'], ['Leave requests', 'success', 'Approve'], ['Salary and ID details', null, 'Not shown']]],
  ['Employee', 'Looks after their own record.', [['Own record', 'success', 'View'], ['Leave requests', 'success', 'Request'], ['Other employees', null, 'Not shown']]],
  ['Guest', 'Sees only what they are given.', [['Items shared with them', 'success', 'View'], ['Employee records', null, 'Not shown'], ['Settings', null, 'Not shown']]],
];
/** Roles: the buttons cycle every 3.2s from 2.6s after the demo is seen; a press stops the cycle for good. No Play again. */
function roles({ sec, clock, on, start }: EngineContext): void {
  const btns = $$('.pp-site-slot', sec), n = $('.pp-site-roles__name', sec), p = $('.pp-site-roles__text', sec), acc = $('.pp-site-roles__access', sec);
  let auto = true, i = 0, started = false;
  const show = (k: number) => {
    btns.forEach((b, j) => b.setAttribute('aria-pressed', String(j === k)));
    const r = ROLES[k]!; n.textContent = r[0]; p.textContent = r[1]; acc.textContent = '';
    r[2].forEach((x) => {
      const d = document.createElement('div'), a = document.createElement('span'), s = document.createElement('span');
      d.className = 'pp-site-roles__item'; a.textContent = x[0]; s.className = 'pp-site-status' + (x[1] ? ' pp-site-status--' + x[1] : ''); s.textContent = x[2];
      d.appendChild(a); d.appendChild(s); acc.appendChild(d);
    });
  };
  const cycle = () => { if (!auto) return; i = (i + 1) % ROLES.length; show(i); clock.at(3200, cycle); };
  btns.forEach((b) => on(b, 'click', () => { auto = false; clock.stop(); show(+b.getAttribute('data-r')!); }));
  live(sec);
  start(() => { if (started) return; started = true; clock.at(2600, cycle); });
}

export const PLAT_ENGINES: Record<PlatEngine, (c: EngineContext) => void> = { mod, tpl, hol, roles };
