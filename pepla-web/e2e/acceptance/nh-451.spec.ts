import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { NOW, PEOPLE, REC_ROUTE, TABLE, WHAT, ask, dynamo, logText, modelCalls, rows, writes, type AskOpts, type Out, type Person, type Tables } from './support/nh-306/run';
import { pieterRow, tablesWith } from './support/chat-09/world';
import { developBase, gitShow } from './support/ask-rec-02.1/world';
import { IV, RATE, WHO, ok, summarise, tables as notesTables, type Out as NotesOut } from './support/int-ui-07/harness';
import { av } from './support/chat-02/world';
import { LAMBDA, REPO } from './support/chat-02/lambda-harness';

/**
 * NH-451 · Ask Batsi's hourly question limit counts (server only, amber, standard lane).
 * Lock acceptance-lock/nh-451: AC-1 to AC-6 of /mnt/project-files/onboarding-cards/specs/NH-451.md (spec check round 1 passed
 * 25 Dec). Where the spec is silent, cards/nh-451.md says what these tests take (T-451.1 up).
 *
 * The Lambda tests run the real talentFlowAiChat (Recruitment chat, notes summary, onboarding door) and nalekoAiChat handlers, each call
 * in a fresh Node process, against the stand-in AWS of NH-306 (CHAT-05's, through CHAT-09's harness) and of INT-UI-07 (CHAT-02's). Both
 * stand-ins check a row's key strictly against the table's keys, which this lock's child locks make the keys Terraform gives
 * (AC-5 holds them there). The model is a script the test wrote: nothing here calls AWS, Bedrock or any AI service. Every test runs once
 * (desktop-1280, no-backend run): nothing here has a screen width.
 *
 * No pepla-dev test: test logins are robots, and every door answers a robot before it counts the question (talentFlowAiChat/index.mjs
 * robot answer before checkRateLimit; the notes summary file the same; shared batsi-onboarding/chat.mjs the same), so no dev test can reach
 * the count. AC-7 (no rate_limit_check_failed on dev after merge) is a read of the talentFlowAiChat log by the final check (spec AC-7).
 *
 * Planned green before the build: AC-4 (nalekoAiChat already counts right; a guard) and AC-5's stand-in half (the child locks in this
 * same commit set the stand-ins). Every other test fails on develop, where the code writes pk only and the true keys refuse it.
 */

const once = (projectName: string) => {
  test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS or reads files.');
  test.skip(projectName !== 'desktop-1280', 'Runs once: nothing here has a screen width.');
};

/** HR of company A who also holds the Recruitment tick (a Recruiter): staff STAFF-A1. */
const RECRUITER: Person = { ...PEOPLE.a1, groups: ['hr_staff', 'perm-recruitment'] };
const STAFF = 'STAFF-A1';
/** The hour of NH-306's fixed clock, in unix seconds. */
const WINDOW = Math.floor(Date.parse(NOW) / 3_600_000) * 3600;
const PK = `rateLimit#${STAFF}#${WINDOW}`;
const SK = 'COUNT';
/** Log words of a count that failed and let the question through (talentFlowAiChat's event, the shared chat's message). */
const FAILED_OPEN = /rate_limit_check_failed|Rate limit check failed/i;

const say = (text: string) => ({ intent: 'SIMPLE' as const, answers: [{ text }] });
const world = (extra: Tables = {}): Tables => ({ ...tablesWith([pieterRow()]), 'talent-flow-roles': [], ...extra });
/** A count row of this hour: TalentFlow's carries sk COUNT, nalekoAiChat's pk only. */
const countRow = (table: string, count: number) => av({ pk: PK, ...(table === TABLE.one.rate ? { sk: SK } : {}), requestCount: count, expiresAt: WINDOW + 3600 });
const withCount = (table: string, count: number): Tables => world({ [table]: [countRow(table, count)] });

