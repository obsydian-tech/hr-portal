import { NH545_KMS_READER, withoutNh545KmsLine } from './support/nh-545/older'; // child lock nh-545.1
import { NH403_KMS_READERS } from './support/nh-403-older/grants'; // child lock nh-403.1
import { withoutNh391KmsLine, NH391_KMS_READER } from './support/nh-391/grants'; // child lock nh-391.1
import { withoutNh393KmsLine, NH393_KMS_READER } from './support/nh-393/grants'; // child lock nh-393.1
import { withoutNh397KmsLine, NH397_KMS_READER } from './support/nh-397/grants'; // child lock nh-397.1
import { NH396_KMS_ENTRY, NH396_KMS_READERS, withoutNh396KmsLines } from './support/nh-396-older/grants'; // child lock nh-396.1
import { NH394_KMS_READERS, withoutNh394KmsLines } from './support/nh-394-older/grants'; // child lock nh-394.1
import { NH395_KMS_READER, withoutNh395KmsLine } from './support/nh-395/grants'; // child lock nh-395.1
import { baseWithoutLookup, withLookupKmsLine } from './support/nh-261-b/removal'; // child lock rec-09-kms.1
import { NH390_KMS_ENTRY, withoutNh390KmsLine } from './support/nh-390/grants'; // child lock of nh-390 (NH-390 step A)
import { withoutNh406KmsLine, NH406_KMS_READER } from './support/nh-406/grants'; // child lock of nh-406
import { NH443_KMS_READER, withoutNh443KmsLine } from './support/nh-443/grants'; // child lock nh-443.1
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { ON_DEV, expect, test } from './support/fixtures';
import { REPO, attributes, blocks, tfFiles } from './support/infra-harness';
import { MANAGE_DRAFTS_ARN, withoutManageDraftsLine, withoutOnce } from './support/rec-09.2/kms';
import { REC08_KMS_READER, withoutRec08KmsLine } from './support/rec-08/grants'; // child lock rec-08.1
import { REC054_KMS_READER, withoutRec054KmsLine } from './support/rec-05.4/grants'; // child lock rec-05.4
import { REC10_KMS_READER, withoutRec10KmsLine } from './support/rec-10/grants'; // child lock rec-10.1: the run role's one read-list line (rec-10.spec.ts AC-11 pins it)

/**
 * REC-09 key line (NH-243). manageDrafts, the drafts Lambda REC-09 adds, asks lambda/shared/modules.mjs whether Recruitment is on: one GetItem on the
 * tenants table, which the PII key encrypts. Without its role on the key's read list that read is refused and every /v1/drafts route fails on pepla-dev.
 * The role is made in talent-flow-infra by the REC-09 merge, so the key names it one merge later (rec-04.1 and ten-02.12 did the same).
 * Notes: cards/rec-09.md (child lock rec-09.2). chat-15 AC-12, onb-22 AC-8, rec-05-kms AC-4, rec-06.1 AC-9, rec-16 AC-6 (c) and AC-10 and ten-02 AC-13
 * leave out exactly this one line, at most once; this file pins it exactly once.
 *
 * Every test reads files only (Terraform as text). Nothing here calls AWS or any AI. Runs once, at 1280.
 */
const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it reads files.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};

const TF = join(REPO, 'talent-flow-infra');
const BASE = JSON.parse(readFileSync(join(__dirname, 'support', 'rec-09.2', 'kms-lists.c790f75.json'), 'utf8')) as {
  kmsTfSha256: string;
  allowed_role_arns: string[];
  dynamodb_read_role_arns: string[];
  cognito_sender_decrypt_role_arns: string[];
};

