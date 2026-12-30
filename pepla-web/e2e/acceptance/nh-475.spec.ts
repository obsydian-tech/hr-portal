import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { ON_DEV } from './support/fixtures';

/**
 * NH-475 · Shorter pull request check for a change that touches only the HR help desk's own places.
 * Spec: onboarding-cards/specs/NH-475.md (spec check round 2 PASS). Card notes, with the test writer's choices: cards/nh-475.md.
 *
 * The card changes scripts/ci/pick-acceptance-specs.py (and its own Python tests). These tests run the picker as the "plan" job of
 * pepla-web.yml runs it: support/nh-475/drive.py makes a sample copy of this repository (git archive HEAD), makes each case a pull
 * request merged into develop with --no-ff, runs the picker with the job's environment and reads its output lines and job summary.
 * "Today's choice" is the picker as it was on develop 12c1631 (support/nh-475/picker-before.py), run on the same sample, so no
 * expected answer for an outside path is written down here (AC-2). The searches of rule 2 and the folders of rule 1 are written
 * in drive.py, so this file names none of them and is not itself caught by them.
 *
 * AC-8 (two by-hand full runs) and AC-9 (the replay) are proofs after the merge, not tests here (cards/nh-475.md).
 * They run once, at 1280, in the no-backend run. No page is opened; nothing here calls GitHub, AWS or any AI service.
 */

const DRIVE = join(__dirname, 'support', 'nh-475', 'drive.py');
/** The two words of rule 2's name search, built so that this file's own text does not name them (T-3: or every help desk change would run it). */
const DASH = ['help', 'desk'].join('-');
const CAMEL = `help${'D'}esk`;

type Change = { op: 'write' | 'delete' | 'rename' | 'replace'; path: string; to?: string; text?: string; old?: string; new?: string };
type Case = { name: string; changes: Change[]; event?: string; base?: string; without?: string[]; movedSupport?: string[]; pickers?: ('now' | 'before' | 'off')[]; facts?: boolean; pickerTests?: boolean };
type Picked = { code: number; mode?: string; matrix?: string; reason?: string; specs: string[]; summary: string; stderr: string };
type Facts = {
  all: string[]; always: string[]; own: string[]; names: string[]; namesInSpecText: string[]; lambdaRoot: string[]; lambdaFolders: string[];
  screens: string[]; wideLambda: string[]; wideScreens: string[]; journeys: string[]; supportReaders: Record<string, string[]>;
  /** Journey specs that name a changed help desk screen file by its file name. */
  journeysNamingChanged: string[];
  /** Made-up specs in the sample's base commit (drive.py FIXTURES) and what must bring each one in. */
  fixtureFor: { names: string[]; lambda: string[]; screens: string[]; journeyTopics: string[] };
};
type Got = { name: string; error?: string; changed: string[]; now: Picked; before: Picked; off: Picked; facts: Facts; pickerTests?: { code: number; tail: string } };

