import { expect, test } from '@playwright/test';
import { A, B, NALEKO_POOL, PEOPLE, TENANTS, TF_POOL, count, member, pending, tool, user, world, writes, type Row, type ToolRun } from './support/nh-390-b/world';

/**
 * NH-407, lock nh-407 (MT-04 follow-up): the sign-in company check tool counts each sign-in pool on its own, only the Naleko pool decides
 * the exit code, a single company row the sign-in check cannot use counts as none, and a pending move row is noted only where the Naleko
 * sign-in check would use it. Spec: onboarding-cards/specs/NH-407.md (spec check r1 PASS ON CONDITION, r2 PASS), AC-1 to AC-7.
 * Card notes (the contract): cards/nh-407.md.
 *
 * Every test runs the real scripts/tenancy/check-sign-ins-have-company.mjs once per run, in a fresh Node process, under NH-390 step B's
 * stand-in AWS (support/nh-390-b/world.ts `tool()`, imported, not edited). Nothing reaches AWS or any AI. Each test runs once, at 1280:
 * there is no screen. No dev test: the stand-ins prove all of it (spec "Locks").
 *
 * The words of the block headings and note lines (W-407.1 to W-407.4) are pinned by their start and meaning only: a block starts at a line
 * that begins "Naleko pool", "TalentFlow pool" or "Both pools together"; the Naleko heading says it "decides"; the notes say "pending move"
 * and "cannot use". Count lines are read with nh-390-b's `count()` (the first line that is exactly "<label>: <number>", case ignored).
 */
const once = (): void => test.skip(test.info().project.name === 'phone-390', 'Runs once, at 1280: it runs the script.');
const T = (n = 3) => test.setTimeout(n * 60_000);

const [p0, p1, p2, p3, p4, p5] = PEOPLE as [typeof PEOPLE[0], typeof PEOPLE[0], typeof PEOPLE[0], typeof PEOPLE[0], typeof PEOPLE[0], typeof PEOPLE[0]];
const extra = (n: number, tag: string) => ({ sub: `sub-${tag}-${String(n).padStart(4, '0')}`, given: 'Gx', family: 'Hy', email: `p${n}.${tag}@kestrel-nh407.example` });
const [q0, q1, q2, q3] = [0, 1, 2, 3].map((n) => extra(n, 'q')) as [ReturnType<typeof extra>, ReturnType<typeof extra>, ReturnType<typeof extra>, ReturnType<typeof extra>];

const s = (v: string) => ({ S: v });
const C = 'ten_cccccccccccccccccccccccccc';
/** Single company rows the sign-in check cannot use (lambda/tenantPreToken lines 33-35): a bad id, an sk that is not TENANT#<tenant_id>, no id. */
const BAD = {
  badId: (sub: string): Row => ({ pk: s(`USER#${sub}`), sk: s('TENANT#DEFAULT'), tenant_id: s('DEFAULT'), created_at: s('2026-10-01T08:00:00.000Z') }),
  badSk: (sub: string): Row => ({ pk: s(`USER#${sub}`), sk: s(`TENANT#${B}`), tenant_id: s(A), created_at: s('2026-10-01T08:00:00.000Z') }),
  noId: (sub: string): Row => ({ pk: s(`USER#${sub}`), sk: s(`TENANT#${C}`), created_at: s('2026-10-01T08:00:00.000Z') }),
} as const;
/** A pending move row, changed one way (as the Naleko sign-in check's pendingOf reads it). */
const pendingWith = (email: string, change: (r: Row) => Row): Row => change(pending(email, B));

const NALEKO_LABELS = ['Naleko sign-ins', 'Naleko with one company', 'Naleko with none', 'Naleko with several'];
const TF_LABELS = ['TalentFlow sign-ins', 'TalentFlow with one company', 'TalentFlow with none', 'TalentFlow with several'];
const TOTAL_LABELS = ['Sign-ins', 'With one company', 'With none', 'With several'];
const ALL_LABELS = [...NALEKO_LABELS, ...TF_LABELS, ...TOTAL_LABELS];
const nums = (r: ToolRun, labels: string[]) => labels.map((l) => count(r, l));

