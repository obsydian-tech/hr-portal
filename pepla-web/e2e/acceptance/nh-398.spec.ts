import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Route } from '@playwright/test';
import { FAKE, ON_DEV, avatarButton, expect, test } from './support/fixtures';
import { BACK, NOT_FOUND, PHONE_ITEMS, SEP, judge, type Seen } from './support/nh-398/judge';
import { walk } from './support/nh-398/walk';
import { ModelIo, makeWorld, type Leak } from './support/nh-398/model';
import { DevIo, LOGIN_ENV, PICTURES_DIR, addressesShown, apiBases, devLogins, masksOf, personView, phoneItem, readFrame, reachOf } from './support/nh-398/dev-io';
import { fromRepo, runners, runsTitle, steps, uploads } from './support/nh-398/workflow';

/**
 * NH-398 (MT-12) · Two companies side by side: the proof guide and the full extended company B walk (Jira NH-398, green).
 * Spec: onboarding-cards/specs/NH-398.md (spec check round 2 passed, the AC-11 fix applied). Card notes: cards/nh-398.md.
 * Lock acceptance-lock/nh-398, with child lock acceptance-lock/nh-388.1 (nh-388 AC-A15 lets the logo box hold the name as text or the
 * image with alt "<name> logo"). Child locks nh-398.1 (company B's manager login is checked through the API only, no screen frame) and
 * nh-388.2 (AC-A15's logo box check is retried until the company read has answered), one commit.
 *
 * One dev test (AC-9, item 9 of the lighter plan), the TEN-04 shape "written once, run two ways" (D-398.1): the walk (support/nh-398/walk.ts)
 * collects what each login sees and the judge (support/nh-398/judge.ts) decides. On pepla-dev the walk signs in for real. Here, in the
 * no-backend run, the same walk runs against the model world (support/nh-398/model.ts), correct and with planted leaks (AC-1 to AC-7,
 * AC-10, the judge half of AC-11). AC-8 and the workflow half of AC-11 read .github/workflows/app-e2e-dev.yml. The "Control" tests run the
 * screen readers of the dev walk on the real app with stand-ins, so a wrong selector shows before merge.
 * No company name is written into the walk or the judge (D-398.3, NH-411). Nothing here calls Bedrock or any paid AI.
 */

const LOGO = join(__dirname, 'support', 'nh-398', 'sample-logo.png');
const logo = (): Uint8Array => new Uint8Array(readFileSync(LOGO));
const isPhone = (): boolean => test.info().project.name === 'phone-390';
/** At 390 the 1280 instance has already given company B its look (the merge run is 1280 only, D-398.4). */
const B_LOOK = { bColour: '00668D', bLogo: true };
const once = (): void => test.skip(ON_DEV || isPhone(), 'No-backend run, once at 1280: the model world and the workflow file have no screen width.');

/** The describe and the AC-9 title, as AC-8 reads them. Neither may match any --grep of a dev step but the main run's (spec fact 7). */
export const DESCRIBE = 'NH-398 · Two companies side by side';
export const AC9_TITLE = 'AC-9 @pepla-dev Two companies side by side: company A\'s and company B\'s logins each see only their own company\'s name, colour, logo and people; company B\'s Administrator reads only B; the paused company is refused; only company B\'s missing look is written';

async function run(opts: Parameters<typeof makeWorld>[0] = {}, width: 'desktop' | 'phone' = 'desktop'): Promise<{ seen: Seen; failures: string[]; io: ModelIo }> {
  const io = new ModelIo(makeWorld(opts), width);
  const seen = await walk(io, logo());
  return { seen, failures: judge(seen), io };
}
/** A planted leak: the judge must name it under its own criterion. */
async function caught(ac: string, leak: Leak, opts: Parameters<typeof makeWorld>[0] = {}, width: 'desktop' | 'phone' = 'desktop'): Promise<void> {
  const { failures } = await run({ ...opts, leaks: [leak] }, width);
  expect.soft(failures.filter((f) => f.startsWith(`${ac} `)), `${leak}: the judge names it under ${ac} (all: ${failures.join(' | ')})`).not.toEqual([]);
}

