import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Child lock ask-rec-02.6 (NH-451, 26 Dec 2026): what NH-451 changes that an older locked test pinned. Test support only.
 *
 * NH-451's lock gives ask-rec-02's stand-in the rate table's true keys (support/ask-rec-02/fake-aws/world.mjs), so a change carrying it
 * is "a change that carries ask-rec-02's tests", and ask-rec-02 AC-5 then asks that lambda/talentFlowAiChat/intent-classifier.mjs is
 * unchanged (rule 8). NH-451 edits two comment words in that file ("(Sonnet)" to "(bigger model)", spec point 4). This leaves out
 * exactly that: the file with every comment taken away is develop's, word for word. Any code change is still refused.
 */
const REPO = join(__dirname, '..', '..', '..', '..', '..');
export const NH451_CLASSIFIER = 'lambda/talentFlowAiChat/intent-classifier.mjs';

const noComments = (src: string): string =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1').split('\n').map((l) => l.trim()).filter(Boolean).join('\n');

/** True when the classifier differs from develop's copy at `base` in comments only (and develop has the file). */
export function nh451ClassifierCommentsOnly(base: string): boolean {
  let was = '';
  try { was = execFileSync('git', ['show', `${base}:${NH451_CLASSIFIER}`], { cwd: REPO, encoding: 'utf8' }); } catch { return false; }
  let now = '';
  try { now = readFileSync(join(REPO, NH451_CLASSIFIER), 'utf8'); } catch { return false; }
  return was !== '' && noComments(now) === noComments(was);
}
