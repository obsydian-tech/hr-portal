import type { BrowserContext, Locator, Page, Request, Route } from '@playwright/test';
import { expect } from '@playwright/test';

/**
 * NH-396 (MT-10) step C, lock nh-396-page: the self sign-up as the browser sees it, for the no-backend run.
 *
 *  - openDoor() serves the app's own scripts with `selfSignUp` true and a made-up `turnstileSiteKey` in the environment, so one
 *    `ng serve` runs both with the door shut (as committed) and with it open. Nothing else in the app changes.
 *  - SignUpFake answers POST /v1/sign-up/start and /confirm in the shapes step A's server answers (cards/nh-396.md, and
 *    409 ADDRESS_IN_USE, which this lock adds to the server). A check answer works once, as Cloudflare's do.
 *  - PersonCheckFake answers https://challenges.cloudflare.com/turnstile/v0/api.js with a small stand-in of the widget, drawn at
 *    the real widget's size. It takes explicit and implicit rendering, reset, remove and getResponse.
 *  - Asked records every request the browser makes, so a test can say what was never asked.
 *
 * Nothing here calls Cloudflare, AWS, Bedrock or any paid AI. All companies and people are invented.
 */

/** The words (spec NH-396 section 7, approved by Iggie on 28 Dec 2026; DECISIONS.md "sign-up words approved"). */
export const W = {
  heading: 'Create your company account', // W-396.1
  lead: "We'll email you a 6-digit code.", // W-396.2
  company: 'Company name',
  country: 'Country',
  countries: ['South Africa', 'Zimbabwe', 'Zambia'],
  name: 'Your name',
  email: 'Email',
  emailHelp: 'Any email address works, including Gmail and Outlook.',
  tick: 'I agree to the terms and the privacy notice.',
  send: 'Send me a code',
  errCompany: 'Enter the company name.',
  errName: 'Enter a full name.',
  errEmail: 'Enter an email address, such as name@example.com.',
  errTick: 'Agree to continue.',
  reserved: "This company name can't be used to sign up. If it is your registered name, please contact Naleko.", // W-396.C1
  codeHeading: 'Enter the code',
  codeLead: (email: string) => `We sent a code to ${email}. If you already have an account, we emailed you about that instead.`, // W-396.9
  code: 'Code',
  create: 'Create my company',
  different: 'Use a different email',
  resend: 'Send a new code',
  wrong: (n: number) => (n === 1 ? 'That code is not right. 1 try left.' : `That code is not right. ${n} tries left.`), // W-396.10
  locked: 'Too many tries. Please wait, then send a new code.', // W-396.11
  expired: 'This code has expired.', // W-396.12
  welcome: 'You have Employee Records', // W-396.13
  welcomeLine: 'We will call you to talk about switching on more.', // W-396.13
  limit: 'You have sent 20 invitations today. You can send more tomorrow. After your call with us, this limit is lifted.', // W-396.14
  full: 'Sign-up is full for today. Please try again tomorrow.', // W-396.17
  tooMany: 'Too many attempts. Please wait an hour, then try again.', // W-396.18
  check: "We couldn't confirm you're a person. Please try the check again.", // W-396.19
  failed: 'Something went wrong. Please try again.', // W-396.20
  inUse: 'You already have an account. Sign in, or reset your password.', // W-396.21
};

export const SITE_KEY = 'nh396-made-up-site-key';
export const CHECK_HOST = 'challenges.cloudflare.com';

// ---------------------------------------------------------------- the door

/** `siteKey` '' leaves the person check without a key, as pepla-dev is. Opens the door for every page of this browser from now on. Returns how many scripts held each setting. */
export async function openDoor(context: BrowserContext, appOrigin: string, siteKey: string = SITE_KEY): Promise<{ door: number; key: number }> {
  const seen = { door: 0, key: 0 };
  await context.route((u) => u.origin === appOrigin && /\.js$/.test(u.pathname) && !u.pathname.startsWith('/@'), async (route) => {
    const res = await route.fetch().catch(() => null);
    if (!res) return route.abort().catch(() => undefined);
    const text = await res.text();
    if (!/selfSignUp|turnstileSiteKey/.test(text)) return route.fulfill({ response: res, body: text }).catch(() => undefined);
    const body = text
      .replace(/(\bselfSignUp\s*:\s*)(false|!1)\b/g, (_m, k: string) => { seen.door++; return `${k}true`; })
      .replace(/(\bturnstileSiteKey\s*:\s*)(""|''|``)/g, (_m, k: string) => { seen.key++; return `${k}${JSON.stringify(siteKey)}`; });
    return route.fulfill({ response: res, body }).catch(() => undefined);
  });
  return seen;
}

