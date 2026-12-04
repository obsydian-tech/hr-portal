import type { Page } from '@playwright/test';

/**
 * SITE-05 AC-4: the whole landing route under reduced motion and under `data-site-still`.
 *
 * `TRACK` (an init script) keeps a list of the page's timers, intervals, animation frames and IntersectionObservers, so the test can say what is
 * still waiting: the `__ppSiteClock` hook of the dev gallery is not on the public route, and this counts the same thing from outside the app (a
 * `DemoClock` step is a `setTimeout`, its view rule an IntersectionObserver). The test's own sampling uses the untracked originals.
 *
 * `record` samples every section of the page every 20ms while the test scrolls, and keeps for each section the states it passed through, each with
 * the time it first showed (the SITE-03/04 state fingerprint: classes, the disabled/selected/pressed/expanded/hidden flags, `--_fill`, own text).
 */

/** `at`: when the chain began. A timer set while another tracked timer runs keeps that timer's `at`, so a demo's chain of steps counts from its first step. */
type Rec = { id: number; kind: 'timeout' | 'interval'; ms: number; at: number };
type Track = {
  timers: Map<number, Rec>;
  frames: number;
  observers: Set<{ at: number; live: number }>;
  st: typeof setTimeout;
  now: () => number;
};

export const TRACK = (): void => {
  const w = window as unknown as Record<string, unknown> & Window;
  if ((w as unknown as { __s5?: Track }).__s5) return;
  const st = w.setTimeout.bind(w), ct = w.clearTimeout.bind(w), si = w.setInterval.bind(w), ci = w.clearInterval.bind(w), raf = w.requestAnimationFrame.bind(w);
  const t: Track = { timers: new Map(), frames: 0, observers: new Set(), st, now: () => performance.now() };
  (w as unknown as { __s5: Track }).__s5 = t;
  let chain: number | undefined;
  const within = (at: number, fn: TimerHandler, x: unknown[]) => {
    if (typeof fn !== 'function') return;
    const prev = chain; chain = at;
    try { (fn as (...y: unknown[]) => void)(...x); } finally { chain = prev; }
  };
  w.setTimeout = ((fn: TimerHandler, ms?: number, ...a: unknown[]) => {
    const at = chain ?? performance.now();
    const id = st((...x: unknown[]) => { t.timers.delete(id as unknown as number); within(at, fn, x); }, ms, ...a) as unknown as number;
    t.timers.set(id, { id, kind: 'timeout', ms: Number(ms) || 0, at });
    return id;
  }) as typeof setTimeout;
  w.clearTimeout = ((id?: number) => { if (id !== undefined) t.timers.delete(id); ct(id); }) as typeof clearTimeout;
  w.setInterval = ((fn: TimerHandler, ms?: number, ...a: unknown[]) => {
    const at = chain ?? performance.now();
    const id = si((...x: unknown[]) => within(at, fn, x), ms, ...a) as unknown as number;
    t.timers.set(id, { id, kind: 'interval', ms: Number(ms) || 0, at });
    return id;
  }) as typeof setInterval;
  w.clearInterval = ((id?: number) => { if (id !== undefined) t.timers.delete(id); ci(id); }) as typeof clearInterval;
  w.requestAnimationFrame = ((cb: FrameRequestCallback) => { t.frames++; return raf(cb); }) as typeof requestAnimationFrame;
  const Real = w.IntersectionObserver;
  if (Real) {
    class Counted extends Real {
      private s5 = { at: performance.now(), live: 0 };
      constructor(cb: IntersectionObserverCallback, o?: IntersectionObserverInit) { super(cb, o); t.observers.add(this.s5); }
      override observe(el: Element): void { this.s5.live++; super.observe(el); }
      override unobserve(el: Element): void { this.s5.live = Math.max(0, this.s5.live - 1); super.unobserve(el); }
      override disconnect(): void { this.s5.live = 0; super.disconnect(); }
    }
    (w as unknown as { IntersectionObserver: unknown }).IntersectionObserver = Counted;
  }
};