/** The entries of one list of module kms_pii, comments left out, whitespace removed. */
const kmsList = (name: string): string[] => {
  const mod = blocks(tfFiles(), 'module').filter((b) => b.labels[0] === 'kms_pii');
  expect(mod, 'one module kms_pii in infra/').toHaveLength(1);
  const v = attributes(mod[0]!.body).get(name) ?? '';
  expect(v, `kms_pii sets ${name} as a list`).toMatch(/^\[[\s\S]*\]$/);
  return v.slice(1, -1).split(',').filter(Boolean);
};
const count = (list: string[], entry: string) => list.filter((e) => e === entry).length;
const local = (name: string): string => {
  const hits = tfFiles(TF).map((f) => new RegExp(`^\\s*${name}\\s*=\\s*"([^"]*)"`, 'm').exec(readFileSync(f, 'utf8'))?.[1]).filter((x) => x !== undefined);
  expect(hits, `local.${name} is set once in talent-flow-infra`).toHaveLength(1);
  return hits[0]!;
};
const resolveLocals = (v: string) => v.replace(/\$\{local\.(\w+)\}/g, (_m, n: string) => local(n));

test.describe('REC-09 key line · manageDrafts can use the PII key', () => {
  test('AC-1 manageDrafts is on the read list once, and on no other list', async ({}, testInfo) => {
    once(testInfo.project.name);
    expect(count(kmsList('dynamodb_read_role_arns'), MANAGE_DRAFTS_ARN), `dynamodb_read_role_arns holds ${MANAGE_DRAFTS_ARN} once (the Recruitment check on the tenants table)`).toBe(1);
    for (const list of ['allowed_role_arns', 'cognito_sender_decrypt_role_arns']) {
      expect(kmsList(list).filter((e) => /manageDrafts|manage_drafts/.test(e)), `${list} does not hold the drafts role in any spelling`).toEqual([]);
    }
    expect(kmsList('dynamodb_read_role_arns').filter((e) => /manageDrafts|manage_drafts/.test(e) && e !== MANAGE_DRAFTS_ARN), 'no other spelling of the role on the read list').toEqual([]);
  });

  test('AC-2 The ARN is the role the drafts Lambda runs as, made in talent-flow-infra with the /talent-flow/ path', async ({}, testInfo) => {
    once(testInfo.project.name);
    const fns = blocks(tfFiles(TF), 'resource').filter((b) => b.labels[0] === 'aws_lambda_function');
    const fn = fns.filter((b) => resolveLocals((attributes(b.body).get('function_name') ?? '').replace(/^local\.(\w+)$/, '"${local.$1}"')) === '"manageDrafts"');
    expect(fn, 'one Lambda manageDrafts in talent-flow-infra').toHaveLength(1);
    expect(attributes(fn[0]!.body).get('role'), 'manageDrafts runs as aws_iam_role.manage_drafts').toBe('aws_iam_role.manage_drafts.arn');
    const role = blocks(tfFiles(TF), 'resource').filter((b) => b.labels[0] === 'aws_iam_role' && b.labels[1] === 'manage_drafts');
    expect(role, 'one aws_iam_role.manage_drafts').toHaveLength(1);
    const a = attributes(role[0]!.body);
    const name = resolveLocals(a.get('name') ?? '').replace(/^"|"$/g, '');
    expect(a.get('path'), 'the role has the path /talent-flow/').toBe('"/talent-flow/"');
    expect(`"arn:aws:iam::\${var.aws_account_id}:role/talent-flow/${name}"`, 'the key names the role by its own name and path').toBe(MANAGE_DRAFTS_ARN);
  });

  test('AC-3 Nothing else on the key\'s three role lists moves', async ({}, testInfo) => {
    once(testInfo.project.name);
    expect(withoutOnce(withoutOnce(withoutOnce(withoutOnce(withoutOnce(withoutOnce(withoutOnce(withoutOnce(withoutOnce(withoutOnce(withoutOnce(withoutOnce(withoutOnce(withoutOnce(withoutOnce(withoutOnce(withoutOnce(kmsList('dynamodb_read_role_arns'), NH545_KMS_READER) /* child lock nh-545.1: phoneHr's role, once (nh-545.spec.ts AC-8) */, NH403_KMS_READERS[0]!), NH403_KMS_READERS[1]!) /* child lock nh-403.1: its two roles, once each (nh-403.spec.ts AC-9) */, NH443_KMS_READER /* child lock nh-443.1: adminUpdateUser's role, once (nh-443.spec.ts AC-1) */), NH396_KMS_READERS[0]! /* child lock nh-396.1: signUpStart's role, once (nh-396.spec.ts AC-A18) */), NH396_KMS_READERS[1]! /* child lock nh-396.1: signUpConfirm's role, once */), NH394_KMS_READERS[0]! /* child lock nh-394.1: companyReplyAddress's role, once (nh-394.spec.ts AC-A13) */), NH394_KMS_READERS[1]! /* child lock nh-394.1: confirmReplyAddress's role, once */), NH397_KMS_READER /* child lock nh-397.1: companySetUp's role, once (nh-397.spec.ts AC-A12) */), NH393_KMS_READER /* child lock nh-393.1: companyLogo's role, once (nh-393.spec.ts AC-A11) */), NH395_KMS_READER /* child lock nh-395.1: sendNotificationEmail's role, once (nh-395.spec.ts AC-A11) */), NH391_KMS_READER /* child lock nh-391.1: manageCompany's role, once (nh-391.spec.ts AC-A12) */), NH406_KMS_READER /* child lock of nh-406: adminCreateUser's role, once (nh-406.spec.ts AC-8) */), MANAGE_DRAFTS_ARN), REC054_KMS_READER), REC10_KMS_READER), REC08_KMS_READER), 'dynamodb_read_role_arns is as on develop c790f75 apart from manageDrafts').toEqual(BASE.dynamodb_read_role_arns);
    expect(withoutOnce(withoutOnce(kmsList('allowed_role_arns'), NH390_KMS_ENTRY), NH396_KMS_ENTRY /* child lock nh-396.1: selfSignUpCompany's role, once (nh-396.spec.ts AC-A18) */) /* child lock of nh-390: createCompany's role, once (nh-390.spec.ts AC-A8) */, 'allowed_role_arns is as on develop c790f75').toEqual(baseWithoutLookup(BASE.allowed_role_arns)); // child lock rec-09-kms.1: NH-261 step B takes the public employee lookup away (nh-261-b.spec.ts judges it; excused only once the removal is whole)
    expect(kmsList('cognito_sender_decrypt_role_arns'), 'cognito_sender_decrypt_role_arns is as on develop c790f75 (the Cognito email sender only)').toEqual(BASE.cognito_sender_decrypt_role_arns);
  });

  test('AC-4 infra/kms.tf differs from develop c790f75 by that one line (and the comment above it) and nothing else', async ({}, testInfo) => {
    once(testInfo.project.name);
    const text = readFileSync(join(REPO, 'infra', 'kms.tf'), 'utf8');
    expect(createHash('sha256').update(withoutNh396KmsLines( /* child lock nh-396.1 */ withoutNh397KmsLine( /* child lock nh-397.1 */ withoutNh393KmsLine( /* child lock nh-393.1 */ withoutNh395KmsLine( /* child lock nh-395.1 */ withoutNh391KmsLine( /* child lock nh-391.1 */ withoutNh406KmsLine( /* child lock of nh-406 */ withoutNh390KmsLine(withoutRec08KmsLine(withoutRec10KmsLine(withoutRec054KmsLine(withoutManageDraftsLine(withLookupKmsLine(withoutNh394KmsLines(withoutNh443KmsLine(withoutNh545KmsLine(text) /* child lock nh-545.1: phoneHr's read-list line taken out once */) /* child lock nh-443.1: adminUpdateUser's read-list line taken out once */) /* child lock nh-394.1: NH-394's two read-list lines taken out once each */))))))))))))).digest('hex'), 'infra/kms.tf is byte for byte as on develop c790f75 once the manageDrafts line is taken out once').toBe(BASE.kmsTfSha256);
    // Child lock rec-09-kms.1: once NH-261 step B's removal is whole, its one allowed_role_arns line is put back where it stood before hashing (support/nh-261-b/removal.ts).
    expect(text.split(MANAGE_DRAFTS_ARN).length - 1, 'the ARN appears once in kms.tf').toBe(1);
  });
});
