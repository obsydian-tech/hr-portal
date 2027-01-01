import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { load as yamlLoad } from 'js-yaml';
import { ON_DEV, expect, test } from './support/fixtures';
import { runPinsCheck } from './support/nh-413/pins-check';
import {
  A, B, DIGITS, HR_REQUEST_KEYS, ME, NOT_FOUND, PEOPLE_DAY, REPO, proofObjects, S366, SECRET_ID, before, bankReq, getRecord, hashOf, itemsOf, johnSecure, me, person, plain, profile, reqAfter, reqId, review, reviewWorld,
  run, someone, txItems, type Out, type Row,
} from './support/nh-374/world';

/**
 * NH-425 (leftovers of the NH-374 step A security review), server only: (1) the Secrets Manager reads of `myRequests` and of the onboarding fill in
 * `reviewDocumentVerification` carry a time limit that really holds, so a stuck read ends in "could not check" and never in a 30 second hang; (2) the
 * API page types `request.checks` of the two reads that carry it; (3) the stored copy of a decided bank request keeps person ids only, and the names are
 * read when the request is shown. Spec: onboarding-cards/specs/NH-425.md (check rounds 1 and 2 passed). One test per criterion. AC-1 to AC-7 run the real
 * handlers in a fresh Node process against NH-374's fake AWS (support/nh-374, whose Secrets Manager now also records the client's settings), AC-1b
 * runs the real SDK request handler against a local socket that never answers, AC-3 reads the API page and the generated types, AC-8 reads Terraform and
 * runs the pins and permission checks. They run once, at 1280, with no browser; nothing runs on pepla-dev. Nothing here calls Bedrock, Textract or any
 * paid AI. All people, companies, numbers and the key are invented test data. Card notes (the contract beyond the spec's words): cards/nh-425.md (T-425.x).
 */