/** Timers still waiting whose chain began before `before` (performance.now() on the page; all when omitted), and observers still watching made before it. */
export function waiting(p: Page, before?: number): Promise<{ timers: string[]; observers: number }> {
  return p.evaluate((b) => {
    const t = (window as unknown as { __s5: Track }).__s5;
    const cut = b ?? Infinity;
    const timers = [...t.timers.values()].filter((r) => r.at < cut).map((r) => `${r.kind} ${r.ms}ms set at ${Math.round(r.at)}ms`);
    const observers = [...t.observers].filter((o) => o.at < cut && o.live > 0).length;
    return { timers, observers };
  }, before);
}
export const pageNow = (p: Page): Promise<number> => p.evaluate(() => performance.now());
/** Animation frames the page asked for in `ms` (a JavaScript loop keeps asking). */
export function framesIn(p: Page, ms: number): Promise<number> {
  return p.evaluate((ms) => new Promise<number>((ok) => { const t = (window as unknown as { __s5: Track }).__s5; const a = t.frames; t.st(() => ok(t.frames - a), ms); }), ms);
}

/** The CSS animations and transitions running on the page now (name, target, whether it loops). The typing caret blink is listed too. */
export function running(p: Page): Promise<string[]> {
  return p.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').map((a) => {
    const eff = a.effect as KeyframeEffect | null;
    const tg = eff?.target as Element | null;
    const name = (a as CSSAnimation).animationName ?? `transition ${(a as CSSTransition).transitionProperty ?? ''}`;
    return `${name} on ${tg ? `${tg.tagName.toLowerCase()}.${String(tg.className).split(' ')[0]}` : '?'}${eff?.getTiming().iterations === Infinity ? ' (loops)' : ''}`;
  }).sort());
}

export type Step = { t: number; sig: string };

/** Starts sampling every section under `main` (by id) every 20ms. `stopRecording` returns what was seen. */
export function startRecording(p: Page, ids: string[]): Promise<void> {
  return p.evaluate((ids) => {
    const t = (window as unknown as { __s5: Track }).__s5;
    const out: Record<string, { t: number; sig: string }[]> = {};
    const last: Record<string, string> = {};
    const t0 = performance.now();
    const fp = (root: Element): string => {
      let all = '';
      const walk = (el: Element) => {
        if (el.tagName.toLowerCase() === 'svg') return;
        const cls = Array.from(el.classList).filter((c) => c.startsWith('pp-') && !/^pp-icon/.test(c) && !/^pp-site-reveal/.test(c)).sort().join('.');
        const at = ['disabled', 'aria-selected', 'aria-pressed', 'aria-expanded', 'aria-hidden'].map((a) => (el.hasAttribute(a) ? `${a}=${el.getAttribute(a)}` : '')).join('');
        const fill = (el as HTMLElement).style?.getPropertyValue('--_fill') ?? '';
        const own = Array.from(el.childNodes).filter((n) => n.nodeType === 3).map((n) => (n.textContent ?? '').replace(/\s+/g, ' ').trim()).filter(Boolean).join(' ');
        all += `${el.tagName[0]}.${cls}|${at}|${fill}|${own}\n`;
        for (const c of Array.from(el.children)) walk(c);
      };
      walk(root);
      let h = 5381;
      for (let k = 0; k < all.length; k++) h = ((h << 5) + h + all.charCodeAt(k)) | 0;
      return (h >>> 0).toString(36);
    };
    const w = window as unknown as { __s5rec: { stop: boolean; out: typeof out; t0: number; end: number } };
    w.__s5rec = { stop: false, out, t0, end: 0 };
    const tick = () => {
      const now = Math.round(performance.now() - t0);
      for (const id of ids) {
        const el = document.getElementById(id);
        const s = el ? fp(el) : 'NO ELEMENT';
        if (s !== last[id]) { (out[id] ??= []).push({ t: now, sig: s }); last[id] = s; }
      }
      if (w.__s5rec.stop) { w.__s5rec.end = now; return; }
      t.st(tick, 20);
    };
    tick();
  }, ids);
}
export async function stopRecording(p: Page): Promise<{ steps: Record<string, Step[]>; end: number }> {
  return p.evaluate(() => new Promise((ok) => {
    const w = window as unknown as { __s5rec: { stop: boolean; out: Record<string, Step[]>; end: number }; __s5: Track };
    w.__s5rec.stop = true;
    w.__s5.st(() => ok({ steps: w.__s5rec.out, end: w.__s5rec.end }), 60);
  }));
}

