// NH-391 AC-A12 (a): a tiny handler that answers create-company.mjs's COUNTRIES as a value, run under the fakes (the test may load
// create-company.mjs that way; manageCompany never does). It reads no file text.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const REPO = join(new URL('.', import.meta.url).pathname, '..', '..', '..', '..', '..');
export const handler = async () => {
  const m = await import(pathToFileURL(join(REPO, 'lambda', 'shared', 'create-company.mjs')).href);
  return { statusCode: 200, body: JSON.stringify({ countries: m.COUNTRIES }) };
};