type Block = 'naleko' | 'tf' | 'both';
const HEAD: Record<Block, RegExp> = { naleko: /^Naleko pool\b/i, tf: /^TalentFlow pool\b/i, both: /^Both pools together\b/i };
const headAt = (r: ToolRun, b: Block) => r.lines.findIndex((l) => HEAD[b].test(l));
/** The trimmed lines of one block: from its heading to the next block heading (or the end). */
function block(r: ToolRun, b: Block): string[] {
  const at = headAt(r, b);
  if (at < 0) return [];
  const next = (Object.keys(HEAD) as Block[]).map((k) => headAt(r, k)).filter((i) => i > at).sort((x, y) => x - y)[0] ?? r.lines.length;
  return r.lines.slice(at, next);
}
/** The number on a block's note line (the first line in that block that matches `re` and holds a number), or null when there is none. */
function note(r: ToolRun, b: Block, re: RegExp): number | null {
  const l = block(r, b).find((x) => re.test(x));
  if (l === undefined) return null;
  const m = /(\d+)/.exec(l);
  return m ? Number(m[1]) : null;
}
const PENDING = /pending move/i;
const UNUSABLE = /cannot use/i;
const anyLine = (r: ToolRun, re: RegExp) => r.lines.some((l) => re.test(l));

/** --list: the sub ids printed under each "<pool> sign-in ids with <kind>:" heading (indented lines that follow it, on stdout). */
function listed(r: ToolRun): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  let at: string | null = null;
  for (const raw of r.stdout.split('\n')) {
    const h = /^\s*(Naleko|TalentFlow) sign-in ids with (none|several):\s*$/i.exec(raw);
    if (h) { at = `${h[1]!.toLowerCase() === 'naleko' ? 'naleko' : 'tf'} ${h[2]!.toLowerCase()}`; out[at] ??= []; continue; }
    if (at && /^\s+\S/.test(raw)) { out[at]!.push(raw.trim()); continue; }
    at = null;
  }
  return out;
}
const secrets = (r: ToolRun): string[] =>
  [...[...PEOPLE, q0, q1, q2, q3].flatMap((p) => [p.email, p.given, p.family, p.email.split('@')[0]!]), 'STAFF-SECRET-77', A, B, C, 'Kestrel Freight', 'Umoya Water', TENANTS].filter((x) => r.out.includes(x));

/**
 * The mixed world of AC-1 and AC-5.
 * Naleko: p0 one (A), p1 one (B), p2 none, p3 several (A, B), q0 one row it cannot use (bad id).
 * TalentFlow: p4 one (A), p5 none, q1 several (A, C), q2 one row it cannot use (sk not TENANT#<id>).
 */
const mixed = () => world(
  [user(p0), user(p1), user(p2), user(p3), user(q0)],
  [user(p4, ['HiringManager']), user(p5, ['TalentFlowAdmin']), user(q1, ['HiringManager']), user(q2, ['HiringManager'])],
  [member(p0.sub, A), member(p1.sub, B), member(p3.sub, A), member(p3.sub, B), BAD.badId(q0.sub), member(p4.sub, A), member(q1.sub, A), member(q1.sub, C), BAD.badSk(q2.sub)],
);