test.describe(DESCRIBE, () => {
  // ================================================================================================ AC-1 to AC-7, AC-10, AC-11 (the judge)

  test('AC-1 Name: each login\'s frame and tab title show its own "my company" name, under any company A name; the other company\'s name, a title with no company and two equal names fail', async () => {
    once();
    for (const aName of ['Sunbird Bakery', 'Jowo Resources', `Company ${Date.now().toString(36)}`]) {
      const { failures } = await run({ aName });
      expect.soft(failures, `a correct world, company A named "${aName}": no failure`).toEqual([]);
    }
    for (const leak of ['bTitleNamesA', 'bTitleWrongName', 'aFrameNamesB', 'noCompanyInTitle', 'bFrameNoName'] as Leak[]) await caught('AC-1', leak);
    const same = await run({ leaks: ['sameName'] });
    expect.soft(same.failures, 'equal names are named as such').toContain('AC-1 the two companies have the same name on dev');
    // D-398.3 / F-3: no company name is written into the walk, the judge, the dev io or the workflow reader (NH-411 would turn it red).
    for (const f of ['judge.ts', 'walk.ts', 'dev-io.ts', 'workflow.ts']) {
      const src = readFileSync(join(__dirname, 'support', 'nh-398', f), 'utf8');
      for (const name of ['Sunbird', 'Jowo', 'Mokoena', 'Founding client', 'Company C', 'Company D']) expect.soft(src.includes(name), `support/nh-398/${f} writes no company name ("${name}")`).toBe(false);
    }
  });

  test('AC-2 Colour: company B\'s frame uses B\'s answered colour and company A\'s its own or the standard one; the other company\'s colour, a missing colour and two equal colours fail', async () => {
    once();
    for (const aColour of [null, 'F2B705']) {
      const { failures, seen } = await run({ aColour });
      expect.soft(failures, `a correct world, company A colour ${aColour ?? 'none'}: no failure`).toEqual([]);
      expect.soft(seen.entered.hrB?.frame?.bar, 'company B\'s frame drew the colour the walk gave it').toBe('00668D');
    }
    await caught('AC-2', 'bFrameColourOfA', { aColour: 'F2B705' });
    await caught('AC-2', 'aFrameColourOfB');
    await caught('AC-2', 'aBarOfB');
    await caught('AC-2', 'bFrameWrongShade');
    await caught('AC-2', 'bFrameNoColour');
    await caught('AC-2', 'aStyledWithoutColour');
    const same = await run({ aColour: '00668D' });
    expect.soft(same.failures, 'equal colours are named as a data problem').toContain('AC-2 data problem: both companies hold the same colour on dev');
  });

  test('AC-3 Logo: company B\'s frame shows the header address of B\'s own answer, holding B\'s id, and company A\'s its own or the name as text; the other company\'s logo or none fail', async () => {
    once();
    for (const aLogo of [false, true]) {
      const { failures } = await run({ aLogo });
      expect.soft(failures, `a correct world, company A ${aLogo ? 'with' : 'without'} a logo: no failure`).toEqual([]);
    }
    await caught('AC-3', 'bFrameLogoOfA', { aLogo: true });
    await caught('AC-3', 'aFrameLogoOfB');
    await caught('AC-3', 'bFrameNoLogo');
    await caught('AC-3', 'bLogoAddressOfA');
  });

  test(`AC-4 People: neither People list holds the other company's people, and the other company's person shows "${NOT_FOUND}" with "${BACK}"`, async () => {
    once();
    const { failures, seen } = await run();
    expect.soft(failures, 'a correct world: no failure').toEqual([]);
    expect.soft(seen.opened?.hrBOnA?.heading, 'hr-b opened a company A person and saw the not-found words').toBe(NOT_FOUND);
    for (const leak of ['bListHoldsA', 'aListHoldsB', 'bScreenShowsA', 'bOpensA', 'aOpensB', 'noBackLink', 'otherNotFoundWords'] as Leak[]) await caught('AC-4', leak);
  });

  test('AC-5 Company B\'s own answers: admin-b\'s details, "my company", reply address and upload link hold B\'s id or nothing, never company A\'s; the link\'s address and X-Amz- values are never kept or printed', async () => {
    once();
    const { failures, seen, io } = await run({ aColour: 'F2B705', aLogo: true });
    expect.soft(failures, 'a correct world: no failure').toEqual([]);
    expect.soft(seen.adminB?.link.path, 'only the link\'s path is kept, and it names company B').toMatch(/^\/waiting\/ten_b2e2ec0mpanyb00000000000da\/[0-9a-f-]+$/);
    const kept = `${JSON.stringify(seen)}\n${io.printed.join('\n')}`;
    expect.soft(/x-amz-/i.test(kept), 'nothing the walk kept or printed holds an X-Amz- value').toBe(false);
    expect.soft(kept.includes('waiting.model.invalid'), 'nor the link\'s address').toBe(false);
    for (const leak of ['linkPathOfA', 'linkPathNoCompany', 'detailsColourOfA', 'replyNameOfA', 'companyIdOfA'] as Leak[]) await caught('AC-5', leak, { aColour: 'F2B705', aLogo: true });
    const leaked = await run({ leaks: ['linkPathOfA'] });
    expect.soft(leaked.failures.join('\n'), 'a failure line names the leak without the address').not.toMatch(/x-amz-|waiting\.model\.invalid/i);
    // A walk that printed the address must fail.
    const printed = await run();
    printed.seen.notes.push('logo: link https://waiting.model.invalid/waiting/ten_b2e2ec0mpanyb00000000000da/1?X-Amz-Signature=deadbeef');
    expect.soft(judge(printed.seen).filter((f) => f.startsWith('AC-5 ')), 'a printed link address is named under AC-5').not.toEqual([]);
  });

  test('AC-6 Paused: as hr-paused, candidates, tiles and chats answer 403 and the modules answer is { "modules": [] }; each 2xx or a module fails', async () => {
    once();
    const { failures, io } = await run();
    expect.soft(failures, 'a correct world: no failure').toEqual([]);
    const reads = io.calls.filter((c) => c.who === 'paused').map((c) => `${c.method} ${c.api} ${c.path}`);
    expect.soft(reads, 'the paused login sends reads only, on the right APIs').toEqual(['GET talentFlow /v1/candidates', 'GET talentFlow /v1/intelligence/tiles', 'GET agent /v1/chats', 'GET employees /v1/company/modules']);
    for (const leak of ['pausedCandidates', 'pausedTiles', 'pausedChats', 'pausedModules'] as Leak[]) await caught('AC-6', leak);
  });

  test('AC-7 Writes: only admin-b writes, only company B\'s missing colour and logo, never a delete; a world where B has its look gets no write; the 390 instance writes nothing', async () => {
    once();
    const writes = (io: ModelIo) => io.calls.filter((c) => c.method !== 'GET' && c.path !== '/v1/admin/company/logo/upload-link').map((c) => `${c.who} ${c.method} ${c.api === 'storage' ? '(storage)' : c.path} [${c.bodyKeys.join(',')}]`);
    const cases: Array<[string, Parameters<typeof makeWorld>[0], string[]]> = [
      ['B has no colour and no logo', {}, ['adminB PATCH /v1/admin/company/details [colour,version]', 'adminB PUT (storage) []', 'adminB POST /v1/admin/company/logo [uploadId]']],
      ['B has a colour', { bColour: '7A1FA2' }, ['adminB PUT (storage) []', 'adminB POST /v1/admin/company/logo [uploadId]']],
      ['B has a logo', { bLogo: true }, ['adminB PATCH /v1/admin/company/details [colour,version]']],
      ['B has both', { bColour: '7A1FA2', bLogo: true }, []],
      ['a 409 on the colour save, read again', { colourConflicts: 1 }, ['adminB PATCH /v1/admin/company/details [colour,version]', 'adminB PATCH /v1/admin/company/details [colour,version]', 'adminB PUT (storage) []', 'adminB POST /v1/admin/company/logo [uploadId]']],
    ];
    for (const [what, opts, want] of cases) {
      const { failures, io } = await run(opts);
      expect.soft(failures, `${what}: no failure`).toEqual([]);
      expect.soft(writes(io), `${what}: exactly these writes`).toEqual(want);
      expect.soft(io.calls.filter((c) => c.method === 'DELETE'), `${what}: no DELETE`).toEqual([]);
      expect.soft(io.calls.filter((c) => (c.who === 'hr' || c.who === 'tf') && c.method !== 'GET'), `${what}: no write as a company A login`).toEqual([]);
      expect.soft(io.calls.filter((c) => c.method !== 'GET' && c.path.startsWith('/v1/people')), `${what}: no write to anyone's people`).toEqual([]);
    }
    // B has a logo and both "my company" reads fail (the page's, then the walk's): the logo there is not replaced.
    const unread = await run({ bColour: '7A1FA2', bLogo: true, bReadFails: true });
    expect.soft(writes(unread.io), 'B has a logo but its company read fails: no write').toEqual([]);
    const phone = await run({}, 'phone');
    expect.soft(phone.failures, 'the 390 instance: no failure').toEqual([]);
    expect.soft(phone.io.calls.filter((c) => c.method !== 'GET'), 'the 390 instance only reads').toEqual([]);
    // The judge itself fails each wrong write it is shown.
    const base = (await run({ bColour: '7A1FA2', bLogo: true })).seen;
    const bad: Array<[string, Seen['calls'][number]]> = [
      ['a write as company A\'s Administrator', { who: 'tf', method: 'PATCH', api: 'employees', path: '/v1/admin/company/details', bodyKeys: ['colour', 'version'] }],
      ['a write as company A\'s HR', { who: 'hr', method: 'PATCH', api: 'employees', path: '/v1/people/p-a-1', bodyKeys: ['expected_version', 'set'] }],
      ['a DELETE', { who: 'adminB', method: 'DELETE', api: 'employees', path: '/v1/admin/company/logo', bodyKeys: [] }],
      ['B\'s colour replaced', { who: 'adminB', method: 'PATCH', api: 'employees', path: '/v1/admin/company/details', bodyKeys: ['colour', 'version'] }],
      ['B\'s logo replaced', { who: 'adminB', method: 'POST', api: 'employees', path: '/v1/admin/company/logo', bodyKeys: ['uploadId'] }],
      ['a write as company B\'s HR', { who: 'hrB', method: 'POST', api: 'employees', path: '/v1/people', bodyKeys: ['first_name'] }],
    ];
    for (const [what, call] of bad) expect.soft(judge({ ...base, calls: [...base.calls, call] }).filter((f) => f.startsWith('AC-7 ')), `${what}: named under AC-7`).not.toEqual([]);
    const widened = { ...base, first: { adminB: { status: 200, body: { name: 'x' } } }, calls: [...base.calls, { who: 'adminB' as const, method: 'PATCH', api: 'employees' as const, path: '/v1/admin/company/details', bodyKeys: ['colour', 'name', 'version'] }] };
    expect.soft(judge(widened).filter((f) => f.startsWith('AC-7 ')), 'a details write that changes more than the colour: named under AC-7').not.toEqual([]);
  });

  test('AC-9 step 1 (the judge, no backend): a company B login that lands in company A, or company B\'s logins in two companies, fail and are named; company B\'s manager login is checked through the API only, and its "my company" must answer 200 naming company B and only B', async () => {
    once();
    await caught('AC-9 step 1', 'managerBInA');
    await caught('AC-9 step 1', 'managerBTokenOfA');
    await caught('AC-3', 'managerBLogoElsewhere', { bColour: '00668D', bLogo: true });
    // Child lock nh-398.1: manager-b is signed out by the app (B has no Recruitment), so it has no frame and is not failed for that.
    const { failures, seen } = await run({ bColour: '00668D', bLogo: true, aColour: 'F2B705', aLogo: true });
    expect.soft(failures, 'a correct world, manager-b read through the API only: no failure').toEqual([]);
    expect.soft(seen.entered.managerB?.frame, 'manager-b has no frame').toBeNull();
    for (const leak of ['managerBNamesA', 'managerBFails', 'managerBNoAnswer'] as Leak[]) await caught('AC-9 step 1', leak);
    // The line says what it saw: the status, or the name it got and the one company B's other logins read.
    const named = (await run({ leaks: ['managerBNamesA'] })).failures.filter((f) => f.startsWith('AC-9 step 1 managerB'));
    const w = makeWorld();
    expect.soft(named.join('\n'), 'the name line names both companies').toContain(`names "${w.A.name}", not "${w.B.name}"`);
    const none = (await run({ leaks: ['managerBNoAnswer'] })).failures.filter((f) => f.startsWith('AC-9 step 1 managerB'));
    expect.soft(none.join('\n'), 'the status line says the answer was 0, read through the API').toMatch(/read through the API.*answered 0 \(no answer came\)/);
  });

  test('AC-10 Phone (the judge, no backend): at 390 the company name, B\'s logo, the heading and "Back to People" must be in reach; one under the top bar, hidden or cut off fails', async () => {
    once();
    const { failures, seen } = await run(B_LOOK, 'phone');
    expect.soft(failures, 'a correct world at 390: no failure').toEqual([]);
    expect.soft((seen.reach ?? []).map((r) => r.what).sort(), 'every phone item is checked').toEqual([...PHONE_ITEMS].sort());
    for (const leak of ['backUnderBar', 'headingHidden', 'logoClipped'] as Leak[]) await caught('AC-10', leak, B_LOOK, 'phone');
    // L-6: at 390 before the 1280 instance gave B its look, the colour and logo checks wait, then say so instead of failing at random.
    const early = await run({}, 'phone');
    expect.soft(early.failures, 'B with no look yet at 390: no failure').toEqual([]);
    expect.soft(early.seen.notes.filter((n) => /not judged at 390/.test(n)).length, 'and two notes say what was not judged').toBe(2);
  });

  test('AC-11 Pictures (the judge, no backend): five pictures over both instances, each checked for sign-in addresses first; an address outside the masks or a missing picture fails', async () => {
    once();
    const desk = await run();
    const phone = await run(B_LOOK, 'phone');
    expect.soft([...desk.seen.pictures ?? [], ...phone.seen.pictures ?? []].map((p) => p.name).sort(), 'the five pictures').toEqual(['a-people-1280', 'a-people-390', 'b-opens-a-390', 'b-people-1280', 'b-people-390']);
    await caught('AC-11', 'addressInPicture');
    await caught('AC-11', 'addressInPicture', B_LOOK, 'phone');
    const missing = { ...desk.seen, pictures: (desk.seen.pictures ?? []).slice(1) };
    expect.soft(judge(missing).filter((f) => f.startsWith('AC-11 ')), 'a picture not taken is named').not.toEqual([]);
  });

  // ================================================================================================ AC-8 and AC-11 (the dev workflow)

  test('AC-8 Run step: AC-9\'s full title path, at both widths, runs in the main dev run as company B (hr-b) and is picked by no other step\'s --grep, the company walk\'s included', async () => {
    once();
    const all = runners(steps().steps);
    const walkStep = all.find((r) => r.bIsC && r.grep);
    expect(walkStep, 'the dev workflow has a step that points company B at the walk company (hr-c) with its own --grep').toBeTruthy();
    expect.soft(runsTitle(walkStep!, 'desktop-1280 ten-04.spec.ts TEN-04 AC-7 company B walk on pepla-dev'), 'control: the walk step\'s --grep is read (it picks a walk test)').toBe(true);
    expect.soft(AC9_TITLE.includes('@pepla-dev'), 'the title carries @pepla-dev, which the dev run\'s config picks').toBe(true);
    for (const project of ['desktop-1280', 'phone-390']) {
      const full = `${project} nh-398.spec.ts ${DESCRIBE} ${AC9_TITLE}`;
      const by = all.filter((r) => runsTitle(r, full));
      // nh-398.2 (NH-454): the main run may be one step, or Playwright's own shards of it (--shard=1/2 and 2/2) that follow each other in
      // one job with the same command otherwise, so every test is still run once. Any other pair of steps is two runs of AC-9.
      // the command line only: comment lines of the run text are not read
      const command = (r: (typeof by)[number]) => r.run.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
      const shardOf = (r: (typeof by)[number]) => /--shard[= ](\d+)\/(\d+)/.exec(command(r));
      const whole = by.filter((r) => !shardOf(r));
      const parts = by.filter((r) => shardOf(r));
      const total = parts.length ? Number(shardOf(parts[0]!)![2]) : 0;
      const sameCommand = (r: (typeof by)[number]) => command(r).replace(/--shard[= ]\d+\/\d+/, '--shard=*');
      // the halves are also alike in everything that decides whether and how they run: condition, env, folder, uses
      const sameSetting = (r: (typeof by)[number]) => JSON.stringify([r.if, r.env, r.with, r.uses, r.wd]);
      const oneRun = whole.length === 1 && parts.length === 0;
      const shardedRun = whole.length === 0 && total >= 2 && parts.length === total
        && parts.every((r) => Number(shardOf(r)![2]) === total && r.job === parts[0]!.job && sameCommand(r) === sameCommand(parts[0]!) && sameSetting(r) === sameSetting(parts[0]!))
        && [...parts.map((r) => Number(shardOf(r)![1]))].sort((a, b) => a - b).every((n, i) => n === i + 1);
      expect.soft(oneRun || shardedRun, `${project}: AC-9 runs once: one dev step, or every shard of one main run, in one job (${by.map((r) => r.name).join(', ')})`).toBe(true);
      for (const r of by) {
        expect.soft(r.grep, `${project}: the step that runs AC-9 ("${r.name}") is the main run, which has no --grep of its own`).toBeNull();
        expect.soft(r.bIsC, `${project}: and it does not point company B at the walk company`).toBe(false);
      }
      for (const r of all.filter((x) => x.grep)) expect.soft(r.grep!.test(full), `${project}: "${r.name}"'s --grep does not pick AC-9`).toBe(false);
    }
  });

  test('AC-11 The dev workflow keeps the NH-398 pictures only: one upload step, of the pictures folder\'s PNGs only, kept 7 days, also when the run fails', async () => {
    once();
    const { steps: all, text } = steps();
    const up = uploads(all);
    expect(up.length, 'the dev workflow has exactly one upload step (D-398.14: the one exception)').toBe(1);
    const s = up[0]!;
    const folder = fromRepo(PICTURES_DIR);
    const paths = String(s.with['path'] ?? '').split('\n').map((x) => x.trim()).filter(Boolean);
    expect.soft(paths.length, 'it names a path').toBeGreaterThan(0);
    for (const p of paths) expect.soft(p.startsWith(`${folder}/`) && /\.png$/.test(p) && !p.includes('..'), `the path "${p}" is a PNG pattern inside ${folder}/ only`).toBe(true);
    expect.soft(Number(s.with['retention-days']), 'kept 7 days').toBe(7);
    expect.soft(/\balways\(\)/.test(s.if), 'uploaded even when the run fails (if: always())').toBe(true);
    const main = runners(all).find((r) => !r.grep && r.job === s.job && runsTitle(r, `desktop-1280 nh-398.spec.ts ${DESCRIBE} ${AC9_TITLE}`));
    expect.soft(main && s.index > main.index, 'it comes after the main run, in the same job').toBe(true);
    expect.soft(text.split('\n').some((l) => /^\s*#/.test(l) && /nh-398/i.test(l)), 'a comment names NH-398 as the exception to "no run files are uploaded"').toBe(true);
  });

  // ================================================================================================ Controls: the dev readers on the real app

  test('Control: the dev walk\'s frame, not-found and phone readers read the real app (stand-ins for the company read, the logo and the record)', async ({ page, signIn }) => {
    test.skip(ON_DEV, 'No-backend run only: it answers the company read itself.');
    const name = `Readers ${Date.now().toString(36)}`;
    const header = `https://logos.nh398.test/logos/ten_b2e2ec0mpanyb00000000000da/${'b'.repeat(32)}/header.png`;
    const colour = { use: 'everywhere', light: { header: '00668D', header_text: 'FFFFFF', bold: '00668D', hovered: '005575', pressed: '00445E' }, dark: { header: '5BB8DB', header_text: '000000', bold: '5BB8DB', hovered: '7CC7E3', pressed: '9DD6EB' } };
    await page.context().route('https://logos.nh398.test/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from(logo()) }));
    await page.route(/\/v1\/company$/, (r: Route) => (r.request().method() === 'GET' ? r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ name, paused: false, colour, logo: { header, large: header.replace('header.png', 'large.png') } }) }) : r.fallback()));
    await page.route(/\/v1\/people\/nh398-other$/, (r: Route) => r.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: 'Not found' }) }));
    await signIn.open();
    await signIn.signInAs({ email: FAKE.hr.email, password: 'winter-protea-2026' });
    await expect(page).toHaveURL(/\/hr$/, { timeout: 20_000 });
    await expect(page).toHaveTitle(new RegExp(`${SEP}${name}$`), { timeout: 20_000 });
    await expect(page.locator('[role="banner"] img, [role="navigation"][aria-label="Main"] img').locator('visible=true').first()).toBeVisible({ timeout: 15_000 });
    const frame = await readFrame(page);
    expect.soft(frame.title.endsWith(`${SEP}${name}`), 'the tab title is read').toBe(true);
    expect.soft(frame.text.includes(name), 'the frame text holds the name').toBe(true);
    expect.soft(frame.logos, 'the frame\'s logo is read as the header address').toEqual([header]);
    expect.soft([frame.bar, frame.styled, frame.scheme], 'the bar colour is read').toEqual(['00668D', true, 'light']);
    // A company name that is in the frame but hidden is not read as shown, at both widths (standing line 4).
    await page.evaluate(() => {
      document.querySelector('[role="banner"]')!.insertAdjacentHTML('beforeend',
        '<span id="nh398-hidden"><a href="#" aria-label="Hidden label Co home" style="display:none">x</a><span style="visibility:hidden"><span title="Hidden title Co">Hidden text Co</span></span><img alt="Hidden alt Co logo" style="display:none"></span>');
    });
    expect.soft((await readFrame(page)).text, 'a hidden company name is not read').not.toMatch(/Hidden (label|title|text|alt) Co/);
    await page.evaluate(() => document.getElementById('nh398-hidden')?.remove());
    await page.goto('/hr/people/nh398-other');
    const view = await personView(page);
    expect.soft([view.heading, view.back], 'the not-found page is read').toEqual([NOT_FOUND, true]);
    if (isPhone()) {
      for (const item of ['company name', 'logo', 'heading', BACK]) {
        const r = await reachOf(page, phoneItem(page, 'hrB not found', item, name), item);
        expect.soft(r, `${item}: read as in reach at 390`).toEqual({ what: item, visible: true, inside: true, underBar: false, covered: false });
      }
      const hidden = await reachOf(page, page.locator('#nh398-nothing-here'), 'nothing');
      expect.soft(hidden.visible, 'control: a missing item is not in reach').toBe(false);
    }
    // The address check: an address on screen is found outside the masks, and not inside them.
    await page.evaluate((e) => { const d = document.createElement('p'); d.id = 'nh398-addr'; d.textContent = `Signed in as ${e}`; document.querySelector('main')!.prepend(d); }, FAKE.hr.email);
    expect.soft(await addressesShown(page, { hr: FAKE.hr.email }, masksOf(page)), 'an address outside the masks is found').toEqual(['hr']);
    expect.soft(await addressesShown(page, { hr: FAKE.hr.email }, [...masksOf(page), page.locator('#nh398-addr')]), 'and not inside them').toEqual([]);
    expect.soft(await avatarButton(page).count(), 'the account menu, masked in every picture, is on the page').toBe(1);
  });

  // ================================================================================================ AC-9 on pepla-dev (the one dev test)

  test(AC9_TITLE, async ({ page, signIn }, testInfo) => {
    test.skip(!ON_DEV, 'Runs on pepla-dev only: real sign-in, company A and company B. AC-1 to AC-8 prove the walk and judge before merge.');
    test.setTimeout(15 * 60_000);
    const logins = devLogins();
    for (const [k, l] of Object.entries(logins)) expect(!!(l.email && l.password), `${LOGIN_ENV[k as keyof typeof LOGIN_ENV]}_EMAIL and _PASSWORD (${k}) are loaded`).toBe(true);
    for (const [k, v] of Object.entries(apiBases())) expect(v, `pepla-web's ${k} API address is the dev one`).toMatch(/^https:\/\/(?![^/]*\.invalid)/);
    const io = new DevIo(page, signIn, isPhone() ? 'phone' : 'desktop', logins);
    const seen = await walk(io, logo());
    for (const n of seen.notes) testInfo.annotations.push({ type: 'note', description: n });
    expect(judge(seen), 'the judge names no failure (each line says what it saw)').toEqual([]);
  });
});

