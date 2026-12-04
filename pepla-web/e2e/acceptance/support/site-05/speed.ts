import type { Browser } from '@playwright/test';

/**
 * SITE-05 AC-5 and the dev test: largest contentful paint and cumulative layout shift of `/` at 390 wide, in the spec's profile (decision 5):
 * Chromium, 390x844, CPU slowed 4x, network 1.6 Mbit/s down, 750 kbit/s up, 150 ms round trip, nothing cached. Median of five fresh loads.
 * Both numbers come from the page's own PerformanceObserver (buffered), read 3 s after the load settles and before any input. CLS is the
 * largest session window (shifts under 1 s apart, a window at most 5 s), as browsers report it.
 */
export const PROFILE = { width: 390, height: 844, cpu: 4, down: (1.6 * 1024 * 1024) / 8, up: (750 * 1024) / 8, latency: 150 };

export type Vitals = { lcp: number; cls: number; lcpElement: string };

const OBSERVE = () => {
  const w = window as unknown as { __s5v: { lcp: number; el: string; shifts: Array<{ t: number; v: number }> } };
  w.__s5v = { lcp: 0, el: '', shifts: [] };
  new PerformanceObserver((l) => { for (const e of l.getEntries() as Array<PerformanceEntry & { element?: Element; startTime: number }>) { w.__s5v.lcp = e.startTime; const el = e.element; w.__s5v.el = el ? `${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]}` : ''; } }).observe({ type: 'largest-contentful-paint', buffered: true });
  new PerformanceObserver((l) => { for (const e of l.getEntries() as Array<PerformanceEntry & { value: number; hadRecentInput: boolean }>) if (!e.hadRecentInput) w.__s5v.shifts.push({ t: e.startTime, v: e.value }); }).observe({ type: 'layout-shift', buffered: true });
};

export async function vitalsOnce(browser: Browser, url: string): Promise<Vitals> {
  const ctx = await browser.newContext({ viewport: { width: PROFILE.width, height: PROFILE.height }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  try {
    await ctx.addInitScript(OBSERVE);
    const p = await ctx.newPage();
    const cdp = await ctx.newCDPSession(p);
    await cdp.send('Network.enable');
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: PROFILE.latency, downloadThroughput: PROFILE.down, uploadThroughput: PROFILE.up });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: PROFILE.cpu });
    await p.goto(url, { waitUntil: 'load', timeout: 60_000 });
    await p.waitForLoadState('networkidle', { timeout: 60_000 }).catch(() => undefined);
    await p.waitForTimeout(3000);
    const v = await p.evaluate(() => (window as unknown as { __s5v: { lcp: number; el: string; shifts: Array<{ t: number; v: number }> } }).__s5v);
    let cls = 0, win = 0, first = 0, prev = -Infinity;
    for (const s of v.shifts) {
      if (s.t - prev > 1000 || s.t - first > 5000) { win = 0; first = s.t; }
      win += s.v; prev = s.t; cls = Math.max(cls, win);
    }
    return { lcp: Math.round(v.lcp), cls: Math.round(cls * 1000) / 1000, lcpElement: v.el };
  } finally { await ctx.close(); }
}

/** Five fresh loads; the median of each number and every run (for the message). */
export async function vitals(browser: Browser, url: string, runs = 5): Promise<{ lcp: number; cls: number; all: Vitals[] }> {
  const all: Vitals[] = [];
  for (let i = 0; i < runs; i++) all.push(await vitalsOnce(browser, url));
  const med = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
  return { lcp: med(all.map((v) => v.lcp)), cls: med(all.map((v) => v.cls)), all };
}
