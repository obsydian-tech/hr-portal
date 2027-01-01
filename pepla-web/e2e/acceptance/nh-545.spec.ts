import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load as readYaml } from 'js-yaml';
import { ON_DEV, expect, test } from './support/fixtures';
import { REPO, attributes } from './support/infra-harness';
import { devEmployeesApi, watchIdToken } from './support/nh-411/company-name';
import { signOutInApp } from './support/nh-459/world';
import { HIRE_KEY, PII_KEY, allows, decrypting, mayRead, tableArn } from './support/nh-545/iam.mjs';
import { phoneFunction } from './support/nh-545/role';
import {
  A, B, BOTH, F, NOW, SECRET, WHO, bodyOf, checkOf, company, departments, employee, end, everything, human, join2, needs, offer, owed, paper, play as run, proposal, question, request, role, saga, search, statusOf, web, why, withClaims,
  type Caller, type More, type Result, type Row, type Rows, type Step,
} from './support/nh-545/world';
import { kmsList, resourcesOf } from './support/rec-04/iam';

/**
 * NH-545 step A (red): what needs an HR person, and search, for the phone. Spec onboarding-cards/specs/NH-545.md sections 2 and 7; what these tests pin beyond it is
 * in cards/nh-545.md (T-545.n). AC-1 to AC-7 run the real phoneHr in a plain Node process on a stand-in AWS (support/nh-545) that refuses what the function's own
 * role in the Terraform would refuse, and compare it with the web's real routes on the same rows. AC-8 reads the Terraform and the API description. They run once,
 * at 1280, before merge, with no browser. AC-10 is the one test on the test system.
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs the function or reads files.');
const NEEDS = ['document', 'feedback', 'offer_answer', 'offer_approval', 'question', 'request', 'suggestion'];
const FINDS = ['candidate', 'person', 'question', 'role'];
/** The only fields an item or a result may have. */
const FIELDS: Record<string, string[]> = {
  ...Object.fromEntries(['feedback', 'offer_answer', 'offer_approval', 'suggestion'].map((k) => [k, ['due', 'id', 'kind', 'since', 'title']])),
  question: ['due', 'from', 'id', 'kind', 'since', 'title'],
  document: ['document_type', 'due', 'employee_id', 'id', 'kind', 'since', 'title'], request: ['due', 'id', 'kind', 'person_id', 'request_type', 'since', 'title'],
};
const FOUND: Record<string, string[]> = { person: ['department', 'id', 'kind', 'title'], role: ['department', 'id', 'kind', 'title'], candidate: ['id', 'kind', 'stage', 'title'], question: ['asked_at', 'due', 'from', 'id', 'kind', 'title', 'topic'] };

/** Every word of the rows that a log line may never have: names, titles, first words, and the planted private values. */
const wordsIn = (rows: Rows): string[] => [...new Set(Object.values(rows).flat().flatMap((r) => ['first_name', 'last_name', 'preferred_name', 'firstName', 'lastName', 'candidate_name', 'display_name', 'words'].map((k) => r[k])).filter((v): v is string => typeof v === 'string' && v.length > 2))];
const PRIVATE = [SECRET.email, SECRET.phone, String(SECRET.salary), SECRET.salaryText, SECRET.id_number, SECRET.bank, SECRET.link, SECRET.second, SECRET.note, '@', 'planted', 'Kingfisher', '1982-03-14', 'REJECT', 'NEEDS_A_LOOK', SECRET.id_number.slice(-6), SECRET.bank.slice(-6), SECRET.phone.slice(-7)];
/** What holds for every call of phoneHr, whatever it answers (2.2, 2.4, AC-7). */
function always(steps: Step[], results: Result[], rows: Rows): void {
  const bad: string[] = [];
  results.forEach((r, i) => {
    const s = steps[i]!;
    if (s.fn !== 'phoneHr') return;
    const what = `call ${i + 1} (${s.event['routeKey']} ${JSON.stringify(s.event['queryStringParameters'] ?? {})}, ${statusOf(r)})`;
    if (r.threw) { bad.push(`${what}: threw ${r.threw.name}: ${r.threw.message}`); return; }
    if (r.loose?.length) bad.push(`${what}: a failure that nobody waits for (${[...new Set(r.loose)].join(', ')}); in AWS it ends the whole call`);
    const body = r.value?.body ?? '';
    const lines = r.lines.join('\n');
    const q = String(s.event['queryStringParameters']?.q ?? '').trim();
    for (const p of PRIVATE) for (const [where, text] of [['the answer', body], ['a log line', lines]] as const) if (text.toLowerCase().includes(p.toLowerCase())) bad.push(`${what}: ${where} holds ${JSON.stringify(p)}`);
    const all = join2(rows, s.put ?? {});
    for (const w of [...wordsIn(all), ...(q.length > 2 ? [q] : [])]) if (lines.toLowerCase().includes(w.split('\n')[0]!.toLowerCase())) bad.push(`${what}: a log line holds ${JSON.stringify(w)}`);
    const ids = lines.match(/\b(doc|act|offer|iv|cand|emp|req|q|role|person)-[\w-]+/g);
    if (ids) bad.push(`${what}: a log line holds the id of a row: ${[...new Set(ids)].join(', ')}`);
    const cache = Object.entries(r.value?.headers ?? {}).filter(([k]) => k.toLowerCase() === 'cache-control').map(([, v]) => v).join('|');
    if (r.value?.statusCode === 200 && !/\bno-store\b/.test(cache)) bad.push(`${what}: Cache-Control is "${cache}"`);
    for (const c of r.calls) if (c.service !== 'dynamodb' || !['GetItem', 'Query', 'Scan'].includes(c.op)) bad.push(`${what}: asked for ${c.service} ${c.op}`);
    for (const x of [...(bodyOf(r)?.items ?? []), ...(bodyOf(r)?.results ?? [])]) {
      const want = (bodyOf(r).items ? FIELDS : FOUND)[x.kind];
      if (JSON.stringify(Object.keys(x).sort()) !== JSON.stringify(want)) bad.push(`${what}: a ${x.kind} has the fields ${Object.keys(x).sort().join(', ')}`);
    }
  });
  expect([...new Set(bad)].slice(0, 12)).toEqual([]);
}
async function play(steps: Step[], rows: Rows = BOTH(), env: Record<string, string | undefined> = {}): Promise<Result[]> {
  const results = await run(steps, rows, env);
  always(steps, results, rows);
  return results;
}
/** A good answer, or a failure that says what went wrong on the way. */
const ok = (r: Result): any => { expect(statusOf(r), why(r)).toBe(200); return bodyOf(r); };
const listOf = (r: Result): any[] => { const b = ok(r); return b.items ?? b.results; };
const idsOf = (r: Result, kind?: string): string[] => listOf(r).filter((x) => !kind || x.kind === kind).map((x) => x.id);
const kindsOf = (r: Result): string[] => [...new Set(listOf(r).map((x) => x.kind as string))].sort();
const sorted = (xs: string[]): string[] => [...xs].sort();
const only = (...ids: string[]) => sorted(ids);
const without = (kinds: string[], ...off: string[]) => kinds.filter((k) => !off.includes(k));
const put = (rows: Rows, more: More = {}): More => ({ ...more, put: rows });
const many = (n: number, one: (i: number, no: string) => Row | Row[]): Row[] => Array.from({ length: n }, (_x, i) => one(i, String(i).padStart(4, '0'))).flat();
const later = (i: number, from = '2027-01-10T09:00:00.000Z'): string => new Date(Date.parse(from) + i * 1000).toISOString();

