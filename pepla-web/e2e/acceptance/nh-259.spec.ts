import { ON_DEV, expect, test } from './support/fixtures';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO } from './support/infra-harness';
import {
  A, B, COUNTS_A, COUNTS_B, DEVELOP_050C759, OTHER_ASKS, THABO, UNFINISHED_A, UNFINISHED_B, WAITING_A, WAITING_B, WORLDS,
  afterUploadRoutes, dynamo, listSource, manyDocs, otherAnswer, tables, waiting, writes,
  type Item, type Out, type Run, type Stored, type Tables,
} from './support/nh-259/world';

/**
 * NH-259 (leftover of ONB-06 / NH-175): an upload that never finished stays off HR's "Documents to check". Amber. Server only:
 * lambda/getDocumentVerifications ?waiting=true keeps only rows with no HR decision that pass ONB-21's hasFile
 * (lambda/shared/required-documents.mjs). Spec: onboarding-cards/specs/NH-259.md (D-259.1 to D-259.5; spec check passed in round 2).
 * Lock acceptance-lock/nh-259, with child locks onb-13.3, onb-07.3 and chat-05.5 in the same commit.
 *
 * The real Lambda runs in a fresh Node process each call against CHAT-05's fake AWS (support/nh-259/world.ts): the tenant-index
 * Query honours its ProjectionExpression and pages, the legacy Scan pages, every call is recorded and the tables come back after the
 * run. Companies A and B. Nothing reaches AWS or any AI service. Each test runs once, at 1280 (nothing here has a screen width).
 * No pepla-dev test (D-259.5).
 *
 * Pinned by the test writer where the spec leaves a choice:
 *  - D-T-259.1  "Rows written by both upload routes" (AC-1): the real generateDocumentUploadUrl and createMyUploadLink are run once
 *               each on the fake, and the rows they wrote are listed; the hand-made rows also carry each route's shape.
 *  - D-T-259.2  AC-2 is a no-change guard: a row whose file arrived is listed today too, so it passes on develop as well (like the
 *               guards of nh-343 AC-8 and nh-345). It fails when the new filter is too wide.
 *  - D-T-259.3  "Listed exactly as today" (AC-3) is the full list of company A's arrived rows, written out by hand in world.ts
 *               (WAITING_A), not a copy of today's Lambda (a copy would be app code in a frozen file).
 *  - D-T-259.4  AC-8's "same as before" answers were recorded from develop 050c759 on the same tables, into
 *               support/nh-259/develop-050c759.json, and are compared byte for byte (as chat-05 AC-4 does).
 *  - D-T-259.5  AC-7's text check: comments are taken out; the file must import hasFile from ../shared/required-documents.mjs and
 *               call it, and may name ocr_started_at and ocr_completed_at only as quoted field names, once each (the field list).
 *               It pins no other text of the file.
 *  - D-T-259.6  AC-6 checks the calls made and the tables after the run: no write of any kind, no S3 call, tables unchanged.
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS or reads files.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};
const ok = (o: Out, what: string) => {
  expect(o.run.error, `${what}: the handler did not throw`).toBeUndefined();
  expect(o.status, `${what}: 200\n${o.text.slice(0, 400)}`).toBe(200);
};
const ids = (o: Out): string[] => ((o.json?.items ?? []) as Item[]).map((i) => i.document_id);
const forgedAs = (c: string) => ({
  query: { tenant_id: c, tenantId: c, companyId: c, company: c },
  headers: { 'x-tenant-id': c, 'X-Tenant-Id': c, 'tenant-id': c, tenant_id: c },
  path: { tenant_id: c, tenantId: c, companyId: c },
  body: { tenant_id: c, tenantId: c, companyId: c },
});
const sumOf = (counts: Record<string, number> | undefined) => Object.values(counts ?? {}).reduce((n, v) => n + v, 0);
const documentsRead = (run: Run) => dynamo(run, 'documents').filter((c: any) => c.op === 'Query' || c.op === 'Scan');

test.describe('NH-259 Uploads that never finished stay off "Documents to check"', () => {
  // ---------------------------------------------------------------- AC-1

  test('AC-1 A PENDING row with no ocr_started_at and no ocr_completed_at is not in items, count or any counts bucket (rows of both upload routes)', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(120_000);
    for (const w of WORLDS) {
      for (const who of ['hrA', 'agentA'] as const) {
        const o = waiting(who, tables({ legacy: w.legacy }), { env: w.env });
        ok(o, `${w.name}, ${who}`);
        for (const id of UNFINISHED_A) expect.soft(ids(o), `${w.name}, ${who}: ${id} (no file) is not listed`).not.toContain(id);
        expect.soft(o.text, `${w.name}, ${who}: no unfinished upload anywhere in the answer`).not.toMatch(/doc_259_a_old_route|doc_259_a_link|doc_259_a_nodate_unfinished/);
        expect.soft(o.json?.count, `${w.name}, ${who}: count leaves them out`).toBe(WAITING_A.length);
        expect.soft(o.json?.counts, `${w.name}, ${who}: no counts bucket holds them`).toEqual(COUNTS_A);
      }
    }

    // The rows the two real upload routes write before the file is sent.
    const start = tables();
    const { t, made, runs } = afterUploadRoutes(start);
    for (const r of runs) expect(r.response?.statusCode, `the upload route answers 200\n${String(r.response?.body).slice(0, 300)}`).toBe(200);
    expect(made.length, 'generateDocumentUploadUrl and createMyUploadLink each wrote one row').toBe(2);
    for (const id of made) {
      const r: any = (t['documents'] ?? []).find((x: any) => x.document_id?.S === id);
      expect.soft(r?.ocr_status?.S, `${id}: written PENDING`).toBe('PENDING');
      expect.soft(r?.ocr_started_at, `${id}: no ocr_started_at`).toBeUndefined();
      expect.soft(r?.ocr_completed_at, `${id}: no ocr_completed_at`).toBeUndefined();
      expect.soft(r?.tenant_id?.S, `${id}: stamped with company A`).toBe(A);
    }
    const o = waiting('hrA', t);
    ok(o, 'after the two upload routes');
    for (const id of made) expect(ids(o), `${id} (link made, no file sent) is not listed`).not.toContain(id);
    expect(o.json?.count, 'and not counted').toBe(WAITING_A.length);
    expect(o.json?.counts, 'and in no bucket').toEqual(COUNTS_A);
  });

  // ---------------------------------------------------------------- AC-2

  test('AC-2 A PENDING row with ocr_started_at (file arrived, being read) is listed as READING and counted; so is one with only ocr_completed_at', async ({}, testInfo) => {
    once(testInfo.project.name);
    const one = (extra: Partial<Stored>): Stored => ({ company: 'A', employee: THABO.id, id: 'doc_259_one', type: 'NATIONAL_ID', status: 'PENDING', upload_timestamp: '2026-11-18T08:00:00.000Z', ...extra });
    const cases: Array<[string, Stored]> = [
      ['ocr_started_at only', one({ ocr_started_at: '2026-11-18T08:00:04.000Z' })],
      ['ocr_completed_at only', one({ ocr_completed_at: '2026-11-18T08:01:00.000Z' })],
      ['both', one({ ocr_started_at: '2026-11-18T08:00:04.000Z', ocr_completed_at: '2026-11-18T08:01:00.000Z' })],
    ];
    for (const w of WORLDS) {
      for (const [name, d] of cases) {
        const o = waiting('hrA', tables({ legacy: w.legacy, docs: [d] }), { env: w.env });
        ok(o, `${w.name}, ${name}`);
        expect.soft(o.json?.items, `${w.name}, PENDING with ${name}: listed as READING`).toEqual([
          { document_id: 'doc_259_one', employee_id: THABO.id, employee_name: `${THABO.first} ${THABO.last}`, document_type: 'NATIONAL_ID', check: 'READING', arrived_at: '2026-11-18T08:00:00.000Z' },
        ]);
        expect.soft(o.json?.count, `${w.name}, PENDING with ${name}: counted`).toBe(1);
        expect.soft(o.json?.counts?.READING, `${w.name}, PENDING with ${name}: in READING`).toBe(1);
      }
      // In the full tables too.
      const full = waiting('hrA', tables({ legacy: w.legacy }), { env: w.env });
      for (const id of ['doc_259_a_started', 'doc_259_a_completed_only']) {
        expect.soft((full.json?.items as Item[] | undefined)?.find((i) => i.document_id === id)?.check, `${w.name}: ${id} listed as READING`).toBe('READING');
      }
    }
  });

  // ---------------------------------------------------------------- AC-3

  test('AC-3 Rows that are not PENDING and have no HR decision are listed exactly as today: same six fields, oldest first, no date last, then document_id', async ({}, testInfo) => {
    once(testInfo.project.name);
    for (const w of WORLDS) {
      const o = waiting('hrA', tables({ legacy: w.legacy }), { env: w.env });
      ok(o, w.name);
      expect(Object.keys(o.json ?? {}).sort(), `${w.name}: the answer holds items, count and counts only`).toEqual(['count', 'counts', 'items']);
      for (const it of (o.json?.items ?? []) as Item[]) {
        expect.soft(Object.keys(it).sort(), `${w.name}, ${it.document_id}: only the six fields`).toEqual(['arrived_at', 'check', 'document_id', 'document_type', 'employee_id', 'employee_name']);
      }
      expect(o.json?.items, `${w.name}: company A's waiting list, in order`).toEqual(WAITING_A);
      expect(o.json?.count, `${w.name}: count`).toBe(WAITING_A.length);
      expect(o.json?.counts, `${w.name}: counts`).toEqual(COUNTS_A);
      for (const id of ['doc_259_a_pending_decided', 'doc_259_a_passed_decided']) expect.soft(ids(o), `${w.name}: ${id} has HR's decision: not listed, as today`).not.toContain(id);
    }
  });

  // ---------------------------------------------------------------- AC-4

  test('AC-4 count equals items.length and counts add up to count, with unfinished rows mixed across several read pages', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(120_000);
    const docs = manyDocs(30);
    const arrived = docs.filter((d) => d.status !== 'PENDING' || d.ocr_started_at || d.ocr_completed_at).map((d) => d.id).sort();
    expect(arrived.length, 'the world: 15 arrived, 15 unfinished').toBe(15);
    for (const w of WORLDS) {
      for (const pageSize of [3, 4, 7]) {
        const what = `${w.name}, ${pageSize} rows a page`;
        const o = waiting('hrA', tables({ legacy: w.legacy, docs }), { env: w.env, pageSize });
        ok(o, what);
        expect.soft([...ids(o)].sort(), `${what}: every arrived row from every page, and no unfinished one`).toEqual(arrived);
        expect.soft(o.json?.count, `${what}: count is items.length`).toBe((o.json?.items ?? []).length);
        expect.soft(o.json?.count, `${what}: count is the arrived rows`).toBe(arrived.length);
        expect.soft(sumOf(o.json?.counts), `${what}: counts add up to count`).toBe(o.json?.count);
        expect.soft(documentsRead(o.run).filter((c: any) => c.input?.ExclusiveStartKey).length, `${what}: the read follows LastEvaluatedKey`).toBeGreaterThan(0);
      }
    }
  });

  // ---------------------------------------------------------------- AC-5

  test('AC-5 Company B: B\'s rows never reach company A, A\'s unfinished row never reaches B; a company in the query or a header changes nothing', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(120_000);
    for (const w of WORLDS) {
      const t = tables({ legacy: w.legacy });
      for (const [label, forged] of [['plain', undefined], ['naming company B', forgedAs(B)]] as const) {
        for (const who of ['hrA', 'agentA'] as const) {
          const a = waiting(who, t, { env: w.env, forged });
          ok(a, `${w.name}, ${who} ${label}`);
          expect.soft(a.text, `${w.name}, ${who} ${label}: no row of company B, finished or not`).not.toMatch(/doc_259_b_/);
          expect.soft(a.json?.items, `${w.name}, ${who} ${label}: company A's list only`).toEqual(WAITING_A);
          expect.soft(a.json?.count, `${w.name}, ${who} ${label}: company A's count`).toBe(WAITING_A.length);
        }
      }
      for (const [label, forged] of [['plain', undefined], ['naming company A', forgedAs(A)]] as const) {
        for (const who of ['hrB', 'agentB'] as const) {
          const b = waiting(who, t, { env: w.env, forged });
          ok(b, `${w.name}, ${who} ${label}`);
          expect.soft(b.text, `${w.name}, ${who} ${label}: no row of company A`).not.toMatch(/doc_259_a_/);
          for (const id of UNFINISHED_B) expect.soft(ids(b), `${w.name}, ${who} ${label}: B's own unfinished upload is not listed`).not.toContain(id);
          expect.soft(b.json?.items, `${w.name}, ${who} ${label}: company B's own arrived rows`).toEqual(WAITING_B);
          expect.soft(b.json?.count, `${w.name}, ${who} ${label}: B's count`).toBe(WAITING_B.length);
          expect.soft(b.json?.counts, `${w.name}, ${who} ${label}: B's counts`).toEqual(COUNTS_B);
        }
      }
    }
  });

  // ---------------------------------------------------------------- AC-6

  test('AC-6 Nothing is written or deleted: no PutItem, UpdateItem, DeleteItem or BatchWriteItem on any table, no S3 call, the tables are unchanged', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(120_000);
    const runs: Array<[string, Tables, Out]> = [];
    for (const w of WORLDS) {
      const t = tables({ legacy: w.legacy });
      for (const who of ['hrA', 'agentA', 'hrB'] as const) runs.push([`${w.name}, ${who}`, t, waiting(who, t, { env: w.env })]);
      const many = tables({ legacy: w.legacy, docs: manyDocs(30) });
      runs.push([`${w.name}, many pages`, many, waiting('hrA', many, { env: w.env, pageSize: 3 })]);
    }
    for (const [what, t, o] of runs) {
      ok(o, what);
      expect.soft(writes(o.run).map((c: any) => `${c.op} ${c.table}`), `${what}: no write or delete of any kind`).toEqual([]);
      expect.soft((o.run.calls as any[]).filter((c) => c.service !== 'dynamodb' && c.service !== 'log').map((c) => `${c.service} ${c.op}`), `${what}: no S3 or other AWS call`).toEqual([]);
      expect.soft(dynamo(o.run).map((c: any) => c.op).filter((op: string) => op !== 'Query' && op !== 'Scan' && op !== 'GetItem' && op !== 'BatchGetItem'), `${what}: reads only`).toEqual([]);
      for (const name of ['employees', 'documents', 'document-verification']) {
        expect.soft(o.run.tables[name], `${what}: ${name} unchanged (every unfinished row is still there)`).toEqual(t[name]);
      }
    }
  });

  // ---------------------------------------------------------------- AC-7

  test('AC-7 getDocumentVerifications imports hasFile from ../shared/required-documents.mjs and has no second copy of the rule', async ({}, testInfo) => {
    once(testInfo.project.name);
    // Child lock nh-545.1: the list may live in shared/waiting-documents.mjs (the phone uses it too), when this function takes waitingRows from there. The rule is then judged in that file, by the same lines.
    const own = listSource();
    const movedTo = join(REPO, 'lambda', 'shared', 'waiting-documents.mjs');
    const moved = /import\s*\{\s*waitingRows\s*\}\s*from\s*['"]\.\.\/shared\/waiting-documents\.mjs['"]/.test(own) && /\bwaitingRows\s*\(/.test(own.replace(/import[^;]*;/g, '')) && existsSync(movedTo);
    if (moved) expect(own.replace(/\/\*[\s\S]*?\*\//g, ''), 'and nothing of the rule stays behind in the function').not.toMatch(/\bhasFile\b\s*[(=]|function\s+hasFile/);
    const code = (moved ? readFileSync(movedTo, 'utf8').replace(/(from\s*['"])\.\//g, '$1../shared/') : own).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
    const imports = [...code.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g)];
    const from = imports.filter((m) => m[1]!.split(',').map((s) => s.trim().split(/\s+as\s+/)[0]).includes('hasFile')).map((m) => m[2]);
    expect(from, 'hasFile is imported from ../shared/required-documents.mjs').toEqual(['../shared/required-documents.mjs']);
    const local = /import\s*\{[^}]*\bhasFile\s+as\s+(\w+)/.exec(code)?.[1] ?? 'hasFile';
    expect(new RegExp(`\\b${local}\\s*\\(|\\.filter\\(\\s*${local}\\s*\\)`).test(code), 'and the list uses it').toBe(true);
    expect(code, 'no function of its own named hasFile').not.toMatch(/(function\s+hasFile|(const|let|var)\s+hasFile\b)/);
    for (const field of ['ocr_started_at', 'ocr_completed_at']) {
      const quoted = code.match(new RegExp(`['"\`]${field}['"\`]`, 'g')) ?? [];
      const bare = code.replace(new RegExp(`['"\`]${field}['"\`]`, 'g'), '').match(new RegExp(`\\b${field}\\b`, 'g')) ?? [];
      expect.soft(bare, `${field}: never read in this file outside the field list (the rule is hasFile's)`).toEqual([]);
      expect.soft(quoted.length, `${field}: named once, in the field list`).toBeLessThanOrEqual(1);
    }
  });

  // ---------------------------------------------------------------- AC-8

  test('AC-8 The other answers of the same route do not change: the plain list, ?status=, ?decision=, ?limit=, ?employee_id= (HR and the Agent API)', async ({}, testInfo) => {
    once(testInfo.project.name);
    test.setTimeout(180_000);
    const before = DEVELOP_050C759();
    expect(Object.keys(before).sort(), 'every answer was recorded on develop 050c759').toEqual(OTHER_ASKS.map((a) => a.name).sort());
    for (const a of OTHER_ASKS) {
      const now = otherAnswer(a);
      expect.soft(now.status, `${a.name}: status as before`).toBe(before[a.name]!.status);
      expect.soft(now.text, `${a.name}: the answer is byte for byte as before`).toBe(before[a.name]!.text);
    }
  });
});
