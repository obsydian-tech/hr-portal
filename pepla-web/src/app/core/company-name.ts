import { Injectable, computed, signal } from '@angular/core';

/** NH-392 (MT-06): the company's colour as "my company" answers it (no hex: the header value is the colour). */
export type CompanyColour = { use: string; light: Record<string, string>; dark: Record<string, string> };

const HEX = /^[0-9A-F]{6}$/i;
const NEEDED: Record<string, string[]> = {
  everywhere: ['header', 'header_text', 'bold', 'hovered', 'pressed'],
  header: ['header', 'header_text'],
};

/** The colour only when every value it would write into a style is exactly six hex characters (F-1); otherwise null. */
export function safeColour(c: CompanyColour | null): CompanyColour | null {
  const need = c ? NEEDED[c.use] : undefined;
  if (!c || !need) return null;
  for (const side of [c.light, c.dark]) {
    if (!side || typeof side !== 'object') return null;
    for (const k of need) if (typeof side[k] !== 'string' || !HEX.test(side[k])) return null;
  }
  return c;
}

/** NH-393: the company's logo as "my company" answers it. Only an https address of the logos' own path shape reaches an image. */
export type CompanyLogo = { header: string; large: string };
const LOGO_PATH = /^\/logos\/[\w-]+\/[0-9a-f]{32}\/(header|large)\.png$/;
const okAddress = (a: unknown): a is string => { if (typeof a !== 'string') return false; try { const u = new URL(a); return u.protocol === 'https:' && LOGO_PATH.test(u.pathname) && !u.search && !u.hash; } catch { return false; } };
export function safeLogo(l: unknown): CompanyLogo | null {
  const x = l as Partial<CompanyLogo> | null;
  return x && typeof x === 'object' && okAddress(x.header) && okAddress(x.large) ? { header: x.header, large: x.large } : null;
}

/**
 * NH-388 (MT-02): the signed-in company's name, as the signed-in frames read it (CompanyService, loaded with them).
 * Kept apart from CompanyService so the tab title strategy (eager) does not pull sign-in code into the public site.
 */
@Injectable({ providedIn: 'root' })
export class CompanyName {
  readonly name = signal('');
  readonly paused = signal(false);
  readonly colour = signal<CompanyColour | null>(null);
  /** What a frame may draw: the colour, and only when it is safe. */
  readonly shown = computed(() => safeColour(this.colour()));
  readonly logo = signal<CompanyLogo | null>(null);
  /** What the frames may draw: the logo, and only when both addresses are safe. */
  readonly shownLogo = computed(() => safeLogo(this.logo()));
}