test.describe('NH-407 sign-in company check: each pool on its own', () => {
  // ------------------------------------------------------------------------------------------------ AC-1 each pool on its own

  test('AC-1 Each pool is counted on its own: four Naleko lines, four TalentFlow lines, and four totals that are their sums, in the order Naleko, TalentFlow, together', async () => {
    once();
    T();
    const r = tool(['--env', 'dev'], mixed());
    expect.soft(nums(r, NALEKO_LABELS), `Naleko: 5 sign-ins, 2 with one, 2 with none (p2, q0's row it cannot use), 1 with several (${r.out.slice(-700)})`).toEqual([5, 2, 2, 1]);
    expect.soft(nums(r, TF_LABELS), 'TalentFlow: 4 sign-ins, 1 with one, 2 with none (p5, q2\'s row it cannot use), 1 with several').toEqual([4, 1, 2, 1]);
    expect.soft(nums(r, TOTAL_LABELS), 'Both pools together: the sums 9, 3, 4, 2').toEqual([9, 3, 4, 2]);

    // the three blocks, in order, each holding its own four lines.
    const [n, t, b] = [headAt(r, 'naleko'), headAt(r, 'tf'), headAt(r, 'both')];
    expect.soft([n >= 0, t >= 0, b >= 0], 'three block headings: "Naleko pool ...", "TalentFlow pool ...", "Both pools together"').toEqual([true, true, true]);
    expect.soft(n < t && t < b, `the blocks come in the order Naleko, TalentFlow, together (lines ${n}, ${t}, ${b})`).toBe(true);
    const labelIn = (bl: Block, label: string) => block(r, bl).some((l) => new RegExp(`^${label}:\\s*\\d+\\s*$`, 'i').test(l));
    for (const l of NALEKO_LABELS) expect.soft(labelIn('naleko', l), `"${l}" is in the Naleko block`).toBe(true);
    for (const l of TF_LABELS) expect.soft(labelIn('tf', l), `"${l}" is in the TalentFlow block`).toBe(true);
    for (const l of TOTAL_LABELS) expect.soft(labelIn('both', l), `"${l}" is in the "Both pools together" block`).toBe(true);

    // a second world with other numbers, so a fixed answer cannot pass: the sums follow the pools.
    const r2 = tool(['--env', 'dev'], world([user(p0), user(p1), user(p2)], [user(p3), user(p4), user(p5)], [member(p0.sub, A), member(p3.sub, B), member(p4.sub, A), member(p4.sub, B)]));
    expect.soft([nums(r2, NALEKO_LABELS), nums(r2, TF_LABELS), nums(r2, TOTAL_LABELS)], 'second world: Naleko 3,1,2,0; TalentFlow 3,1,1,1; totals 6,2,3,1').toEqual([[3, 1, 2, 0], [3, 1, 1, 1], [6, 2, 3, 1]]);
  });

  // ------------------------------------------------------------------------------------------------ AC-2 only the Naleko pool decides

  test('AC-2 Only the Naleko pool decides the exit code: TalentFlow none or several alone exits 0; Naleko none or several exits 1 whatever TalentFlow shows', async () => {
    once();
    T(4);
    const tfNone = tool(['--env', 'dev'], world([user(p0), user(p1)], [user(p4), user(p5)], [member(p0.sub, A), member(p1.sub, B), member(p4.sub, A)]));
    expect.soft([tfNone.code, count(tfNone, 'TalentFlow with none'), count(tfNone, 'Naleko with none')], `only a TalentFlow sign-in has none: exit 0 (${tfNone.out.slice(-400)})`).toEqual([0, 1, 0]);
    expect.soft(count(tfNone, 'With none'), 'and the total still shows it').toBe(1);
    const tfSeveral = tool(['--env', 'dev'], world([user(p0)], [user(p4)], [member(p0.sub, A), member(p4.sub, A), member(p4.sub, B)]));
    expect.soft([tfSeveral.code, count(tfSeveral, 'TalentFlow with several')], 'only a TalentFlow sign-in has several: exit 0').toEqual([0, 1]);
    const tfBad = tool(['--env', 'dev'], world([user(p0)], [user(p4)], [member(p0.sub, A), BAD.badId(p4.sub)]));
    expect.soft([tfBad.code, count(tfBad, 'TalentFlow with none')], 'only a TalentFlow sign-in has a row it cannot use: exit 0').toEqual([0, 1]);

    const nNone = tool(['--env', 'dev'], world([user(p0), user(p2)], [user(p4)], [member(p0.sub, A), member(p4.sub, A)]));
    expect.soft([nNone.code, count(nNone, 'Naleko with none')], 'a Naleko sign-in has none, TalentFlow clean: exit 1').toEqual([1, 1]);
    const nSeveral = tool(['--env', 'dev'], world([user(p0)], [user(p4)], [member(p0.sub, A), member(p0.sub, B), member(p4.sub, A)]));
    expect.soft([nSeveral.code, count(nSeveral, 'Naleko with several')], 'a Naleko sign-in has several, TalentFlow clean: exit 1').toEqual([1, 1]);
    const nNoneTfNone = tool(['--env', 'dev'], world([user(p2)], [user(p5)], []));
    expect.soft(nNoneTfNone.code, 'Naleko none and TalentFlow none: exit 1').toBe(1);
    const nSeveralTfSeveral = tool(['--env', 'dev'], world([user(p0)], [user(p4)], [member(p0.sub, A), member(p0.sub, B), member(p4.sub, A), member(p4.sub, B)]));
    expect.soft(nSeveralTfSeveral.code, 'Naleko several and TalentFlow several: exit 1').toBe(1);
    const allClean = tool(['--env', 'dev'], world([user(p0), user(p1)], [user(p4)], [member(p0.sub, A), member(p1.sub, B), member(p4.sub, A)]));
    expect.soft(allClean.code, 'everyone has one company: exit 0').toBe(0);
    const nobody = tool(['--env', 'dev'], world([], []));
    expect.soft([nobody.code, count(nobody, 'Naleko sign-ins'), count(nobody, 'TalentFlow sign-ins'), count(nobody, 'Sign-ins')], 'no sign-ins at all: exit 0, every count 0').toEqual([0, 0, 0, 0]);

    // prod, with the two pool ids: the same rule, on the prod company list.
    const pw = world([user(p0)], [user(p5)], [member(p0.sub, A)]);
    pw.tables = { 'naleko-people-prod-tenants': pw.tables[TENANTS]! };
    const prod = tool(['--env', 'prod', '--naleko-pool', NALEKO_POOL.id, '--talent-flow-pool', TF_POOL.id], pw);
    expect.soft([prod.code, count(prod, 'Naleko with none'), count(prod, 'TalentFlow with none')], '--env prod: only a TalentFlow sign-in has none, exit 0').toEqual([0, 0, 1]);

    // the Naleko heading says it decides; the TalentFlow heading does not.
    const head = (r: ToolRun, b: Block) => r.lines[headAt(r, b)] ?? '';
    expect.soft(head(tfNone, 'naleko'), 'the Naleko block heading says it decides the exit code').toMatch(/decides/i);
    expect.soft(head(tfNone, 'tf'), 'the TalentFlow block heading does not say it decides').not.toMatch(/decides/i);
  });

  // ------------------------------------------------------------------------------------------------ AC-3 a row the check cannot use is none

  test('AC-3 A single company row the sign-in check cannot use (bad id, sk not TENANT#<id>, no id) counts as none, in either pool, with its own line; two rows with one bad are several', async () => {
    once();
    T(5);
    for (const [kind, bad] of Object.entries(BAD)) {
      // Naleko: q0 has the bad row; p0 is fine.
      const n = tool(['--env', 'dev', '--list'], world([user(p0), user(q0)], [user(p4)], [member(p0.sub, A), bad(q0.sub), member(p4.sub, A)]));
      expect.soft([count(n, 'Naleko with one company'), count(n, 'Naleko with none'), count(n, 'Naleko with several')], `Naleko, ${kind}: counted as none, not as one company (${n.out.slice(-500)})`).toEqual([1, 1, 0]);
      expect.soft(note(n, 'naleko', UNUSABLE), `Naleko, ${kind}: the Naleko block's "cannot use" line says 1`).toBe(1);
      expect.soft(note(n, 'tf', UNUSABLE), `Naleko, ${kind}: no "cannot use" line in the TalentFlow block`).toBeNull();
      expect.soft(n.code, `Naleko, ${kind}: this alone gives exit 1`).toBe(1);
      expect.soft(listed(n)['naleko none'] ?? [], `Naleko, ${kind}: with --list its id is under "Naleko sign-in ids with none"`).toEqual([q0.sub]);
      expect.soft(count(n, 'With one company'), `Naleko, ${kind}: the total "With one company" does not count it`).toBe(2);
      expect.soft(n.out, `Naleko, ${kind}: no pending move line (there is no pending row)`).not.toMatch(PENDING);

      // TalentFlow: q2 has the bad row; Naleko is clean, so exit 0.
      const t = tool(['--env', 'dev', '--list'], world([user(p0)], [user(p4), user(q2)], [member(p0.sub, A), member(p4.sub, A), bad(q2.sub)]));
      expect.soft([count(t, 'TalentFlow with one company'), count(t, 'TalentFlow with none'), count(t, 'TalentFlow with several')], `TalentFlow, ${kind}: counted as none`).toEqual([1, 1, 0]);
      expect.soft(note(t, 'tf', UNUSABLE), `TalentFlow, ${kind}: the TalentFlow block's "cannot use" line says 1`).toBe(1);
      expect.soft(note(t, 'naleko', UNUSABLE), `TalentFlow, ${kind}: no "cannot use" line in the Naleko block`).toBeNull();
      expect.soft(listed(t)['tf none'] ?? [], `TalentFlow, ${kind}: with --list its id is under "TalentFlow sign-in ids with none"`).toEqual([q2.sub]);
      expect.soft(t.code, `TalentFlow, ${kind}: Naleko is clean, exit 0`).toBe(0);
    }
    // a good row and a bad row: several (as both triggers judge: two rows stop before the shape test), in each pool.
    const two = tool(['--env', 'dev'], world([user(q0)], [user(q2)], [member(q0.sub, A), BAD.badId(q0.sub), member(q2.sub, A), BAD.noId(q2.sub)]));
    expect.soft([count(two, 'Naleko with several'), count(two, 'Naleko with none'), count(two, 'TalentFlow with several'), count(two, 'TalentFlow with none')], 'two rows, one of them bad: several, not none, in each pool').toEqual([1, 0, 1, 0]);
    expect.soft(two.out, 'two rows, one of them bad: no "cannot use" line').not.toMatch(UNUSABLE);
    // counts above 1, and no "cannot use" line when there is none to count.
    const many = tool(['--env', 'dev'], world([user(q0), user(q1), user(q3), user(p0)], [], [BAD.badId(q0.sub), BAD.badSk(q1.sub), BAD.noId(q3.sub), member(p0.sub, A)]));
    expect.soft([count(many, 'Naleko with none'), note(many, 'naleko', UNUSABLE)], 'three Naleko sign-ins with a row it cannot use: none 3, the line says 3').toEqual([3, 3]);
    const clean = tool(['--env', 'dev'], world([user(p0), user(p2)], [user(p5)], [member(p0.sub, A)]));
    expect.soft(clean.out, 'no row it cannot use: no "cannot use" line at all').not.toMatch(UNUSABLE);
  });

  // ------------------------------------------------------------------------------------------------ AC-4 pending move rows

  test('AC-4 A pending move row is noted only where the Naleko sign-in check would use it: Naleko, no company row, one valid live row', async () => {
    once();
    T(5);
    // (a) Naleko, no company row, one valid live pending row: none, the pending line says 1, exit 1.
    const a = tool(['--env', 'dev'], world([user(p0), user(p2)], [user(p4)], [member(p0.sub, A), member(p4.sub, A), pending(p2.email, B)]));
    expect.soft([a.code, count(a, 'Naleko with none'), count(a, 'Naleko with one company'), note(a, 'naleko', PENDING)], `(a) a valid pending row: none (not one company), the pending line says 1, exit 1 (${a.out.slice(-500)})`).toEqual([1, 1, 1, 1]);
    expect.soft(note(a, 'tf', PENDING), '(a) the pending line is in the Naleko block, not the TalentFlow one').toBeNull();
    expect.soft(a.out, '(a) no "cannot use" line').not.toMatch(UNUSABLE);
    // two of them: the line counts both.
    const a2 = tool(['--env', 'dev'], world([user(p2), user(p3)], [], [pending(p2.email, B), pending(p3.email, A)]));
    expect.soft([count(a2, 'Naleko with none'), note(a2, 'naleko', PENDING)], '(a) two valid pending rows: none 2, the line says 2').toEqual([2, 2]);

    // (b) a TalentFlow person with a valid live pending row: TalentFlow none, no pending line (the TalentFlow check never reads them).
    const b = tool(['--env', 'dev'], world([user(p0)], [user(p5)], [member(p0.sub, A), pending(p5.email, B)]));
    expect.soft([b.code, count(b, 'TalentFlow with none')], `(b) a TalentFlow pending row: TalentFlow none, exit 0 (${b.out.slice(-400)})`).toEqual([0, 1]);
    expect.soft(anyLine(b, PENDING), '(b) no pending move line anywhere').toBe(false);
    expect.soft(b.calls.some((c) => c.service === 'dynamodb' && JSON.stringify(c.input ?? {}).includes(`MIGRATE#${p5.email}`)), '(b) the TalentFlow person\'s pending row is not even read').toBe(false);

    // (c) a Naleko person with one malformed company row and a valid live pending row: none, "cannot use" 1, no pending line.
    const c = tool(['--env', 'dev'], world([user(p0), user(p2)], [], [member(p0.sub, A), BAD.badSk(p2.sub), pending(p2.email, B)]));
    expect.soft([c.code, count(c, 'Naleko with none'), note(c, 'naleko', UNUSABLE)], '(c) a bad company row plus a valid pending row: none, "cannot use" 1, exit 1').toEqual([1, 1, 1]);
    expect.soft(anyLine(c, PENDING), '(c) no pending move line (the sign-in check stops at the bad row)').toBe(false);

    // (d) a Naleko person with no company row and a pending row the trigger would reject: none, no pending line.
    const rejected: Record<string, Row[]> = {
      'no legacy_user_id': [pendingWith(p2.email, (r) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== 'legacy_user_id')))],
      'two pending rows for the same email': [pending(p2.email, A), pending(p2.email, B)],
      'an sk id that does not match the pattern': [pendingWith(p2.email, (r) => ({ ...r, sk: s('TENANT#DEFAULT') }))],
      'expired': [pendingWith(p2.email, (r) => ({ ...r, expires_at: { N: String(Math.floor(Date.now() / 1000) - 60) } }))],
    };
    for (const [why, rows] of Object.entries(rejected)) {
      const d = tool(['--env', 'dev'], world([user(p0), user(p2)], [], [member(p0.sub, A), ...rows]));
      expect.soft([d.code, count(d, 'Naleko with none'), count(d, 'Naleko with one company')], `(d) ${why}: none, exit 1 (${d.out.slice(-300)})`).toEqual([1, 1, 1]);
      expect.soft(anyLine(d, PENDING), `(d) ${why}: no pending move line`).toBe(false);
    }
    // a valid pending row next to a rejected one: only the valid one is counted.
    const mix = tool(['--env', 'dev'], world([user(p2), user(p3)], [], [pending(p2.email, B), pendingWith(p3.email, (r) => ({ ...r, expires_at: { N: '1' } }))]));
    expect.soft([count(mix, 'Naleko with none'), note(mix, 'naleko', PENDING)], '(d) one valid and one expired: none 2, the pending line says 1').toEqual([2, 1]);
    // a person with a company already has no pending line, even if an old pending row is left.
    const done = tool(['--env', 'dev'], world([user(p2)], [], [member(p2.sub, A), pending(p2.email, B)]));
    expect.soft([done.code, count(done, 'Naleko with one company'), anyLine(done, PENDING)], 'a person with one good company row and a leftover pending row: one company, no pending line, exit 0').toEqual([0, 1, false]);
  });

  // ------------------------------------------------------------------------------------------------ AC-5 lists and privacy

  test('AC-5 With --list each pool\'s none and several ids are under that pool\'s heading only; never an email, name, staff number, company id or company name; without --list no sub', async () => {
    once();
    T();
    const r = tool(['--env', 'dev', '--list'], mixed());
    const got = listed(r);
    const sorted = (x: string[] | undefined) => [...(x ?? [])].sort();
    expect.soft(sorted(got['naleko none']), `"Naleko sign-in ids with none": p2 and q0 (row it cannot use) (${r.out.slice(-800)})`).toEqual([p2.sub, q0.sub].sort());
    expect.soft(sorted(got['naleko several']), '"Naleko sign-in ids with several": p3').toEqual([p3.sub]);
    expect.soft(sorted(got['tf none']), '"TalentFlow sign-in ids with none": p5 and q2 (row it cannot use)').toEqual([p5.sub, q2.sub].sort());
    expect.soft(sorted(got['tf several']), '"TalentFlow sign-in ids with several": q1').toEqual([q1.sub]);
    for (const p of [p2, q0, p3, p5, q2, q1]) expect.soft(r.out.split(p.sub).length - 1, `${p.sub} is printed once, under its own pool only`).toBe(1);
    for (const p of [p0, p1, p4]) expect.soft(r.out, `${p.sub} (one company) is not printed`).not.toContain(p.sub);
    expect.soft(secrets(r), 'with --list: no email, name, staff number, company id or company name').toEqual([]);
    expect.soft(r.code, 'with --list: still exit 1').toBe(1);
    expect.soft([nums(r, NALEKO_LABELS), nums(r, TF_LABELS), nums(r, TOTAL_LABELS)], 'with --list: the same counts').toEqual([[5, 2, 2, 1], [4, 1, 2, 1], [9, 3, 4, 2]]);

    // a heading is printed only when it has ids.
    const onlyTf = tool(['--env', 'dev', '--list'], world([user(p0)], [user(p5)], [member(p0.sub, A)]));
    expect.soft(Object.keys(listed(onlyTf)).sort(), 'only a TalentFlow none: only the "TalentFlow sign-in ids with none" heading').toEqual(['tf none']);
    expect.soft(listed(onlyTf)['tf none'] ?? [], 'and it holds that id').toEqual([p5.sub]);

    const plain = tool(['--env', 'dev'], mixed());
    for (const p of [...PEOPLE, q0, q1, q2]) expect.soft(plain.out, `without --list no sub is printed (${p.sub})`).not.toContain(p.sub);
    expect.soft(secrets(plain), 'without --list: no email, name, staff number, company id or company name').toEqual([]);
    const moving = tool(['--env', 'dev', '--list'], world([user(p2)], [user(p5)], [pending(p2.email, B), pending(p5.email, A)]));
    expect.soft(secrets(moving), 'pending rows: still no address or company id').toEqual([]);
  });

  // ------------------------------------------------------------------------------------------------ AC-6 all or nothing

  test('AC-6 All or nothing: a failed read or a refusal prints no count line of any kind, per pool or total, and exits non-zero', async () => {
    once();
    T(5);
    const nothing = (r: ToolRun, what: string) => {
      expect.soft(r.code, `${what}: exit is not 0 (${r.out.slice(-300)})`).not.toBe(0);
      expect.soft(ALL_LABELS.filter((l) => count(r, l) !== null), `${what}: no count line, per pool or total`).toEqual([]);
      expect.soft(anyLine(r, PENDING) || anyLine(r, UNUSABLE), `${what}: no note line`).toBe(false);
    };
    nothing(tool(['--env', 'dev'], mixed(), { fail: { service: 'dynamodb', message: 'ProvisionedThroughputExceededException: slow' } }), 'every company-list read fails');
    nothing(tool(['--env', 'dev'], mixed(), { extra: { cognitoFail: ['ListUsers'] } }), 'listing the sign-ins fails');
    // only the TalentFlow pool's company reads fail (after the Naleko pool was read whole).
    nothing(tool(['--env', 'dev'], mixed(), { extra: { denyReads: [{ table: TENANTS, pk: `USER#${q1.sub}` }] } }), 'one TalentFlow sign-in\'s company read fails');
    nothing(tool(['--env', 'dev'], world([user(p0), user(p2)], [user(p4)], [member(p0.sub, A), member(p4.sub, A), BAD.badId(p4.sub)]), { extra: { denyReads: [{ table: TENANTS, pk: `USER#${p4.sub}` }] } }), 'the last TalentFlow company read fails');
    // only the pending-row read fails (the company rows were all read).
    nothing(tool(['--env', 'dev'], world([user(p0), user(p2)], [user(p4)], [member(p0.sub, A), member(p4.sub, A), pending(p2.email, B)]), { extra: { denyReads: [{ table: TENANTS, pk: 'MIGRATE#' }] } }), 'the pending move row read fails');
    // the TalentFlow pool cannot be listed (prod ids: the Naleko pool exists, the TalentFlow one does not).
    const pw = world([user(p0)], [user(p4)], [member(p0.sub, A), member(p4.sub, A)]);
    pw.tables = { 'naleko-people-prod-tenants': pw.tables[TENANTS]! };
    nothing(tool(['--env', 'prod', '--naleko-pool', NALEKO_POOL.id, '--talent-flow-pool', 'af-south-1_Nh407Gone'], pw), 'the TalentFlow pool is not there');
    nothing(tool(['--env', 'prod', '--naleko-pool', 'af-south-1_Nh407Gone', '--talent-flow-pool', TF_POOL.id], pw), 'the Naleko pool is not there');
    // a sign-in without a sub, in the TalentFlow pool.
    const noSub = world([user(p0)], [{ ...user(p4), sub: '' }], [member(p0.sub, A)]);
    nothing(tool(['--env', 'dev'], noSub), 'a TalentFlow sign-in has no sub');
    // refusals.
    for (const args of [[], ['--env', 'staging'], ['--env', 'prod'], ['--env', 'dev', '--naleko-pool', NALEKO_POOL.id]]) nothing(tool(args, mixed()), `refused ${JSON.stringify(args)}`);
    const dup = world([user(p0)], [user(p4)], [member(p0.sub, A), member(p4.sub, A)]);
    dup.cognito.pools['af-south-1_Nh407Twin'] = { name: TF_POOL.name, users: [] };
    nothing(tool(['--env', 'dev'], dup), 'two TalentFlow pools with the same name');
  });

  // ------------------------------------------------------------------------------------------------ AC-7 still read-only

  test('AC-7 Still read-only: only ListUserPools, ListUsers and Query on the company list; no write, Admin* call, Lambda call or mail', async () => {
    once();
    T();
    const worlds: Array<[string, ReturnType<typeof world>, string[]]> = [
      ['mixed', mixed(), ['--env', 'dev']],
      ['mixed --list', mixed(), ['--env', 'dev', '--list']],
      ['pending rows and bad rows', world([user(p2), user(q0)], [user(p5), user(q2)], [pending(p2.email, B), BAD.badId(q0.sub), pending(q0.email, A), BAD.noId(q2.sub), pending(p5.email, B)]), ['--env', 'dev', '--list']],
    ];
    for (const [what, w, args] of worlds) {
      const before = JSON.stringify(w.tables);
      const r = tool(args, w);
      expect.soft(writes(r.calls), `${what}: no write of any kind`).toEqual([]);
      const ops = [...new Set(r.calls.filter((c) => c.service !== 'log' && c.service !== 'http').map((c) => `${c.service} ${c.op}`))].sort();
      expect.soft(ops.filter((o) => !['cognito ListUserPools', 'cognito ListUsers', 'dynamodb Query'].includes(o)), `${what}: only ListUserPools, ListUsers and Query (${ops.join(', ')})`).toEqual([]);
      expect.soft(r.calls.filter((c) => c.service === 'dynamodb').every((c) => (c.table ?? c.input?.TableName) === TENANTS), `${what}: it reads only the company list`).toBe(true);
      expect.soft(JSON.stringify(r.world.tables), `${what}: the company list is unchanged`).toBe(before);
      expect.soft(r.calls.some((c) => c.service === 'dynamodb'), `${what}: it did read the company list (the run was real)`).toBe(true);
    }
  });
});