/** The UpdateItem calls a run made on a table, with the key attribute names each one used. */
const counts = (o: Out, table: string) => dynamo(o, table).filter((c) => c.op === 'UpdateItem');
const keyNames = (c: any): string[] => Object.keys(c?.input?.Key ?? {}).sort();
const plainRows = (o: Out, table: string) => rows(o, table).map((r: Record<string, any>) => ({ ...r }));
const header = (o: Out | NotesOut, name: string): string | undefined => {
  const h = (o.run.response?.headers ?? {}) as Record<string, unknown>;
  const k = Object.keys(h).find((x) => x.toLowerCase() === name.toLowerCase());
  return k === undefined ? undefined : String(h[k]);
};
function noThrow(o: Out | NotesOut, how: string): void {
  expect(o.run.error, `${how}: the handler does not throw (${o.run.error?.name}: ${o.run.error?.message})`).toBeUndefined();
}
function noFailedOpen(o: Out, how: string): void {
  const hit = logText(o).split('\n').filter((l) => FAILED_OPEN.test(l));
  expect.soft(hit, `${how}: no "count failed, let through" log line`).toEqual([]);
}
/** One 429 as the chat gives it today: the words, retryAfter in the body and the header, no model, no chat stored. */
function limited(o: Out, how: string): void {
  noThrow(o, how);
  expect.soft(o.status, `${how}: 429 (${WHAT(o)})`).toBe(429);
  expect.soft(o.json?.error, `${how}: the limit words`).toBe('Rate limit exceeded. Please try again later.');
  expect.soft(Number(o.json?.retryAfter), `${how}: retryAfter in seconds in the body`).toBeGreaterThan(0);
  expect.soft(Number(header(o, 'Retry-After')), `${how}: a Retry-After header equal to the body's`).toBe(Number(o.json?.retryAfter));
  expect.soft(modelCalls(o), `${how}: no model call`).toEqual([]);
  expect.soft(writes(o, 'ask-batsi-chats'), `${how}: no chat stored`).toEqual([]);
}

// ---------------------------------------------------------------- Terraform (AC-5)

type RateTable = { stack: string; name: string; keys: string[]; setting: string };
/** The local values of one Terraform folder that are plain strings (local.x = "..."). */
function localsOf(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.tf'))) {
    for (const block of readFileSync(join(dir, f), 'utf8').matchAll(/\blocals\s*\{([\s\S]*?)\n\}/g)) {
      for (const m of block[1]!.matchAll(/^\s*([A-Za-z0-9_]+)\s*=\s*"([^"$]*)"/gm)) out[m[1]!] = m[2]!;
    }
  }
  return out;
}
/**
 * Every hourly limit table Terraform gives a Lambda: the value of each RATE_LIMIT_TABLE or RATE_LIMIT_TABLE_NAME setting (a string or
 * local.x of the same folder), and the hash_key / range_key of the aws_dynamodb_table of that name in the same folder. Read, not pinned.
 */
