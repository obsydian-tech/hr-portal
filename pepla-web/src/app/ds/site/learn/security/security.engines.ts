import type { EngineContext } from '../learn.engines';

/**
 * What moves in the Security page's five demos: approvals, the audit trail, hidden data, POPIA consent and data in South Africa. Each engine is the kit's preview
 * script for that demo (`scripts/preview/site-security.js`), step for step and with the same times, written against the panel's markup: the design system's classes
 * carry the look and an engine only sets them. The demo section (`PpSecDemo`) starts one when it comes into view and Play again restarts it. Spec: SITE-13.
 * Timings are the approved page's; do not retime them. Each demo runs once and has a Play again; none loops.
 */
export type SecEngine = 'appr' | 'audit' | 'mask' | 'consent' | 'res';

const ON = 'pp-site-state__item--on';
const $ = <T extends HTMLElement = HTMLElement>(s: string, r: ParentNode): T => r.querySelector<T>(s)!;
const $$ = <T extends HTMLElement = HTMLElement>(s: string, r: ParentNode): T[] => Array.from(r.querySelectorAll<T>(s));

/** Moves the current state of a stack of states. */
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
/** Sections whose Play again was pressed: the button hides while the demo plays, so focus goes back to it when it returns. */
const regain = new WeakSet<HTMLElement>();
const showAgain = (sec: HTMLElement, on: boolean): void => {
  const b = again(sec);
  b.classList.toggle('pp-site-demo__again--in', on);
  if (on && regain.has(sec)) { regain.delete(sec); b.focus({ preventScroll: true }); }
};

/** Approvals: Batsi's reminder and an API write wait; a person approves, and the log line records it. Approve by hand approves 0.3s later and stops the run. */
function appr({ sec, clock, on, start }: EngineContext): void {
  const items = $$('.pp-site-queue__item', sec), s = $('.pp-site-queue__item--agent .pp-site-state', sec), d = $('.pp-site-approval__decide', sec), ok = $('.pp-button--primary', d), l = $('.pp-site-approval__log', sec);
  const DONE = 'pp-site-approval__decide--done';
  const reset = () => { clock.stop(); [...items, d, l].forEach((e) => stepIn(e, false)); d.classList.remove(DONE); ok.classList.remove('pp-button--pressed'); setState(s, 'wait'); showAgain(sec, false); };
  const approve = () => {
    if (d.classList.contains(DONE)) return;
    clock.stop(); ok.classList.add('pp-button--pressed');
    clock.at(300, () => { d.classList.add(DONE); setState(s, 'done'); stepIn(l); showAgain(sec, true); });
  };
  const play = () => {
    live(sec); reset();
    clock.at(500, () => stepIn(items[0]!));
    clock.at(1400, () => stepIn(items[1]!));
    clock.at(2300, () => stepIn(d));
    clock.at(4800, approve);
  };
  on(ok, 'click', approve);
  on(again(sec), 'click', () => { regain.add(sec); play(); });
  start(play);
}

/** Audit trail: the page holds every row once; the engine takes them out and adds them back, six entries 0.7s apart. Export to CSV has no handler (spec decision 7). */
function audit({ sec, clock, on, start }: EngineContext): void {
  const list = $('.pp-site-audit__list', sec), tpl = $$('.pp-site-audit__row', list).map((r) => r.cloneNode(true) as HTMLElement);
  const play = () => {
    live(sec); clock.stop(); list.textContent = ''; showAgain(sec, false);
    tpl.forEach((t, i) => clock.at(500 + i * 700, () => { const r = t.cloneNode(true) as HTMLElement; r.classList.add('pp-site-audit__row--new'); list.appendChild(r); }));
    clock.at(500 + tpl.length * 700 + 300, () => showAgain(sec, true));
  };
  on(again(sec), 'click', () => { regain.add(sec); play(); });
  start(play);
}

const NOTE = 'Each Show is logged. Values hide again after 2 minutes.';

/** Hidden data: Show is pressed, the ID number shows, the view is logged, and it hides again. Show by hand shows at once and stops the run; Hide hides and shows Play again. */
function mask({ sec, clock, on, start }: EngineContext): void {
  const box = $('.pp-site-hidden', sec), val = $('.pp-site-hidden__value', box), btn = $('.pp-button', box), note = $('.pp-site-hidden__note', box), copies = $$('.pp-site-hidden__copy', val), l = $('.pp-site-hidden__log', sec);
  const set = (shown: boolean) => {
    val.classList.toggle('pp-site-hidden__value--shown', shown);
    copies[0]!.setAttribute('aria-hidden', String(shown)); copies[1]!.setAttribute('aria-hidden', String(!shown));
    btn.textContent = shown ? 'Hide' : 'Show';
  };
  const isShown = () => val.classList.contains('pp-site-hidden__value--shown');
  const hide = () => { set(false); note.textContent = `Hidden again. ${NOTE}`; showAgain(sec, true); };
  const reveal = () => { set(true); note.textContent = 'Shown to Jane Smith. Logged at 09:45.'; stepIn(l); clock.at(2800, hide); };
  const press = () => { btn.classList.remove('pp-button--pressed'); void btn.offsetWidth; btn.classList.add('pp-button--pressed'); clock.at(400, reveal); };
  const play = () => {
    live(sec); clock.stop(); set(false); btn.classList.remove('pp-button--pressed'); note.textContent = NOTE; stepIn(l, false); showAgain(sec, false);
    clock.at(1600, press);
  };
  on(btn, 'click', () => { clock.stop(); if (isShown()) { hide(); return; } reveal(); });
  on(again(sec), 'click', () => { regain.add(sec); play(); });
  start(play);
}

/** POPIA consent: agreed, then the upload unlocks and the document is uploaded. */
function consent({ sec, clock, on, start }: EngineContext): void {
  const c = $('.pp-site-consent', sec), up = $('.pp-site-consent__upload', sec), words = $('.pp-site-state--start', up), st = $('.pp-site-state:not(.pp-site-state--start)', up), l = $('.pp-site-consent__log', sec);
  const reset = () => { clock.stop(); c.classList.remove('pp-site-consent--agreed'); up.classList.add('pp-site-consent__upload--locked'); setState(words, 'locked'); setState(st, 'locked'); stepIn(l, false); showAgain(sec, false); };
  const play = () => {
    live(sec); reset();
    clock.at(1400, () => { c.classList.add('pp-site-consent--agreed'); stepIn(l); });
    clock.at(2400, () => { up.classList.remove('pp-site-consent__upload--locked'); setState(st, 'ready'); });
    clock.at(4000, () => { setState(words, 'done'); setState(st, 'done'); showAgain(sec, true); });
  };
  on(again(sec), 'click', () => { regain.add(sec); play(); });
  start(play);
}

/** Data in South Africa: what is stored there, one row after another. */
function res({ sec, clock, on, start }: EngineContext): void {
  const rows = $$('.pp-site-residency__row', sec);
  const play = () => {
    live(sec); clock.stop(); rows.forEach((r) => stepIn(r, false)); showAgain(sec, false);
    rows.forEach((r, i) => clock.at(600 + i * 600, () => stepIn(r)));
    clock.at(600 + rows.length * 600 + 200, () => showAgain(sec, true));
  };
  on(again(sec), 'click', () => { regain.add(sec); play(); });
  start(play);
}

export const SEC_ENGINES: Record<SecEngine, (c: EngineContext) => void> = { appr, audit, mask, consent, res };
