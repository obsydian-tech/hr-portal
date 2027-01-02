import type { BrowserContext } from '@playwright/test';

/**
 * Child lock help-05.5 · The reference pictures ask Google Fonts for one plain (static) file per weight, as the
 * help journeys already do (e2e/support/help.ts).
 *
 * Why: a current Chrome gets one variable font file per family, and draws its in-between weights (Inter 500 to
 * 700, Manrope 700) in one of two ways after a page load. The journey pictures moved to plain files on 12 Dec;
 * the reference pictures did not, so a correct picture was sometimes compared with a reference whose small bold
 * words sat a pixel apart (help-05 AC-3: phone 03-checklist 9% different, desktop 3.2%, limit 3%). Same fonts,
 * same weights, same Google host: only the stylesheet request carries an older browser name.
 */
const STATIC_FONTS_BROWSER = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/61.0.3163.100 Safari/537.36';

export async function staticFonts(context: BrowserContext): Promise<void> {
  await context.route(
    (u) => u.hostname === 'fonts.googleapis.com' && u.pathname === '/css2',
    async (r) => r.fulfill({ response: await r.fetch({ headers: { ...r.request().headers(), 'user-agent': STATIC_FONTS_BROWSER } }) }),
  );
}
