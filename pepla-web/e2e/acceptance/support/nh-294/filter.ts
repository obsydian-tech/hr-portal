/**
 * NH-294: a small model of a CloudWatch Logs metric filter pattern, and the two shapes a Lambda log line can take in Lambda's JSON log
 * format. Used by nh-294.spec.ts AC-7 to judge the pattern the build writes against the real lines the real handler logs.
 *
 * What the model does (only what the tests need; anything else throws, so the test fails instead of guessing):
 * - Term patterns: `"quoted term"` or `bare`, `-term` (must not be there), `?term` (any one of). A term matches when the event's raw
 *   text contains it, case sensitive. An empty pattern matches every event. This is the stricter reading for "must not match"; on
 *   pepla-dev a quoted term ("HIRING_MANAGER") matched real events whose message holds `\"HIRING_MANAGER_NOT_IN_COMPANY\"` inside the
 *   JSON string (see cards/nh-294.md, T-294.4).
 * - JSON patterns: `{ $.a.b = "x" }`, `!=`, `*` wildcards inside the value, joined by `&&` or `||` (no brackets). A path that does not
 *   exist (for example `$.message.outcome` when `message` is a string) never matches `=`.
 * Nothing here calls AWS.
 */

/** How Lambda's JSON log format writes our console.log line: `message` as the string we logged, or that string read as an object. */
export type Shape = 'message is a string' | 'message is an object';
export const SHAPES: Shape[] = ['message is a string', 'message is an object'];

/** One log event as Lambda's JSON log format writes it (the dev log group holds the first shape, read on 8 Dec 2026). */
export function lambdaEvent(logged: string, shape: Shape): string {
  let message: unknown = logged;
  if (shape === 'message is an object') {
    try {
      message = JSON.parse(logged);
    } catch {
      message = logged;
    }
  }
  return JSON.stringify({ timestamp: '2026-12-08T18:00:00.000Z', level: 'INFO', requestId: '0b1c2d3e-0000-4000-8000-000000000294', message });
}

const unescape = (s: string) => s.replace(/\\(.)/g, '$1');

function jsonMatches(pattern: string, event: string): boolean {
  let json: unknown;
  try {
    json = JSON.parse(event);
  } catch {
    return false;
  }
  const inner = pattern.trim().replace(/^\{/, '').replace(/\}$/, '').trim();
  if (/[()]/.test(inner.replace(/"(?:[^"\\]|\\.)*"/g, '""'))) throw new Error(`filter pattern with brackets is not understood by the test: ${pattern}`);
  const clause = (c: string): boolean => {
    const m = /^\$\.([\w.]+)\s*(=|!=)\s*(?:"((?:[^"\\]|\\.)*)"|([^\s"]+))$/.exec(c.trim());
    if (!m) throw new Error(`filter pattern clause not understood by the test: ${c}`);
    const got = m[1]!.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' && !Array.isArray(o) ? (o as Record<string, unknown>)[k] : undefined), json);
    const want = unescape(m[3] ?? m[4]!);
    const re = new RegExp(`^${want.split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 's');
    const hit = got !== undefined && got !== null && typeof got !== 'object' && re.test(String(got));
    return m[2] === '=' ? hit : !hit;
  };
  return inner.split('||').some((alt) => alt.split('&&').every(clause));
}

/** Does the metric filter `pattern` count this log event? */
export function filterMatches(pattern: string, event: string): boolean {
  const p = pattern.trim();
  if (p === '') return true;
  if (p.startsWith('{')) return jsonMatches(p, event);
  if (p.startsWith('[')) throw new Error(`space-delimited filter patterns are not understood by the test: ${pattern}`);
  const terms = [...p.matchAll(/([-?]?)(?:"((?:[^"\\]|\\.)*)"|(\S+))/g)].map((m) => ({ op: m[1], t: unescape(m[2] ?? m[3]!) }));
  const anyOf = terms.filter((t) => t.op === '?');
  const must = terms.filter((t) => t.op === '');
  const not = terms.filter((t) => t.op === '-');
  if (anyOf.length > 0 && !anyOf.some(({ t }) => event.includes(t))) return false;
  return must.every(({ t }) => event.includes(t)) && not.every(({ t }) => !event.includes(t));
}

/** An HCL string literal (with its quotes) as the text Terraform sends: \" \\ \n \t and $${ read the HCL way. */
export function hclString(literal: string): string {
  const m = /^"((?:[^"\\]|\\.)*)"$/s.exec(literal.trim());
  if (!m) throw new Error(`not one HCL string literal: ${literal}`);
  return m[1]!
    .replace(/\\(["\\nt])/g, (_x, c: string) => ({ '"': '"', '\\': '\\', n: '\n', t: '\t' })[c]!)
    .replace(/\$\$\{/g, '${')
    .replace(/%%\{/g, '%{');
}