function rateTables(): RateTable[] {
  const out: RateTable[] = [];
  for (const stack of ['infra', 'talent-flow-infra']) {
    const dir = join(REPO, stack);
    const locals = localsOf(dir);
    const resolve = (v: string) => { const l = /^local\.([A-Za-z0-9_]+)$/.exec(v.trim()); return l ? locals[l[1]!] : /^"([^"]*)"$/.exec(v.trim())?.[1]; };
    const tablesByName: Record<string, string[]> = {};
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.tf'))) {
      const text = readFileSync(join(dir, f), 'utf8');
      for (const m of text.matchAll(/resource\s+"aws_dynamodb_table"\s+"[^"]+"\s*\{([\s\S]*?)\n\}/g)) {
        const body = m[1]!;
        const name = /^\s*name\s*=\s*(\S+)/m.exec(body)?.[1];
        const hash = /^\s*hash_key\s*=\s*"([^"]+)"/m.exec(body)?.[1];
        const range = /^\s*range_key\s*=\s*"([^"]+)"/m.exec(body)?.[1];
        const n = name ? resolve(name) : undefined;
        if (n && hash) tablesByName[n] = range ? [hash, range] : [hash];
      }
    }
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.tf'))) {
      for (const m of readFileSync(join(dir, f), 'utf8').matchAll(/^\s*(RATE_LIMIT_TABLE(?:_NAME)?)\s*=\s*([^\s#]+)/gm)) {
        const name = resolve(m[2]!);
        if (!name) continue;
        if (!out.some((t) => t.name === name)) out.push({ stack, name, keys: tablesByName[name] ?? [], setting: m[1]! });
      }
    }
  }
  return out;
}
/** Every stand-in file under support/ that declares table keys (export const KEYS), with its entry for `table` if it has one. */
function standInKeys(table: string): { file: string; keys: string[] | null }[] {
  const root = join(__dirname, 'support');
  const out: { file: string; keys: string[] | null }[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d)) {
      const p = join(d, e);
      if (statSync(p).isDirectory()) { walk(p); continue; }
      if (!/\.(mjs|js|ts)$/.test(e)) continue;
      const text = readFileSync(p, 'utf8');
      const block = /export\s+const\s+KEYS\b[^=]*=\s*\{([\s\S]*?)\n\};/.exec(text)?.[1];
      if (block === undefined) continue;
      const esc = table.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
      const m = new RegExp(`(?:^|[\\s,{])(['"]?)${esc}\\1\\s*:\\s*\\[([^\\]]*)\\]`, 'm').exec(block);
      out.push({ file: relative(root, p), keys: m ? [...m[2]!.matchAll(/['"]([^'"]+)['"]/g)].map((x) => x[1]!) : null });
    }
  };
  walk(root);
  return out;
}

// ---------------------------------------------------------------- develop's copy (AC-6)

