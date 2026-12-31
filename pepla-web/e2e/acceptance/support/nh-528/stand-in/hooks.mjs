/**
 * NH-528: swaps every AWS package (and any package that is not installed here) for the stand-in. Each importing file gets a module that offers
 * every name the file mentions, so another way of importing it works too. "?copy=N" on the function's address is handed on to the files it
 * imports, so two copies of the function (two containers) can run side by side.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const FAKED = /^(@aws-sdk\/|@smithy\/|@aws-lambda-powertools\/|aws-sdk|postmark$|@anthropic-ai\/)/;
const WORDS = new Set('await break case catch class const continue debugger default delete do else enum export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield arguments eval undefined then'.split(' '));
const standIn = (specifier, context) => ({ url: `nh528:${encodeURIComponent(specifier)}?for=${encodeURIComponent(context.parentURL ?? '')}`, format: 'module', shortCircuit: true });

export async function resolve(specifier, context, next) {
  if (FAKED.test(specifier)) return standIn(specifier, context);
  let found;
  try { found = await next(specifier, context); } catch (err) {
    if (/^[@a-z]/.test(specifier) && !specifier.startsWith('file:') && err?.code === 'ERR_MODULE_NOT_FOUND') return standIn(specifier, context);
    throw err;
  }
  const copy = /[?&]copy=(\d+)/.exec(context.parentURL ?? '')?.[1];
  if (copy && found.url.startsWith('file:') && !found.url.includes('?')) return { ...found, url: `${found.url}?copy=${copy}` };
  return found;
}

export async function load(url, context, next) {
  if (!url.startsWith('nh528:')) return next(url, context);
  const [name, parent] = url.slice(6).split('?for=').map(decodeURIComponent);
  let text = '';
  try { text = readFileSync(fileURLToPath(parent), 'utf8'); } catch { /* no file: only the default export */ }
  const names = [...new Set(text.match(/[A-Za-z_$][\w$]*/g) ?? [])].filter((n) => !WORDS.has(n));
  const source = [
    `const give = (n) => globalThis.__nh528.offer(${JSON.stringify(name)}, n);`,
    ...names.map((n, i) => `const v${i} = give(${JSON.stringify(n)});`),
    `export { ${names.map((n, i) => `v${i} as ${n}`).join(', ')} };`,
    "export default give('default');",
  ].join('\n');
  return { format: 'module', source, shortCircuit: true };
}
