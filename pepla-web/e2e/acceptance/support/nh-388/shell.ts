import { signedInTitle } from './titles';

/**
 * Child lock of nh-388 (MT-02) for mod-02 (AC-5, AC-12): the HR and employee frames now show the company (NH-388 step A) where
 * develop drew "Naleko People": the side menu's product name (no wordmark element in company mode), the tab title's ending, and
 * the top bar's home link name ("<company> home"). Those three parts are judged by nh-388.spec.ts; here they are put back to
 * develop's values, only when they changed in exactly that way, so mod-02 still judges everything else as before.
 */
type Snap = {
  title: string;
  product: { wordmark: string; area: string };
  topBar: { links: Array<{ label: string; href: string }> } & Record<string, unknown>;
} & Record<string, unknown>;
const PRODUCT = ' · Naleko People';

export function asBeforeNh388<T extends Snap>(got: T, expected: T): T {
  const out = structuredClone(got);
  if (out.product.wordmark === '' && expected.product.wordmark === 'Naleko People') out.product = { ...expected.product };
  if (expected.title.endsWith(PRODUCT) && signedInTitle(expected.title.slice(0, -PRODUCT.length)).test(out.title)) out.title = expected.title;
  out.topBar.links = out.topBar.links.map((l, i) => {
    const was = expected.topBar.links[i];
    return was && was.label === 'Naleko People home' && l.href === was.href && /^.+ home$/.test(l.label) && l.label !== was.label ? { ...l, label: was.label } : l;
  });
  return out;
}
