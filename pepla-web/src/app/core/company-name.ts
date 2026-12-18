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
}
