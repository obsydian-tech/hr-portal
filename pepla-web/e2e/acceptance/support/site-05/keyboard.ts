import type { Page } from '@playwright/test';

/**
 * SITE-05 AC-2: the landing route by keyboard. Helpers run in the page.
 *
 * A "placeholder" is a link with `href="#"` today, or an entry SITE-16 makes inactive (`aria-disabled="true"`). Placeholders are neither required nor
 * forbidden as tab stops (spec decision 8): the order, skip and twice checks leave them out, and the focus ring is checked on them only when focused.
 */

export type Stop = { key: string; label: string; placeholder: boolean; ring: string };

/** In the page: marks every element with a stable key (its path) so a Tab walk and a DOM list can be compared. */
export const KEYS_SCRIPT = (): void => {
  const w = window as unknown as { __s5key: (el: Element | null) => string; __s5label: (el: Element | null) => string; __s5ph: (el: Element | null) => boolean; __s5ring: (el: Element) => string };
  w.__s5key = (el) => {
    if (!el || el === document.body || el === document.documentElement) return 'BODY';
    const parts: string[] = [];
    let e: Element | null = el;
    while (e && e !== document.documentElement) { const p: Element | null = e.parentElement; parts.unshift(`${e.tagName.toLowerCase()}${p ? Array.from(p.children).indexOf(e) : 0}`); e = p; }
    return parts.join('/');
  };
  w.__s5label = (el) => {
    if (!el) return 'nothing';
    const t = (el.getAttribute('aria-label') ?? (el.textContent ?? '')).replace(/\s+/g, ' ').trim().slice(0, 40);
    return `${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]} "${t}"`;
  };
  w.__s5ph = (el) => !!el && ((el.tagName === 'A' && el.getAttribute('href') === '#') || el.getAttribute('aria-disabled') === 'true');
  const lum = (c: number[]) => { const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]!) + 0.7152 * f(c[1]!) + 0.0722 * f(c[2]!); };
  const rgba = (s: string): number[] | null => {
    const m = s.match(/rgba?\(([^)]+)\)/); if (m) { const p = m[1]!.split(/[ ,/]+/).filter(Boolean).map(Number); return [p[0]!, p[1]!, p[2]!, p[3] ?? 1]; }
    const c = document.createElement('canvas').getContext('2d')!; c.fillStyle = '#000'; c.fillStyle = s; const v = c.fillStyle as string;
    if (/^#/.test(v)) return [parseInt(v.slice(1, 3), 16), parseInt(v.slice(3, 5), 16), parseInt(v.slice(5, 7), 16), 1];
    const n = v.match(/rgba?\(([^)]+)\)/); if (n) { const p = n[1]!.split(/[ ,/]+/).filter(Boolean).map(Number); return [p[0]!, p[1]!, p[2]!, p[3] ?? 1]; }
    return null;
  };
  /** The colour behind an element: the first ancestor (from the parent up) with an opaque enough background, blended down to white. */
  const behind = (el: Element): number[] => {
    const layers: number[][] = [];
    for (let e: Element | null = el.parentElement; e; e = e.parentElement) {
      const c = rgba(getComputedStyle(e).backgroundColor);
      if (c && c[3]! > 0) { layers.push(c); if (c[3]! >= 1) break; }
    }
    let base = [255, 255, 255];
    for (const c of layers.reverse()) base = base.map((v, i) => v * (1 - c[3]!) + c[i]! * c[3]!);
    return base;
  };
  const ratio = (a: number[], b: number[]) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  /** "ok" when the focused element shows an outline or a box-shadow ring of at least 2px with at least 3:1 against what is behind it; else why not. */
  w.__s5ring = (el) => {
    const s = getComputedStyle(el);
    const bg = behind(el);
    const tries: string[] = [];
    const ow = parseFloat(s.outlineWidth) || 0;
    if (s.outlineStyle !== 'none' && ow >= 2) {
      const c = rgba(s.outlineColor);
      if (c && c[3]! > 0) { const blended = c.slice(0, 3).map((v, i) => v * c[3]! + bg[i]! * (1 - c[3]!)); const r = ratio(blended, bg); if (r >= 3) return 'ok'; tries.push(`outline ${s.outlineColor} ${r.toFixed(2)}:1`); }
    } else tries.push(`outline ${s.outlineStyle} ${ow}px`);
    // box-shadow rings: "<color> 0 0 0 <spread>" in any order the browser prints them.
    for (const part of s.boxShadow === 'none' ? [] : s.boxShadow.split(/,(?![^(]*\))/)) {
      const col = part.match(/rgba?\([^)]+\)|#[0-9a-f]{3,8}/i)?.[0];
      const nums = part.replace(/rgba?\([^)]+\)/g, '').match(/-?\d+(\.\d+)?px/g)?.map(parseFloat) ?? [];
      const spread = nums[3] ?? 0;
      if (/inset/.test(part) || spread < 2 || !col) continue;
      const c = rgba(col);
      if (c && c[3]! > 0) { const blended = c.slice(0, 3).map((v, i) => v * c[3]! + bg[i]! * (1 - c[3]!)); const r = ratio(blended, bg); if (r >= 3) return 'ok'; tries.push(`ring ${col} ${spread}px ${r.toFixed(2)}:1`); }
    }
    return tries.join('; ') || 'no ring';
  };
};