/** Scrolls the window from the top to the bottom in steps of 60% of its height, `pause` ms apart, and stays at the bottom. */
export async function scrollThrough(p: Page, pause = 600): Promise<void> {
  const { h, vh } = await p.evaluate(() => ({ h: document.documentElement.scrollHeight, vh: innerHeight }));
  for (let y = 0; y <= h; y += Math.round(vh * 0.6)) {
    await p.evaluate((y) => window.scrollTo(0, y), y);
    await new Promise((r) => setTimeout(r, pause));
  }
  await p.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
}

/** States that last under `blink` ms on their own run may be there or not (one frame between a class and its text, a typed letter). */
export const BLINK = 250;

/**
 * Two runs of one section are the same when, from their first change, they pass through the same states in the same order, each within `tol` ms of
 * the other. A state shorter than BLINK on its own run may be missing on the other. Steps in the last second before `cut` ms (the shorter of the
 * two recordings) and after it are not judged, so a demo that loops is compared over the same span. Returns what differs (empty when they are the same).
 */
export function sameRun(a: Step[], b: Step[], tol: number, cut: number): string[] {
  const from = (s: Step[]) => (s.length < 2 ? [] : s.slice(1).map((x) => ({ t: x.t - s[1]!.t, sig: x.sig })));
  // A state's length is read on the whole run; the last second before the cut is not judged (a loop cut mid-step on one side only).
  const dur = (s: Step[]) => s.map((x, i) => ({ ...x, d: i + 1 < s.length ? s[i + 1]!.t - x.t : Infinity }));
  const trim = (s: Array<Step & { d: number }>) => s.filter((x) => x.t <= cut - 1000);
  const A = trim(dur(from(a))), B = trim(dur(from(b)));
  // Edit distance on the states only: dropping a blink costs nothing, dropping a held state costs 1, equal states pair up.
  const n = A.length, m = B.length;
  const INF = 1e9;
  const cost: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(INF));
  cost[n]![m] = 0;
  const dropA = (i: number) => (A[i]!.d < BLINK ? 0 : 1);
  const dropB = (j: number) => (B[j]!.d < BLINK ? 0 : 1);
  for (let i = n; i >= 0; i--) for (let j = m; j >= 0; j--) {
    if (i === n && j === m) continue;
    let c = INF;
    if (i < n) c = Math.min(c, cost[i + 1]![j]! + dropA(i));
    if (j < m) c = Math.min(c, cost[i]![j + 1]! + dropB(j));
    if (i < n && j < m && A[i]!.sig === B[j]!.sig) c = Math.min(c, cost[i + 1]![j + 1]!);
    cost[i]![j] = c;
  }
  if (cost[0]![0] === 0) {
    // Timing: walk one such pairing; each paired state must show within `tol` ms of its partner, counted from the pair before it (a long loop
    // drifts a little on a busy machine, so the times are judged step by step, not from the start).
    const late: string[] = [];
    let i = 0, j = 0, pa = 0, pb = 0;
    while (i < n || j < m) {
      if (i < n && j < m && A[i]!.sig === B[j]!.sig && cost[i + 1]![j + 1] === 0) {
        const gap = (A[i]!.t - pa) - (B[j]!.t - pb);
        if (Math.abs(gap) > tol) late.push(`${A[i]!.sig} at ${A[i]!.t}ms against ${B[j]!.t}ms: ${Math.round(gap)}ms apart from the step before`);
        pa = A[i]!.t; pb = B[j]!.t; i++; j++;
      } else if (i < n && dropA(i) === 0 && cost[i + 1]![j] === 0) i++;
      else j++;
    }
    return late.slice(0, 3);
  }
  // Explain: walk the held states of each side and name the first that has no partner in time.
  const held = (s: typeof A) => s.filter((x) => x.d >= BLINK);
  const ha = held(A), hb = held(B);
  const out: string[] = [`${ha.length} held states against ${hb.length}`];
  for (let i = 0; i < Math.max(ha.length, hb.length) && out.length < 4; i++) {
    const x = ha[i], y = hb[i];
    if (!x || !y || x.sig !== y.sig || Math.abs(x.t - y.t) > tol) out.push(`#${i}: ${x ? `${x.sig} at ${x.t}ms` : 'none'} against ${y ? `${y.sig} at ${y.t}ms` : 'none'}`);
  }
  return out;
}
