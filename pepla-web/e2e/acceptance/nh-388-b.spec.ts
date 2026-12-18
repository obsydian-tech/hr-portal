import { execFileSync } from 'node:child_process';
import { distinct } from './support/nh-395/older'; // child lock nh-395.1
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';
import { stripComments } from './support/infra-harness';
import {
  A, B, CARD_NAME, EMP, FILE, MAIL, NEW_PERSON, SETTING_NAME, STAFF, TENANTS, cardReads, everything, reader, rowsOf, run, tokenOf, world,
  type Run,
} from './support/nh-388-b/world';
import { card } from './support/nh-388/world';
import { REPO } from './support/infra-harness';

/**
 * NH-388 (MT-02) step B, lock nh-388-b: the server reads the company's name from its company card, and the fixed COMPANY_NAME
 * setting goes. Spec: onboarding-cards/specs/NH-388.md, step B items 1 to 9, AC-B1 to AC-B10 (AC-B12 is the existing onb-05
 * dev test, unchanged). Card notes: cards/nh-388-b.md.
 *
 * Every criterion here runs the real handlers once each, in a fresh Node process, against a fake AWS (support/nh-388-b/world.ts),
 * or reads files and runs the permission check. Nothing reaches AWS, Postmark or any AI. They run once, at 1280.
 * Company A's card says "Kestrel Freight (Pty) Ltd", company B's "Umoya Water Co". Every run is also given the old COMPANY_NAME
 * setting with a decoy value ("Decoy Setting Bakery"), which must appear nowhere.
 */

const once = (): void => test.skip(test.info().project.name === 'phone-390', 'Runs once, at 1280: it runs handlers or reads files.');
const asText = (r: Run): string => `${r.status} ${r.raw.slice(0, 300)}${r.error ? ` ${r.error.name}: ${r.error.message.slice(0, 800)}` : ''}`;
const FIVE = ['createEmployee', 'resendInvite', 'lookupInvite', 'getMyStart', 'recordConsent'] as const;
const ROLES = { createEmployee: 'create_employee', resendInvite: 'resend_invite', lookupInvite: 'lookup_invite', getMyStart: 'get_my_start', recordConsent: 'record_consent' } as const;
const RENAMED_B = 'Umoya Water Holdings';
/** The privacy notice module, loaded from the repository (its words are ONB-05's, not this card's). */
const notice = async (): Promise<{ CURRENT_NOTICE_VERSION: string; renderNotice: (v: string, c: string) => unknown; noticeHash: (n: unknown) => string }> =>
  import(pathToFileURL(join(REPO, 'lambda', 'shared', 'privacy-notice.mjs')).href);

/** Neither the other company's name, nor the decoy setting, is anywhere in what the run answered, logged or sent. */
function onlyOwn(r: Run, own: 'A' | 'B', what: string): void {
  const other = own === 'A' ? CARD_NAME.B : CARD_NAME.A;
  const text = everything(r);
  expect.soft(text, `${what}: the other company's name is nowhere`).not.toContain(other);
  expect.soft(text, `${what}: the old setting's value is nowhere`).not.toContain(SETTING_NAME);
}
const inviteLines = (r: Run) => r.logs.filter((l) => l.includes('Invite failed'));

