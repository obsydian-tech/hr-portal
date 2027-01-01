import type { Page } from '@playwright/test';

/** The signed-in frame as built, without the page inside it: one line per element with its tag, classes, role, spoken words and own text. Ids are left out. */
export const shape = (page: Page): Promise<string[]> => page.evaluate(() => {
  const out: string[] = [];
  const SAY = ['role', 'href', 'aria-label', 'aria-current', 'aria-expanded', 'aria-haspopup', 'aria-hidden', 'hidden', 'inert', 'title', 'type', 'disabled'];
  const walk = (e: Element, deep: number) => {
    const tag = e.tagName.toLowerCase();
    if (tag === 'script' || tag === 'style') return;
    const classes = [...e.classList].filter((c) => !/^ng-/.test(c)).sort().join('.');
    const own = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent!.trim()).filter(Boolean).join(' ');
    out.push(`${' '.repeat(deep)}${tag}${classes && `.${classes}`} ${SAY.filter((a) => e.hasAttribute(a)).map((a) => `${a}=${e.getAttribute(a)}`).join(' ')} ${own}`.trimEnd());
    if (tag === 'main') return;
    for (const c of e.children) walk(c, deep + 1);
  };
  walk(document.querySelector('app-root')!, 0);
  return out;
});

/** How the bar itself is put together. */
export const frame = (page: Page): Promise<{ tag: string; classes: string[]; rows: string[]; inFrame: boolean }> => page.getByRole('banner').evaluate((b) => ({
  tag: b.tagName.toLowerCase(), classes: [...b.classList],
  rows: [...b.children].map((c) => [...c.classList].find((k) => /__(row|band)$/.test(k)) ?? '').filter(Boolean),
  inFrame: !b.closest('main') && !!b.parentElement?.matches('.pp-app-shell'),
}));