const git = (...a: string[]) => execFileSync('git', a, { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim();
/** Develop's merge base, and whether this card has already landed there (then AC-6 judges a later card's change, so it stands aside). */
function ownChange(): { base: string; landed: boolean } {
  const base = developBase();
  let landed = true;
  try { git('cat-file', '-e', `${base}:pepla-web/e2e/acceptance/nh-451.spec.ts`); } catch { landed = false; }
  return { base, landed };
}
/** The text of `async function checkRateLimit(...) { ... }` in a file's text (to the first closing brace at the start of a line). */
const rateFunction = (src: string): string => /async function checkRateLimit\([^)]*\)\s*\{[\s\S]*?\n\}/.exec(src)?.[0] ?? '';
const noComments = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1').split('\n').map((l) => l.trim()).filter(Boolean).join('\n');

test.describe('NH-451 · Ask Batsi\'s hourly question limit counts (server)', () => {
  test.beforeEach(({}, testInfo) => once(testInfo.project.name));
  test.describe.configure({ timeout: 4 * 60_000 });

  // ---------------------------------------------------------------- AC-1

  test('AC-1 Recruitment chat: a question writes one row pk rateLimit#<staff>#<hour>, sk COUNT, with no failed-count log; with RATE_LIMIT_RPH=1 the second question that hour is 429 with retryAfter, no model, no chat stored', () => {
    const rec = (o: AskOpts) => ask('one', { who: RECRUITER, route: REC_ROUTE, question: 'Which candidates need me?', bedrock: say('Two candidates need you.'), ...o });
    const first = rec({ tables: world({ [TABLE.one.rate]: [] }) });
    noThrow(first, 'the first question');
    expect.soft(first.status, `the first question is answered (${WHAT(first)})`).toBe(200);
    noFailedOpen(first, 'the first question');
    expect.soft(counts(first, TABLE.one.rate).map(keyNames), 'one count write, keyed pk and sk').toEqual([['pk', 'sk']]);
    expect.soft(plainRows(first, TABLE.one.rate).map(({ pk, sk, requestCount }) => ({ pk, sk, requestCount })), 'one row: this hour in pk, COUNT in sk, count 1')
      .toEqual([{ pk: PK, sk: SK, requestCount: 1 }]);
    expect.soft(rows(first, TABLE.one.rate)[0]?.['expiresAt'], 'the row ends with the hour (the table\'s expiry)').toBe(WINDOW + 3600);
    expect.soft(writes(first, TABLE.naleko.rate), 'nothing counted in nalekoAiChat\'s table').toEqual([]);

    // RATE_LIMIT_RPH=1: the second question in the same hour, on the rows the first left, is refused.
    const one = rec({ env: { RATE_LIMIT_RPH: '1' }, tables: world({ [TABLE.one.rate]: [] }) });
    expect.soft(one.status, `RATE_LIMIT_RPH=1: the first question is answered (${WHAT(one)})`).toBe(200);
    const second = rec({ env: { RATE_LIMIT_RPH: '1' }, tables: one.run.tables as Tables, bedrock: say('never') });
    limited(second, 'RATE_LIMIT_RPH=1, the second question');
    expect.soft(plainRows(second, TABLE.one.rate).map((r) => r['requestCount']), 'the refused question is not counted').toEqual([1]);

    // The default limit (50): 50 counted this hour is refused, 49 is answered and becomes 50.
    limited(rec({ tables: withCount(TABLE.one.rate, 50), bedrock: say('never') }), '50 counted this hour');
    const room = rec({ tables: withCount(TABLE.one.rate, 49) });
    expect.soft(room.status, `49 counted: answered (${WHAT(room)})`).toBe(200);
    expect.soft(plainRows(room, TABLE.one.rate).map((r) => [r['pk'], r['sk'], r['requestCount']]), '49 counted: the same row, now 50').toEqual([[PK, SK, 50]]);
  });

  // ---------------------------------------------------------------- AC-2

  test('AC-2 Notes summary: with the person\'s count at 50 this hour it is 429 with Retry-After and calls no model; at 49 it answers and the count row (sk COUNT) becomes 50', () => {
    const hour = (count: number) => {
      const w = Math.floor(Date.now() / 3_600_000) * 3600;
      // This hour and the next, so a run that crosses the hour still finds its row (INT-UI-07's usedUp does the same).
      return [w, w + 3600].map((win) => av({ pk: `rateLimit#${WHO.recA.staff}#${win}`, sk: SK, requestCount: count, expiresAt: win + 3600 }));
    };
    const full = summarise('recA', IV, { tables: notesTables({ extra: { [RATE]: hour(50) } }), model: ok() });
    noThrow(full, 'count 50');
    expect.soft(full.status, `count 50: 429 (${WHAT(full as any)})`).toBe(429);
    expect.soft(Number(full.headers['retry-after']), 'count 50: a Retry-After header in seconds').toBeGreaterThan(0);
    expect.soft(Number(full.json?.retryAfter), 'count 50: retryAfter in the body, the same as the header').toBe(Number(full.headers['retry-after']));
    expect.soft((full.run.calls as any[]).filter((c) => c.service === 'bedrock'), 'count 50: no model call').toEqual([]);
    const room = summarise('recA', IV, { tables: notesTables({ extra: { [RATE]: hour(49) } }), model: ok() });
    noThrow(room, 'count 49');
    expect.soft(room.status, `count 49: answered (${WHAT(room as any)})`).toBe(200);
    const after = ((room.run.tables[RATE] ?? []) as any[]).map((r) => [r.pk?.S, r.sk?.S, Number(r.requestCount?.N)]);
    expect.soft(after.filter((r) => r[2] === 50).length, 'count 49: this hour\'s row (pk and sk COUNT) is now 50').toBe(1);
    const logs = (room.run.calls as any[]).filter((c) => c.service === 'log').map((c) => `${c.message} ${JSON.stringify(c.extra ?? '')}`);
    expect.soft(logs.filter((l) => FAILED_OPEN.test(l)), 'count 49: no "count failed, let through" log line').toEqual([]);
    const empty = summarise('recA', IV, { tables: notesTables(), model: ok() });
    expect.soft(((empty.run.tables[RATE] ?? []) as any[]).map((r) => [r.sk?.S, Number(r.requestCount?.N)]), 'no count yet: one new row, sk COUNT, count 1').toEqual([[SK, 1]]);
  });

  // ---------------------------------------------------------------- AC-3

  test('AC-3 TalentFlow\'s onboarding door: a question writes its row with sk COUNT and no failed-count log; 50 counted is 429 with no model; 49 is answered', () => {
    const first = ask('one', { tables: world({ [TABLE.one.rate]: [] }), bedrock: say('Fine.') });
    noThrow(first, 'the onboarding door');
    expect.soft(first.status, `answered (${WHAT(first)})`).toBe(200);
    noFailedOpen(first, 'the onboarding door');
    expect.soft(counts(first, TABLE.one.rate).map(keyNames), 'one count write, keyed pk and sk').toEqual([['pk', 'sk']]);
    expect.soft(plainRows(first, TABLE.one.rate).map(({ pk, sk, requestCount }) => ({ pk, sk, requestCount })), 'one row: this hour in pk, COUNT in sk, count 1')
      .toEqual([{ pk: PK, sk: SK, requestCount: 1 }]);
    expect.soft(writes(first, TABLE.naleko.rate), 'nothing counted in nalekoAiChat\'s table').toEqual([]);
    limited(ask('one', { tables: withCount(TABLE.one.rate, 50), bedrock: say('never') }), 'the onboarding door, 50 counted');
    const room = ask('one', { tables: withCount(TABLE.one.rate, 49), bedrock: say('Fine.') });
    expect.soft(room.status, `the onboarding door, 49 counted: answered (${WHAT(room)})`).toBe(200);
    expect.soft(plainRows(room, TABLE.one.rate).map((r) => [r['pk'], r['sk'], r['requestCount']]), '49 counted: the same row, now 50').toEqual([[PK, SK, 50]]);
    // RATE_LIMIT_RPH=1 on this door too: the second question in the hour is refused.
    const one = ask('one', { env: { RATE_LIMIT_RPH: '1' }, tables: world({ [TABLE.one.rate]: [] }), bedrock: say('Fine.') });
    limited(ask('one', { env: { RATE_LIMIT_RPH: '1' }, tables: one.run.tables as Tables, bedrock: say('never') }), 'the onboarding door, RATE_LIMIT_RPH=1, the second question');
  });

  // ---------------------------------------------------------------- AC-4

  test('AC-4 nalekoAiChat is unchanged: it writes NalekoAiRateLimit with pk only (no sk), logs no failed count, and is 429 at 50 (planned green)', () => {
    const first = ask('naleko', { tables: world({ [TABLE.naleko.rate]: [] }), bedrock: say('Fine.') });
    noThrow(first, 'nalekoAiChat');
    expect.soft(first.status, `answered (${WHAT(first)})`).toBe(200);
    noFailedOpen(first, 'nalekoAiChat');
    expect.soft(counts(first, TABLE.naleko.rate).map(keyNames), 'one count write, keyed pk only').toEqual([['pk']]);
    expect.soft(plainRows(first, TABLE.naleko.rate).map((r) => Object.keys(r).sort()), 'its row has no sk').toEqual([['expiresAt', 'pk', 'requestCount']]);
    expect.soft(plainRows(first, TABLE.naleko.rate).map((r) => [r['pk'], r['requestCount']]), 'this hour in pk, count 1').toEqual([[PK, 1]]);
    expect.soft(writes(first, TABLE.one.rate), 'nothing counted in TalentFlow\'s table').toEqual([]);
    // With both programs' table settings in one run (older harnesses do this, T-306.9), nalekoAiChat still counts in its own table, pk only.
    const both = ask('naleko', { env: { RATE_LIMIT_TABLE_NAME: TABLE.one.rate }, tables: world({ [TABLE.naleko.rate]: [], [TABLE.one.rate]: [] }), bedrock: say('Fine.') });
    noFailedOpen(both, 'nalekoAiChat with both table settings');
    expect.soft(counts(both, TABLE.naleko.rate).map(keyNames), 'both table settings: nalekoAiChat\'s count is still keyed pk only').toEqual([['pk']]);
    expect.soft(writes(both, TABLE.one.rate), 'both table settings: nothing counted in TalentFlow\'s table').toEqual([]);
    limited(ask('naleko', { tables: withCount(TABLE.naleko.rate, 50), bedrock: say('never') }), 'nalekoAiChat, 50 counted');
    const room = ask('naleko', { tables: withCount(TABLE.naleko.rate, 49), bedrock: say('Fine.') });
    expect.soft(room.status, `nalekoAiChat, 49 counted: answered (${WHAT(room)})`).toBe(200);
  });

  // ---------------------------------------------------------------- AC-5

  test('AC-5 The keys match Terraform: every stand-in lists each hourly table with the keys Terraform gives it, and every door\'s count uses exactly those keys', () => {
    const found = rateTables();
    expect(found.length, `Terraform gives at least one Lambda an hourly limit table (${JSON.stringify(found)})`).toBeGreaterThan(0);
    for (const t of found) expect.soft(t.keys.length, `${t.stack}: the table ${t.name} (setting ${t.setting}) is declared with a hash_key`).toBeGreaterThan(0);
    // The tables these runs use are Terraform's names (a renamed table would leave the runs on a table Terraform no longer has).
    const names = found.map((t) => t.name).sort();
    expect.soft(names, 'the runs\' two tables are the ones Terraform declares').toEqual(expect.arrayContaining([TABLE.one.rate, TABLE.naleko.rate].sort()));

    // (a) Every stand-in copy that lists a table lists Terraform's keys for it, and at least one copy lists each.
    for (const t of found) {
      const copies = standInKeys(t.name).filter((c) => c.keys !== null);
      expect.soft(copies.length, `${t.name}: at least one stand-in lists it`).toBeGreaterThan(0);
      for (const c of copies) expect.soft(c.keys, `support/${c.file}: ${t.name} has Terraform's keys`).toEqual(t.keys);
    }

    // (b) Each door's count writes exactly Terraform's keys for its table.
    const tf = Object.fromEntries(found.map((t) => [t.name, t.keys]));
    const runs: [string, Out, string][] = [
      ['the Recruitment chat', ask('one', { who: RECRUITER, route: REC_ROUTE, tables: world(), bedrock: say('Fine.') }), TABLE.one.rate],
      ['TalentFlow\'s onboarding door', ask('one', { tables: world(), bedrock: say('Fine.') }), TABLE.one.rate],
      ['nalekoAiChat', ask('naleko', { tables: world(), bedrock: say('Fine.') }), TABLE.naleko.rate],
    ];
    for (const [door, o, table] of runs) {
      noThrow(o, door);
      const c = counts(o, table);
      expect.soft(c.length, `${door}: one count write on ${table}`).toBe(1);
      for (const x of c) expect.soft(keyNames(x), `${door}: the count's key is Terraform's keys for ${table}`).toEqual([...(tf[table] ?? ['(not in Terraform)'])].sort());
    }
    const notes = summarise('recA', IV, { tables: notesTables(), model: ok() });
    noThrow(notes, 'the notes summary');
    const nc = (notes.run.calls as any[]).filter((c) => c.service === 'dynamodb' && c.table === RATE && c.op === 'UpdateItem');
    expect.soft(nc.length, 'the notes summary: one count write').toBe(1);
    for (const x of nc) expect.soft(keyNames(x), `the notes summary: the count's key is Terraform's keys for ${RATE}`).toEqual([...(tf[RATE] ?? ['(not in Terraform)'])].sort());
  });

  // ---------------------------------------------------------------- AC-6

  test('AC-6 Nothing else moves: the count still lets a question through when the table fails; on this card\'s own change only the two Lambda files, the classifier comment and tests change, the limit, condition, fail-open and log words stay', () => {
    // Behaviour, always: a table failure (not a full count) still lets the question through and logs it (fail-open stays).
    const broken = summarise('recA', IV, { tables: notesTables(), model: ok(), fail: { service: 'dynamodb', ops: ['UpdateItem'], message: 'stand-in outage', name: 'InternalServerError' } });
    noThrow(broken, 'the count fails');
    expect.soft(broken.status, `the count fails: the summary is still answered (${WHAT(broken as any)})`).toBe(200);
    const blog = (broken.run.calls as any[]).filter((c) => c.service === 'log').map((c) => `${c.message} ${JSON.stringify(c.extra ?? '')}`).join('\n');
    expect.soft(blog, 'the count fails: the rate_limit_check_failed line is logged').toMatch(/rate_limit_check_failed/);

    // The card's own change (skipped once nh-451.spec.ts is on develop, when a later card's change is being judged).
    const { base, landed } = ownChange();
    expect(base, 'develop is known (git merge-base HEAD origin/develop)').not.toBe('');
    if (landed) return;
    const changed = git('diff', '--name-only', '--no-renames', base, 'HEAD', '--', '.').split('\n').filter(Boolean);
    const allowed = (f: string) => f === 'lambda/talentFlowAiChat/index.mjs' || f === 'lambda/shared/batsi-onboarding/chat.mjs'
      || f === 'lambda/talentFlowAiChat/intent-classifier.mjs' || f.startsWith('pepla-web/e2e/acceptance/') || f === 'scripts/ci/acceptance-spec-seconds.json';
    expect.soft(changed.filter((f) => !allowed(f)), 'no other file differs from develop (no infra, no other Lambda file)').toEqual([]);
    // In both counting functions: the same update, condition, limit setting, full-count answer, fail-open and log words as develop's.
    for (const f of ['lambda/talentFlowAiChat/index.mjs', 'lambda/shared/batsi-onboarding/chat.mjs']) {
      const was = rateFunction(gitShow(base, f));
      const now = rateFunction(readFileSync(join(REPO, f), 'utf8'));
      expect.soft(was, `${f}: develop has checkRateLimit`).not.toBe('');
      expect.soft(now, `${f}: checkRateLimit is still there`).not.toBe('');
      for (const keep of [
        "'ADD requestCount :one SET expiresAt = if_not_exists(expiresAt, :exp)'",
        "'attribute_not_exists(requestCount) OR requestCount < :limit'",
        "':one':   { N: '1' }",
        "err.name === 'ConditionalCheckFailedException'",
        'rate_limited',
        'return null; // allowed',
        'const pk          = `rateLimit#${staffId}#${windowStart}`;',
      ]) {
        if (was.includes(keep)) expect.soft(now.includes(keep), `${f}: checkRateLimit keeps ${keep}`).toBe(true);
      }
      const limitLine = (src: string) => /':limit':\s*\{\s*N:\s*String\(([^)]+)\)\s*\}/.exec(src)?.[1];
      expect.soft(limitLine(now), `${f}: the limit is the same setting as develop's`).toBe(limitLine(was));
      const failLog = (src: string) => /(?:console|logger)\.error\([^\n]*\n\s*return null;/.exec(src)?.[0].replace(/\s+/g, ' ');
      expect.soft(failLog(now), `${f}: the fail-open log line and return are develop's`).toBe(failLog(was));
    }
    const idx = readFileSync(join(LAMBDA, 'talentFlowAiChat', 'index.mjs'), 'utf8');
    const rph = (s: string) => /const RATE_LIMIT_RPH = [^\n]*/.exec(s)?.[0];
    expect.soft(rph(idx), 'talentFlowAiChat: RATE_LIMIT_RPH is read as on develop (default 50)').toBe(rph(gitShow(base, 'lambda/talentFlowAiChat/index.mjs')));
    // The classifier: comments only. "(Sonnet)" is now "(bigger model)" (the spec's two words), and no code line changes.
    const cls = 'lambda/talentFlowAiChat/intent-classifier.mjs';
    const clsNow = readFileSync(join(REPO, cls), 'utf8');
    const clsWas = gitShow(base, cls);
    expect.soft(noComments(clsNow), `${cls}: no code line changes`).toBe(noComments(clsWas));
    expect.soft(clsNow.includes('(Sonnet)'), `${cls}: no "(Sonnet)" left`).toBe(false);
    expect.soft(clsNow.split('(bigger model)').length - 1, `${cls}: "(bigger model)" where "(Sonnet)" was`).toBe(clsWas.split('(Sonnet)').length - 1);
    // The shared classifier keeps its comments (nalekoAiChat's model is not this card's).
    expect.soft(changed, 'the shared intent classifier is not touched').not.toContain('lambda/shared/batsi-onboarding/intent-classifier.mjs');
  });
});