// ---------------------------------------------------------------- the two public routes

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'POST, OPTIONS' };
export type Answer = { status: number; body: unknown } | 'offline';
export type SignUpCall = { route: 'start' | 'confirm'; raw: string | null; body: Record<string, unknown> | null; authorization: string | null; search: string; pageUrl: string };

export const SENT: Answer = { status: 202, body: { status: 'sent' } };
export const REFUSE = {
  field: (field: string): Answer => ({ status: 400, body: { error: 'BAD_INPUT', field } }),
  reserved: { status: 400, body: { error: 'NAME_RESERVED', field: 'companyName' } } as Answer,
  check: { status: 403, body: { error: 'CHECK_FAILED' } } as Answer,
  tooMany: { status: 429, body: { error: 'TOO_MANY' } } as Answer,
  full: { status: 503, body: { error: 'CLOSED_TODAY' } } as Answer,
  broken: { status: 500, body: { error: 'Something went wrong' } } as Answer,
  shut: { status: 404, body: { error: 'Not found' } } as Answer,
  inUse: { status: 409, body: { error: 'ADDRESS_IN_USE' } } as Answer,
  wrong: (triesLeft: number): Answer => ({ status: 400, body: { status: 'wrong', triesLeft } }),
  locked: { status: 429, body: { status: 'locked' } } as Answer,
  expired: { status: 410, body: { status: 'expired' } } as Answer,
};
export const created = (token: string): Answer => ({ status: 201, body: { status: 'created', token } });

export class SignUpFake {
  readonly calls: SignUpCall[] = [];
  /** The next answers, in order, before the normal ones (start: sent; confirm: wrong, 4 tries left). */
  readonly nextStart: Answer[] = [];
  readonly nextConfirm: Answer[] = [];
  /** While true, calls wait until release(). */
  hold = false;
  /** True where the server is in TEST mode, as pepla-dev is: it takes the word test-pass and nothing else. */
  testMode = false;
  private held: Array<() => void> = [];
  private readonly spent = new Set<string>();

  constructor(private readonly appOrigin: string) {}

  starts(): SignUpCall[] { return this.calls.filter((c) => c.route === 'start'); }
  confirms(): SignUpCall[] { return this.calls.filter((c) => c.route === 'confirm'); }
  release(): void { this.hold = false; for (const go of this.held.splice(0)) go(); }

  async install(context: BrowserContext): Promise<void> {
    await context.route((u) => u.origin !== this.appOrigin && /\/v1\/sign-up\/(start|confirm)$/.test(u.pathname), (r) => this.handle(r));
  }

  private async handle(route: Route): Promise<void> {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const which = url.pathname.endsWith('/start') ? 'start' : 'confirm';
    let body: Record<string, unknown> | null = null;
    try { body = JSON.parse(req.postData() ?? 'null'); } catch { body = null; }
    this.calls.push({ route: which, raw: req.postData(), body, authorization: req.headers()['authorization'] ?? null, search: url.search, pageUrl: pageOf(req) });
    if (this.hold) await new Promise<void>((go) => this.held.push(go));
    if (req.method() !== 'POST') return reply(route, { status: 404, body: { message: 'Not Found' } });
    if (which === 'confirm') return reply(route, this.nextConfirm.shift() ?? REFUSE.wrong(4));
    // The check comes first on the server, and each answer of the widget works once.
    const check = String(body?.['check'] ?? '');
    const good = this.testMode ? check === 'test-pass' : /^person-[a-z0-9]{8,}$/.test(check) && !this.spent.has(check);
    this.spent.add(check);
    if (!good) return reply(route, REFUSE.check);
    return reply(route, this.nextStart.shift() ?? SENT);
  }
}
function pageOf(req: Request): string {
  try { return req.frame().url(); } catch { return ''; }
}
function reply(route: Route, a: Answer): Promise<void> {
  if (a === 'offline') return route.abort('internetdisconnected');
  return route.fulfill({ status: a.status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(a.body) }).catch(() => undefined);
}

// ---------------------------------------------------------------- the person check

