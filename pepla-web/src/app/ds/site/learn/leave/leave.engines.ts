import type { EngineContext } from '../learn.engines';

/**
 * What moves in the Leave page's four demos: leave types, the phone request, the approval and the calendar with the balance. Each engine is the kit's preview
 * script for that demo (`scripts/preview/site-leave.js`), step for step and with the same times.
 */
export type LeaveEngine = 'types' | 'req' | 'appr' | 'bal';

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

/** Leave types appear one by one, then a company type is added. */
function types({ sec, clock, on, start }: EngineContext): void {
  const rows = $$('.pp-site-demo__row', sec);
  const reset = () => { clock.stop(); rows.forEach((r) => stepIn(r, false)); showAgain(sec, false); };
  const play = () => {
    live(sec); reset();
    rows.forEach((r, i) => clock.at(500 + i * 500 + (i === 4 ? 700 : 0), () => stepIn(r)));
    clock.at(4200, () => showAgain(sec, true));
  };
  on(again(sec), 'click', () => { regain.add(sec); play(); });
  start(play);
}

/** The phone request: fields fill, the days are counted, the request is sent. */
function req({ sec, clock, on, start }: EngineContext): void {
  const flds = $$('.pp-site-request__field', sec), count = $('.pp-site-request__count', sec), sub = $<HTMLButtonElement>('.pp-site-request__submit', sec), toast = $('.pp-site-request__toast', sec);
  const ON_F = 'pp-site-request__field--on', SET_F = 'pp-site-request__field--set';
  const reset = () => { clock.stop(); flds.forEach((f) => { f.classList.remove(ON_F); f.classList.remove(SET_F); }); count.classList.remove('pp-site-request__count--on'); sub.disabled = false; sub.classList.remove('pp-site-request__submit--press'); toast.classList.remove('pp-site-request__toast--on'); showAgain(sec, false); };
  const sent = () => { sub.disabled = true; flds.forEach((f) => { f.classList.remove(ON_F); f.classList.add(SET_F); }); count.classList.add('pp-site-request__count--on'); toast.classList.add('pp-site-request__toast--on'); showAgain(sec, true); };
  const set = (f: HTMLElement) => { f.classList.remove(ON_F); f.classList.add(SET_F); };
  const play = () => {
    live(sec); reset();
    [0, 1, 2].forEach((i) => clock.at(500 + i * 700, () => { if (i) set(flds[i - 1]!); flds[i]!.classList.add(ON_F); }));
    clock.at(2700, () => { set(flds[2]!); count.classList.add('pp-site-request__count--on'); });
    clock.at(3700, () => { sub.classList.add('pp-site-request__submit--press'); clock.at(300, sent); });
  };
  on(sub, 'click', () => { if (sub.disabled) return; clock.stop(); sent(); });
  on(again(sec), 'click', () => { regain.add(sec); play(); });
  start(play);
}

/** Approval: waiting, Batsi reminds, the line manager approves (or declines). */
function appr({ sec, clock, on, start }: EngineContext): void {
  const s = $('.pp-site-demo__top > .pp-site-state', sec), n = $('.pp-site-suggest', sec), d = $('.pp-site-approval__decide', sec), ok = $<HTMLButtonElement>('.pp-button--primary', d), no = $<HTMLButtonElement>('.pp-button--default', d), l = $('.pp-site-approval__log', sec);
  const DONE = 'pp-site-approval__decide--done';
  const reset = () => { clock.stop(); setState(s, 'none'); stepIn(n, false); stepIn(l, false); d.classList.remove(DONE); ok.disabled = true; no.disabled = true; ok.classList.remove('pp-button--pressed'); showAgain(sec, false); };
  const approve = () => { if (d.classList.contains(DONE)) return; clock.stop(); ok.classList.add('pp-button--pressed'); clock.at(300, () => { d.classList.add(DONE); setState(s, 'done'); stepIn(l); showAgain(sec, true); }); };
  const play = () => {
    live(sec); reset();
    clock.at(700, () => { setState(s, 'wait'); ok.disabled = false; no.disabled = false; });
    clock.at(2300, () => stepIn(n));
    clock.at(5200, approve);
  };
  on(ok, 'click', approve);
  on(no, 'click', () => { if (no.disabled || d.classList.contains(DONE)) return; clock.stop(); ok.disabled = true; no.disabled = true; setState(s, 'no'); showAgain(sec, true); });
  on(again(sec), 'click', () => { regain.add(sec); play(); });
  start(play);
}

/** Calendar and balance: the days are requested, then approved, and the balance counts down. */
function bal({ sec, clock, on, start }: EngineContext): void {
  const days = $$('.pp-site-calendar__layer--approved', sec).map((e) => e.parentElement!), numEl = $('.pp-site-balance__num', sec), fill = $('.pp-site-balance__fill', sec);
  const REQ = 'pp-site-calendar__day--requested', APP = 'pp-site-calendar__day--approved', FLASH = 'pp-site-balance__num--flash';
  const setBal = (v: number) => { numEl.children[0]!.textContent = `${v} days`; numEl.children[1]!.textContent = `${v} days`; fill.style.setProperty('--_fill', String(v / 15)); };
  const reset = () => { clock.stop(); days.forEach((e) => { e.classList.remove(REQ); e.classList.remove(APP); }); numEl.classList.remove(FLASH); setBal(15); showAgain(sec, false); };
  const play = () => {
    live(sec); reset();
    days.forEach((e, i) => clock.at(800 + i * 180, () => e.classList.add(REQ)));
    clock.at(2800, () => {
      days.forEach((e) => { e.classList.remove(REQ); e.classList.add(APP); });
      numEl.classList.add(FLASH);
      let v = 15;
      const dn = () => { if (v <= 11) { showAgain(sec, true); return; } v--; setBal(v); clock.at(220, dn); };
      dn();
    });
  };
  on(again(sec), 'click', () => { regain.add(sec); play(); });
  start(play);
}

export const LEAVE_ENGINES: Record<LeaveEngine, (c: EngineContext) => void> = { types, req, appr, bal };

/** Under `data-site-still`: the end of each run, as the kit's own run leaves it (the marks the run sets that the kit's resting markup does not have). */
export function stillEnd(engine: LeaveEngine, sec: HTMLElement): void {
  if (engine === 'req') sec.querySelector('.pp-site-request__submit')?.classList.add('pp-site-request__submit--press');
  if (engine === 'appr') sec.querySelector('.pp-site-approval__decide .pp-button--primary')?.classList.add('pp-button--pressed');
  if (engine === 'bal') sec.querySelector<HTMLElement>('.pp-site-balance__fill')?.style.setProperty('--_fill', String(11 / 15));
}