/** In the page: every element Tab should stop on (visible, not inert, not disabled, tabIndex 0 or more), in document order. Placeholders are marked. */
export function tabbable(p: Page): Promise<Array<{ key: string; label: string; placeholder: boolean; positive: boolean }>> {
  return p.evaluate(() => {
    const w = window as unknown as { __s5key: (el: Element) => string; __s5label: (el: Element) => string; __s5ph: (el: Element) => boolean };
    const out: Array<{ key: string; label: string; placeholder: boolean; positive: boolean }> = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, summary, [tabindex], [contenteditable="true"]'))) {
      if (el.tabIndex < 0 || el.closest('[inert]') || (el as HTMLButtonElement).disabled) continue;
      const s = getComputedStyle(el);
      if (s.visibility === 'hidden' || !el.getClientRects().length) continue;
      out.push({ key: w.__s5key(el), label: w.__s5label(el), placeholder: w.__s5ph(el), positive: el.tabIndex > 0 });
    }
    return out;
  });
}

/**
 * In the page: visible, enabled controls Tab can never reach (tabIndex below 0, not inert). A tab of a tablist that is not the selected one is left
 * out (one tab stop per tablist, arrow keys between them), as are the `main` landing target and other non-controls.
 */
export function unreachable(p: Page): Promise<string[]> {
  return p.evaluate(() => {
    const w = window as unknown as { __s5label: (el: Element) => string };
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, summary'))) {
      if (el.tabIndex >= 0 || el.closest('[inert]') || (el as HTMLButtonElement).disabled) continue;
      if (['tab', 'menuitem', 'menuitemradio', 'menuitemcheckbox', 'option', 'radio', 'treeitem', 'gridcell'].includes(el.getAttribute('role') ?? '') && el.closest('[role="tablist"], [role="menu"], [role="menubar"], [role="listbox"], [role="radiogroup"], [role="tree"], [role="grid"]')) continue;
      const s = getComputedStyle(el);
      if (s.visibility === 'hidden' || !el.getClientRects().length) continue;
      out.push(w.__s5label(el));
    }
    return out;
  });
}

/** What has focus now, and its ring. */
export function focused(p: Page): Promise<Stop & { inSheet: boolean; inPanel: boolean }> {
  return p.evaluate(() => {
    const w = window as unknown as { __s5key: (el: Element | null) => string; __s5label: (el: Element | null) => string; __s5ph: (el: Element | null) => boolean; __s5ring: (el: Element) => string };
    let el: Element | null = document.activeElement;
    while (el && (el as HTMLElement).shadowRoot?.activeElement) el = (el as HTMLElement).shadowRoot!.activeElement;
    const isBody = !el || el === document.body;
    return { key: w.__s5key(el), label: w.__s5label(el), placeholder: w.__s5ph(el), ring: isBody ? 'body' : w.__s5ring(el!), inSheet: !!el?.closest('.pp-site-sheet__panel'), inPanel: !!el?.closest('.pp-site-menu__panel') };
  });
}

/**
 * Presses Tab from the top of the page until focus comes back to where it started (the body or the first stop), at most `max` times.
 * Returns every stop with its ring as seen while it had focus.
 */
export async function walk(p: Page, max = 400, key = 'Tab'): Promise<Stop[]> {
  await p.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); window.scrollTo(0, 0); });
  const stops: Stop[] = [];
  for (let i = 0; i < max; i++) {
    await p.keyboard.press(key);
    const f = await focused(p);
    if (f.key === 'BODY' || (stops.length && f.key === stops[0]!.key)) break;
    stops.push(f);
  }
  return stops;
}

/** Page-relative boxes (at scroll 0) of the elements with these keys. */
export function boxesOf(p: Page, keys: string[]): Promise<Array<{ key: string; x: number; y: number; w: number; h: number }>> {
  return p.evaluate((keys) => {
    window.scrollTo(0, 0);
    const byKey = new Map<string, Element>();
    const w = window as unknown as { __s5key: (el: Element) => string };
    for (const el of Array.from(document.querySelectorAll('*'))) byKey.set(w.__s5key(el), el);
    return keys.map((k) => { const r = byKey.get(k)?.getBoundingClientRect(); return { key: k, x: r?.x ?? -1, y: (r?.y ?? -1) + scrollY, w: r?.width ?? 0, h: r?.height ?? 0 }; });
  }, keys);
}
