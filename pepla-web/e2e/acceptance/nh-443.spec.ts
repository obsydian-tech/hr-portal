import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { REPO, blocks, stripComments, tfFiles } from './support/infra-harness';
import { NH443_KMS_READER, withoutNh443KmsLine } from './support/nh-443/grants';

/**
 * NH-443 · NH-433 follow-up (security review F-2): adminUpdateUser may read the encrypted company list.
 *
 * NH-433 made adminUpdateUser count the company's other HR holders with a Query on the Member rows of the tenants table, which is encrypted
 * with the PII key (infra/tenancy.tf). The card adds that role, by ARN, once, to the key's read list (infra/kms.tf dynamodb_read_role_arns,
 * decrypt only, through DynamoDB), right after the adminCreateUser line, with one comment line above it. Nothing else changes anywhere.
 * These tests read files and git only: no browser, no AWS, no AI. There is no dev test: NH-433's dev AC-11 (200 or 409, never 500) is the
 * proof on dev and is read after this card's apply.
 */

const once = (): void => {
  test.skip(ON_DEV, 'Runs before merge: it reads files.');
  test.skip(test.info().project.name !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};

const LINE = `    ${NH443_KMS_READER},`;
const COMMENT = "    # NH-433: adminUpdateUser counts the company's other HR holders (Query on Member rows in the encrypted tenants table; decrypt only, through DynamoDB).";
const AFTER = '    "arn:aws:iam::${var.aws_account_id}:role/talent-flow/talent-flow-role-adminCreateUser",';

function baseCommit(): string {
  const git = (...a: string[]) => execFileSync('git', a, { cwd: REPO, encoding: 'utf8', stdio: 'pipe' }).trim();
  for (const ref of ['origin/develop', 'develop']) { try { return git('merge-base', 'HEAD', ref); } catch { /* next */ } }
  if (process.env['GITHUB_ACTIONS'] === 'true') {
    try { git('rev-parse', '--verify', '-q', 'HEAD^1'); } catch { git('fetch', '--no-tags', '--quiet', '--depth=2', 'origin', process.env['GITHUB_SHA'] ?? git('rev-parse', 'HEAD')); }
    try { return git('rev-parse', 'HEAD^1'); } catch { /* none */ }
  }
  throw new Error('develop is not known (git merge-base HEAD origin/develop): no base');
}
const atBase = (base: string, file: string): string | undefined => {
  try { return execFileSync('git', ['show', `${base}:${file}`], { cwd: REPO, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 }); } catch { return undefined; }
};
const kmsText = (): string => readFileSync(join(REPO, 'infra', 'kms.tf'), 'utf8');
/** The entries of one list of module kms_pii, comments left out, spaces removed. */
const list = (name: string): string[] => {
  const mods = blocks(tfFiles(join(REPO, 'infra')), 'module').filter((b) => b.labels[0] === 'kms_pii');
  expect(mods, 'one module kms_pii in infra/').toHaveLength(1);
  const m = new RegExp(`\\b${name}\\s*=\\s*\\[([\\s\\S]*?)\\]`).exec(stripComments(mods[0]!.body));
  return (m?.[1] ?? '').split(',').map((x) => x.replace(/\s/g, '')).filter(Boolean);
};

test.describe('NH-443 · adminUpdateUser may read the encrypted company list (one key line)', () => {
  test('AC-1 The PII key\'s read list names the adminUpdateUser role once, by its ARN, right after adminCreateUser, with its comment; the encrypt list and the Cognito sender list do not name it', async () => {
    once();
    const reads = list('dynamodb_read_role_arns');
    expect.soft(reads.filter((x) => /adminUpdateUser|admin_update_user/i.test(x)), 'dynamodb_read_role_arns names the adminUpdateUser role once, by its quoted ARN (no other spelling)').toEqual([NH443_KMS_READER]);
    for (const n of ['allowed_role_arns', 'cognito_sender_decrypt_role_arns']) {
      expect.soft(list(n).filter((x) => /adminUpdateUser|admin_update_user/i.test(x)), `${n} does not name it`).toEqual([]);
    }
    const lines = kmsText().split('\n');
    const at = lines.indexOf(LINE);
    expect(at, 'the line is in infra/kms.tf exactly, four spaces in').toBeGreaterThan(1);
    expect.soft(lines.filter((l) => l === LINE), 'the line is there once').toHaveLength(1);
    expect.soft(lines[at - 1], 'the comment line directly above it').toBe(COMMENT);
    expect.soft(lines[at - 2], 'right after the adminCreateUser line').toBe(AFTER);
    expect.soft(reads.every((x) => !x.includes('*')), 'no wildcard on the read list').toBe(true);
  });

  test('AC-2 Nothing else changes: infra/kms.tf without that line and its comment is develop\'s file byte for byte; no other file outside the acceptance tests changes; the role it names already exists in talent-flow-infra', async () => {
    once();
    const base = baseCommit();
    const was = atBase(base, 'infra/kms.tf') ?? '';
    const now = kmsText();
    if (was.includes(NH443_KMS_READER)) {
      // The card is in develop: the file is develop's as it stands (later cards judge their own lines).
      expect.soft(now.split(NH443_KMS_READER).length - 1, 'the ARN appears once in kms.tf').toBe(1);
    } else {
      expect.soft(withoutNh443KmsLine(now), `infra/kms.tf with the one line and its comment taken out is develop's (${base.slice(0, 8)}) byte for byte`).toBe(was);
      const changed = execFileSync('git', ['diff', '--name-only', base], { cwd: REPO, encoding: 'utf8' }).split('\n').filter(Boolean);
      expect.soft(changed.filter((f) => !f.startsWith('pepla-web/e2e/acceptance/') && f !== 'infra/kms.tf'), 'no other file outside the acceptance tests changes (no IAM, Lambda, Terraform or app file)').toEqual([]);
    }
    // KMS refuses a key policy naming a role that does not exist (LESSONS, CHAT-15): the role must already be in talent-flow-infra, by that name and path.
    const roles = blocks(tfFiles(join(REPO, 'talent-flow-infra')), 'resource').filter((b) => b.labels[0] === 'aws_iam_role' && b.labels[1] === 'admin_update_user');
    expect(roles, 'talent-flow-infra has aws_iam_role.admin_update_user').toHaveLength(1);
    expect.soft(/^\s*path\s*=\s*"\/talent-flow\/"/m.test(roles[0]!.body), 'its path is /talent-flow/').toBe(true);
    expect.soft(/^\s*name\s*=\s*"\$\{local\.tf_iam_role_prefix\}\$\{local\.tf_lambda_admin_update_user\}"/m.test(roles[0]!.body), 'its name is the prefix and the adminUpdateUser function name').toBe(true);
    if (atBase(base, 'talent-flow-infra/talent-flow-iam.tf') !== undefined) {
      expect.soft(/resource\s+"aws_iam_role"\s+"admin_update_user"/.test(atBase(base, 'talent-flow-infra/talent-flow-iam.tf')!), 'the role is already on develop (made before this merge, not by it)').toBe(true);
    }
  });

  test('AC-3 The declaration: allow/nh-443.json is this card\'s, declares exactly the kms.tf change and the one read-list entry, and the pins check passes', async () => {
    once();
    test.setTimeout(6 * 60_000);
    const declared = JSON.parse(readFileSync(join(__dirname, 'allow', 'nh-443.json'), 'utf8')) as {
      card: string; files?: Array<{ path: string; diff: string }>; iam?: Array<{ role: string; line: string }>; permission_lines?: string[];
    };
    expect(declared.card, 'allow/nh-443.json is this card\'s declaration').toBe('nh-443');
    expect.soft((declared.files ?? []).map((f) => f.path), 'one watched file: infra/kms.tf').toEqual(['infra/kms.tf']);
    const added = (declared.files?.[0]?.diff ?? '').split('\n').filter((l) => l.startsWith('+') || l.startsWith('-'));
    expect.soft(added, 'the diff adds exactly the comment and the line, and takes nothing away').toEqual([`+${COMMENT}`, `+${LINE}`]);
    expect.soft((declared.iam ?? []).map((d) => d.role), 'one IAM declaration, on the key module').toEqual(['infra/module.kms_pii']);
    expect.soft((declared.iam?.[0]?.line ?? '').endsWith(`${NH443_KMS_READER},]`), 'the read list ends with the adminUpdateUser role').toBe(true);
    expect.soft(declared.permission_lines ?? [], 'no permission-check line declared').toEqual([]);
    const base = baseCommit();
    if ((atBase(base, 'infra/kms.tf') ?? '').includes(NH443_KMS_READER)) return; // spent once the card is in develop
    const pins = spawnSync(process.execPath, [join(__dirname, 'support', 'pins', 'pins.mjs'), 'check', '--root', REPO], { cwd: REPO, encoding: 'utf8', timeout: 300_000, maxBuffer: 256 * 1024 * 1024 });
    expect.soft(pins.status, `pins.mjs check passes (${(pins.stdout + pins.stderr).slice(-800)})`).toBe(0);
  });
});