export type CheckMode = 'solves' | 'waits' | 'blocked';

export class PersonCheckFake {
  /** 'solves' answers by itself a moment after it is drawn; 'waits' never answers; 'blocked' means the script does not load. */
  mode: CheckMode = 'solves';
  /** Requests that reached Cloudflare's address. */
  readonly asked: string[] = [];

  async install(context: BrowserContext): Promise<void> {
    await context.route((u) => u.hostname === CHECK_HOST, async (route) => {
      this.asked.push(route.request().url());
      if (this.mode === 'blocked') return route.abort('blockedbyclient');
      return route.fulfill({ status: 200, headers: { 'content-type': 'application/javascript', 'access-control-allow-origin': '*' }, body: `(${widget.toString()})(${JSON.stringify(this.mode)});` });
    });
  }
}

/** Runs in the page. The parts of Cloudflare's client API a page may use, with the real sizes (300 by 65; compact 150 by 140; flexible: full width, at least 300). */
function widget(mode: string): void {
  type Opt = Record<string, unknown>;
  type One = { box: HTMLElement; host: HTMLElement; opt: Opt; token: string; timer: number };
  const w = window as unknown as Record<string, unknown>;
  const all = new Map<string, One>();
  let n = 0;
  const call = (f: unknown, ...a: unknown[]): void => {
    const fn = typeof f === 'string' ? w[f] : f;
    if (typeof fn === 'function') (fn as (...x: unknown[]) => void)(...a);
  };
  const find = (ref: unknown): One | undefined => {
    if (ref === undefined || ref === null) return [...all.values()][0];
    if (typeof ref === 'string' && all.has(ref)) return all.get(ref);
    const el = typeof ref === 'string' ? document.querySelector(ref) : ref;
    return [...all.values()].find((x) => x.host === el);
  };
  const solve = (x: One): void => {
    window.clearTimeout(x.timer);
    x.token = '';
    if (mode !== 'solves') return;
    x.timer = window.setTimeout(() => {
      x.token = `person-${Math.random().toString(36).slice(2, 12).padEnd(10, '0')}`;
      const field = x.box.querySelector('input');
      if (field) field.value = x.token;
      call(x.opt['callback'], x.token);
    }, 60);
  };
  const api = {
    ready: (f: unknown) => call(f),
    render: (where: unknown, opt: Opt = {}): string | undefined => {
      const host = (typeof where === 'string' ? document.querySelector(where) : where) as HTMLElement | null;
      if (!host) return undefined;
      // What the page tells the widget goes to Cloudflare, so a test reads it back (AC-C9).
      ((w['personCheckTold'] ??= []) as string[]).push(JSON.stringify(opt));
      const box = document.createElement('div');
      box.setAttribute('data-person-check-widget', String(opt['sitekey'] ?? ''));
      const size = String(opt['size'] ?? 'normal');
      box.style.cssText = `box-sizing:border-box;border:1px solid;height:${size === 'compact' ? 140 : 65}px;` + (size === 'compact' ? 'width:150px' : size === 'flexible' ? 'width:100%;min-width:300px' : 'width:300px');
      const field = document.createElement('input');
      field.type = 'hidden';
      field.name = String(opt['response-field-name'] ?? 'cf-turnstile-response');
      box.appendChild(field);
      host.appendChild(box);
      const id = `w${++n}`;
      const one: One = { box, host, opt, token: '', timer: 0 };
      all.set(id, one);
      if (opt['execution'] !== 'execute') solve(one);
      return id;
    },
    execute: (ref: unknown) => { const x = find(ref); if (x) solve(x); },
    reset: (ref?: unknown) => { const x = find(ref); if (x) solve(x); },
    remove: (ref?: unknown) => { const x = find(ref); if (!x) return; window.clearTimeout(x.timer); x.box.remove(); for (const [k, v] of all) if (v === x) all.delete(k); },
    getResponse: (ref?: unknown) => find(ref)?.token || undefined,
    isExpired: () => false,
  };
  w['turnstile'] = api;
  const src = (document.currentScript as HTMLScriptElement | null)?.src ?? '';
  const q = new URL(src || 'https://x.invalid/').searchParams;
  if (q.get('onload')) window.setTimeout(() => call(q.get('onload')!), 0);
  if (q.get('render') !== 'explicit') {
    document.querySelectorAll<HTMLElement>('.cf-turnstile').forEach((el) => {
      const opt: Opt = {};
      for (const [k, v] of Object.entries(el.dataset)) opt[k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)] = v;
      api.render(el, opt);
    });
  }
}