test.describe('NH-388 step B: the name comes from the company card (runs the handlers once, at 1280)', () => {
  test('AC-B1 companyName answers the card\'s name on one trimmed line; \'\' for a bad id, no card, another company\'s card, no name or a read error; it never throws; a read error logs only the company id and the error name', () => {
    once();
    test.setTimeout(3 * 60_000);
    const a = reader(A);
    expect(a.threw, `lambda/shared/company.mjs exports companyName and it answers (${asText(a)})`).toBeUndefined();
    expect(a.name, 'company A\'s card').toBe(CARD_NAME.A);
    expect(reader(B).name, 'company B\'s card').toBe(CARD_NAME.B);
    const reads = cardReads(a);
    expect.soft(reads.map((c) => [c.input?.TableName, c.input?.Key?.pk?.S, c.input?.Key?.sk?.S]), 'one GetItem of TENANT#<id> / PROFILE on the company list').toEqual([[TENANTS, `TENANT#${A}`, 'PROFILE']]);
    const asked = String(reads[0]?.input?.ProjectionExpression ?? '').split(',').map((n) => n.trim()).map((n) => (n.startsWith('#') ? reads[0]?.input?.ExpressionAttributeNames?.[n] : n)).sort();
    expect.soft(asked, 'it asks for the company id and the name only').toEqual(['name', 'tenant_id']);

    for (const [stored, want] of [[`  ${CARD_NAME.A}  `, CARD_NAME.A], ['Kestrel Freight\r\n(Pty)\tLtd ', 'Kestrel Freight (Pty) Ltd'], ['Kestrel\n\nFreight', 'Kestrel Freight']] as const) {
      const t = world();
      t[TENANTS] = [...t[TENANTS]!.filter((r) => r['sk']?.S !== 'PROFILE'), card({ id: A, name: stored })];
      expect.soft(reader(A, { tables: t }).name, `stored ${JSON.stringify(stored)}: one trimmed line`).toBe(want);
    }
    const C = 'ten_cccccccccccccccccccccccccc';
    const mismatch = world();
    mismatch[TENANTS]!.push({ ...card({ id: C, name: 'Somebody Else Ltd' }), tenant_id: { S: A } });
    for (const [label, id, o] of [
      ['an empty id', '', {}], ['an id of the wrong shape', 'DEFAULT', {}], ['no id at all', undefined, {}], ['a number', 42, {}],
      ['no card for the company', C, {}], ['a card whose tenant_id is another company\'s', C, { tables: mismatch }],
      ['a card with no name', B, { tables: world({ nameB: null }) }], ['a card whose name is only spaces', B, { tables: world({ nameB: '   ' }) }],
    ] as const) {
      const r = reader(id, o as never);
      expect.soft([r.threw, r.name], `${label}: '' and no throw`).toEqual([undefined, '']);
    }
    const failed = reader(B, { fail: { service: 'dynamodb', ops: ['GetItem'], name: 'ProvisionedThroughputExceededException', message: 'nh388b-secret-error-words' } });
    expect([failed.threw, failed.name], 'a read error: \'\' and no throw').toEqual([undefined, '']);
    const line = failed.logs.find((l) => l.includes('Company read failed'));
    expect(line, `a read error logs "Company read failed" (${failed.logs.join(' | ').slice(0, 600)})`).toBeTruthy();
    expect.soft(line, 'with the company id').toContain(B);
    expect.soft(line, 'and the error name').toContain('ProvisionedThroughputExceededException');
    expect.soft(failed.logs.join('\n'), 'never the error\'s words').not.toContain('nh388b-secret-error-words');
  });

  test('AC-B2 Registering an employee: the invite email carries the caller\'s company card name in subject and lead (today\'s words); company B\'s caller never sends company A\'s name; nothing in the request picks the company', () => {
    once();
    test.setTimeout(3 * 60_000);
    for (const [who, own, staff] of [['hrB', 'B', STAFF.hrB], ['hrA', 'A', STAFF.hrA]] as const) {
      const other = own === 'B' ? A : B;
      const r = run('createEmployee', {
        who, method: 'POST',
        body: NEW_PERSON({ hr_staff_id: staff, company: CARD_NAME[own === 'B' ? 'A' : 'B'], tenant_id: other, company_name: SETTING_NAME }),
        headers: { 'x-tenant-id': other, 'x-company-name': SETTING_NAME },
      });
      expect(r.status, `${who}: the employee is registered (${asText(r)})`).toBe(201);
      expect(r.mail, `${who}: one invite email is handed to Postmark`).toHaveLength(1);
      const m = r.mail[0] ?? {};
      expect.soft(String(m.Subject), `${who}: the subject names ${own}'s card`).toContain(CARD_NAME[own]);
      expect.soft(String(m.TextBody), `${who}: the text names ${own}'s card`).toContain(CARD_NAME[own]);
      expect.soft(String(m.HtmlBody), `${who}: the HTML names ${own}'s card`).toContain(CARD_NAME[own]);
      onlyOwn(r, own, who);
      expect.soft(cardReads(r).map((c) => c.input?.Key?.pk?.S), `${who}: only its own card is read`).toEqual(cardReads(r).map(() => `TENANT#${own === 'B' ? B : A}`));
      expect.soft(inviteLines(r), `${who}: no "Invite failed" line`).toEqual([]);
    }
  });

  test('AC-B3 Resending an invite: the name is the card of the employee row\'s company, whatever the caller sends; an old row with no company stamp uses the legacy company\'s card', () => {
    once();
    test.setTimeout(3 * 60_000);
    const cases = [
      ['hrB', EMP.b1, MAIL.b1, 'B'], ['hrA', EMP.a1, MAIL.a1, 'A'], ['hrA', EMP.legacy, MAIL.legacy, 'A'],
    ] as const;
    for (const [who, id, to, own] of cases) {
      const other = own === 'B' ? A : B;
      const r = run('resendInvite', { who, method: 'POST', path: { id }, body: { company: CARD_NAME[own === 'B' ? 'A' : 'B'], tenant_id: other }, headers: { 'x-tenant-id': other } });
      expect(r.status, `${who} resends ${id} (${asText(r)})`).toBe(200);
      expect(r.mail, `${who}/${id}: one email`).toHaveLength(1);
      expect.soft(r.mail[0]?.To, `${who}/${id}: to the employee`).toBe(to);
      expect.soft(String(r.mail[0]?.Subject), `${who}/${id}: subject names ${own}'s card`).toContain(CARD_NAME[own]);
      expect.soft(String(r.mail[0]?.TextBody), `${who}/${id}: text names ${own}'s card`).toContain(CARD_NAME[own]);
      onlyOwn(r, own, `${who}/${id}`);
    }
    const cross = run('resendInvite', { who: 'hrB', method: 'POST', path: { id: EMP.a1 } });
    expect.soft([cross.status, cross.mail.length], 'B cannot resend A\'s employee (404, no email)').toEqual([404, 0]);
  });

  test('AC-B4 Looking up an invite link answers the card name of the invite\'s company (live, expired and used links); an old link with no company stamp answers the legacy company\'s card; nothing but the token is read from the request', () => {
    once();
    test.setTimeout(3 * 60_000);
    const look = (k: string, extra: Record<string, unknown> = {}, headers: Record<string, string> = {}) =>
      run('lookupInvite', { who: 'public', method: 'POST', body: { token: tokenOf(k), ...extra }, headers });
    for (const [k, status, own] of [['b1', 'ok', 'B'], ['b1old', 'expired', 'B'], ['b1used', 'used', 'B'], ['a1', 'ok', 'A'], ['legacy', 'ok', 'A']] as const) {
      const r = look(k);
      expect(r.status, `${k} (${asText(r)})`).toBe(200);
      expect.soft([r.body?.status, r.body?.company], `${k}: ${status}, company ${own}'s card`).toEqual([status, CARD_NAME[own]]);
      onlyOwn(r, own, k);
    }
    const sneaky = look('b1', { company: CARD_NAME.A, tenant_id: A, tenantId: A }, { 'x-tenant-id': A, 'x-company-name': SETTING_NAME });
    expect.soft(sneaky.body?.company, 'a company in the body or headers changes nothing').toBe(CARD_NAME.B);
    expect.soft(distinct(cardReads(sneaky).map((c) => c.input?.Key?.pk?.S)) /* child lock nh-395.1: read once for the pause, once for the name */, 'only B\'s card is read').toEqual([`TENANT#${B}`]);
    onlyOwn(sneaky, 'B', 'with A in the request');
    const bad = look('nope-not-a-link');
    expect.soft([bad.status, bad.body?.status, cardReads(bad).length], 'an unknown link reads no card').toEqual([200, 'invalid', 0]);
  });

  test('AC-B5 A company B employee\'s start page: company is B\'s card name, and the notice says it wherever {company} is; A\'s name and the old setting never', async () => {
    once();
    test.setTimeout(3 * 60_000);
    const { CURRENT_NOTICE_VERSION, renderNotice } = await notice();
    for (const [who, own] of [['empB', 'B'], ['empA', 'A']] as const) {
      const r = run('getMyStart', { who });
      expect(r.status, `${who} (${asText(r)})`).toBe(200);
      expect.soft(r.body?.company, `${who}: company`).toBe(CARD_NAME[own]);
      expect.soft(r.body?.notice, `${who}: the notice is the current one rendered with ${own}'s card name`).toEqual(renderNotice(CURRENT_NOTICE_VERSION, CARD_NAME[own]));
      expect.soft(JSON.stringify(r.body?.notice), `${who}: the notice names ${own}`).toContain(CARD_NAME[own]);
      expect.soft(JSON.stringify(r.body?.notice), `${who}: no {company} left`).not.toContain('{company}');
      onlyOwn(r, own, who);
    }
  });

  test('AC-B6 Accepting the notice stores the fingerprint of the notice exactly as the start page served it for that company; renaming the card later does not make the person look un-consented', async () => {
    once();
    test.setTimeout(3 * 60_000);
    const { CURRENT_NOTICE_VERSION, noticeHash, renderNotice } = await notice();
    const start = run('getMyStart', { who: 'empB' });
    expect(start.status, asText(start)).toBe(200);
    const saved = run('recordConsent', { who: 'empB', method: 'POST', body: { version: CURRENT_NOTICE_VERSION, company: CARD_NAME.A, tenant_id: A } });
    expect(saved.status, `consent recorded (${asText(saved)})`).toBe(201);
    const rows = rowsOf(saved, 'employee_consents').filter((r) => r['employee_id'] === EMP.b1);
    expect(rows, 'one consent row for B\'s employee').toHaveLength(1);
    expect.soft(rows[0]?.['notice_sha256'], 'the fingerprint is of the notice the start page served').toBe(noticeHash(start.body?.notice));
    expect.soft(rows[0]?.['notice_sha256'], 'which is the notice rendered with B\'s card name').toBe(noticeHash(renderNotice(CURRENT_NOTICE_VERSION, CARD_NAME.B)));
    expect.soft(rows[0]?.['notice_sha256'], 'not the old setting\'s').not.toBe(noticeHash(renderNotice(CURRENT_NOTICE_VERSION, SETTING_NAME)));
    onlyOwn(saved, 'B', 'consent');

    const later = { ...saved.tables };
    later[TENANTS] = [...later[TENANTS]!.filter((r) => !(r['pk']?.S === `TENANT#${B}` && r['sk']?.S === 'PROFILE')), card({ id: B, name: RENAMED_B })];
    const after = run('getMyStart', { who: 'empB' }, { tables: later });
    expect(after.status, asText(after)).toBe(200);
    expect.soft(after.body?.company, 'the start page now shows the new name').toBe(RENAMED_B);
    expect.soft(after.body?.consent?.version, 'and the person still has consented (the check reads the version only)').toBe(CURRENT_NOTICE_VERSION);
  });

  test('AC-B7 No name on the card: register and resend keep or create the employee, send no email and log "Invite failed" with step email and reason NO_COMPANY_NAME; look-up, start page and consent answer 500 with nothing stored and one log line', async () => {
    once();
    test.setTimeout(4 * 60_000);
    const { CURRENT_NOTICE_VERSION } = await notice();
    for (const nameB of [null, '  '] as const) {
      const label = nameB === null ? 'no name' : 'a blank name';
      const t = () => world({ nameB });
      const made = run('createEmployee', { who: 'hrB', method: 'POST', body: NEW_PERSON({ hr_staff_id: STAFF.hrB }) }, { tables: t() });
      expect(made.status, `${label}: the employee is still created (${asText(made)})`).toBe(201);
      expect.soft(rowsOf(made, 'employees').filter((e) => e['email'] === NEW_PERSON().email && e['tenant_id'] === B), `${label}: stored, in company B`).toHaveLength(1);
      expect.soft(made.mail, `${label}: no email`).toEqual([]);
      const line = inviteLines(made).join('\n');
      expect.soft(line, `${label}: "Invite failed" with step email`).toMatch(/"step":"email"/);
      expect.soft(line, `${label}: and reason NO_COMPANY_NAME`).toMatch(/"reason":"NO_COMPANY_NAME"/);
      expect.soft(everything(made), `${label}: the old setting is not used instead`).not.toContain(SETTING_NAME);

      const again = run('resendInvite', { who: 'hrB', method: 'POST', path: { id: EMP.b1 } }, { tables: t() });
      expect.soft(again.status, `${label}: resend answers as for a failed send (${asText(again)})`).toBe(200);
      expect.soft(again.body?.email?.sent, `${label}: resend says not sent`).toBe(false);
      expect.soft(again.mail, `${label}: resend sends no email`).toEqual([]);
      expect.soft(rowsOf(again, 'employees').filter((e) => e['employee_id'] === EMP.b1), `${label}: the employee is kept`).toHaveLength(1);
      expect.soft(inviteLines(again).join('\n'), `${label}: resend logs reason NO_COMPANY_NAME`).toMatch(/"reason":"NO_COMPANY_NAME"/);

      for (const [fn, ask] of [
        ['lookupInvite', { who: 'public', method: 'POST', body: { token: tokenOf('b1') } }],
        ['lookupInvite', { who: 'public', method: 'POST', body: { token: tokenOf('b1old') } }],
        ['getMyStart', { who: 'empB' }],
        ['recordConsent', { who: 'empB', method: 'POST', body: { version: CURRENT_NOTICE_VERSION } }],
      ] as const) {
        const before = t();
        const r = run(fn, ask as never, { tables: before });
        expect.soft([r.status, r.body], `${label}: ${fn} answers 500 Something went wrong (${asText(r)})`).toEqual([500, { error: 'Something went wrong' }]);
        expect.soft(r.calls.filter((c) => c.service === 'dynamodb' && /Put|Update|Delete|Write/.test(c.op ?? '')).map((c) => `${c.op} ${c.table}`), `${label}: ${fn} stores nothing`).toEqual([]);
        expect.soft(r.logs.filter((l) => /^(error|warn|console\.(error|warn))\b/.test(l)).length, `${label}: ${fn} writes a log line (${r.logs.join(' | ').slice(0, 400)})`).toBeGreaterThanOrEqual(1);
        expect.soft(everything(r), `${label}: ${fn} never uses the old setting`).not.toContain(SETTING_NAME);
      }
    }
  });

  test('AC-B8 The COMPANY_NAME setting is gone from lambda/, infra/ and talent-flow-infra/ (the skip reason NO_COMPANY_NAME stays); company_name is gone from infra/; the settings check passes; createEmployee\'s unit test no longer sets it', () => {
    once();
    test.setTimeout(3 * 60_000);
    const READ = /\.(m?js|cjs|ts|tf|tfvars|py|json|ya?ml|sh)$/;
    const files = (dir: string): string[] => {
      const out: string[] = [];
      const walk = (d: string): void => {
        for (const n of readdirSync(d)) {
          if (['node_modules', '.terraform', 'dist', 'build', '.git'].includes(n)) continue;
          const p = join(d, n);
          const s = statSync(p);
          if (s.isDirectory()) walk(p); else if (READ.test(n)) out.push(p);
        }
      };
      try { walk(join(REPO, dir)); } catch { /* the folder may not exist */ }
      return out;
    };
    const hits: string[] = [];
    for (const f of [...files('lambda'), ...files('infra'), ...files('talent-flow-infra')]) {
      const text = readFileSync(f, 'utf8');
      text.split('\n').forEach((l, i) => {
        if (/process\.env\.COMPANY_NAME\b|process\.env\[\s*['"]COMPANY_NAME['"]\s*\]|requireSetting\(\s*['"]COMPANY_NAME['"]\s*\)|\bCOMPANY_NAME\s*[=:]|['"]COMPANY_NAME['"]\s*:/.test(l)) hits.push(`${relative(REPO, f)}:${i + 1}: ${l.trim().slice(0, 120)}`);
      });
    }
    expect(hits, 'no read or setting of COMPANY_NAME is left').toEqual([]);
    const int01 = readFileSync(join(REPO, 'lambda', 'scheduleInterview', 'int01.mjs'), 'utf8');
    expect.soft(int01, 'the interview emails\' skip reason NO_COMPANY_NAME stays').toContain("'NO_COMPANY_NAME'");
    const tf: string[] = [];
    for (const f of files('infra')) {
      const text = f.endsWith('.tf') ? stripComments(readFileSync(f, 'utf8')) : readFileSync(f, 'utf8');
      text.split('\n').forEach((l, i) => { if (/variable\s+"company_name"|^\s*company_name\s*=|var\.company_name\b/.test(l)) tf.push(`${relative(REPO, f)}:${i + 1}: ${l.trim()}`); });
    }
    expect(tf, 'variable "company_name", company_name = and var.company_name appear nowhere under infra/').toEqual([]);
    let check = { status: 0, out: '' };
    try { check.out = execFileSync('python3', [join(REPO, 'scripts', 'ci', 'check-lambda-settings.py')], { cwd: REPO, encoding: 'utf8', stdio: 'pipe' }); } catch (e) {
      const err = e as { status?: number; stdout?: string; stderr?: string };
      check = { status: err.status ?? 1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
    }
    expect.soft(check.status, `scripts/ci/check-lambda-settings.py passes:\n${check.out.slice(-1200)}`).toBe(0);
    const unit = readFileSync(join(REPO, 'lambda', 'createEmployee', 'index.test.mjs'), 'utf8');
    expect.soft(unit, 'createEmployee\'s unit test sets no COMPANY_NAME').not.toMatch(/\bCOMPANY_NAME\b/);
    expect.soft(readFileSync(join(REPO, 'lambda', 'shared', 'privacy-notice.mjs'), 'utf8'), 'privacy-notice.mjs\'s header no longer names the COMPANY_NAME setting (item 7)').not.toMatch(/COMPANY_NAME setting/);
    expect.soft(unit, 'and gives the fake a company card (TENANT#<id> / PROFILE with a name)').toMatch(/PROFILE/);
  });

  test('AC-B9 Exactly five new IAM lines, each Allow dynamodb:GetItem on the company list table (no index, no wildcard) for the five roles, all declared in allow/nh-388-b.json; infra/kms.tf unchanged; each of the five functions knows the company list table; the "functions read:" line moves only by the card reads', () => {
    once();
    test.setTimeout(6 * 60_000);
    const base = baseCommit();
    // Judged on this step's own change only: once step B is in develop (this file is at the base), later cards' lines are theirs.
    if (landedAt(base, 'nh-388-b.spec.ts')) return;
    const iam = (at?: string) => JSON.parse(execFileSync('node', [join(__dirname, 'support', 'pins', 'pins.mjs'), 'iam', '--root', REPO, ...(at ? ['--at', at] : [])], { cwd: REPO, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }));
    const linesOf = (o: any): string[] => o?.lines ?? (o ? [JSON.stringify(o)] : []);
    const added = (now: any, was: any): string[] => Object.entries(now.owners as Record<string, unknown>)
      .flatMap(([owner, o]) => linesOf(o).filter((l) => !linesOf(was.owners[owner]).includes(l)).map((l) => `${owner} | ${l}`)).sort();
    const [here, there] = [iam(), iam(base)];
    const declared = JSON.parse(readFileSync(join(__dirname, 'allow', 'nh-388-b.json'), 'utf8')) as { iam?: Array<{ role: string; line: string }>; files?: unknown[]; permission_lines?: unknown[] };
    const news = added(here, there);
    expect(news, 'the new IAM lines are exactly the declared ones').toEqual((declared.iam ?? []).map((d) => `${d.role} | ${d.line}`).sort());
    expect(added(there, here), 'no IAM line goes away').toEqual([]);
    expect(news, 'five new lines').toHaveLength(5);
    for (const fn of FIVE) {
      const mine = news.filter((l) => l.includes(ROLES[fn]));
      expect.soft(mine, `${fn}: one new line on its role`).toHaveLength(1);
      expect.soft(mine[0] ?? '', `${fn}: Allow dynamodb:GetItem`).toMatch(/Allow/);
      expect.soft(mine[0] ?? '', `${fn}: GetItem only`).toMatch(/dynamodb:GetItem/);
      expect.soft(mine[0] ?? '', `${fn}: no other action`).not.toMatch(/dynamodb:(?!GetItem\b)\w+/);
      expect.soft(mine[0] ?? '', `${fn}: on the company list table`).toMatch(/aws_dynamodb_table\.tenants\.arn/);
      expect.soft(mine[0] ?? '', `${fn}: no index, no wildcard`).not.toMatch(/\/index|\*/);
    }
    const git = (...a: string[]) => execFileSync('git', a, { cwd: REPO, encoding: 'utf8', stdio: 'pipe' });
    expect.soft(git('diff', '--name-only', base, '--', 'infra/kms.tf').trim(), 'infra/kms.tf is unchanged').toBe('');
    const tf = stripComments(readFileSync(join(REPO, 'infra', 'lambdas.tf'), 'utf8'));
    for (const fn of FIVE) {
      const b = blocks(tf, 'aws_lambda_function').find((x) => x.name === ROLES[fn])?.body ?? '';
      expect.soft(b, `${fn} (aws_lambda_function.${ROLES[fn]}) has TENANTS_TABLE = aws_dynamodb_table.tenants.name`).toMatch(/TENANTS_TABLE\s*=\s*aws_dynamodb_table\.tenants\.name/);
    }
    const run2 = (cwd: string) => {
      try { return { status: 0, out: execFileSync('python3', [join(cwd, 'scripts', 'ci', 'check-permissions.py'), '--mode', 'enforce', '--base-ref', base], { cwd, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 }) }; } catch (e) {
        const err = e as { status?: number; stdout?: string; stderr?: string };
        return { status: err.status ?? 1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
      }
    };
    const line = (s: string) => s.split('\n').find((x) => x.startsWith('functions read:')) ?? '(no line)';
    const mine = run2(REPO);
    expect.soft(mine.status, `scripts/ci/check-permissions.py --mode enforce passes:\n${mine.out.slice(-1500)}`).toBe(0);
    const dir = mkdtempSync(join(tmpdir(), 'nh-388-b-base-'));
    try {
      execFileSync('git', ['worktree', 'add', '--detach', '--quiet', dir, base], { cwd: REPO, stdio: 'pipe' });
      const was = counts(line(run2(dir).out));
      const now = counts(line(mine.out));
      expect(now && was, `both "functions read:" lines read (develop: ${JSON.stringify(was)}, here: ${JSON.stringify(now)})`).toBeTruthy();
      const moved = Object.fromEntries(Object.keys(was!).map((k) => [k, now![k]! - was![k]!]));
      expect.soft(moved['calls found'], 'calls found and allowed move together (each new card read is allowed)').toBe(moved['allowed']);
      expect.soft(moved['calls found']! >= 0 && moved['calls found']! <= 6, `calls found moves by 0 to 6 (moved ${moved['calls found']})`).toBe(true);
      expect.soft(Object.entries(moved).filter(([k, v]) => !['calls found', 'allowed'].includes(k) && v !== 0), 'no other count moves').toEqual([]);
    } finally {
      try { execFileSync('git', ['worktree', 'remove', '--force', dir], { cwd: REPO, stdio: 'pipe' }); } catch { rmSync(dir, { recursive: true, force: true }); }
    }
  });

  test('AC-B10 Interview emails are unchanged: int01.mjs and privacy-notice.mjs words are not touched by this step (int-04 stays green untouched)', () => {
    once();
    const base = baseCommit();
    if (landedAt(base, 'nh-388-b.spec.ts')) return; // this step's own change only
    const git = (...a: string[]) => execFileSync('git', a, { cwd: REPO, encoding: 'utf8', stdio: 'pipe' });
    expect.soft(git('diff', '--name-only', base, '--', 'lambda/scheduleInterview/', 'lambda/shared/interview-emails.mjs', 'lambda/shared/interview-invite.mjs').trim(), 'the interview email code is unchanged').toBe('');
    // privacy-notice.mjs may change its header comment only (item 7): its NOTICES and functions are not touched.
    const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s+/g, ' ').trim();
    const was = git('show', `${base}:lambda/shared/privacy-notice.mjs`);
    const now = readFileSync(join(REPO, 'lambda', 'shared', 'privacy-notice.mjs'), 'utf8');
    expect.soft(strip(now) === strip(was), 'privacy-notice.mjs: only comments change').toBe(true);
    void FILE;
  });
});

function blocks(tf: string, type: string): Array<{ name: string; body: string }> {
  const out: Array<{ name: string; body: string }> = [];
  const head = new RegExp(`resource\\s+"${type}"\\s+"(\\w+)"\\s*\\{`, 'g');
  for (let m = head.exec(tf); m; m = head.exec(tf)) {
    let depth = 1;
    let i = head.lastIndex;
    for (; i < tf.length && depth > 0; i++) { if (tf[i] === '{') depth++; else if (tf[i] === '}') depth--; }
    out.push({ name: m[1]!, body: tf.slice(head.lastIndex, i - 1) });
  }
  return out;
}

const COUNT_NAMES = ['functions read', 'workflows read', 'calls found', 'allowed', 'missing', 'key missing', 'could not judge', 'warnings', 'accepted'];
function counts(l: string): Record<string, number> | null {
  const m = /^functions read: (\d+), workflows read: (\d+), calls found: (\d+), allowed: (\d+), missing: (\d+), key missing: (\d+), could not judge: (\d+), warnings: (\d+), accepted: (\d+)$/.exec(l);
  return m ? Object.fromEntries(COUNT_NAMES.map((n, i) => [n, Number(m[i + 1])])) : null;
}

/** True when the base already holds this acceptance file (the step it belongs to has merged). */
function landedAt(base: string, file: string): boolean {
  try { execFileSync('git', ['cat-file', '-e', `${base}:pepla-web/e2e/acceptance/${file}`], { cwd: REPO, stdio: 'pipe' }); return true; } catch { return false; }
}

function baseCommit(): string {
  const git = (...a: string[]) => execFileSync('git', a, { cwd: REPO, encoding: 'utf8', stdio: 'pipe' }).trim();
  for (const ref of ['origin/develop', 'develop']) { try { return git('merge-base', 'HEAD', ref); } catch { /* next */ } }
  if (process.env['GITHUB_ACTIONS'] === 'true') {
    try { git('rev-parse', '--verify', '-q', 'HEAD^1'); } catch { git('fetch', '--no-tags', '--quiet', '--depth=2', 'origin', process.env['GITHUB_SHA'] ?? git('rev-parse', 'HEAD')); }
    try { return git('rev-parse', 'HEAD^1'); } catch { /* none */ }
  }
  throw new Error('develop is not known (git merge-base HEAD origin/develop): no base');
}