test.describe('NH-545 The phone: what needs HR, and search (server)', () => {
  test.describe.configure({ timeout: 150_000 });

  // ---------------------------------------------------------------- AC-1
  test('AC-1 HR with both ticks gets every kind, each with its own title, time and date, and hears what the company has and what they may do', async () => {
    once();
    const [n, s] = await play([needs(WHO.full), search(WHO.full, 'an')]) as [Result, Result];
    const body = ok(n);
    expect({ ...body, modules: sorted(body.modules) }).toEqual({
      total: 12,
      items: [
        { kind: 'feedback', id: 'iv-owed-a', title: 'Cebisa Ngcobo', since: '2027-01-08T09:00:00.000Z', due: '2027-01-10T09:00:00.000Z' },
        { kind: 'question', id: 'q-pay', title: 'When is payday in January?', from: 'Sipho Nkosi', since: '2027-01-08T08:00:00.000Z', due: '2027-01-12' },
        { kind: 'document', id: 'doc-start-a', title: 'Anele Khumalo', since: '2027-01-08T06:00:00.000Z', due: '2027-02-01', document_type: 'SA_ID', employee_id: 'emp-anele-a' },
        { kind: 'offer_approval', id: 'offer-wait-a', title: 'Bheki Zulu', since: '2027-01-04T10:00:00.000Z', due: null },
        { kind: 'offer_answer', id: 'offer-sent-a', title: 'Ayanda Cele', since: '2027-01-05T10:00:00.000Z', due: null },
        { kind: 'suggestion', id: 'act-move-a', title: 'Move Dumisa Radebe to Interview', since: '2027-01-06T10:00:00.000Z', due: null },
        { kind: 'suggestion', id: 'act-offer-a', title: 'Draft offer for Esihle Baloyi', since: '2027-01-06T11:00:00.000Z', due: null },
        { kind: 'suggestion', id: 'act-not-a', title: 'Fikile Moloi not hired', since: '2027-01-06T12:00:00.000Z', due: null },
        { kind: 'suggestion', id: 'act-add-a', title: 'Add Gugu Maseko as a candidate', since: '2027-01-06T13:00:00.000Z', due: null },
        { kind: 'document', id: 'doc-nostart-a', title: 'Musa Dube', since: '2027-01-07T06:00:00.000Z', due: null, document_type: 'BANK_LETTER', employee_id: 'emp-musa-a' },
        { kind: 'request', id: 'req-bank', title: 'Sipho Nkosi', since: '2027-01-09T08:00:00.000Z', due: null, person_id: 'sipho', request_type: 'bank_account' },
        { kind: 'request', id: 'req-name', title: 'Lee Anders', since: '2027-01-10T08:00:00.000Z', due: null, person_id: 'lerato', request_type: 'legal_name' },
      ],
      missing: [], modules: ['ask_batsi', 'help_desk', 'onboarding', 'recruitment'], can: { recruiter: true, approve_offers: true },
    });
    const found = ok(s);
    expect([found.missing, found.more, kindsOf(s)]).toEqual([[], false, ['candidate', 'person', 'role']]);
  });

  test('AC-1 A part the person has no right to, or whose module is off, is left out and not called missing', async () => {
    once();
    const off = (...modules: string[]) => put({ tenants: [company(A, { modules })] });
    const paused = put({ tenants: [company(A, { status: 'PAUSED' })] });
    const cases: [string, Caller, More, string[], string[], Row][] = [
      ['HR with no tick', WHO.hr, {}, ['document', 'question', 'request'], ['person', 'question'], { recruiter: false, approve_offers: false }],
      ['a Recruiter', WHO.recruiter, {}, without(NEEDS, 'offer_approval', 'feedback'), FINDS, { recruiter: true, approve_offers: false }],
      ['HR who may approve offers', WHO.approver, {}, ['document', 'offer_approval', 'question', 'request'], ['person', 'question'], { recruiter: false, approve_offers: true }],
      ['Recruitment off', WHO.full, off('onboarding', 'help_desk', 'ask_batsi'), ['document', 'question', 'request'], ['person', 'question'], { recruiter: true, approve_offers: true }],
      ['Help desk off', WHO.full, off('onboarding', 'recruitment', 'ask_batsi'), without(NEEDS, 'question'), without(FINDS, 'question'), { recruiter: true, approve_offers: true }],
      ['Onboarding alone', WHO.full, off('onboarding'), ['document', 'request'], ['person'], { recruiter: true, approve_offers: true }],
      ['a paused company', WHO.full, paused, ['document', 'request'], ['person'], { recruiter: true, approve_offers: true }],
    ];
    // "sip" finds a person, a question he asked; "pack" the role and candidates: between them, every kind.
    const words = ['sip', 'pack'];
    const results = await play(cases.flatMap(([, who, more]) => [needs(who, more), ...words.map((q) => search(who, q, more))]));
    cases.forEach(([name, , more, kinds, finds, can], i) => {
      const [n, ...found] = results.slice(i * 3, i * 3 + 3) as [Result, ...Result[]];
      const body = ok(n);
      expect.soft([body.missing, kindsOf(n)], `${name}: what needs you`).toEqual([[], kinds]);
      expect.soft([found.flatMap((r) => ok(r).missing), sorted([...new Set(found.flatMap(kindsOf))])], `${name}: search`).toEqual([[], finds]);
      const modules = (more.put?.['tenants']?.[0]?.['status'] === 'PAUSED' ? [] : more.put?.['tenants']?.[0]?.['modules']) ?? ['onboarding', 'recruitment', 'help_desk', 'ask_batsi'];
      expect.soft([sorted(body.modules), { recruiter: body.can.recruiter, approve_offers: body.can.approve_offers }], `${name}: what the app is told`).toEqual([sorted(modules), can]);
    });
    // The one the approver may not see stays out of the search too: a Recruiter finds candidates and roles, an approver finds neither.
    expect(ok(results[2 * 3 + 2]!).results).toEqual([]);
    // Nor the candidates of a role he hires for himself: the web's list would hand him those, the phone's search is for a Recruiter (spec 2.3).
    const own = { state: [saga(A, 'cand-own-a', 'Sizwe', 'Packwood', { hiringManagerId: WHO.approver.sub })] };
    const [his, recruiters] = await play([search(WHO.approver, 'packwood', put(own)), search(WHO.recruiter, 'packwood', put(own))]);
    expect([ok(his!).results, ok(his!).missing, idsOf(recruiters!, 'candidate')]).toEqual([[], [], ['cand-own-a']]);
    // Feedback is owed by whoever sat in the interview, with or without the Recruiter tick (spec 2.2), and only by him.
    const sat = { state: owed(A, 'iv-app', WHO.approver.sub, 'Thandi', 'Mabaso', '2027-01-08T10:00:00.000Z') };
    const [owes, other] = await play([needs(WHO.approver, put(sat)), needs(WHO.hr, put(sat))]);
    expect([idsOf(owes!, 'feedback'), idsOf(other!, 'feedback')]).toEqual([['iv-app'], []]);
  });

  test('AC-1 Anyone but HR, a sign-in with no company and a token of another kind get 403 before a single row is read', async () => {
    once();
    const out: [string, Caller | null][] = [['a manager', WHO.manager], ['an admin without HR', WHO.admin], ['an employee', WHO.employee], ['a group with a look-alike name', WHO.lookalike], ['an access token', WHO.access], ['a sign-in with no company', WHO.nowhere], ['nobody', null],
      ['a company that is no company id', withClaims(WHO.full, { tenant_id: 'acme' })]];
    const results = await play(out.flatMap(([, who]) => [needs(who), search(who, 'an'), search(who, 'a')]));
    results.forEach((r, i) => {
      const name = `${out[Math.floor(i / 3)]![0]}, ${['what needs you', 'search', 'search with a word that is too short'][i % 3]}`;
      expect.soft([statusOf(r), r.calls.length], name).toEqual([403, 0]);
      expect.soft(Object.keys(bodyOf(r)), `${name}: says only that`).toEqual(['error']);
    });
    const [admin] = await play([needs({ ...WHO.full, groups: [...WHO.full.groups, 'admin'] })]) as [Result];
    expect(kindsOf(admin), 'an admin who is also HR is HR').toEqual(NEEDS);
  });

  // ---------------------------------------------------------------- AC-2
  test("AC-2 Two companies with the same people, asked in turn in one warm process: each gets exactly what it gets when the other does not exist", async () => {
    once();
    const words = ['an', 'sip', 'pack', 'payday', 'ngc', 'protea', 'driver'];
    const asked = (who: Caller) => [needs(who), ...words.map((q) => search(who, q))];
    const mixed = await play([WHO.full, WHO.fullB, WHO.full].flatMap(asked));
    const alone = [...await play(asked(WHO.full), everything(A)), ...await play(asked(WHO.fullB), everything(B)), ...await play(asked(WHO.full), everything(A))];
    mixed.forEach((r, i) => expect.soft(ok(r), `call ${i + 1}`).toEqual(ok(alone[i]!)));
    const [forA, forB] = [mixed.slice(0, 8), mixed.slice(8, 16)].map((rs) => rs.map((r) => r.value!.body).join('\n')) as [string, string];
    expect(forA, "nothing of B's in A").not.toMatch(/-b"|protea/i);
    expect(forB, "nothing of A's in B").not.toMatch(/-a"|January/);
    expect(idsOf(mixed[8]!).length, 'and B has its own twelve').toBe(12);
  });

  test('AC-2 A row of another company that lies where this one reads, or whose joined name is of another company, never shows', async () => {
    once();
    const b = (r: Row): Row => ({ ...r, tenant_id: B });
    const by = WHO.full.sub;
    const t = '2027-01-06T09:00:00.000Z';
    // Each row below is written into A's own place (its index, its key) but says it is B's.
    const strays: Record<string, Rows> = {
      question: { help_desk: question(A, 'q-stray', 'Stray question payday').map(b) },
      offer_answer: { state: [b(offer(A, 'offer-stray', 'Stray Cele', 'SENT', 'sub-other', t, { sent_at: t }))] },
      offer_approval: { state: [b(offer(A, 'offer-stray2', 'Stray Zulu', 'WAITING_APPROVAL', 'sub-other', t))] },
      feedback: { state: owed(A, 'iv-stray', by, 'Stray', 'Ngcobo', '2027-01-08T10:00:00.000Z', { iv: { tenant_id: B }, saga: { GSI1PK: undefined } }) },
      'feedback whose candidate is B\'s': { state: owed(A, 'iv-stray2', by, 'Stray', 'Ngcobo', '2027-01-08T10:00:00.000Z', { saga: { tenant_id: B, GSI1PK: `TENANT#${B}` } }) },
      candidate: { state: [b(saga(A, 'cand-stray', 'Stray', 'Packer'))] },
      role: { roles: [b(role(A, 'role-stray', 'Stray packer'))] },
    };
    const calls = [needs(WHO.full), search(WHO.full, 'stray'), search(WHO.full, 'payday'), search(WHO.full, 'pack')];
    const results = await play([...calls, ...Object.values(strays).flatMap((rows) => calls.map((c) => ({ ...c, put: rows })))]);
    const plain = results.slice(0, 4).map(ok);
    Object.keys(strays).forEach((name, i) => results.slice(4 + i * 4, 8 + i * 4).forEach((r, k) => expect.soft(ok(r), `${name}, call ${k + 1}`).toEqual(plain[k])));

    // A document of A whose employee row is B's shows with no name and no start date of B's.
    const joined = await play([needs(WHO.full, put({ documents: [paper(A, 'doc-joined', 'emp-thandi-b', t)], employees: [employee(B, 'emp-thandi-b', 'Thandi', 'Protea', '2027-01-15')] }))]);
    expect(listOf(joined[0]!).filter((x) => x.id === 'doc-joined').map((x) => [x.title, x.due])).toEqual([['Unknown', null]]);
    expect(joined[0]!.value!.body).not.toMatch(/Thandi|Protea|2027-01-15/);
  });

  test('AC-2 A company named in the address, a header, a body or another claim changes nothing', async () => {
    once();
    const named = { tenant_id: B, tenantId: B, company: B, 'x-tenant-id': B, 'x-tenant': B };
    const event = { headers: { 'content-type': 'application/json', ...named }, body: JSON.stringify(named), pathParameters: named, stageVariables: named };
    const results = await play([
      needs(WHO.full), search(WHO.full, 'an'), needs(WHO.full, { event: { ...event, queryStringParameters: named } }), search(WHO.full, 'an', { event: { ...event, queryStringParameters: { ...named, q: 'an' } } }),
      needs(withClaims(WHO.full, { company: B, tenantId: B, 'custom:tenant_id': B }), { event }),
    ]);
    const [n, s] = results.map(ok);
    expect(results.slice(2).map(ok)).toEqual([n, s, n]);
    // Nor does it stand in for a company the sign-in does not have.
    const nobody = await play([needs(WHO.nowhere, { event: { ...event, queryStringParameters: named } }), search(WHO.nowhere, 'an', { event: { ...event, queryStringParameters: { ...named, q: 'an' } } })]);
    expect(nobody.map((r) => [statusOf(r), r.calls.length])).toEqual([[403, 0], [403, 0]]);
  });

  // ---------------------------------------------------------------- AC-3
  /** Rows that each web route judges: some must show, some must not. */
  const extras = (): Rows => {
    const by = WHO.full.sub;
    const t = (h: number) => `2027-01-07T${String(h).padStart(2, '0')}:00:00.000Z`;
    const past = Math.floor(Date.parse(NOW) / 1000) - 60;
    const other = { name: 'Hlengiwe Nene' };
    return {
      help_desk: [
        ...question(A, 'q-limit-others', 'For two people only', { limit: ['lerato', 'sipho'] }), ...question(A, 'q-limit-me', 'For two people and me', { limit: ['lerato', 'naledi'], by: '2027-01-15' }),
        ...question(A, 'q-notopic', 'A question with no topic', { topic: null, by: '2027-01-05' }),
      ],
      state: [
        offer(A, 'offer-mine', 'Mine Drafted', 'WAITING_APPROVAL', by, t(8)), offer(A, 'offer-theirs', 'Theirs Drafted', 'WAITING_APPROVAL', 'sub-rec-a', t(9)), offer(A, 'offer-late', 'Late Answer', 'SENT', by, t(10), { sent_at: t(10), expiry_date: '2027-01-02' }),
        offer(A, 'offer-declined', 'Declined Person', 'DECLINED', 'sub-other', t(11)), offer(A, 'offer-back', 'Back Person', 'CHANGES_ASKED', 'sub-other', t(12)),
        ...owed(A, 'iv-other', 'sub-rec-a', 'Other', 'Panel', '2027-01-08T11:00:00.000Z'), ...owed(A, 'iv-cancelled', by, 'Cancelled', 'Talk', '2027-01-08T12:00:00.000Z', { iv: { status: 'CANCELLED' } }),
        ...owed(A, 'iv-future', by, 'Future', 'Talk', '2027-01-20T12:00:00.000Z'), ...owed(A, 'iv-given', by, 'Given', 'Already', '2027-01-08T13:00:00.000Z', { due: { state: 'DONE' } }),
        ...owed(A, 'iv-off-panel', by, 'Offpanel', 'Talk', '2027-01-08T14:00:00.000Z', { iv: { panelMemberIds: ['sub-rec-a'] } }),
        ...owed(A, 'iv-voted', by, 'Voted', 'Already', '2027-01-08T15:00:00.000Z'), { PK: 'CANDIDATE#cand-iv-voted', SK: `VOTE#${by}#2027-01-08T16:00:00.000Z`, tenant_id: A, interviewId: 'iv-voted', score: 4 },
        ...owed(A, 'iv-second', by, 'Second', 'Owed', '2027-01-09T09:00:00.000Z'),
      ],
      actions: [
        proposal(A, 'act-expired', 'MOVE_STAGE', other.name, { to: 'OFFER' }, t(8), { expiresAt: past }), proposal(A, 'act-done', 'MOVE_STAGE', other.name, { to: 'OFFER' }, t(9), { status: 'APPROVED' }),
        proposal(A, 'act-mine', 'NOT_HIRED', other.name, { reason: 'OTHER' }, t(10), { proposed_by_person: by }), proposal(A, 'act-person', 'MOVE_STAGE', other.name, { to: 'OFFER' }, t(11), { proposed_by_kind: 'PERSON' }),
        proposal(A, 'act-paper', 'ACCEPT_DOCUMENT', '', { document_id: 'doc-start-a' }, t(12), { document_id: 'doc-start-a', employee_name: other.name }), proposal(A, 'act-screen', 'MOVE_STAGE', other.name, { to: 'SCREENING' }, t(13)),
      ],
      documents: [paper(A, 'doc-read', 'emp-musa-a', t(6), { hr_reviewed_at: t(7), hr_decision: 'REJECTED' }), paper(A, 'doc-checking', 'emp-musa-a', t(6), { ocr_status: 'PROCESSING', document_type: 'PROOF_OF_ADDRESS' })],
      core_people: [request(A, 'req-closed', 'sipho', 'Sipho Nkosi', t(6), 'phone', { request_status: 'APPROVED', req_open: undefined }), human(A, 'notice', 'Nokuthula', 'Anthony', { status: 'ON_NOTICE' }), human(A, 'gone', 'Gone', 'Andrews', { status: 'LEFT' })],
    };
  };

  test('AC-3 For the same person and the same rows, each kind holds exactly the rows of its own web page', async () => {
    once();
    const rows = join2(BOTH(), extras());
    const people = [WHO.full, WHO.recruiter, WHO.approver, WHO.fullB];
    const mine = await play(people.map((who) => needs(who)), rows);
    const theirs = await run(people.flatMap((who) => [web('documents', who, { waiting: 'true' }), web('questions', who, { tab: 'hr' }), web('offers', who, { state: 'SENT' }), web('offers', who, { state: 'WAITING_APPROVAL' }), web('actions', who), web('feedback', who), web('requests', who)]), rows);
    people.forEach((who, i) => {
      const [docs, asked, sent, waiting, actions, due, requests] = theirs.slice(i * 7, i * 7 + 7).map(bodyOf);
      const [recruits, approves] = [who.groups.includes('perm-recruitment'), who.groups.includes('perm-approve-offers')];
      const want: Record<string, string[]> = {
        document: docs.items.map((d: Row) => `${d['document_id']} ${d['employee_name']} ${d['arrived_at']} ${d['document_type']}`), question: asked.questions.map((q: Row) => `${q['id']} ${q['title']} ${q['from']} ${q['asked_at']} ${q['reply_by']}`),
        offer_answer: recruits ? sent.offers.map((o: Row) => `${o['offer_id']} ${o['candidate_name']}`) : [], offer_approval: approves ? waiting.offers.filter((o: Row) => !o['drafted_by_me']).map((o: Row) => `${o['offer_id']} ${o['candidate_name']}`) : [],
        // As the web's Today keeps them (proposals.ts): open, Batsi's, and not asked for by this person.
        suggestion: recruits ? actions.items.filter((a: Row) => a['status'] === 'PENDING_APPROVAL' && a['source']?.kind === 'BATSI' && !a['proposed_by_me']).map((a: Row) => `${a['action_id']} ${a['created_at']}`) : [],
        feedback: due.items.map((d: Row) => `${d['interview_id']} ${d['candidate_first']} ${d['candidate_last']} ${d['at']} ${d['due_at']}`),
        request: requests.requests.filter((r: Row) => !(i !== 1 && i !== 2 && r['person_id'] === 'naledi')).map((r: Row) => `${r['request_id']} ${r['display_name']} ${r['created_at']} ${r['person_id']} ${r['request_type']}`),
      };
      const line: Record<string, (x: any) => string> = {
        document: (x) => `${x.id} ${x.title} ${x.since} ${x.document_type}`, question: (x) => `${x.id} ${x.title} ${x.from} ${x.since} ${x.due}`, offer_answer: (x) => `${x.id} ${x.title}`, offer_approval: (x) => `${x.id} ${x.title}`, suggestion: (x) => `${x.id} ${x.since}`,
        feedback: (x) => `${x.id} ${x.title} ${x.since} ${x.due}`, request: (x) => `${x.id} ${x.title} ${x.since} ${x.person_id} ${x.request_type}`,
      };
      const got = Object.fromEntries(NEEDS.map((k) => [k, sorted(listOf(mine[i]!).filter((x) => x.kind === k).map(line[k]!))]));
      expect.soft(got, `${who.sub}`).toEqual(Object.fromEntries(NEEDS.map((k) => [k, sorted(want[k]!)])));
      expect.soft([ok(mine[i]!).missing, ok(mine[i]!).total], who.sub).toEqual([[], Object.values(want).flat().length]);
    });
    // The web's pages are only as good as the rows: for the first person, named outright.
    expect(Object.fromEntries(NEEDS.map((k) => [k, sorted(idsOf(mine[0]!, k))]))).toEqual({
      document: only('doc-start-a', 'doc-nostart-a', 'doc-checking'), feedback: only('iv-owed-a', 'iv-second'), offer_answer: only('offer-sent-a', 'offer-late'), offer_approval: only('offer-wait-a', 'offer-theirs'),
      question: only('q-pay', 'q-limit-me', 'q-notopic'), request: only('req-bank', 'req-name'), suggestion: only('act-move-a', 'act-offer-a', 'act-not-a', 'act-add-a', 'act-screen'),
    });
  });

  test("AC-3 HR's own question never shows, one limited to others never shows, and a person whose own record is in order, missing or bad is judged as the web judges them", async () => {
    once();
    const rows = join2(BOTH(), { help_desk: extras()['help_desk']! });
    const me = (more: Row): More => put({ core_people: [human(A, 'naledi', 'Naledi', 'Mokoena', { user_sub: WHO.full.sub, ...more })] });
    const cases: [string, Caller, More, string[]][] = [
      ['a record in order', WHO.full, {}, ['q-limit-me', 'q-notopic', 'q-pay']],
      ['no record at all', WHO.hr, {}, ['q-mine', 'q-notopic', 'q-pay']],
      ['left', WHO.full, me({ status: 'LEFT' }), []], ['withdrawn', WHO.full, me({ status: 'WITHDRAWN' }), []],
      ['two records for one sign-in', WHO.full, put({ core_people: [human(A, 'naledi2', 'Naledi', 'Again', { user_sub: WHO.full.sub })] }), []],
      ['a sign-in that leads to a row that is no record', WHO.full, { ...me({ sk: 'OLD' }), drop: { core_people: [human(A, 'naledi', '', '')] } }, []],
    ];
    const results = await play(cases.flatMap(([, who, more]) => [needs(who, more), search(who, 'payday', more), search(who, 'people', more)]), rows);
    cases.forEach(([name, , , ids], i) => {
      const [n, pay, people] = results.slice(i * 3, i * 3 + 3) as [Result, Result, Result];
      expect.soft([sorted(idsOf(n, 'question')), ok(n).missing], name).toEqual([ids, []]);
      expect.soft([sorted(idsOf(pay, 'question')), ok(pay).missing], `${name}: search`).toEqual([ids.length ? ['q-back', 'q-pay'] : [], []]);
      expect.soft(idsOf(people, 'question').includes('q-limit-others'), `${name}: a question limited to others`).toBe(false);
      expect.soft(sorted(idsOf(n)).filter((x) => x.startsWith('doc-')), `${name}: the rest still shows`).toEqual(['doc-nostart-a', 'doc-start-a']);
    });
  });

  test('AC-3 The name of who asked is the web\'s: none for someone who left; and a question limited since the list was last written shows in neither answer', async () => {
    once();
    const t = '2027-01-08T08:00:00.000Z';
    const gone = put({ core_people: [human(A, 'sipho', 'Sipho', 'Nkosi', { status: 'LEFT' })] });
    // The list of questions still holds the old row; the question itself has just been limited to someone else, or given back to the employee, or is B's.
    const was = question(A, 'q-lag', 'Lagging question about payday', { at: t })[0]!;
    const behind = (now: Row[]): More => ({ put: { help_desk: now }, stale: { help_desk: [was] } });
    const cases: [string, More][] = [
      ['limited to someone else', behind(question(A, 'q-lag', 'Lagging question about payday', { at: t, limit: ['lerato'] }))],
      ['closed', behind(question(A, 'q-lag', 'Lagging question about payday', { at: t, state: 'CLOSED' }))],
      ["another company's", behind(question(A, 'q-lag', 'Lagging question about payday', { at: t }).map((r) => ({ ...r, tenant_id: B })))],
    ];
    const results = await play([needs(WHO.full, gone), search(WHO.full, 'payday', gone), search(WHO.full, 'payday'), ...cases.flatMap(([, more]) => [needs(WHO.full, more), search(WHO.full, 'payday', more), search(WHO.full, 'sipho', more)])]);
    expect(results.slice(0, 2).map((r) => listOf(r).filter((x) => x.kind === 'question').map((x) => [x.id, x.from]).sort()), 'someone who left has no name here').toEqual([[['q-pay', null]], [['q-back', null], ['q-pay', null]]]);
    const plain = ok(results[2]!);
    cases.forEach(([name], i) => {
      const [n, pay, who] = results.slice(3 + i * 3, 6 + i * 3) as [Result, Result, Result];
      for (const r of [n, pay, who]) expect.soft([statusOf(r), /q-lag|Lagging/.test(r.value!.body!)], name).toEqual([200, false]);
      expect.soft(ok(pay), `${name}: search`).toEqual(plain);
      // The number may be one too high until the list has caught up, as on the web (NH-466 AC-2).
      expect.soft([12, 13].includes(ok(n).total), `${name}: the number is ${ok(n).total}`).toBe(true);
    });
    expect(results.flatMap((r) => r.calls).filter((c) => /OPEN#/.test(JSON.stringify(c.input))), 'nothing is written down as opened').toEqual([]);
  });

  test("AC-3 HR's own change request is left out, by sign-in id and by work email when it is checked; the 51st and later ones are not", async () => {
    once();
    const mail = `${WHO.hr.sub}@nh545.example`;
    const t = '2027-01-09T10:00:00.000Z';
    const own = (email: string) => put({ core_people: [human(A, 'hrself', 'Zinhle', 'Hadebe', { work_email: email }), request(A, 'req-self', 'hrself', 'Zinhle Hadebe', t)] });
    const results = await play([
      needs(WHO.full), needs(WHO.hr, own(mail)), needs(WHO.hr, own(mail.toUpperCase())), needs(withClaims(WHO.hr, { email_verified: 'false' }), own(mail)), needs(WHO.hr, own('someone.else@nh545.example')),
    ]);
    const shown = results.map((r) => sorted(idsOf(r, 'request')));
    expect(shown, 'sign-in id, work email, work email in capitals, an email that is not checked, another email').toEqual([
      only('req-bank', 'req-name'), only('req-bank', 'req-mine', 'req-name'), only('req-bank', 'req-mine', 'req-name'), only('req-bank', 'req-mine', 'req-name', 'req-self'), only('req-bank', 'req-mine', 'req-name', 'req-self'),
    ]);
    // 60 more people, each with a waiting request. The web's page stops at 50; the phone counts them all, and its own one is the last.
    const lots: Rows = { core_people: many(60, (i, no) => [human(A, `p${no}`, 'Person', `Number${no}`, i === 59 ? { user_sub: WHO.hr.sub } : {}), request(A, `req-${no}`, `p${no}`, `Person Number${no}`, later(i))]) };
    const [all] = await play([needs(WHO.hr, { pageSize: 25 })], join2(everything(A), lots)) as [Result];
    const ids = idsOf(all, 'request');
    expect([ids.length, ids.includes('req-0058'), ids.includes('req-0059'), ok(all).missing], 'three, and 59 of the 60').toEqual([62, true, false, []]);
  });

  test('AC-3 Rows that AWS hands over one page at a time are all there', async () => {
    once();
    const rows = join2(BOTH(), extras());
    const words = ['an', 'payday', 'pack'];
    const asked = (more: More) => [needs(WHO.full, more), needs(WHO.hr, more), ...words.map((q) => search(WHO.full, q, more))];
    const results = await play([...asked({}), ...asked({ pageSize: 1 })], rows);
    results.slice(0, 5).forEach((r, i) => expect.soft(ok(results[5 + i]!), `call ${i + 1}`).toEqual(ok(r)));
  });

  test('AC-3 An old document that carries no company is seen by the founding company, and by nobody else', async () => {
    once();
    const old: Rows = { documents: [paper(null, 'doc-old', 'emp-old', '2026-10-01T08:00:00.000Z')], employees: [{ ...employee(F, 'emp-old', 'Ouma', 'Oldrow', '2027-01-25'), tenant_id: undefined }] };
    const rows = join2(everything(A), everything(B), everything(F), old);
    const results = await play([needs(WHO.fullF), needs(WHO.full), needs(WHO.fullB)], rows);
    expect(listOf(results[0]!).filter((x) => x.id === 'doc-old')).toEqual([{ kind: 'document', id: 'doc-old', title: 'Ouma Oldrow', since: '2026-10-01T08:00:00.000Z', due: '2027-01-25', document_type: 'SA_ID', employee_id: 'emp-old' }]);
    expect(ok(results[0]!).missing).toEqual([]);
    for (const r of results.slice(1)) { expect(r.value!.body).not.toMatch(/doc-old|Oldrow/); expect(r.calls.filter((c) => c.op === 'Scan'), 'only the founding company reads through the whole table').toEqual([]); }
    expect(idsOf(results[0]!).length, "the founding company's own twelve and the old one").toBe(13);
  });

  // ---------------------------------------------------------------- AC-4
  test('AC-4 What has a date comes first, the nearest first; then what has waited longest; then by id', async () => {
    once();
    const t = '2027-01-03T08:00:00.000Z';
    const more: Rows = {
      // Same moment, no date: three kinds, put in backwards.
      documents: [paper(A, 'm-3', 'emp-musa-a', t), paper(A, 'm-1', 'emp-musa-a', t), paper(A, 'z-date', 'emp-early', '2027-01-09T06:00:00.000Z'), paper(A, 'a-date', 'emp-early', '2027-01-09T06:00:00.000Z'), paper(A, 'k-date', 'emp-early', '2027-01-08T06:00:00.000Z')],
      employees: [employee(A, 'emp-early', 'Early', 'Starter', '2026-12-30')],
      core_people: [request(A, 'm-2', 'sipho', 'Sipho Nkosi', t)],
      actions: [proposal(A, 'm-0', 'NOT_HIRED', 'Tied Person', { reason: 'OTHER' }, t)],
    };
    const [r, again] = await play([needs(WHO.full, put(more)), needs(WHO.full, { ...put(more), pageSize: 2 })]) as [Result, Result];
    expect(idsOf(r)).toEqual([
      'k-date', 'a-date', 'z-date', 'iv-owed-a', 'q-pay', 'doc-start-a',
      'm-0', 'm-1', 'm-2', 'm-3', 'offer-wait-a', 'offer-sent-a', 'act-move-a', 'act-offer-a', 'act-not-a', 'act-add-a', 'doc-nostart-a', 'req-bank', 'req-name',
    ]);
    expect(ok(again)).toEqual(ok(r));
  });

  test('AC-4 At most a hundred are sent, the first hundred, and the number is the true one', async () => {
    once();
    const papers = (n: number): More => put({ documents: many(n, (i, no) => paper(A, `doc-n${no}`, 'emp-musa-a', later(i, '2027-01-10T09:00:00.000Z'))) });
    const [a, b, c] = await play([needs(WHO.full, papers(130)), needs(WHO.full, papers(88)), needs(WHO.full, papers(89))]) as [Result, Result, Result];
    expect([ok(a).total, ok(a).items.length, ok(a).missing]).toEqual([142, 100, []]);
    expect(idsOf(a), 'the first hundred of the order').toEqual([...idsOf(b).slice(0, 12), ...Array.from({ length: 88 }, (_x, i) => `doc-n${String(i).padStart(4, '0')}`)]);
    expect([ok(b).total, ok(b).items.length], 'a hundred').toEqual([100, 100]);
    expect([ok(c).total, ok(c).items.length], 'a hundred and one').toEqual([101, 100]);
  });

  test('AC-4 A list the web hands over a hundred at a time is read to its end: 101 offers of each kind are counted, and a candidate on the second page is found first', async () => {
    once();
    const offers = (id: string, state: string, more: (at: string) => Row): Row[] => many(101, (i, no) => { const at = later(i, '2027-01-07T08:00:00.000Z'); return offer(A, `offer-many-${id}${no}`, 'Many Offers', state, 'sub-other', at, more(at)); });
    // All are found by their role; only the one added last has a name that begins with what was typed.
    const hopefuls = many(121, (i, no) => saga(A, `cand-n${no}`, i === 120 ? 'Welda' : 'Many', `Hopefuls${no}`, { positionTitle: 'Welder', createdAt: later(i, '2027-01-04T08:00:00.000Z') }));
    const [sent, waiting, found] = await play([
      needs(WHO.recruiter, put({ state: offers('s', 'SENT', (at) => ({ sent_at: at })) })), needs(WHO.approver, put({ state: offers('w', 'WAITING_APPROVAL', () => ({})) })), search(WHO.recruiter, 'weld', put({ state: hopefuls })),
    ], everything(A)) as [Result, Result, Result];
    const [plainSent, plainWaiting] = (await play([needs(WHO.recruiter), needs(WHO.approver)], everything(A))).map((r) => ok(r).total as number) as [number, number];
    expect([ok(sent).total - plainSent, ok(sent).missing], 'offers waiting for an answer').toEqual([101, []]);
    expect([ok(waiting).total - plainWaiting, ok(waiting).missing], 'offers waiting for an approval').toEqual([101, []]);
    expect([listOf(found)[0]?.title, listOf(found).length, ok(found).more, ok(found).missing]).toEqual(['Welda Hopefuls0120', 10, true, []]);
  });

  // ---------------------------------------------------------------- AC-5
  test('AC-5 When one part cannot be read, the rest still comes and that kind is named', async () => {
    once();
    const name = 'AccessDeniedException';
    const cases: [string, NonNullable<More['fail']>, string[]][] = [
      ['the documents', [{ table: 'documents' }], ['document']], ['the names on the documents', [{ table: 'employees' }], ['document']],
      ['the questions', [{ table: 'help_desk', index: 'hr_list' }], ['question']], ["the help desk's settings", [{ table: 'help_desk', has: 'SETTINGS' }], ['question']], ['the first words of a question', [{ table: 'help_desk', has: 'MSG#' }], ['question']], ['a question read again', [{ table: 'help_desk', has: '"HEAD"' }], ['question']], ['who the caller is', [{ table: 'core_people', index: 'by_signin' }], ['question']],
      ['the offers', [{ table: 'state', index: 'GSI2' }], ['offer_answer', 'offer_approval']], ['the proposals', [{ table: 'actions' }], ['suggestion']],
      ['the feedback that is owed', [{ table: 'state', has: 'FEEDBACK_DUE#' }], ['feedback']], ['an interview', [{ table: 'state', has: 'INTERVIEW#iv-owed' }], ['feedback']],
      ['the change requests', [{ table: 'core_people', index: 'open_requests' }], ['request']], ['a person who asked for a change', [{ table: 'core_people', has: '#PERSON#lerato' }], ['request']], ['the person who asked a question', [{ table: 'core_people', has: '#PERSON#sipho' }], ['question', 'request']], ['when the offers were sent and handed in', [{ table: 'state', index: 'GSI2', has: 'submitted_at' }], ['offer_answer', 'offer_approval']],
      ['a refusal from AWS', [{ table: 'actions', name }, { table: 'documents', name }], ['document', 'suggestion']],
      ['everything but the company', without(['documents', 'help_desk', 'state', 'actions', 'core_people']).map((table) => ({ table })), NEEDS],
    ];
    const results = await play([needs(WHO.full), ...cases.map(([, fail]) => needs(WHO.full, { fail }))]);
    const all = listOf(results[0]!);
    cases.forEach(([what, , missing], i) => {
      const body = ok(results[i + 1]!);
      expect.soft(sorted(body.missing), what).toEqual(missing);
      const rest = (items: any[]) => items.filter((x) => !missing.includes(x.kind));
      expect.soft(rest(body.items), `${what}: the rest`).toEqual(rest(all));
      expect.soft(body.total >= body.items.length && body.total <= 12, `${what}: the number`).toBe(true);
      expect.soft([sorted(body.modules), body.can], `${what}: what the app is told`).toEqual([['ask_batsi', 'help_desk', 'onboarding', 'recruitment'], { recruiter: true, approve_offers: true }]);
    });
  });

  test('AC-5 The same for search', async () => {
    once();
    const cases: [string, string, NonNullable<More['fail']>, string[]][] = [
      ['the people', 'pack', [{ table: 'core_people', index: 'by_company' }], ['person']], ['the candidates', 'pack', [{ table: 'state', index: 'GSI1' }], ['candidate']],
      ['the roles', 'sip', [{ table: 'roles' }], ['role']], ['the questions', 'sip', [{ table: 'help_desk', index: 'hr_list' }], ['question']], ['the first words of the questions', 'sip', [{ table: 'help_desk', has: 'MSG#' }], ['question']], ['who asked', 'payday', [{ table: 'core_people', has: '#PERSON#sipho' }], ['question']], ['the departments', 'pack', [{ table: 'tenants', has: 'DEPARTMENTS' }], ['role']],
    ];
    const results = await play(cases.flatMap(([, q, fail]) => [search(WHO.full, q), search(WHO.full, q, { fail })]));
    cases.forEach(([what, , , missing], i) => {
      const [good, broken] = [ok(results[i * 2]!), ok(results[i * 2 + 1]!)];
      const rest = (items: any[]) => items.filter((x) => !missing.includes(x.kind));
      // Candidates read the role's title too, so a failing roles table may take them along.
      expect.soft(missing.every((k) => broken.missing.includes(k)) && broken.missing.every((k: string) => missing.includes(k) || (k === 'candidate' && missing.includes('role'))), `${what}: missing is ${JSON.stringify(broken.missing)}`).toBe(true);
      expect.soft(rest(broken.results).filter((x) => x.kind !== 'candidate' || !broken.missing.includes('candidate')), `${what}: the rest`).toEqual(rest(good.results).filter((x) => x.kind !== 'candidate' || !broken.missing.includes('candidate')));
    });
  });

  test('AC-5 The company row that fails or is not there is a 500, never an empty list; and it is judged once', async () => {
    once();
    const gone: More = { drop: { tenants: [company(A)] } };
    const broken: More = { fail: [{ table: 'tenants', has: 'PROFILE' }] };
    const secondFails: More = { fail: [{ table: 'tenants', has: 'PROFILE', after: 1 }] };
    const results = await play([needs(WHO.full, gone), search(WHO.full, 'an', gone), needs(WHO.full, broken), search(WHO.full, 'an', broken), needs(WHO.full), search(WHO.full, 'payday')]);
    for (const r of results.slice(0, 4)) { expect.soft(statusOf(r)).toBe(500); expect.soft(Object.keys(bodyOf(r) ?? {})).toEqual(['error']); }
    // If a shared part reads the company again and that read fails, it must not turn into "nothing of this kind".
    // Each in a process of its own: the web's shared read keeps a good answer for a while and would not ask again.
    const second = (await Promise.all([play([needs(WHO.full, secondFails)]), play([search(WHO.full, 'payday', secondFails)])])).map(([x]) => ok(x!));
    expect(second, 'a second read of the company that fails changes nothing').toEqual(results.slice(4, 6).map(ok));
  });

  test('AC-5 A list that was cut short is named', async () => {
    once();
    const by = WHO.full.sub;
    const due: Rows = { state: many(201, (i, no) => owed(A, `iv-n${no}`, by, 'Many', `Owed${no}`, later(i, '2027-01-07T08:00:00.000Z'))) };
    const asked: Rows = { help_desk: many(2001, (i, no) => question(A, `q-n${no}`, `Word number ${no}`, { at: later(i, '2027-01-07T08:00:00.000Z'), by: '2027-03-01' })) };
    const people: Rows = { core_people: many(5001, (_i, no) => human(A, `n${no}`, 'Many', `People${no}`)) };
    const hopefuls: Rows = { state: many(5001, (_i, no) => saga(A, `cand-n${no}`, 'Many', `Hopefuls${no}`)) };
    const [n, s] = await Promise.all([
      play([needs(WHO.full, put(due)), needs(WHO.hr, put(asked)), search(WHO.hr, 'word', put(asked))]),
      play([search(WHO.hr, 'sip', put(people)), search(WHO.recruiter, 'sip', put(hopefuls)), needs(WHO.hr, put({ state: hopefuls['state']! }))]),
    ]) as [Result[], Result[]];
    expect([ok(n[0]!).missing, listOf(n[0]!).length], 'more than 200 interviews owed').toEqual([['feedback'], 100]);
    expect([ok(n[1]!).missing, ok(n[1]!).total > 100], 'more than 2,000 questions').toEqual([['question'], true]);
    expect(ok(n[2]!).missing.includes('question') || ok(n[2]!).more, 'and searched').toBe(true);
    expect(ok(s[0]!).missing, 'more than 5,000 people').toEqual(['person']);
    expect([ok(s[1]!).missing, kindsOf(s[1]!)], 'more than 5,000 candidates').toEqual([['candidate'], ['person', 'question']]);
    expect(ok(s[2]!).missing, 'and the list does not need them').toEqual([]);
  });

  test('AC-5 A part that never answers is given up on after eight seconds and named; one that is only slow is waited for', async () => {
    once();
    const never = (...rules: NonNullable<More['fail']>): More => ({ slow: rules.map((r) => ({ ...r, ms: null })) });
    const calls: [Step, string[]][] = [
      [needs(WHO.full, never({ table: 'documents' }, { table: 'state', index: 'GSI2' }, { table: 'core_people', index: 'open_requests' })), ['document', 'offer_answer', 'offer_approval', 'request']],
      [needs(WHO.full, never({ table: 'help_desk', index: 'hr_list' }, { table: 'actions' }, { table: 'state', has: 'FEEDBACK_DUE#' })), ['feedback', 'question', 'suggestion']],
      [needs(WHO.full, never({ table: 'help_desk', has: 'MSG#' })), ['question']],
      [search(WHO.full, 'pack', never({ table: 'core_people', index: 'by_company' }, { table: 'help_desk', index: 'hr_list' })), ['person', 'question']],
      [search(WHO.full, 'sip', never({ table: 'state', index: 'GSI1' }, { table: 'roles' })), ['candidate', 'role']],
      [needs(WHO.full, { slow: [{ table: 'documents', index: 'tenant-index', ms: 6000 }, { table: 'actions', ms: 6000 }] }), []],
    ];
    const [plain, ...results] = await Promise.all([play([needs(WHO.full)]), ...calls.map(([s]) => play([s]))]);
    results.forEach(([r], i) => {
      const [step, missing] = calls[i]!;
      expect.soft(sorted(ok(r!).missing), `call ${i + 1}`).toEqual(missing);
      if (step.event['routeKey'].includes('needs')) expect.soft(listOf(r!).filter((x) => !missing.includes(x.kind)), `call ${i + 1}: the rest`).toEqual(listOf(plain![0]!).filter((x) => !missing.includes(x.kind)));
      if (missing.length) expect.soft(r!.ms > 7000 && r!.ms < (i === 2 ? 17_500 : 10_500), `call ${i + 1}: gave up after ${r!.ms} ms`).toBe(true);
    });
    expect(kindsOf(results[4]![0]!), 'the slow search still brings the rest').toEqual(['person', 'question']);
  });

  // ---------------------------------------------------------------- AC-6
  test('AC-6 Search finds people, candidates, roles and questions as their web pages do, minus those that are over', async () => {
    once();
    const rows = join2(BOTH(), {
      core_people: [human(A, 'notice', 'Nokuthula', 'Anthony', { status: 'ON_NOTICE' }), human(A, 'gone', 'Gone', 'Anthony', { status: 'LEFT' }), human(A, 'never', 'Never', 'Anthony', { status: 'WITHDRAWN' }),
        human(A, 'mailed', 'Palesa', 'Khoza', { work_email: 'quagga.88@planted545.example' })],
      state: [
        saga(A, 'cand-hired', 'Hired', 'Anthony', { currentStage: 'HIRED' }), saga(A, 'cand-not', 'Nothired', 'Anthony', { currentStage: 'NOT_HIRED' }), saga(A, 'cand-mail', 'Khaya', 'Sibiya', { email: 'quagga.77@planted545.example', positionTitle: 'Welder' }),
      ],
      roles: [role(A, 'role-weld', 'Night welder'), role(A, 'role-weld-old', 'Old welder', 'CLOSED')],
    });
    const words = ['anthony', 'pack', 'weld', 'payday', 'lee anders', 'lerato and', 'sipho', 'quagga', 'nkosi', 'leave'];
    const mine = await play(words.map((q) => search(WHO.full, q)), rows);
    const theirs = await run(words.flatMap((q) => [web('people', WHO.full, { q, status: 'not_left' }), web('candidates', WHO.full, { search: q }), web('roles', WHO.full, { status: 'OPEN' }), web('questions', WHO.full, { q, tab: 'hr' }), web('questions', WHO.full, { q, tab: 'employee' })]), rows);
    words.forEach((q, i) => {
      const [people, candidates, roles, waiting, back] = theirs.slice(i * 5, i * 5 + 5).map(bodyOf);
      const want = {
        person: people.people.filter((p: Row) => p['status'] !== 'WITHDRAWN').map((p: Row) => p['person_id']), candidate: candidates.candidates.map((c: Row) => c['id']),
        role: roles.roles.filter((r: Row) => r['job_title'].toLowerCase().includes(q)).map((r: Row) => r['role_id']), question: [...waiting.questions, ...back.questions].map((x: Row) => x['id']),
      };
      const facts = (x: Row, due: string, topic: unknown) => [x['id'], x['title'], x['from'], topic, x['asked_at'], x[due]].join(' | ');
      expect.soft(sorted(listOf(mine[i]!).filter((x) => x.kind === 'question').map((x) => facts(x, 'due', x.topic))), `${q}: the facts of a question`).toEqual(sorted([...waiting.questions, ...back.questions].map((x: Row) => facts(x, 'reply_by', x['topic']?.name ?? null))));
      expect.soft(Object.fromEntries(FINDS.map((k) => [k, sorted(idsOf(mine[i]!, k))])), q).toEqual(Object.fromEntries(Object.entries(want).sort().map(([k, v]) => [k, sorted(v as string[])])));
      expect.soft([ok(mine[i]!).missing, ok(mine[i]!).more], q).toEqual([[], false]);
    });
    const all = Object.fromEntries(words.map((q, i) => [q, listOf(mine[i]!)]));
    const by = (q: string, id: string) => all[q]!.find((x) => x.id === id);
    expect(sorted(all['anthony']!.map((x) => x.id)), 'on notice and hired show; left, withdrawn and not hired do not').toEqual(['cand-hired', 'notice']);
    expect(by('lee anders', 'lerato'), 'a preferred name').toEqual({ kind: 'person', id: 'lerato', title: 'Lee Anders', department: 'Stores' });
    expect(all['lerato and']!.map((x) => x.id), 'two names together').toEqual(['lerato']);
    expect(all['quagga'], 'a candidate is found by email, and the email is not there; a person is not found by theirs').toEqual([{ kind: 'candidate', id: 'cand-mail', title: 'Khaya Sibiya', stage: 'APPLIED' }]);
    expect(by('weld', 'role-weld'), 'an open role').toEqual({ kind: 'role', id: 'role-weld', title: 'Night welder', department: 'Stores' });
    expect(by('weld', 'role-weld-old'), 'a closed one').toBeUndefined();
    expect(by('payday', 'q-back'), 'a question waiting on the employee').toEqual({ kind: 'question', id: 'q-back', title: 'Payday and my leave', from: 'Sipho Nkosi', topic: 'Leave', asked_at: '2027-01-06T08:00:00.000Z', due: '2027-01-20' });
    expect(all['payday']!.map((x) => x.id).sort(), 'not the closed one').toEqual(['q-back', 'q-pay']);
  });

  test('AC-6 Two to sixty characters, spaces around them do not count, capitals do not matter, and questions join in from three letters', async () => {
    once();
    const ask = (q: string | undefined) => search(WHO.full, q);
    const bad = [undefined, '', ' ', 'a', ' a ', 'x'.repeat(61), ` ${'x'.repeat(61)} `];
    const good = ['an', 'x'.repeat(60), ` ${'x'.repeat(60)} `, 'zz', '%_', '.*', 'AN', ' an ', 'PAY', 'pay', 'Pa', 'pa'];
    const results = await play([...bad, ...good].map(ask));
    bad.forEach((q, i) => expect.soft(statusOf(results[i]!), JSON.stringify(q)).toBe(400));
    const answers = Object.fromEntries(good.map((q, i) => [q, ok(results[bad.length + i]!)]));
    for (const q of ['x'.repeat(60), 'zz', '%_', '.*']) expect.soft(answers[q], q).toEqual({ results: [], missing: [], more: false });
    for (const q of ['AN', ' an ']) expect.soft(answers[q], q).toEqual(answers['an']);
    expect(answers['an'].results.length).toBeGreaterThan(2);
    expect(answers['PAY']).toEqual(answers['pay']);
    expect(answers['pay'].results.filter((x: Row) => x['kind'] === 'question').map((x: Row) => x['id']).sort(), 'three letters').toEqual(['q-back', 'q-pay']);
    expect([answers['pa'].results.filter((x: Row) => x['kind'] === 'question'), answers['pa'].missing], 'two letters: no questions, and that is not a fault').toEqual([[], []]);
    expect(answers['Pa']).toEqual(answers['pa']);
  });

  test('AC-6 Names that begin with what was typed come first, then A to Z; ten of a kind at most, and "more" when there were more', async () => {
    once();
    const names = ['Zola Man', 'mandla Abel', 'Abe Human', 'Mandy Zuma', 'Carl Roman'];
    const order = ['mandla Abel', 'Mandy Zuma', 'Abe Human', 'Carl Roman', 'Zola Man'];
    const split = (n: string) => n.split(' ') as [string, string];
    const people = (list: string[]): Rows => ({ core_people: list.map((n, i) => human(A, `person-${i}`, ...split(n))) });
    const hopefuls = (list: string[]): Rows => ({ state: list.map((n, i) => saga(A, `cand-${i}`, ...split(n), { positionTitle: 'Clerk', email: 'nobody@planted545.example' })) });
    const jobs = (list: string[]): Rows => ({ roles: list.map((n, i) => role(A, `role-${i}`, n)) });
    const list = (n: number) => Array.from({ length: n }, (_x, i) => `Quinn Row${String.fromCharCode(75 - i)}`);
    const asked = (n: number): Rows => ({ help_desk: many(n, (i) => question(A, `q-${i}`, `Quinn asks ${String.fromCharCode(75 - i)}`, { topic: null })) });
    const kinds = [people, hopefuls, jobs];
    const results = await play([
      ...kinds.map((k) => search(WHO.full, 'man', put(k(names)))), ...kinds.flatMap((k) => [10, 11].map((n) => search(WHO.full, 'quinn', put(k(list(n)))))), ...[10, 11].map((n) => search(WHO.full, 'quinn', put(asked(n)))),
    ], everything(A));
    const first = ['person', 'candidate', 'role'];
    first.forEach((kind, i) => expect.soft(listOf(results[i]!).filter((x) => x.kind === kind).map((x) => x.title), kind).toEqual(order));
    [...first, 'question'].forEach((kind, i) => {
      const [ten, eleven] = results.slice(3 + i * 2, 5 + i * 2) as [Result, Result];
      expect.soft([listOf(ten).length, ok(ten).more], `${kind}: ten`).toEqual([10, false]);
      expect.soft([listOf(eleven).length, ok(eleven).more, ok(eleven).missing], `${kind}: eleven`).toEqual([10, true, []]);
      expect.soft(listOf(eleven).map((x) => x.title), `${kind}: the first ten, A to Z`).toEqual(sorted(listOf(eleven).map((x) => x.title)));
      expect.soft(listOf(eleven)[0].title.endsWith('A'), `${kind}: from the first`).toBe(true);
    });
  });

  test('AC-6 A search that did not look at every question says there may be more', async () => {
    once();
    const asked = (n: number): More => put({ help_desk: many(n, (i, no) => question(A, `q-n${no}`, `Word number ${no}`, { at: later(i, '2027-01-07T08:00:00.000Z') })) }, { drop: { help_desk: [...everything(A)['help_desk']!].filter((r) => String(r['pk']).includes('#Q#')) } });
    const [all, cut] = await play([search(WHO.full, 'nothing', asked(300)), search(WHO.full, 'nothing', asked(301))]) as [Result, Result];
    expect([ok(all), ok(cut)], '300 are looked at, the 301st is not').toEqual([{ results: [], missing: [], more: false }, { results: [], missing: [], more: true }]);
  });

  // ---------------------------------------------------------------- AC-7
  test('AC-7 No private value in an answer, and no name, title or typed word in a log line, also when things fail', async () => {
    once();
    // "always" looks at every answer and every line of every call in this file. Here: the words people type, and every table failing with the request in its error text.
    const rows = join2(BOTH(), extras());
    const typed = [SECRET.email, SECRET.phone, SECRET.id_number, SECRET.bank, 'PLANTED', 'Kingfisher Lane', 'Khumalo', 'sipho nkosi', 'When is payday in January?', 'Anchor packer'];
    const tables = ['documents', 'employees', 'core_people', 'help_desk', 'actions', 'state', 'roles', 'config', 'tenants'];
    const steps = [...typed.map((q) => search(WHO.full, q)), ...tables.flatMap((table) => [needs(WHO.full, { fail: [{ table }] }), search(WHO.full, 'sipho nkosi', { fail: [{ table }] })])];
    const results = await play(steps, rows);
    for (const i of [1, 2, 3, 5]) expect.soft(ok(results[i]!).results, `${typed[i]} finds nobody`).toEqual([]);
    for (const r of results) expect.soft(r.value!.body, 'no answer says what broke').not.toMatch(/on purpose|Exception|InternalServerError|arn:|naleko-people-|talent-flow/);
    // The check itself can fail: a line with a name in it is seen.
    const steps1 = [needs(WHO.full)];
    const [one] = await run(steps1, rows) as [Result];
    expect(() => always(steps1, [{ ...one, lines: [...one.lines, 'hello Khumalo'] }], rows)).toThrow();
    expect(() => always(steps1, [{ ...one, value: { ...one.value!, body: one.value!.body!.replace('Anele', SECRET.id_number) } }], rows)).toThrow();
  });

  // ---------------------------------------------------------------- AC-8
  test('AC-8 The role may read what the card lists and nothing else: no write, no wildcard, no bucket, and one Scan, on documents', async () => {
    once();
    const fn = phoneFunction();
    const s = fn.statements;
    const T = { tenants: 'naleko-people-test-tenants', people: 'naleko-people-test-core-people', desk: 'naleko-people-test-help-desk' };
    expect(fn.attached, 'nothing is attached to the role').toEqual([]);
    const r = resourcesOf('infra', 'aws_iam_role').find((b) => b.labels[1] === fn.role)!;
    expect([/managed_policy_arns|inline_policy|permissions_boundary/.test(r.body), (attributes(r.body).get('assume_role_policy') ?? '').match(/"[\w.-]+\.amazonaws\.com"|"\*"|"?AWS"?\s*=/g)], 'only Lambda takes it on').toEqual([false, ['"lambda.amazonaws.com"']]);
    // What it says.
    const allowed = [/^logs:(CreateLogGroup|CreateLogStream|PutLogEvents)$/, /^xray:(PutTraceSegments|PutTelemetryRecords)$/, /^dynamodb:(GetItem|Query|Scan)$/, /^kms:(Decrypt|DescribeKey)$/];
    const actions = s.filter((x) => x.Effect !== 'Deny').flatMap((x) => [x.Action].flat().map(String));
    expect(actions.filter((a) => !allowed.some((ok1) => ok1.test(a))), 'reads only, each by its name').toEqual([]);
    expect(s.filter((x) => x.NotAction !== undefined || x.NotResource !== undefined), 'nothing said the other way round').toEqual([]);
    const lines = s.filter((x) => x.Effect !== 'Deny').flatMap((x) => [x.Action].flat().flatMap((a) => [x.Resource].flat().map((on) => `${a} ${on}`)));
    const known = ['documents', 'employees', T.tenants, T.people, T.desk, 'naleko-pending-actions', 'talent-flow-state', 'talent-flow-roles', 'talent-flow-config'];
    const exact = new RegExp(`^arn:aws:dynamodb:af-south-1:000000000000:table/(${known.join('|')})(/index/[\\w-]+)?$`);
    expect(lines.filter((l) => /^dynamodb:/.test(l) && !exact.test(l.split(' ')[1]!)), 'each table by its name').toEqual([]);
    expect(lines.filter((l) => /^kms:/.test(l) && ![PII_KEY, HIRE_KEY].includes(l.split(' ')[1]!)), 'the two keys').toEqual([]);
    expect(lines.filter((l) => /^logs:/.test(l) && !/:log-group:\/aws\/lambda\/phoneHr(:\*)?$|aws_cloudwatch_log_group\.\w+\.arn(:\*)?$/.test(l)), 'its own log').toEqual([]);
    expect(lines.filter((l) => /^dynamodb:Scan/.test(l)), 'one Scan').toEqual([`dynamodb:Scan ${tableArn('documents')}`]);

    // What it means: requests AWS would judge, asked one by one.
    const some = ['pk', 'sk', 'first_name'];
    type Ask = { op: string; table: string; index?: string; hash?: string; fields?: string[]; select?: string };
    const may = (a: Ask): string | null => mayRead(s, { key: undefined, index: undefined, select: 'SPECIFIC_ATTRIBUTES', fields: some, hash: undefined, ...a });
    const refused: [string, Ask][] = [
      ['one document', { op: 'GetItem', table: 'documents', hash: 'emp-1', fields: ['employee_id', 'document_id'] }], ['documents by person', { op: 'Query', table: 'documents', hash: 'emp-1', fields: ['employee_id'] }], ['documents by another index', { op: 'Query', table: 'documents', index: 'document-id-index', hash: 'doc-1', fields: ['document_id'] }],
      ['every employee', { op: 'Scan', table: 'employees', fields: ['first_name'] }], ['one whole employee', { op: 'GetItem', table: 'employees', hash: 'emp-1', fields: ['employee_id'] }], ['employees by email', { op: 'Query', table: 'employees', index: 'email-index', hash: 'x', fields: ['email'] }],
      ['all fields of an employee', { op: 'Query', table: 'employees', hash: 'emp-1', fields: ['employee_id'], select: undefined }], ...['id_number', 'bank_account', 'tax_number', 'phone', 'email', 'address', 'salary'].map((f): [string, Ask] => [`an employee's ${f}`, { op: 'Query', table: 'employees', hash: 'emp-1', fields: ['employee_id', 'first_name', f] }]),
      ['sign-in rows', { op: 'GetItem', table: T.tenants, hash: 'USER#sub-1', fields: ['pk', 'sk'] }], ['the company list', { op: 'Query', table: T.tenants, hash: `TENANT#${A}`, fields: ['pk'] }], ['every company', { op: 'Scan', table: T.tenants, fields: ['pk'] }],
      ['every person', { op: 'Scan', table: T.people }], ['a whole person', { op: 'GetItem', table: T.people, hash: `TENANT#${A}#PERSON#p1`, fields: ['pk', 'sk'] }], ['all fields of a person', { op: 'Query', table: T.people, hash: `TENANT#${A}#PERSON#p1`, fields: ['pk', 'sk'], select: undefined }],
      ...['id_number', 'passport_number', 'tax_number', 'account_number', 'bank_account', 'new_value', 'phone', 'address', 'date_of_birth', 'personal_email'].map((f): [string, Ask] => [`a person's ${f}`, { op: 'Query', table: T.people, hash: `TENANT#${A}#PERSON#p1`, fields: ['pk', 'sk', f] }]),
      ['other keys of the people table', { op: 'Query', table: T.people, hash: `TENANT#${A}#BANK#1`, fields: ['pk', 'sk'] }], ...['by_manager', 'due_dates', 'by_work_email', 'bank_account'].map((index): [string, Ask] => [`people ${index}`, { op: 'Query', table: T.people, index, hash: 'x', fields: ['pk', 'sk'] }]),
      ["HR's notes", { op: 'Query', table: T.desk, hash: `TENANT#${A}#QHR#q1`, fields: ['pk', 'sk'] }], ['help desk mail', { op: 'Query', table: T.desk, hash: `TENANT#${A}#MAIL#1`, fields: ['pk', 'sk'] }], ['uploads', { op: 'GetItem', table: T.desk, hash: `TENANT#${A}#UPLOADS#p1`, fields: ['pk', 'sk'] }], ['every question', { op: 'Scan', table: T.desk }],
      ['the questions of one person', { op: 'Query', table: T.desk, index: 'by_person', hash: `TENANT#${A}#ASKER#p1`, fields: ['pk'] }], ['the help desk by day', { op: 'Query', table: T.desk, index: 'by_day', hash: 'x', fields: ['pk'] }],
      ['one proposal', { op: 'GetItem', table: 'naleko-pending-actions', hash: 'act-1', fields: ['actionId'] }], ['every proposal', { op: 'Scan', table: 'naleko-pending-actions', fields: ['actionId'] }],
      ...['SCORING_LINK#x', 'USER#x', 'EMAIL_LOCK#x', 'OWNER#x', `REMOVED#${A}`].map((hash): [string, Ask] => [`recruitment ${hash}`, { op: 'GetItem', table: 'talent-flow-state', hash, fields: ['PK', 'SK'] }]), ['every candidate', { op: 'Scan', table: 'talent-flow-state', fields: ['PK'] }],
      ['candidates by role', { op: 'Query', table: 'talent-flow-state', index: 'role-id-index', hash: 'x', fields: ['role_id'] }], ['interviews by id', { op: 'Query', table: 'talent-flow-state', index: 'interview-id-index', hash: 'x', fields: ['interviewId'] }], ['another list of GSI2', { op: 'Query', table: 'talent-flow-state', index: 'GSI2', hash: 'SCORING_LINK#x', fields: ['GSI2PK'] }],
      ['every role', { op: 'Scan', table: 'talent-flow-roles', fields: ['pk'] }], ['every setting', { op: 'Scan', table: 'talent-flow-config', fields: ['PK'] }],
      ...['document-verification', 'naleko-people-test-phones', 'naleko-people-test-users', 'audit-log'].flatMap((table) => ['GetItem', 'Query', 'Scan'].map((op): [string, Ask] => [`${op} ${table}`, { op, table, hash: 'x', fields: ['pk'] }])),
    ];
    expect(refused.filter(([, a]) => may(a) === null).map(([what]) => what), 'these must be refused').toEqual([]);
    for (const a of ['PutItem', 'UpdateItem', 'DeleteItem', 'BatchWriteItem', 'PartiQLSelect', 'BatchGetItem']) for (const t of known) expect.soft(allows(s, `dynamodb:${a}`, tableArn(t), { 'dynamodb:LeadingKeys': `TENANT#${A}` }), `${a} on ${t}`).toBe(false);
    // The keys: each only through DynamoDB and only for its own tables.
    const opens = (key: string, has: Row) => allows(s, 'kms:Decrypt', key, has);
    const mine = { [PII_KEY]: known.slice(0, 6), [HIRE_KEY]: known.slice(6) };
    for (const [key, tables] of Object.entries(mine)) {
      expect.soft(tables.filter((t) => !opens(key, decrypting(t))), 'opens its own').toEqual([]);
      expect.soft([...known, 'document-verification', 'naleko-people-test-phones'].filter((t) => !tables.includes(t) && opens(key, decrypting(t))), 'and no other').toEqual([]);
      expect.soft([opens(key, {}), opens(key, decrypting(tables[0]!, 's3')), opens(key, { ...decrypting(tables[0]!), 'kms:EncryptionContext:aws:dynamodb:tableName': undefined })], 'not a file, not by itself').toEqual([false, false, false]);
    }
  });

  test('AC-8 One function on the employees API: two routes behind the sign-in, its settings, its time, its log, its alarm, and a place on the key list', async () => {
    once();
    const fn = phoneFunction();
    const label = fn.block.labels[1]!;
    const pick = (body: string, ...names: string[]) => Object.fromEntries(names.map((n) => [n, (attributes(body).get(n) ?? '').trim().replace(/^"(.*)"$/, '$1')]));
    expect(fn.timeout > 8 && fn.timeout <= 30, `more than the eight seconds of a part, no more than the API waits: ${fn.timeout}`).toBe(true);
    expect(fn.env['LEGACY_TENANT_ID'], 'the founding company, as on the web').toBe(F);
    const roles = resourcesOf('infra', 'aws_lambda_function').filter((b) => new RegExp(`aws_iam_role\\.${fn.role}\\b`).test(b.body)).map((b) => b.labels[1]);
    expect(roles, 'a role of its own').toEqual([label]);
    const links = resourcesOf('infra', 'aws_apigatewayv2_integration').filter((b) => new RegExp(`aws_lambda_function\\.${label}\\.`).test(b.body));
    expect(links.map((b) => pick(b.body, 'api_id', 'payload_format_version'))).toEqual([{ api_id: 'aws_apigatewayv2_api.employees_api.id', payload_format_version: '2.0' }]);
    const routes = resourcesOf('infra', 'aws_apigatewayv2_route').filter((b) => new RegExp(`aws_apigatewayv2_integration\\.${links[0]!.labels[1]}\\.id`).test(b.body)).map((b) => pick(b.body, 'route_key', 'api_id', 'authorization_type', 'authorizer_id'));
    const guard = { api_id: 'aws_apigatewayv2_api.employees_api.id', authorization_type: 'JWT', authorizer_id: 'aws_apigatewayv2_authorizer.employees_api_cognito.id' };
    const key = (k: string) => k.replace(/\s/g, '');
    expect(routes.map((x) => ({ ...x, route_key: key(x['route_key']!) })).sort((a, b) => a.route_key.localeCompare(b.route_key))).toEqual(['GET /v1/phone/needs-you', 'GET /v1/phone/search'].map((k) => ({ route_key: key(k), ...guard })));
    const calls = resourcesOf('infra', 'aws_lambda_permission').filter((b) => new RegExp(`aws_lambda_function\\.${label}\\.|"phoneHr"`).test(b.body)).map((b) => pick(b.body, 'principal', 'source_arn'));
    expect([calls.length, calls[0]?.['principal'], /^\$\{aws_apigatewayv2_api\.employees_api\.execution_arn\}\/./.test(calls[0]?.['source_arn'] ?? '')], 'only this API calls it').toEqual([1, 'apigateway.amazonaws.com', true]);
    const logs = resourcesOf('infra', 'aws_cloudwatch_log_group').filter((b) => /\/aws\/lambda\/phoneHr"/.test(b.body));
    const watched = readFileSync(join(REPO, 'infra', 'cloudwatch.tf'), 'utf8');
    expect(logs.some((b) => Number(attributes(b.body).get('retention_in_days')) > 0) || /"phoneHr"/.test(watched), 'a log that is kept for a set time').toBe(true);
    const alarms = [readFileSync(join(REPO, 'infra', 'alarms.tf'), 'utf8'), ...resourcesOf('infra', 'aws_cloudwatch_metric_alarm').map((b) => b.body)].filter((t) => new RegExp(`"phoneHr"|aws_lambda_function\\.${label}\\.function_name`).test(t));
    expect(alarms.length > 0, 'an alarm when it fails').toBe(true);
    expect(new RegExp(`aws_iam_role\\.${fn.role}\\.arn`).test(kmsList('dynamodb_read_role_arns')), 'on the reader list of the personal-data key').toBe(true);
    expect(new RegExp(`aws_iam_role\\.${fn.role}\\b`).test(kmsList('allowed_role_arns')), 'and not on the wider one').toBe(false);
  });

  test('AC-8 The API description has both calls, and the company walk on the test system covers them', async () => {
    once();
    const api = readYaml(readFileSync(join(REPO, 'api', 'openapi.yaml'), 'utf8')) as { paths: Record<string, Record<string, any>> };
    const [n, s] = ['/v1/phone/needs-you', '/v1/phone/search'].map((p) => api.paths[p]?.['get']);
    expect([n, s].map((o) => [o?.['x-tenant'], o?.['x-roles']])).toEqual([['token', ['hr_staff']], ['token', ['hr_staff']]]);
    expect([['200', '403', '500'], ['200', '400', '403', '500']].map((want, i) => want.filter((c) => !Object.keys([n, s][i]!.responses).includes(c))), 'every answer is described').toEqual([[], []]);
    const q = (s.parameters ?? []).find((p: Row) => p['name'] === 'q');
    expect([q?.in, q?.required, q?.schema?.minLength, q?.schema?.maxLength]).toEqual(['query', true, 2, 60]);
    const walk = JSON.parse(readFileSync(join(REPO, 'scripts', 'tenancy', 'ten-04-rows.json'), 'utf8')) as Record<string, any>;
    expect([walk['GET /v1/phone/needs-you']?.kind, walk['GET /v1/phone/search']?.kind, String(walk['GET /v1/phone/search']?.query?.q ?? '').trim().length >= 2], 'the two rows of the walk').toEqual(['list', 'list', true]);
    const r = spawnSync(process.execPath, [join(REPO, 'scripts', 'ci', 'routes-match-openapi.mjs')], { encoding: 'utf8' });
    expect([r.status, r.stderr], 'the routes of the Terraform and the description').toEqual([0, '']);
  });

  // ---------------------------------------------------------------- AC-9
  test("AC-9 The web's documents and People answers stay as they are, and the phone reads no check", async () => {
    once();
    const rows = join2(BOTH(), { documents: [paper(A, 'doc-other', 'emp-thandi-b', '2027-01-09T06:00:00.000Z')], verification: [checkOf(A, 'doc-other')], employees: [employee(B, 'emp-thandi-b', 'Thandi', 'Protea', '2027-01-15')] });
    const [docs, people] = await run([web('documents', WHO.full, { waiting: 'true' }), web('people', WHO.full, { q: 'sip', status: 'not_left' })], rows) as [Result, Result];
    const doc = (id: string, emp: string, name: string, type: string, at: string) => ({ document_id: id, employee_id: emp, employee_name: name, document_type: type, check: expect.any(String), arrived_at: at });
    expect(bodyOf(docs).items).toEqual([doc('doc-nostart-a', 'emp-musa-a', 'Musa Dube', 'BANK_LETTER', '2027-01-07T06:00:00.000Z'), doc('doc-start-a', 'emp-anele-a', 'Anele Khumalo', 'SA_ID', '2027-01-08T06:00:00.000Z'), doc('doc-other', 'emp-thandi-b', 'Unknown', 'SA_ID', '2027-01-09T06:00:00.000Z')]);
    expect(docs.calls.some((c) => c.input.TableName === 'document-verification'), "the web's list still reads the checks").toBe(true);
    expect(bodyOf(people).people.map((p: Row) => [p['person_id'], p['first_name'], p['last_name'], p['status'], p['department']])).toEqual([['sipho', 'Sipho', 'Nkosi', 'ACTIVE', 'Stores']]);
    const mine = await play([needs(WHO.full), search(WHO.full, 'sipho')], rows);
    expect(mine.flatMap((r) => r.calls).filter((c) => c.input.TableName === 'document-verification')).toEqual([]);
  });
});

test.describe('NH-545 On the test system (after merge, once, at 1280)', () => {
  test.describe.configure({ timeout: 300_000 });

  test('AC-10 @pepla-dev The real role reaches every part: a Recruiter, and HR of a company with a help desk, get their lists with nothing missing, each in under three seconds, and neither sees the other company', async ({ page, signIn }, testInfo) => {
    test.skip(!ON_DEV, 'Runs on pepla-dev, after merge.');
    test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once, at 1280.');
    const api = devEmployeesApi();
    // GET /v1/verifications is on the documents API, not the employees API: the web's list is asked there.
    const docsFile = join(__dirname, '..', '..', 'src', 'environments', 'environment.ts');
    const docsMatch = /documentUploadApiUrl\s*:\s*['"`]([^'"`]+)['"`]/.exec(readFileSync(docsFile, 'utf8'));
    expect(docsMatch && !/\.invalid\b/.test(docsMatch[1]!), 'environment.ts has the pepla-dev documentUploadApiUrl').toBe(true);
    const docsApi = docsMatch![1]!.replace(/\/+$/, '');
    type Reply = { status: number; body: any; ms: number };
    const signInAs = async (prefix: string) => {
      const login = { email: process.env[`${prefix}_EMAIL`] ?? '', password: process.env[`${prefix}_PASSWORD`] ?? '' };
      expect(!!login.email && !!login.password, `the ${prefix} sign-in is loaded (load-e2e-logins.py)`).toBe(true);
      const token = watchIdToken(page);
      await signIn.open();
      await signIn.signInAs(login);
      await expect.poll(token, { message: `${prefix}: the sign-in hands over an ID token`, timeout: 60_000 }).not.toBe('');
      const headers = { Authorization: `Bearer ${token()}`, 'content-type': 'application/json' }; // still works for its hour after signing out
      await signOutInApp(page);
      await page.context().clearCookies();
      return async (method: string, path: string, data?: unknown, base = api): Promise<Reply> => {
        const began = Date.now();
        const r = await page.request.fetch(`${base}${path}`, { method, headers, ...(data === undefined ? {} : { data }) });
        return { status: r.status(), body: await r.json().catch(() => null), ms: Date.now() - began };
      };
    };
    // Kinds and numbers only: this report may be read by others.
    const tell = (r: Reply) => `${r.status}, missing ${JSON.stringify(r.body?.missing)}, ${r.body?.total ?? r.body?.results?.length} (${r.ms} ms)`;
    /** A good answer with nothing missing. The first call may wake the function up; the next one is the one that is timed. */
    const good = async (who: Awaited<ReturnType<typeof signInAs>>, what: string, path: string): Promise<any> => {
      await who('GET', path);
      const r = await who('GET', path);
      testInfo.annotations.push({ type: 'time', description: `${what}: ${tell(r)}` });
      expect([r.status, r.body?.missing], `${what}: ${tell(r)}`).toEqual([200, []]);
      expect(r.ms, `${what}: under three seconds`).toBeLessThan(3000);
      return r.body;
    };
    const [NEEDS_YOU, SEARCH] = ['/v1/phone/needs-you', '/v1/phone/search?q='];

    // A Recruiter of company A: documents, offers, proposals, feedback, change requests; people, candidates, roles.
    const recruiter = await signInAs('E2E_HR');
    const list = await good(recruiter, 'what needs a Recruiter', NEEDS_YOU);
    expect([list.can.recruiter, list.modules.includes('recruitment')], 'asked as a Recruiter of a company with Recruitment').toEqual([true, true]);
    expect(list.items.length).toBe(Math.min(list.total, 100));
    await expect(async () => {
      const [mine, theirs] = [await recruiter('GET', NEEDS_YOU), await recruiter('GET', '/v1/verifications?waiting=true', undefined, docsApi)];
      expect(theirs.status, `the web's list answers on the documents API: ${theirs.status}`).toBe(200);
      const wanted = theirs.body.items.map((d: any) => d.document_id).sort();
      const got = mine.body.items.filter((x: any) => x.kind === 'document').map((x: any) => x.id).sort();
      if (mine.body.total <= 100) expect(got.length === wanted.length && got.every((x: string, i: number) => x === wanted[i]), `the documents of the web's list: ${got.length} and ${wanted.length}`).toBe(true);
    }, 'other tests work on the same company').toPass({ timeout: 60_000 });
    const found = await good(recruiter, 'a search by a Recruiter', `${SEARCH}seed`);
    expect(found.results.some((x: any) => x.kind === 'candidate'), 'the seeded candidates are found').toBe(true);

    // HR of a company with a help desk: an employee asks, HR sees it and finds it; the other companies do not.
    const hr = await signInAs('E2E_HR_FACTORY');
    const packer = await signInAs('E2E_EMP_FACTORY');
    const shop = await signInAs('E2E_HR_SHOP');
    const stamp = Date.now().toString(36);
    const title = `NH-545 check ${stamp}`;
    const form = await packer('GET', '/v1/help-desk/ask-form');
    const sent = await packer('POST', '/v1/help-desk/questions', { request_id: `nh545-${stamp}-ask`, words: `${title}\nMade by the check on the test system. It is closed again at the end.`, topic_id: '', seen: form.body?.none?.seen });
    expect(sent.status, 'the question is sent').toBe(201);
    const id = String(sent.body.id);
    let broke: unknown;
    try {
      // The list runs a moment behind.
      await expect(async () => {
        const r = await hr('GET', `${SEARCH}${stamp}`);
        expect([r.status, r.body?.missing, r.body?.results]).toEqual([200, [], [expect.objectContaining({ kind: 'question', id, title, topic: null, from: expect.any(String) })]]);
      }).toPass({ timeout: 45_000 });
      const desk = await good(hr, 'what needs HR with a help desk', NEEDS_YOU);
      expect(desk.modules).toContain('help_desk');
      if (desk.total <= 100) expect(desk.items.filter((x: any) => x.id === id).map((x: any) => [x.kind, x.title])).toEqual([['question', title]]);
      await good(hr, 'a search by HR with a help desk', `${SEARCH}${stamp}`);
      for (const [who, name] of [[shop, 'HR of the shop'], [recruiter, 'HR of company A']] as const) for (const path of [NEEDS_YOU, `${SEARCH}${stamp}`]) {
        const r = await who('GET', path);
        expect([r.status, JSON.stringify(r.body).includes(id) || JSON.stringify(r.body).includes(stamp)], `${name} never sees it: ${tell(r)}`).toEqual([200, false]);
      }
      const refused = [await packer('GET', NEEDS_YOU), await packer('GET', `${SEARCH}${stamp}`)];
      expect(refused.map((r) => r.status), 'an employee may not ask').toEqual([403, 403]);
    } catch (e) { broke = e; }
    // Answered and closed whatever happened above. The first thing that went wrong is the one reported.
    const at = `/v1/help-desk/hr/questions/${id}`;
    const opened = await hr('GET', at);
    await hr('POST', `${at}/reply`, { request_id: `nh545-${stamp}-reply`, version: opened.body?.version, words: 'The check is done.' });
    const now = await packer('GET', `/v1/help-desk/questions/${id}`);
    const done = await packer('POST', `/v1/help-desk/questions/${id}/outcome`, { request_id: `nh545-${stamp}-done`, outcome: 'sorted', version: now.body?.version });
    if (broke) throw broke;
    expect([done.status, done.body?.state], 'the question of the check is closed').toEqual([200, 'CLOSED']);
  });
});