// ---------------------------------------------------------------- what the browser asked

export type AskedFor = { method: string; url: string; host: string; path: string; type: string; headers: Record<string, string>; body: string };
export class Asked {
  readonly all: AskedFor[] = [];
  track(context: BrowserContext): void {
    context.on('request', (r) => {
      let u: URL;
      try { u = new URL(r.url()); } catch { return; }
      if (!/^(https?|wss?):$/.test(u.protocol)) return;
      this.all.push({ method: r.method(), url: r.url(), host: u.host, path: u.pathname, type: r.resourceType(), headers: r.headers(), body: r.postData() ?? '' });
    });
  }
}

// ---------------------------------------------------------------- what a person can see

/**
 * Every heading, message, field, tick, button, link and the person check inside `scope` that is drawn: within the screen's width,
 * not cut off by a box around it, below the top bar, and, for the things a person presses, reached by a tap at their middle.
 */
export async function notSeen(scope: Locator): Promise<string[]> {
  return scope.evaluate(async (root) => {
    const out: string[] = [];
    // On a phone the browser zooms out to fit a page that is too wide and window.innerWidth grows with it, so the screen's own width counts.
    const wide = Math.min(window.innerWidth, window.screen.width);
    const frame = () => new Promise((r) => requestAnimationFrame(() => r(null)));
    const bar = document.querySelector('.pp-top-navigation, [role="banner"]');
    const els = [...root.querySelectorAll<HTMLElement>('h1,h2,h3,[role="heading"],[role="alert"],[role="status"],label,p,dt,dd,a,button,input:not([type="hidden"]),select,textarea,[role="group"],[data-person-check-widget]')]
      .filter((el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 2 && r.height > 2 && s.visibility !== 'hidden' && s.opacity !== '0'; });
    const name = (el: HTMLElement) => `${el.tagName.toLowerCase()} "${(el.innerText || el.getAttribute('aria-label') || (el as HTMLInputElement).name || '').replace(/\s+/g, ' ').trim().slice(0, 50)}"`;
    if (document.documentElement.scrollWidth > wide) out.push(`the page scrolls sideways (${document.documentElement.scrollWidth} > ${wide})`);
    for (const el of els) {
      el.scrollIntoView({ block: 'center', inline: 'nearest' });
      await frame();
      const r = el.getBoundingClientRect();
      if (r.left < -1 || r.right > wide + 1) out.push(`${name(el)} is outside the screen's width (${Math.round(r.left)} to ${Math.round(r.right)})`);
      for (let p = el.parentElement; p; p = p.parentElement) {
        const s = getComputedStyle(p);
        if (!/hidden|clip/.test(s.overflowX + s.overflowY)) continue;
        const b = p.getBoundingClientRect();
        if (r.left < b.left - 1 || r.right > b.right + 1) out.push(`${name(el)} is cut off by ${p.tagName.toLowerCase()}.${String(p.className).split(' ')[0]}`);
      }
      if (bar && !bar.contains(el) && r.height < window.innerHeight - 200) { const b = bar.getBoundingClientRect(); if (r.top < b.bottom - 1 && r.bottom > b.top + 1 && getComputedStyle(bar).position !== 'static') out.push(`${name(el)} is under the top bar`); }
      if (!el.matches('a,button,input,select,textarea')) continue;
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      const own = (el as HTMLInputElement).labels;
      if (!hit || !(el === hit || el.contains(hit) || hit.contains(el) || [...(own ?? [])].some((l) => l.contains(hit)))) out.push(`${name(el)} is covered by ${hit ? `${hit.tagName.toLowerCase()}.${hit.className}` : 'nothing'}`);
    }
    return out;
  });
}

/** The text is in this field's own error (the field is marked wrong and described by it) or in nobody else's. */
export async function expectFieldError(field: Locator, text: string, what: string): Promise<void> {
  await expect(field, `${what}: the field says it`).toHaveAccessibleDescription(new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  await expect(field, `${what}: the field is marked wrong`).toHaveAttribute('aria-invalid', 'true');
}

/** The page's own part of the address, with no hash. */
export const pathOf = (page: Page): string => new URL(page.url()).pathname;