/** Runs the cases through drive.py; every case comes back, with `error` set if it could not be made. */
function drive(cases: Case[]): { got: Record<string, Got>; errors: string[] } {
  const dir = mkdtempSync(join(tmpdir(), 'nh-475-cases-'));
  try {
    const file = join(dir, 'cases.json');
    writeFileSync(file, JSON.stringify(cases));
    const out = execFileSync('python3', ['-B', DRIVE, file], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: 540_000 });
    const parsed = JSON.parse(out) as { cases: Got[]; errors: string[] };
    const got: Record<string, Got> = {};
    for (const c of parsed.cases) got[c.name] = c;
    return { got, errors: parsed.errors };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---- the help desk's own places (rule 1), as one change of each kind
const HD_LAMBDA = `lambda/${CAMEL}Me/index.mjs`;
const HD_SCREEN = `pepla-web/src/app/features/${DASH}/topics.page.ts`;
const ACC = 'pepla-web/e2e/acceptance/';
const w = (path: string, text?: string): Change => (text === undefined ? { op: 'write', path } : { op: 'write', path, text });
const del = (path: string): Change => ({ op: 'delete', path });
const mv = (path: string, to: string): Change => ({ op: 'rename', path, to });
/** A small spec file for a case. An import line is passed split in two, so the picker's import search does not take this file for its reader. */
const newSpec = (id: string, imports = ''): string => `import { test } from '@playwright/test';\n${imports}\ntest.describe('${id} sample', () => {\n  test('AC-1 sample', () => {});\n});\n`;

// ---- floors: what the searches of rule 2 find on develop 12c1631, read by line (cards/nh-475.md, "Floors"). A search that finds fewer fails.
/** Spec text or an imported support file names the help desk (rule 2, third bullet; T-1: imports followed). */
const NAMES_FLOOR = ('chat-02 chat-15 int-01 int-01f mod-01 mod-03 nh-252 nh-365 nh-369 nh-384 nh-395 nh-435 nh-436-a nh-448 nh-458 nh-459 nh-485 '
  + 'onb-22 ops-05 rec-02 rec-04 rec-07 rec-08 rec-15 rec-15b rec-15c rec-15d ten-01 ten-02 ten-03 ten-04').split(' ');
/** R-LAMBDA-ROOT and R-LAMBDA-FOLDERS, over spec text and imported support files (rule 2, fourth bullet). */
const LAMBDA_FLOOR = 'ask-rec-02.1 nh-306 nh-321 nh-356 nh-390 nh-390-b nh-391 nh-450 nh-451 rec-10 chat-02 chat-05 int-ui-07 rec-12'.split(' ');
/** R-SCREENS (rule 2, fifth bullet). site-02 is in it too, but rule A leaves the site specs out afterwards. */
const SCREENS_FLOOR = 'chat-01 chat-03 nh-261 nh-361 nh-372-page onb-05 onb-06 onb-17 onb-19 onb-23 onb-24 rec-ui-03'.split(' ');
/** The always-run list as the spec gives it (same names as pick-dev-specs.py ALWAYS). */
const ALWAYS_24 = 'ten-01 ten-02 ten-03 ten-04 ten-05 ten-06 ten-07 ten-08 ten-04.2 ten-04.7 ten-06.2 nh-387 nh-388 nh-388-b int-01 be-17 be-17.1 nh-384 nh-252 rec-04 pins mod-01 mod-02 mod-03'.split(' ');
/** Read one Lambda folder each, not the whole tree (spec check note): not chosen for a Lambda change unless something else brings them. */
const ONE_FOLDER_READERS = ['rec-01'];

const SITE = /^site-\d+$/;
const uniq = (a: string[]): string[] => [...new Set(a)].sort();
const minus = (a: string[], b: string[]): string[] => a.filter((x) => !b.includes(x));
const missing = (want: string[], have: string[]): string[] => uniq(want).filter((x) => !have.includes(x));
/** A spec name standing alone in a text: ten-04 is not found inside ten-04.2. */
const named = (text: string, name: string): boolean => new RegExp(`(?<![\\w.-])${name.replace(/[.]/g, '\\.')}(?![\\w-]|\\.\\d)`).test(text);
const shortReason = /help desk only: short set of (\d+) spec files \((\d+) left out\)/;
const told = (p: Picked | undefined): string => (p ? `\n--- mode=${p.mode}\n--- reason=${p.reason}\n--- summary:\n${p.summary.slice(0, 1500)}\n--- stderr (end):\n${p.stderr.slice(-800)}` : '\n(no answer)');

/** The short set of rule 2: mode selected, everything it must hold, nothing it may not. */
function expectShort(g: Got | undefined, what: string, o: { lambda: boolean; screens: boolean; own?: string[]; notOwn?: string[] }): void {
  expect(g, `${what}: the case ran`).toBeDefined();
  if (!g) return;
  expect.soft(g.error, `${what}: the case could be made`).toBeUndefined();
  const p = g.now;
  const f = g.facts;
  expect.soft(p.code, `${what}: the picker ends well${told(p)}`).toBe(0);
  expect.soft(p.mode, `${what}: mode is selected${told(p)}`).toBe('selected');
  const m = shortReason.exec(p.reason ?? '');
  expect.soft(m, `${what}: the reason says "help desk only: short set of N spec files (M left out)"${told(p)}`).not.toBeNull();
  if (m) expect.soft(Number(m[1]) + Number(m[2]), `${what}: N + M is every spec file`).toBe(f.all.length);
  if (m && !o.screens) expect.soft(Number(m[1]), `${what}: N is the number of spec files that run (no site spec is in this set for rule A to drop)`).toBe(p.specs.length);
  const set = p.specs;
  expect.soft(set.length, `${what}: shorter than everything`).toBeLessThan(f.all.length);
  // must hold
  expect.soft(missing(f.own, set), `${what}: every help desk card's own spec, child locks included (rule 2)`).toEqual([]);
  expect.soft(missing(o.own ?? [], set), `${what}: the help desk specs this change adds`).toEqual([]);
  const always = uniq([...ALWAYS_24, ...f.always]); // the list may grow (both copies together, kept equal by the picker's own test)
  expect.soft(missing(always, set), `${what}: the always-run list`).toEqual([]);
  expect.soft(missing(uniq([...NAMES_FLOOR, ...f.names]), set), `${what}: every spec that names the help desk, in its text or a support file it imports`).toEqual([]);
  // made-up specs that exist only in the sample: found by searching, not by a list of today's names (lock check F-2)
  expect.soft(missing(f.fixtureFor.names, set), `${what}: a made-up spec whose support file names the help desk`).toEqual([]);
  if (o.lambda) expect.soft(missing(f.fixtureFor.lambda, set), `${what}: made-up specs that walk or list the lambda root`).toEqual([]);
  else expect.soft(set.filter((x) => f.fixtureFor.lambda.includes(x)), `${what}: no Lambda change, so not the made-up lambda walkers`).toEqual([]);
  if (o.screens) expect.soft(missing(f.fixtureFor.screens, set), `${what}: a made-up spec that walks the app's src`).toEqual([]);
  else expect.soft(set.filter((x) => f.fixtureFor.screens.includes(x)), `${what}: no screen change, so not the made-up screen walker`).toEqual([]);
  expect.soft(missing(f.journeysNamingChanged, set), `${what}: a journey spec that names a changed help desk screen file joins`).toEqual([]);
  // rule A still applies afterwards (lock check F-3): a public site spec runs only if rule A keeps it for this change, as it does today
  // (today's answer is everything, cut by rule A); with no answer from today's picker, only site-01 and site-07 as light checks
  const siteKept = g.before ? g.before.specs.filter((x) => SITE.test(x)) : (o.screens ? ['site-01', 'site-07'] : []);
  expect.soft(set.filter((x) => SITE.test(x) && !siteKept.includes(x)), `${what}: rule A leaves out the public site specs it leaves out today`).toEqual([]);
  if (o.lambda) {
    expect.soft(missing(uniq([...LAMBDA_FLOOR, ...f.lambdaRoot, ...f.lambdaFolders]), set), `${what}: a Lambda change brings every spec that reads the whole lambda tree`).toEqual([]);
    expect.soft(set.filter((s) => ONE_FOLDER_READERS.includes(s) && !always.includes(s) && !f.names.includes(s)), `${what}: not a spec that reads one named Lambda folder`).toEqual([]);
  }
  if (o.screens) expect.soft(missing(uniq([...SCREENS_FLOOR, ...f.screens]).filter((s) => !SITE.test(s)), set), `${what}: a screen change brings every spec that reads the app's screens as a tree`).toEqual([]);
  if (!o.lambda) {
    const lambdaOnly = minus(uniq([...LAMBDA_FLOOR, ...f.lambdaRoot, ...f.lambdaFolders]), uniq([...always, ...f.names, ...f.own, ...f.wideScreens]));
    expect.soft(set.filter((s) => lambdaOnly.includes(s)), `${what}: no Lambda change, so not the specs that only read the lambda tree`).toEqual([]);
  }
  expect.soft(set.filter((s) => f.journeys.includes(s) && !f.names.includes(s) && !f.journeysNamingChanged.includes(s)), `${what}: no journey spec unless it names the help desk or a changed file`).toEqual([]);
  expect.soft(set.filter((s) => (o.notOwn ?? []).includes(s)), `${what}: not these`).toEqual([]);
  // nothing it may not hold: each chosen spec is there for one of rule 2's reasons (wide forms of the searches; rule A's two light site checks on a screen change)
  const allowed = uniq([
    ...f.own, ...(o.own ?? []), ...always, ...f.names, ...f.journeysNamingChanged,
    ...(o.lambda ? [...f.wideLambda, ...f.lambdaRoot, ...f.lambdaFolders] : []),
    ...(o.screens ? [...f.wideScreens, ...f.screens, 'site-01', 'site-07'] : []),
  ]);
  expect.soft(minus(set, allowed), `${what}: every chosen spec is there for a reason of rule 2`).toEqual([]);
  // the summary lists the specs run, then the specs left out (rule 3)
  const s = p.summary;
  const cut = [...s.matchAll(/left out/gi)].pop()?.index ?? -1; // the last one: the reason line itself says "(M left out)"
  expect.soft(cut, `${what}: the summary has a "left out" part${told(p)}`).toBeGreaterThan(-1);
  if (cut > -1) {
    const run = s.slice(0, cut);
    const out = s.slice(cut);
    expect.soft(set.filter((x) => !named(run, x)), `${what}: the summary names every spec that runs, before "left out"`).toEqual([]);
    expect.soft(minus(f.all, set).filter((x) => !named(out, x)), `${what}: the summary names every spec left out, after "left out"`).toEqual([]);
  }
}

/** Today's choice exactly: same mode, matrix and spec list as the picker before this card on the same pull request. */
function expectToday(g: Got | undefined, what: string, why?: string): void {
  expect(g, `${what}: the case ran`).toBeDefined();
  if (!g) return;
  expect.soft(g.error, `${what}: the case could be made`).toBeUndefined();
  expect.soft(g.now.code, `${what}: the picker ends well${told(g.now)}`).toBe(0);
  expect.soft(g.before.code, `${what}: today's picker ends well${told(g.before)}`).toBe(0);
  expect.soft(g.now.mode, `${what}: the same mode as today${told(g.now)}`).toBe(g.before.mode);
  expect.soft(missing(g.before.specs, g.now.specs), `${what}: no spec today runs is left out`).toEqual([]);
  expect.soft(minus(g.now.specs, g.before.specs), `${what}: no spec added to today's`).toEqual([]);
  expect.soft(g.now.matrix, `${what}: the same matrix as today`).toBe(g.before.matrix);
  if (why) expect.soft(g.now.reason ?? '', `${what}: the reason names the path that is not the help desk's${told(g.now)}`).toContain(why);
}

const BASE: Change[] = [w(HD_LAMBDA), w(HD_SCREEN)];

test.describe('NH-475 Shorter pull request check for a help desk only change', () => {
  test.beforeEach(({}, info) => {
    test.skip(ON_DEV, 'the picker is checked in the no-backend run only');
    test.skip(info.project.name !== 'desktop-1280', 'nothing here has a screen width: once, in desktop-1280');
    test.setTimeout(600_000);
  });

  test('AC-1 Only the help desk\'s own places changed: selected, with its own specs, the always-run list and the specs that read what changed; never longer than today', () => {
    const { got } = drive([
      { name: 'both', changes: BASE, facts: true },
      {
        name: 'own test files and docs',
        // child lock nh-475.1: support/nh-460/ is a new folder here, whoever reads the real one by now (a page spec or an older spec may)
        movedSupport: ['nh-460'],
        facts: true,
        changes: [
          w(HD_SCREEN),
          w(`${ACC}nh-458.spec.ts`), w(`${ACC}cards/nh-458.md`), w(`${ACC}allow/nh-458.json`),
          w(`${ACC}nh-460.spec.ts`, newSpec('NH-460', 'import ' + "'./support/nh-460/world';")), w(`${ACC}support/nh-460/world.ts`, 'export const world = 1;\n'),
          w(`${ACC}cards/nh-460.md`, '# NH-460\n'), w(`${ACC}allow/nh-460.json`, '{}\n'),
          w(`${ACC}nh-459.1.spec.ts`, newSpec('NH-459.1')), w(`${ACC}cards/nh-459.1.md`, '# NH-459.1\n'),
          w(`docs/${DASH}.md`, '# Help desk\n'), w(`docs/media/${DASH}.png`, 'png'), w('HELP-DESK.md', '# top\n'), w(`pepla-web/help/${DASH}.md`, '# help\n'),
          w(`lambda/${CAMEL}Legacy/index.mjs`, 'export const x = 1;\n'),
        ],
      },
      // 2a: never longer than today
      { name: 'docs only', changes: [w(`docs/${DASH}.md`, '# Help desk\n'), w(`pepla-web/help/${DASH}.md`, '# help\n')] },
      { name: 'own test files only', changes: [w(`${ACC}nh-459.spec.ts`), w(`${ACC}cards/nh-459.md`)] },
    ]);
    expectShort(got['both'], 'a Lambda and a screen of the help desk', { lambda: true, screens: true });
    expect.soft(got['own test files and docs']?.facts.supportReaders['nh-460'] ?? [], 'in the sample only the help desk reads support/nh-460/').toEqual([]);
    expectShort(got['own test files and docs'], 'a screen, its own test files, docs and a new help desk Lambda folder', { lambda: true, screens: true, own: ['nh-458', 'nh-459.1', 'nh-460'] });
    for (const [k, mode] of [['docs only', 'none'], ['own test files only', 'selected']] as const) {
      expect.soft(got[k]?.before.mode, `${k}: today's picker answers ${mode} (so the short set is not used)`).toBe(mode);
      expectToday(got[k], `${k}: today's choice kept, not the longer short set (2a)`);
    }
  });

  test('AC-2 One path outside the own places gives exactly today\'s choice for the whole change, and the reason names it', () => {
    const outside = [
      'infra/help_desk.tf', 'api/openapi.yaml', `lambda/shared/${DASH}.mjs`, 'pepla-web/src/app/app.routes.ts', `pepla-web/src/app/core/${DASH}.service.ts`,
      'pepla-web/src/app/features/admin/admin-shell.ts', '.github/workflows/ci.yml', `scripts/ci/${DASH}-check.py`, `pepla-web/help/media/desktop/${DASH}/ask.png`,
      'docs/ci/plan-allowed-deletes.txt', `docs/${DASH}.txt`, `.github/${DASH}.md`, `scripts/${DASH}.md`, `${ACC}README.md`, `${ACC}cards/rec-01.md`,
      `${ACC}support/fixtures.ts`, `${ACC}support/nh-458/rules.mjs`, `${ACC}support/nh-459/seed.ts`, `${ACC}nh-474.spec.ts`, `${ACC}cards/nh-474.md`, `${ACC}nh-457.spec.ts`,
      `lambda/${DASH}-old/index.mjs`, `lambda/${DASH.replace('-', '')}/index.mjs`, `lambda/${CAMEL}.mjs`, `pepla-web/src/app/features/${DASH}-old/old.page.ts`,
      `pepla-web/src/app/features/${DASH}.ts`, 'pepla-web/package.json', `${DASH}.sh`,
    ];
    const { got } = drive([
      { name: 'control', changes: BASE, facts: true },
      ...outside.map((p): Case => ({ name: p, changes: [...BASE, w(p, p.endsWith('.spec.ts') && !p.includes('nh-474') ? newSpec('X') : undefined)] })),
    ]);
    expectShort(got['control'], 'the same help desk change without the outside path', { lambda: true, screens: true });
    // the help desk's support folders are read by other specs on develop, so they are outside (rule 1, own test files)
    expect.soft(got['control']?.facts.supportReaders['nh-458']?.length ?? 0, 'support/nh-458/ is imported by older specs (support/nh-458/older.ts)').toBeGreaterThan(0);
    expect.soft(got['control']?.facts.supportReaders['nh-459'] ?? [], 'support/nh-459/ is imported by nh-485').toContain('nh-485');
    for (const p of outside) expectToday(got[p], `help desk change plus ${p}`, p);
  });

  test('AC-3 A rename or delete counts with both paths: moving a file out of the help desk, or into it, gives today\'s choice', () => {
    const { got } = drive([
      { name: 'rename inside', changes: [mv(HD_LAMBDA, `lambda/${CAMEL}Me/handler.mjs`), w(HD_SCREEN)], facts: true },
      { name: 'delete inside', changes: [del(`pepla-web/src/app/features/${DASH}/numbers.page.ts`), w(HD_LAMBDA)], facts: true },
      { name: 'lambda out', changes: [mv(HD_LAMBDA, `lambda/shared/${DASH}-me.mjs`), w(HD_SCREEN)] },
      { name: 'lambda in', changes: [mv('lambda/shared/bank-hash.mjs', `lambda/${CAMEL}Me/bank-hash.mjs`), w(HD_SCREEN)] },
      { name: 'screen out', changes: [mv(`pepla-web/src/app/features/${DASH}/numbers.page.ts`, 'pepla-web/src/app/features/admin/numbers.page.ts'), w(HD_LAMBDA)] },
      { name: 'screen in', changes: [mv('pepla-web/src/app/features/admin/logo-card.ts', `pepla-web/src/app/features/${DASH}/logo-card.ts`), w(HD_LAMBDA)] },
      { name: 'delete outside', changes: [del('lambda/shared/bank-hash.mjs'), ...BASE] },
    ]);
    expectShort(got['rename inside'], 'a rename inside a help desk Lambda folder', { lambda: true, screens: true });
    expectShort(got['delete inside'], 'a deleted help desk page', { lambda: true, screens: true });
    expect.soft(got['lambda in']?.changed ?? [], 'git lists both paths of a rename').toEqual(expect.arrayContaining(['lambda/shared/bank-hash.mjs', `lambda/${CAMEL}Me/bank-hash.mjs`]));
    expectToday(got['lambda out'], 'a help desk Lambda file moved to lambda/shared', `lambda/shared/${DASH}-me.mjs`);
    expectToday(got['lambda in'], 'a lambda/shared file moved into a help desk Lambda', 'lambda/shared/bank-hash.mjs');
    expectToday(got['screen out'], 'a help desk page moved to another module', 'features/admin/numbers.page.ts');
    expectToday(got['screen in'], 'another module\'s file moved into the help desk', 'features/admin/logo-card.ts');
    expectToday(got['delete outside'], 'a lambda/shared file deleted', 'lambda/shared/bank-hash.mjs');
  });

  test('AC-4 A change inside a help desk Lambda adds the specs that read the whole lambda tree; a screen change alone does not', () => {
    const { got } = drive([
      { name: 'lambda', changes: [w(HD_LAMBDA), w(`lambda/${CAMEL}Reader/index.mjs`)], facts: true },
      { name: 'screen', changes: [w(HD_SCREEN), w(`pepla-web/src/app/features/${DASH}/${DASH}.routes.ts`)], facts: true },
    ]);
    expectShort(got['lambda'], 'two help desk Lambdas', { lambda: true, screens: false });
    for (const s of ['rec-12', 'nh-356']) expect.soft(got['lambda']?.now.specs ?? [], `a Lambda change brings ${s} (spec: the builder should expect it)`).toContain(s);
    expectShort(got['screen'], 'two help desk screens', { lambda: false, screens: true });
    // child lock nh-475.1: unless that spec has by now a reason of its own to run (it names the help desk, or reads the screens as a tree)
    const why = [...(got['screen']?.facts.names ?? []), ...(got['screen']?.facts.screens ?? [])];
    for (const s of minus(['nh-390', 'nh-391', 'rec-10', 'rec-12', 'nh-356'], why)) expect.soft(got['screen']?.now.specs ?? [], `a screen change alone does not bring ${s}`).not.toContain(s);
    expect.soft(got['screen']?.facts.journeysNamingChanged ?? [], 'the made-up journey spec names topics.page.ts, a changed file').toEqual(expect.arrayContaining(got['screen']?.facts.fixtureFor.journeyTopics ?? ['(no facts)']));
    for (const s of got['lambda']?.facts.fixtureFor.journeyTopics ?? []) expect.soft(got['lambda']?.now.specs ?? [], `no screen change, so not the journey ${s}`).not.toContain(s);
  });

  test('AC-5 The switch: one plain line; off gives today\'s choice and the job summary shows the short set it would have run', () => {
    const { got, errors } = drive([
      { name: 'both', changes: BASE, pickers: ['now', 'off', 'before'], facts: true },
      { name: 'lambda', changes: [w(HD_LAMBDA)], pickers: ['now', 'off', 'before'], facts: true },
    ]);
    expect.soft(errors, 'the picker holds the line HELP_DESK_SHORT = True exactly once').toEqual([]);
    for (const k of ['both', 'lambda']) {
      const g = got[k];
      expectShort(g, `${k}, switch on`, { lambda: true, screens: k === 'both' });
      if (!g) continue;
      expect.soft(g.off.code, `${k}, switch off: the picker ends well${told(g.off)}`).toBe(0);
      expect.soft(g.off.mode, `${k}, switch off: today's mode${told(g.off)}`).toBe(g.before.mode);
      expect.soft(g.off.matrix, `${k}, switch off: today's matrix`).toBe(g.before.matrix);
      expect.soft(g.off.specs, `${k}, switch off: today's specs`).toEqual(g.before.specs);
      expect.soft(g.now.specs.filter((s) => !named(g.off.summary, s)), `${k}, switch off: the summary names every spec of the short set it would have run${told(g.off)}`).toEqual([]);
      const n = shortReason.exec(g.now.reason ?? '')?.[1] ?? '(no size in the reason)';
      expect.soft(g.off.summary, `${k}, switch off: the summary gives the short set's size (N of the switch-on reason)`).toContain(n);
    }
  });

  test('AC-6 Not a pull request into develop: everything runs, as today', () => {
    const cases: Case[] = [
      { name: 'into develop', changes: BASE, facts: true },
      { name: 'nightly', changes: BASE, event: 'schedule' },
      { name: 'by hand', changes: BASE, event: 'workflow_dispatch' },
      { name: 'push', changes: BASE, event: 'push' },
      { name: 'into main', changes: BASE, base: 'main' },
    ];
    const { got } = drive(cases);
    expectShort(got['into develop'], 'the same change as a pull request into develop', { lambda: true, screens: true });
    const all = got['into develop']?.facts.all ?? [];
    for (const k of ['nightly', 'by hand', 'push', 'into main']) {
      expectToday(got[k], `${k}: today's choice`);
      expect.soft(got[k]?.now.mode, `${k}: full`).toBe('full');
      expect.soft(got[k]?.now.specs.length, `${k}: every spec`).toBe(all.length);
    }
  });

  test('AC-7 Every always-run name has a spec file and the picker\'s own test says so; the copy equals pick-dev-specs.py; the card range is 458 to 473', () => {
    const { got } = drive([
      { name: 'as it is', changes: [], pickers: [], facts: true, pickerTests: true },
      { name: 'one always-run spec gone', changes: [del(`${ACC}ten-04.2.spec.ts`)], pickers: [], pickerTests: true },
      { name: 'lists differ', changes: [{ op: 'replace', path: 'scripts/ci/pick-dev-specs.py', old: 'mod-02 mod-03', new: 'mod-02 mod-03 rec-01' }], pickers: [], pickerTests: true },
      { name: 'first card', changes: [w(HD_SCREEN), w(`${ACC}nh-458.2.spec.ts`, newSpec('NH-458.2'))], facts: true },
      { name: 'last card', changes: [w(HD_SCREEN), w(`${ACC}nh-473.spec.ts`, newSpec('NH-473')), w(`${ACC}cards/nh-473.md`, '# NH-473\n')], facts: true },
      // child lock nh-475.1: the example card's specs are taken out of the sample first, whichever cards have specs by now
      { name: 'card with notes, no spec', without: ['nh-462'], changes: [w(HD_LAMBDA), w(`${ACC}cards/nh-462.md`, '# NH-462\n')], facts: true },
      { name: 'before the range', changes: [w(HD_SCREEN), w(`${ACC}nh-457.spec.ts`, newSpec('NH-457'))] },
      { name: 'after the range', changes: [w(HD_SCREEN), w(`${ACC}nh-474.spec.ts`)] },
    ]);
    const f = got['as it is']?.facts;
    expect.soft(missing(ALWAYS_24, f?.always ?? []), 'pick-dev-specs.py ALWAYS, read as text, holds the 24 names of the spec (it may grow; the picker test keeps the copy equal)').toEqual([]);
    expect.soft(missing(f?.always ?? ['(not read)'], f?.all ?? []), 'every always-run name has a spec file').toEqual([]);
    expect.soft(got['as it is']?.pickerTests?.code, `the picker's own tests pass on this tree\n${got['as it is']?.pickerTests?.tail}`).toBe(0);
    expect.soft(got['one always-run spec gone']?.pickerTests?.code ?? 0, `with ten-04.2.spec.ts gone the picker's own tests fail\n${got['one always-run spec gone']?.pickerTests?.tail}`).not.toBe(0);
    expect.soft(got['lists differ']?.pickerTests?.code ?? 0, `with a name added to pick-dev-specs.py ALWAYS only, the picker's own tests fail\n${got['lists differ']?.pickerTests?.tail}`).not.toBe(0);
    expectShort(got['first card'], 'a child lock spec of HD-01 (NH-458)', { lambda: false, screens: true, own: ['nh-458.2'] });
    expectShort(got['last card'], 'the spec of HD-16 (NH-473)', { lambda: false, screens: true, own: ['nh-473'] });
    expect.soft((got['card with notes, no spec']?.facts.all ?? ['nh-462']).filter((s) => /^nh-462(?!\d)/.test(s)), 'the example card has no spec in the sample').toEqual([]);
    expectShort(got['card with notes, no spec'], 'a help desk card with notes but no spec yet: skipped, not an error', { lambda: true, screens: false, notOwn: ['nh-462'] });
    expectToday(got['before the range'], 'nh-457 is not a help desk card', 'nh-457');
    expectToday(got['after the range'], 'nh-474 is not a help desk card', 'nh-474');
  });
});