const once = (t: import('@playwright/test').TestInfo) => test.skip(t.project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at one width, before merge: it runs a handler or reads files.');
const shown = (r: Out) => `${r.status} ${r.raw.slice(0, 300)} ${r.error ? JSON.stringify(r.error).slice(0, 600) : ''}`;
const keys = (o: unknown) => Object.keys((o ?? {}) as object).sort();
const H = hashOf(A, DIGITS);
const OLD = hashOf(A, '1100000009');
const CREATED = '2026-12-10T16:01:00.000Z';
const DECIDED = '2026-12-11T09:00:00.000Z';
const HASHY = /v1:[0-9a-f]{64}|new_bank_hash|bank_hash/;
const LOG_MISSING = 'BANK_HASH_KEY_MISSING';
const GUARD_KEYS = ['checked_at', 'recent', 'same_account', 'status', 'v', 'year']; // NH-558 adds `year`
const WANT = { maxAttempts: 2, requestHandler: { requestTimeout: 2000, connectionTimeout: 2000, throwOnRequestTimeout: true } };
const bankVer = { accountNumber: '1520449035', bankName: S366.bank, branchCode: S366.branch, accountType: S366.acctType };

const logLines = (r: Out) => r.logs.map((l) => { try { return JSON.parse(l); } catch { return { message: l }; } });
const missingLines = (r: Out) => logLines(r).filter((l) => l?.message === LOG_MISSING);
/** The settings the Lambda gave its Secrets Manager client (the fake records them on every call); only the time-limit part, `region` and the rest are not pinned. */
const clientOf = (r: Out) => {
  const c = (r.secretCalls[0] as any)?.config as Record<string, any> | undefined;
  return c ? { maxAttempts: c['maxAttempts'], requestHandler: c['requestHandler'] } : undefined;
};

const waiting = (extra: Row[] = [], o: { hash?: string | null; status?: string } = {}): Row[] => me([bankReq(ME, 1, { hash: o.hash === undefined ? H : o.hash }), ...extra], { status: o.status, hash: OLD });
const readOne = (rows: Row[], w: Parameters<typeof run>[1] = {}, who: 'hrA' | 'hrB' = 'hrA') => run({ route: 'hrOne', who }, { rows, ...w });
const decideAs = (rows: Row[], body: Record<string, unknown> = { decision: 'approve', version: 4 }) => run({ route: 'decide', who: 'hrA', body }, { rows });
const checksOf = (r: Out) => (r.body as any)?.request?.checks;
/** The checks as stored with a decision: the new shape (ids only) unless a name is given (what NH-374 step A wrote on dev). */
const stored = (people: { id: string; name?: string }[], more = 0) => ({
  v: 1, checked_at: DECIDED, same_account: { result: people.length ? 'found' : 'none', people: people.map((p) => ({ person_id: p.id, ...(p.name !== undefined ? { name: p.name } : {}) })), more },
  status: { result: 'none', status: null }, recent: { result: 'none', requests: [] },
});
/** A decided bank request of ME that kept these checks. */
const decided = (keep: unknown, rows: Row[] = [], status: 'APPROVED' | 'DECLINED' = 'APPROVED') => me([bankReq(ME, 1, { hash: H, status, at: CREATED, decidedAt: DECIDED, extra: { guard_results: keep } }), ...rows], { hash: OLD });
/** Every read of a person's PROFILE in the run, by person id. */
const profileReads = (r: Out): string[] => r.dynamo
  .filter((c) => c.op === 'GetItem' && c.input?.Key?.sk?.S === 'PROFILE')
  .map((c) => String(c.input.Key.pk.S));

test.describe('NH-425 bank guard leftovers (runs the handlers once, at 1280)', () => {
  // ------------------------------------------------------------------------------------------------ AC-1
  test('AC-1 Time limit on send: the Secrets Manager client of myRequests is built with maxAttempts 2, request and connection timeouts of 2000 ms and throwOnRequestTimeout true; a read that times out still saves the request without a hash and logs one BANK_HASH_KEY_MISSING (FAILED)', async ({}, testInfo) => {
    once(testInfo);
    const ok = run({ route: 'myCreate' }, { rows: person(ME), objects: proofObjects() });
    expect(ok.status, `the control send answers 201 (${shown(ok)})`).toBe(201);
    expect.soft(ok.secretCalls.length, 'the control send reads the key once').toBe(1);
    expect.soft(clientOf(ok), 'the client has the time limit of D-425.1 (read from the settings it was built with)').toEqual(WANT);
    const slow = run({ route: 'myCreate' }, { rows: person(ME), objects: proofObjects(), secretFail: 'timeout' });
    expect.soft(slow.status, `a read that times out: the send still answers 201 (${shown(slow)})`).toBe(201);
    expect.soft(clientOf(slow), 'and the same limit is on the client that timed out').toEqual(WANT);
    expect.soft(itemsOf(slow, 'REQ').length, 'the request is saved').toBe(1);
    expect.soft(itemsOf(slow, 'REQ').map(plain)[0]?.['new_bank_hash'], 'without a hash').toBeUndefined();
    const lines = missingLines(slow);
    expect.soft(lines.map((l) => l.reason), 'one BANK_HASH_KEY_MISSING line, reason FAILED').toEqual(['FAILED']);
    expect.soft(Object.keys(lines[0] ?? {}).filter((k) => !['level', 'message', 'reason'].includes(k)), 'a code only, no number, name or id').toEqual([]);
    expect.soft(slow.all, 'no number or key in any log').not.toMatch(/1520099035|1520 0990 35|v1:[0-9a-f]{64}/);
  });

  // ------------------------------------------------------------------------------------------------ AC-1b
  test('AC-1b The limit itself: with the real SDK request handler and the settings the two Lambdas pass, a read against a socket that accepts and never answers ends in a TimeoutError on every try, all tries inside 6 seconds', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(90_000);
    // The same package the SDK uses. It is in lambda/shared's own install (npm ci, as the acceptance job does for TEN-02 AC-12): no new dependency.
    let NodeHttpHandler: new (o: unknown) => { handle: (req: unknown) => Promise<unknown>; destroy: () => void };
    try { ({ NodeHttpHandler } = createRequire(join(REPO, 'lambda', 'shared', 'package.json'))('@smithy/node-http-handler')); } catch (e) {
      throw new Error(`@smithy/node-http-handler does not resolve from lambda/shared (run npm ci there): ${(e as Error).message}`);
    }
    const send = clientOf(run({ route: 'myCreate' }, { rows: person(ME), objects: proofObjects() }));
    const fill = clientOf(review(reviewWorld({ ver: bankVer })));
    for (const [who, c] of [['myRequests', send], ['reviewDocumentVerification', fill]] as const) {
      expect(c, `${who} built a Secrets Manager client`).toBeTruthy();
      expect(typeof c!.requestHandler, `${who}: the request handler settings are a plain object the SDK turns into its handler`).toBe('object');
    }
    const sockets = new Set<Socket>();
    const server = createServer((s) => { sockets.add(s); s.on('error', () => undefined); }); // takes the connection, says nothing
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    const port = (server.address() as { port: number }).port;
    const stuck = async (c: NonNullable<typeof send>) => {
      const handler = new NodeHttpHandler(c.requestHandler);
      const t0 = Date.now();
      const tries: string[] = [];
      for (let i = 0; i < Number(c.maxAttempts ?? 3); i++) {
        const outcome = await Promise.race([
          handler.handle({ protocol: 'http:', hostname: '127.0.0.1', port, method: 'POST', path: '/', query: {}, headers: { host: `127.0.0.1:${port}`, 'content-length': '2' }, body: '{}' }).then(() => 'answered', (e: Error) => e?.name ?? 'error'),
          new Promise<string>((ok) => setTimeout(() => ok('still waiting'), 3500)), // the limit did not hold on this try
        ]);
        tries.push(outcome);
        if (outcome === 'still waiting') break;
      }
      handler.destroy();
      return { tries, ms: Date.now() - t0 };
    };
    try {
      const [a, b] = await Promise.all([stuck(send!), stuck(fill!)]);
      for (const [who, r] of [['myRequests', a], ['reviewDocumentVerification', b]] as const) {
        expect.soft(r.tries, `${who}: every try ends in a TimeoutError (two tries by AC-1)`).toEqual(['TimeoutError', 'TimeoutError']);
        expect.soft(r.ms, `${who}: all tries end inside 6 seconds (took ${r.ms} ms)`).toBeLessThan(6000);
      }
    } finally { for (const s of sockets) s.destroy(); await new Promise((ok) => server.close(ok)); }
  });

  // ------------------------------------------------------------------------------------------------ AC-2
  test('AC-2 Same for approve: the onboarding fill builds its Secrets Manager client with the same limit; a bank letter whose key read times out fills without a hash, logs one BANK_HASH_KEY_MISSING (FAILED), no PEOPLE_MIRROR_FAILED, and HR\'s answer is unchanged', async ({}, testInfo) => {
    once(testInfo);
    const ok = review(reviewWorld({ ver: bankVer }));
    expect(ok.status, `PASSED answers 200 (${shown(ok)})`).toBe(200);
    expect.soft(clientOf(ok), 'the fill\'s client has the time limit of D-425.1').toEqual(WANT);
    expect.soft(johnSecure(ok)?.['bank_hash'], 'with a good key the hash is set (as NH-374 AC-A7)').toBe(hashOf(A, '1520449035'));
    const slow = review(reviewWorld({ ver: bankVer }), { secretFail: 'timeout' });
    expect.soft(slow.status, `a key read that times out: HR's answer is still 200 (${shown(slow)})`).toBe(200);
    expect.soft(clientOf(slow), 'the client that timed out has the same limit').toEqual(WANT);
    expect.soft(typeof johnSecure(slow)?.['bank_account']?.ct, 'the bank value is still filled').toBe('string');
    expect.soft(Object.keys(johnSecure(slow) ?? {}).includes('bank_hash'), 'without a hash').toBe(false);
    expect.soft(missingLines(slow).map((l) => l.reason), 'one BANK_HASH_KEY_MISSING line, reason FAILED').toEqual(['FAILED']);
    expect.soft(slow.all, 'no PEOPLE_MIRROR_FAILED line: the fill itself did not fail').not.toContain('PEOPLE_MIRROR_FAILED');
    const answer = (r: Out) => { const { hr_decided_at: _t, ...rest } = (r.body ?? {}) as Record<string, unknown>; return rest; };
    expect.soft(answer(slow), 'HR\'s answer is the same as with a good key').toEqual(answer(ok));
    expect.soft(slow.all, 'no number in the logs').not.toMatch(/1520449035|1520 449 035/);
  });

  // ------------------------------------------------------------------------------------------------ AC-3
  test('AC-3 Typed page: api/openapi.yaml names BankChecks (nullable); getPersonRequest and decidePersonRequest answer request.checks with it; a live read, a stored read and a decide answer fit it key for key; openapi.d.ts is the regenerated file', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(120_000);
    const doc = yamlLoad(readFileSync(join(REPO, 'api', 'openapi.yaml'), 'utf8')) as any;
    const schemas = doc?.components?.schemas ?? {};
    const shape = schemas['BankChecks'];
    expect(shape, 'components/schemas names BankChecks').toBeTruthy();
    expect.soft(shape?.nullable, 'BankChecks is nullable (null for every other request and for bank requests decided before the checks)').toBe(true);
    const resolve = (s: any): any => (s?.$ref ? resolve(s.$ref.replace('#/components/schemas/', '').split('/').reduce((o: any, k: string) => o?.[k], schemas)) : s);
    const mentionsBank = (s: any): boolean => !!s && (s.$ref === '#/components/schemas/BankChecks' || [...(s.allOf ?? []), ...(s.oneOf ?? []), ...(s.anyOf ?? [])].some(mentionsBank));
    for (const [path, verb, id] of [['/v1/people/{id}/requests/{request_id}', 'get', 'getPersonRequest'], ['/v1/people/{id}/requests/{request_id}/decide', 'post', 'decidePersonRequest']] as const) {
      const op = doc?.paths?.[path]?.[verb];
      expect.soft(op?.operationId, `${verb.toUpperCase()} ${path} is ${id}`).toBe(id);
      const ok = resolve(op?.responses?.['200']?.content?.['application/json']?.schema);
      expect.soft(keys(ok?.properties).includes('request') && keys(ok?.properties).includes('person'), `${id}: the 200 answer names request and person`).toBe(true);
      expect.soft(mentionsBank(resolve(ok?.properties?.request)?.properties?.checks), `${id}: request.checks is BankChecks`).toBe(true);
    }
    // The four keys of D-374.12, exactly, with no number or hash anywhere in the shape.
    expect.soft(keys(shape?.properties), 'BankChecks: same_account, status, recent, kept_at, and NH-558\'s year').toEqual(['kept_at', 'recent', 'same_account', 'status', 'year']);
    expect.soft([...(shape?.required ?? [])].sort(), 'the first four are always there (requests decided before NH-558 have no year)').toEqual(['kept_at', 'recent', 'same_account', 'status']);
    expect.soft(JSON.stringify(shape, (k, v) => (k === 'description' ? undefined : v)), 'the shape names no hash and no account number').not.toMatch(/hash|account_number|digits/i);
    // A small checker for the subset of OpenAPI this shape uses: type, nullable, enum, required, properties (no key that is not declared), items, minLength.
    const misfit = (value: unknown, s0: any, at: string): string[] => {
      const s = resolve(s0);
      if (value === null) return s?.nullable === true ? [] : [`${at}: null is not allowed`];
      const out: string[] = [];
      if (s?.enum && !s.enum.includes(value)) out.push(`${at}: ${JSON.stringify(value)} is not one of ${s.enum.join('|')}`);
      if (s?.type === 'object') {
        if (typeof value !== 'object' || Array.isArray(value)) return [`${at}: not an object`];
        for (const k of s.required ?? []) if (!(k in (value as object))) out.push(`${at}.${k}: missing`);
        for (const [k, v] of Object.entries(value as object)) { if (!s.properties?.[k]) out.push(`${at}.${k}: not in the page`); else out.push(...misfit(v, s.properties[k], `${at}.${k}`)); }
      } else if (s?.type === 'array') {
        if (!Array.isArray(value)) return [`${at}: not a list`];
        value.forEach((v, i) => out.push(...misfit(v, s.items, `${at}[${i}]`)));
      } else if (s?.type === 'string') {
        if (typeof value !== 'string') out.push(`${at}: not text`); else if (s.minLength && value.length < s.minLength) out.push(`${at}: shorter than ${s.minLength}`);
      } else if (s?.type === 'integer' && !Number.isInteger(value)) out.push(`${at}: not a whole number`);
      return out;
    };
    const a = someone(10, { first: 'Sipho', last: 'Dube', hash: H });
    const b = someone(11, { first: 'Lerato', last: 'Nkosi', status: 'LEFT', hash: H });
    const earlier = (n: number, status: 'APPROVED' | 'DECLINED' | 'CANCELLED', days: number) => bankReq(ME, n, { hash: OLD, status, at: before(CREATED, days * PEOPLE_DAY), decidedAt: before(CREATED, (days - 1) * PEOPLE_DAY) });
    const live = readOne(waiting([...a.rows, ...b.rows, earlier(2, 'APPROVED', 5), earlier(3, 'DECLINED', 6), earlier(4, 'CANCELLED', 7)], { status: 'ON_NOTICE' }));
    const read = readOne(decided(stored([{ id: a.person.id }, { id: b.person.id }, { id: 'gone-person-80' }]), [...a.rows, ...b.rows]));
    const decide = decideAs(waiting([...a.rows, ...b.rows]));
    const down = readOne(waiting([...a.rows, earlier(2, 'APPROVED', 5)]), { failIndex: 'bank_account', failTableQueriesAfter: 1 });
    const left = readOne(waiting([], { status: 'LEFT' })); const withdrawn = readOne(waiting([], { status: 'WITHDRAWN' })); const plainOne = readOne(waiting([]));
    const answers: [string, Out, number | null][] = [
      ['an open request read live', live, 2], ['a decided request read from storage', read, 3], ['the decide answer', decide, 2],
      ['a read where no check could run', down, 0], ['a person who has left', left, 0], ['a person who withdrew', withdrawn, 0], ['a request nobody else shares', plainOne, 0],
    ];
    for (const [what, r, count] of answers) {
      expect.soft(r.status, `${what}: 200 (${shown(r)})`).toBe(200);
      const c = checksOf(r);
      expect.soft(c?.same_account?.people?.length, `${what}: it carries ${count} people`).toBe(count);
      expect.soft(misfit(c, shape, 'checks'), `${what} fits BankChecks key for key`).toEqual([]);
    }
    expect.soft([checksOf(down)?.same_account?.result, checksOf(down)?.recent?.result], 'a check that could not run is "not_checked", and the page allows that word').toEqual(['not_checked', 'not_checked']);
    expect.soft(checksOf(live)?.recent?.requests?.map((x: any) => x.status).sort(), 'the live answer lists approved, declined and cancelled earlier requests, all words the page allows').toEqual(['approved', 'cancelled', 'declined']);
    expect.soft([checksOf(live)?.status, checksOf(left)?.status, checksOf(withdrawn)?.status, checksOf(plainOne)?.status].map((x) => x?.status), 'every person status the check can name fits').toEqual(['ON_NOTICE', 'LEFT', 'WITHDRAWN', null]);
    expect.soft((checksOf(read)?.same_account?.people ?? []).map((p: any) => p.name), 'a kept person who is gone: name null, which the page allows').toEqual(['Sipho Dube', 'Lerato Nkosi', null]);
    expect.soft(checksOf(live)?.kept_at, 'an open request has no kept_at').toBeNull();
    // Not a bank request: checks null, which the page allows.
    const idReq = readOne([profile({ ...ME, markers: { id_number: reqId(2) } }), ...person(ME).slice(1), (bankReq(ME, 2, { type: 'id_number' }))]);
    expect.soft(misfit(checksOf(idReq) ?? null, shape, 'checks'), 'a request that is not a bank change answers checks null, and the page allows it').toEqual([]);
    // The generated types are the regenerated file (CI diffs them).
    const web = join(REPO, 'pepla-web');
    const typesFile = join(web, 'src', 'app', 'core', 'api', 'openapi.d.ts');
    const again = join(mkdtempSync(join(tmpdir(), 'nh-425-types-')), 'openapi.d.ts');
    execFileSync(process.execPath, [join(web, 'node_modules', 'openapi-typescript', 'bin', 'cli.js'), join(REPO, 'api', 'openapi.yaml'), '-o', again], { cwd: web, encoding: 'utf8', stdio: 'pipe' });
    const norm = (p: string) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
    expect.soft(norm(typesFile).includes('BankChecks'), 'openapi.d.ts names BankChecks').toBe(true);
    expect.soft(norm(typesFile) === norm(again), 'openapi.d.ts is exactly what `npm run api:types` makes from the page').toBe(true);
  });

  // ------------------------------------------------------------------------------------------------ AC-4
  test('AC-4 Names are not stored: after an approve and a decline of a bank request with matches, guard_results.same_account.people holds person_id only; the rest of guard_results is unchanged', async ({}, testInfo) => {
    once(testInfo);
    const many = Array.from({ length: 7 }, (_, i) => someone(30 + i, { first: `Many${i}`, last: 'Same', hash: H }));
    const rows = waiting(many.flatMap((x) => x.rows));
    for (const [what, r] of [['approve', decideAs(rows)], ['decline', decideAs(rows, { decision: 'decline', reason: 'The letter is not clear.' })]] as const) {
      expect(r.status, `${what} answers 200 (${shown(r)})`).toBe(200);
      const g = reqAfter(r)?.['guard_results'];
      expect.soft(keys(g), `${what}: guard_results holds v, checked_at, the three checks and NH-558's year`).toEqual(GUARD_KEYS);
      expect.soft([g?.v, g?.same_account?.result, g?.same_account?.more, g?.status?.result, g?.recent?.result], `${what}: the checks themselves are as before`).toEqual([1, 'found', 2, 'none', 'none']);
      expect.soft(keys(g?.same_account), `${what}: same_account holds result, people, more`).toEqual(['more', 'people', 'result']);
      expect.soft((g?.same_account?.people ?? []).length, `${what}: five people are kept`).toBe(5);
      expect.soft((g?.same_account?.people ?? []).map((p: any) => keys(p).join()), `${what}: each person is kept as person_id only, no name and no other key`).toEqual(Array(5).fill('person_id'));
      expect.soft(new Set((g?.same_account?.people ?? []).map((p: any) => p.person_id)).size, `${what}: five different people`).toBe(5);
      expect.soft(JSON.stringify(g), `${what}: none of the five names is in what is stored`).not.toMatch(/Many\d|Same/);
      expect.soft(JSON.stringify(txItems(r).map((t) => t.input)), `${what}: and none is in anything the decision wrote`).not.toMatch(/Many\d/);
      expect.soft(txItems(r).length, `${what}: the update still holds at most 6 items`).toBeLessThanOrEqual(6);
    }
  });

  // ------------------------------------------------------------------------------------------------ AC-5
  test('AC-5 Names when shown: a decided request answers each kept person with person_id and the name read from that person\'s profile in the same company (at most 5 reads, none for "more"); the decide answer uses the names the decision just read, with no extra read', async ({}, testInfo) => {
    once(testInfo);
    const five = Array.from({ length: 5 }, (_, i) => someone(40 + i, { first: `Five${i}`, last: 'Holder', hash: H }));
    const extra = someone(50, { first: 'Beyond', last: 'Limit', hash: H });
    const rowsOf = [...five.flatMap((x) => x.rows), ...extra.rows];
    const g = readOne(decided(stored(five.map((x) => ({ id: x.person.id })), 3), rowsOf));
    expect(g.status, `the decided request is read (${shown(g)})`).toBe(200);
    const c = checksOf(g);
    expect.soft((c?.same_account?.people ?? []).map((p: any) => [p.person_id, p.name]), 'each kept person with the name on the profile today').toEqual(five.map((x, i) => [x.person.id, `Five${i} Holder`]));
    expect.soft(c?.same_account?.more, '"more" is kept as it was').toBe(3);
    expect.soft((c?.same_account?.people ?? []).map((p: any) => keys(p).join()), 'a person: name and person_id').toEqual(Array(5).fill('name,person_id'));
    expect.soft(c?.kept_at, 'kept_at is the time the checks were kept').toBe(DECIDED);
    const reads = profileReads(g);
    for (const x of five) expect.soft(reads.filter((k) => k === `TENANT#${A}#PERSON#${x.person.id}`).length, `one read of ${x.person.id}'s profile`).toBe(1);
    expect.soft(reads.filter((k) => k.includes(extra.person.id)).length, 'no read for a person beyond the kept five ("more")').toBe(0);
    expect.soft(reads.filter((k) => !k.startsWith(`TENANT#${A}#`)).length, 'every profile read is in the caller\'s company').toBe(0);
    expect.soft(g.raw, 'no hash or number in the answer').not.toMatch(HASHY);
    expect.soft(g.raw, 'and no account number').not.toContain(DIGITS);
    // The reads ask for the name fields only (no ciphertext).
    for (const q of g.dynamo.filter((x) => x.op === 'GetItem' && x.input?.Key?.sk?.S === 'PROFILE' && !String(x.input.Key.pk.S).includes(ME.id))) {
      const names = String(q.input?.ProjectionExpression ?? '').split(',').map((s: string) => s.trim()).filter(Boolean).map((s: string) => q.input?.ExpressionAttributeNames?.[s] ?? s);
      expect.soft(names.length, 'a profile read asks for a projection').toBeGreaterThan(0);
      expect.soft(names.filter((s: string) => !['tenant_id', 'first_name', 'last_name', 'preferred_name'].includes(s)), 'and names nothing but the name fields').toEqual([]);
    }
    // A stored list longer than five (the code never writes one, but a row can be edited by hand): at most five profiles are read and five people answered.
    const six = Array.from({ length: 6 }, (_, i) => someone(90 + i, { first: `Six${i}`, last: 'Kept', hash: H }));
    const g6 = readOne(decided(stored(six.map((x) => ({ id: x.person.id }))), six.flatMap((x) => x.rows)));
    expect.soft(profileReads(g6).filter((k) => six.some((x) => k.includes(x.person.id))).length, 'six kept ids: at most five profiles are read').toBeLessThanOrEqual(5);
    expect.soft((checksOf(g6)?.same_account?.people ?? []).length, 'and at most five people are answered').toBeLessThanOrEqual(5);
    // The decide answer: the names read at the decision, one read per person, no second read after the write.
    const three = [five[0]!, five[1]!, five[2]!];
    const d = decideAs(waiting(three.flatMap((x) => x.rows)));
    expect(d.status, `approve answers 200 (${shown(d)})`).toBe(200);
    const dc = checksOf(d);
    expect.soft((dc?.same_account?.people ?? []).map((p: any) => [p.person_id, p.name]).sort(), 'the decide answer names the people the decision found').toEqual(three.map((x, i) => [x.person.id, `Five${i} Holder`]).sort());
    expect.soft(dc?.kept_at, 'kept_at is the time stored with the decision').toBe(reqAfter(d)?.['guard_results']?.checked_at);
    const dReads = profileReads(d);
    for (const x of three) expect.soft(dReads.filter((k) => k.includes(x.person.id)).length, `the decide run reads ${x.person.id}'s profile once, not again for the answer`).toBe(1);
    expect.soft(JSON.stringify(reqAfter(d)?.['guard_results']), 'while the stored copy still holds ids only').not.toMatch(/Five\d/);
  });

  // ------------------------------------------------------------------------------------------------ AC-6
  test('AC-6 Gone, other company, empty name, old row: a kept person whose profile is missing, belongs to another company or has no name answers name null; a row stored the old way answers the profile\'s name, never the stored text; the live checks give null for an empty name too', async ({}, testInfo) => {
    once(testInfo);
    const real = someone(60, { first: 'Real', last: 'Person', hash: H });
    const noName = someone(61, { first: '', last: '', hash: H });
    const strange = someone(62, { first: 'Elsewhere', last: 'Owner', hash: H });
    // A profile that sits under company A's key but says it is company B's.
    strange.rows[0]!['tenant_id'] = { S: B };
    const inB = someone(63, { tenant: B, first: 'Other', last: 'Company', hash: H });
    const gone = { person: { id: 'gone-person-64' }, rows: [] as Row[] };
    const people = [real, noName, strange, inB, gone];
    const read = readOne(decided(stored([
      { id: real.person.id, name: 'Stored Wrong Name' }, { id: noName.person.id, name: 'Stored Empty' }, { id: strange.person.id, name: 'Stored Elsewhere' }, { id: inB.person.id, name: 'Stored Other' }, { id: gone.person.id, name: 'Stored Gone' },
    ]), people.flatMap((x) => x.rows)));
    expect(read.status, `the decided request is read (${shown(read)})`).toBe(200);
    const byId = Object.fromEntries((checksOf(read)?.same_account?.people ?? []).map((p: any) => [p.person_id, p]));
    expect.soft(byId[real.person.id]?.name, 'an old row (name stored): the profile\'s name today, not the stored text').toBe('Real Person');
    expect.soft(byId[noName.person.id]?.name, 'a profile with an empty name: null, not an empty text').toBeNull();
    expect.soft(byId[strange.person.id]?.name, 'a profile that says it is another company\'s: null').toBeNull();
    expect.soft(byId[inB.person.id]?.name, 'a person of company B (their profile is not in company A): null').toBeNull();
    expect.soft(byId[gone.person.id]?.name, 'a person whose profile is gone: null').toBeNull();
    expect.soft(Object.keys(byId).length, 'every kept person is still listed, with the id').toBe(5);
    expect.soft(read.raw, 'no stored name is ever shown').not.toMatch(/Stored (Wrong|Empty|Elsewhere|Other|Gone)/);
    expect.soft(read.raw, 'nor another company\'s name').not.toMatch(/Elsewhere|Owner|Other Company/);
    // A decided request that kept nothing about people, and one whose stored list is empty.
    const none = readOne(decided(stored([])));
    expect.soft([none.status, checksOf(none)?.same_account?.people, profileReads(none).length], 'no people kept: an empty list and no profile read beyond the requester\'s').toEqual([200, [], 1]);
    // The live checks (an open request, and the decide answer): an empty name is null here too, so the page can say "non-empty text or null".
    const liveOpen = readOne(waiting([...real.rows, ...noName.rows]));
    const liveNames = Object.fromEntries((checksOf(liveOpen)?.same_account?.people ?? []).map((p: any) => [p.person_id, p.name]));
    expect.soft(liveNames[real.person.id], 'an open request: a named person is named').toBe('Real Person');
    expect.soft(liveNames[noName.person.id], 'an open request: a person with an empty name is null').toBeNull();
    const liveDecide = decideAs(waiting([...real.rows, ...noName.rows]));
    const decideNames = Object.fromEntries((checksOf(liveDecide)?.same_account?.people ?? []).map((p: any) => [p.person_id, p.name]));
    expect.soft([decideNames[real.person.id], decideNames[noName.person.id]], 'the decide answer: the same, null for an empty name').toEqual(['Real Person', null]);
    expect.soft(JSON.stringify(reqAfter(liveDecide)?.['guard_results']), 'and the stored copy of that decision holds no name').not.toMatch(/Real Person/);
  });

  // ------------------------------------------------------------------------------------------------ AC-7
  test('AC-7 Nothing leaks, nothing opens: the employee\'s answers, HR\'s list and the record page carry no checks or guard_results and no kept person\'s name; no hash or number anywhere; company B reading company A\'s request gets 404 and the profile reads stay in the caller\'s company', async ({}, testInfo) => {
    once(testInfo);
    const a = someone(70, { first: 'Sipho', last: 'Dube', hash: H });
    const rows = decided(stored([{ id: a.person.id }]), a.rows);
    const own = person(ME, [bankReq(ME, 1, { hash: H, status: 'APPROVED', at: CREATED, decidedAt: DECIDED, extra: { guard_results: stored([{ id: a.person.id }]) } })]);
    const LEAK = /guard_results|same_account|"checks"|Sipho|Dube|v1:[0-9a-f]{64}|new_bank_hash|bank_hash/;
    const mine = run({ route: 'myList' }, { rows: own });
    expect.soft([mine.status, mine.raw.match(LEAK)?.[0] ?? null], `the employee's own list: no checks, no names, no hash (${shown(mine)})`).toEqual([200, null]);
    const list = run({ route: 'hrList', who: 'hrA' }, { rows });
    expect.soft([list.status, list.raw.match(LEAK)?.[0] ?? null], `HR's list of requests: no checks, no names, no hash (${shown(list)})`).toEqual([200, null]);
    const record = getRecord({ rows: own });
    expect.soft([record.status, record.raw.match(LEAK)?.[0] ?? null], `the record page: no checks, no names, no hash (${shown(record)})`).toEqual([200, null]);
    for (const [what, r] of [['the list', list], ['the employee list', mine], ['the record', record]] as const) expect.soft(r.raw, `${what}: no account number`).not.toContain(DIGITS);
    // The one answer that carries them is HR's read of one bank request, and it reads nothing outside the caller's company.
    const ok = readOne(rows);
    expect.soft(profileReads(ok).filter((k) => !k.startsWith(`TENANT#${A}#`)), 'every profile read of HR\'s read is in company A').toEqual([]);
    expect.soft(keys((ok.body as any)?.request), 'the request answer holds today\'s keys and checks, nothing more').toEqual([...HR_REQUEST_KEYS, 'checks', 'batsi'].sort()); // child lock nh-425.1: NH-379 adds `batsi` to HR's answer (D-379.10); nh-379.spec.ts AC-14 judges it
    // Company B's HR: 404 as today, and nothing of company A is read, not even the kept person.
    const theirs = readOne(rows, {}, 'hrB');
    expect.soft([theirs.status, theirs.body], 'company B\'s HR reading company A\'s decided request: 404 Not found').toEqual([404, NOT_FOUND]);
    expect.soft(theirs.dynamo.flatMap((c) => JSON.stringify(c.input ?? {}).match(/TENANT#[A-Za-z0-9_]+/g) ?? []).filter((s) => !s.startsWith(`TENANT#${B}`)), 'no read names company A').toEqual([]);
    expect.soft(theirs.raw, 'and the answer names no one').not.toMatch(/Sipho|Dube/);
    // A header, query or path that names company B changes nothing for company A's HR.
    const named = run({ route: 'hrOne', headers: { 'x-tenant-id': B, 'x-company': B }, query: { tenant_id: B } }, { rows });
    expect.soft(profileReads(named).filter((k) => !k.startsWith(`TENANT#${A}#`)), 'a header or query naming company B changes nothing').toEqual([]);
    expect.soft((checksOf(named)?.same_account?.people ?? []).map((p: any) => p.name), 'and the name is the company A person\'s').toEqual(['Sipho Dube']);
    // Other types of request: checks null, nothing read for names.
    const idOnly = readOne([profile({ ...ME, markers: { id_number: reqId(2) } }), ...person(ME).slice(1), bankReq(ME, 2, { type: 'id_number' })]);
    expect.soft(profileReads(idOnly).length, 'an ID change reads no kept person\'s profile').toBeLessThanOrEqual(1);
  });

  // ------------------------------------------------------------------------------------------------ AC-8
  test('AC-8 No new access: on the pull request that brings the card in, no Terraform file changed, no role or policy line moved, no new Lambda, the permission check\'s "functions read:" line is the same and the pins and permission checks pass', async ({}, testInfo) => {
    once(testInfo);
    test.setTimeout(10 * 60_000);
    const base = baseCommit();
    if (!landing(base)) {
      // Not the card's own pull request (the tests alone, or any later one): nothing here to judge. The older IAM locks keep guarding every role.
      expect(true).toBe(true);
      return;
    }
    const changed = git('diff', '--name-status', '--no-renames', base, 'HEAD', '--', 'infra', 'talent-flow-infra', 'bootstrap', 'lambda').split('\n').filter(Boolean);
    expect.soft(changed.filter((l) => /\.tf(vars)?$/.test(l)), 'no Terraform file changed').toEqual([]);
    expect.soft(changed.filter((l) => /^A\s+lambda\/[^/]+\/index\.mjs$/.test(l)), 'no new Lambda').toEqual([]);
    const pins = join(__dirname, 'support', 'pins', 'pins.mjs');
    const iam = (...a: string[]) => JSON.parse(execFileSync('node', [pins, 'iam', '--root', REPO, ...a], { cwd: REPO, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })) as { owners: Record<string, { lines?: string[] }> };
    const now = iam(); const was = iam('--at', base);
    const moved = [...new Set([...Object.keys(was.owners), ...Object.keys(now.owners)])].filter((k) => JSON.stringify(was.owners[k] ?? null) !== JSON.stringify(now.owners[k] ?? null));
    expect.soft(moved, 'no role or policy line moved').toEqual([]);
    const check = runPinsCheck(REPO);
    expect(check.timedOut, `the pins check ran to the end (${check.ms} ms)`).toBe(false);
    expect([check.status, check.output.match(/ok: every guarded change is declared exactly/)?.[0]], `every guarded change is declared exactly:\n${check.output.slice(-1200)}`).toEqual([0, 'ok: every guarded change is declared exactly']);
    const perm = (root: string, mode: 'enforce' | 'report', extra: string[] = []) => {
      try { return { status: 0, out: execFileSync('python3', [join(REPO, 'scripts', 'ci', 'check-permissions.py'), '--root', root, '--mode', mode, ...extra], { cwd: REPO, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 }) }; } catch (e) {
        const err = e as { status?: number; stdout?: string; stderr?: string };
        return { status: err.status ?? 1, out: `${err.stdout ?? ''}${err.stderr ?? ''}` };
      }
    };
    const enforce = perm(REPO, 'enforce', ['--base-ref', base]);
    expect(enforce.status, `scripts/ci/check-permissions.py --mode enforce passes:\n${enforce.out.slice(-1200)}`).toBe(0);
    const old = mkdtempSync(join(tmpdir(), 'nh-425-base-'));
    git('worktree', 'add', '--detach', old, base);
    try {
      const line = (o: string) => o.split('\n').find((l) => l.startsWith('functions read:')) ?? '(no counts line)';
      expect.soft(line(enforce.out), 'the permission check\'s counts line is the same as before the card').toBe(line(perm(old, 'report').out));
    } finally { try { git('worktree', 'remove', '--force', old); } catch { /* the temp folder goes with the machine */ } }
  });
});

const git = (...a: string[]): string => execFileSync('git', a, { cwd: REPO, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 });
const showAt = (base: string, path: string): string => { try { return git('show', `${base}:${path}`); } catch { return ''; } };
/** The pull request that brings the card in: the base's myRequests has no throwOnRequestTimeout, this tree's has it. */
const landing = (base: string): boolean => !showAt(base, 'lambda/myRequests/index.mjs').includes('throwOnRequestTimeout') && existsSync(join(REPO, 'lambda', 'myRequests', 'index.mjs')) && readFileSync(join(REPO, 'lambda', 'myRequests', 'index.mjs'), 'utf8').includes('throwOnRequestTimeout');
function baseCommit(): string {
  const g = (...a: string[]) => git(...a).trim();
  for (const ref of ['origin/develop', 'develop']) { try { return g('merge-base', 'HEAD', ref); } catch { /* next */ } }
  if (process.env['GITHUB_ACTIONS'] === 'true') {
    try { g('rev-parse', '--verify', '-q', 'HEAD^1'); } catch { g('fetch', '--no-tags', '--quiet', '--depth=2', 'origin', process.env['GITHUB_SHA'] ?? g('rev-parse', 'HEAD')); }
    try { return g('rev-parse', 'HEAD^1'); } catch { /* none */ }
  }
  throw new Error('develop is not known (git merge-base HEAD origin/develop): no base');
}
