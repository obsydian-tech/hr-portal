import type { Page } from '@playwright/test';

/** NH-344 AC-13: everything on "Waiting for you" that a thumb cannot get to or an eye cannot see, at the page's width. Empty when all is well. */
export function reachProblems(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const out: string[] = [];
    const width = document.documentElement.clientWidth;
    const bar = document.querySelector('pp-top-navigation')?.getBoundingClientRect();
    const sel = ['h1', '.pp-proposal__quote', '.pp-section-message', '.pp-proposal button', '.pp-proposal a[href]'].map((s) => `main ${s}`).join(',');
    for (const el of [...document.querySelectorAll<HTMLElement>(sel)]) {
      const label = `${el.tagName.toLowerCase()} "${(el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)}"`;
      if (!el.checkVisibility({ visibilityProperty: true })) { out.push(`${label} is not shown`); continue; }
      el.scrollIntoView({ block: 'center', inline: 'nearest' });
      await new Promise((go) => requestAnimationFrame(() => requestAnimationFrame(go)));
      const b = el.getBoundingClientRect();
      if (b.left < -1 || b.right > width + 1) out.push(`${label} is cut off sideways (${Math.round(b.left)} to ${Math.round(b.right)} of ${width})`);
      if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== 'visible') out.push(`${label} hides part of its words`);
      if (bar && b.top < bar.bottom - 1 && b.bottom > bar.top) out.push(`${label} is under the top bar`);
      // A button squeezed until its words run out of its own shape.
      if (el.matches('button, a')) {
        const r = document.createRange(); r.selectNodeContents(el); const w = r.getBoundingClientRect();
        if (w.left < b.left - 1 || w.right > b.right + 1 || w.top < b.top - 1 || w.bottom > b.bottom + 1) out.push(`${label}: its words run outside the button`);
      }
      // Cut off by a box around it: a parent that hides what does not fit.
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        const s = getComputedStyle(p);
        const c = p.getBoundingClientRect();
        if ((s.overflowX !== 'visible' && (b.left < c.left - 1 || b.right > c.right + 1)) || (/hidden|clip/.test(s.overflowY) && (b.top < c.top - 1 || b.bottom > c.bottom + 1))) { out.push(`${label} is cut off by the ${p.tagName.toLowerCase()} around it`); break; }
      }
      const x = Math.min(Math.max(b.left + b.width / 2, 1), width - 1);
      const y = Math.min(Math.max(b.top + b.height / 2, 1), innerHeight - 1);
      const hit = document.elementFromPoint(x, y);
      if (hit && !el.contains(hit) && !hit.contains(el)) out.push(`${label} is covered by ${hit.tagName.toLowerCase()}`);
    }
    window.scrollTo(0, 0);
    if (document.documentElement.scrollWidth > width + 1) out.push(`the page scrolls sideways (${document.documentElement.scrollWidth} wide on ${width})`);
    return out;
  });
}
