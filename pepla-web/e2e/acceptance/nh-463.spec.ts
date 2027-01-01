import { ON_DEV, expect, test } from './support/fixtures';
import { item as fileItem, question } from './support/nh-458/world';
import {
  A, B, DESK, DOCX, MB10, NOW, PDF, WHO, asked, bodyOf, create, dbWrites, doc, everything, fileBytes, getOne, hrFile, itemRow, itemWordRows, keyOf, linkCalls, list, open, play, publish, put, search, staffFile, unpublish, byTopic, check,
  readies, ready, s3, at, VERSIONS, searchRowsOf, searchedText, statusOf, story, upload, uploadRow, versionRows,
  type Played, type Ready, type Step,
} from './support/nh-463/desk';
import { word } from './support/nh-463/word';
import { check as checkFiles, said } from './support/nh-463/world';
import { policy } from './support/nh-463/pdf';
import { devEmployeesApi, watchIdToken } from './support/nh-411/company-name';
import { signOutInApp } from './support/nh-459/world';

/**
 * NH-463 (HD-06, red), second part: HR asks for an upload link, saves a checked document as a draft or publishes it, replaces it with a new version, and
 * staff find it by the words inside and open its file. Spec onboarding-cards/specs/NH-463.md, sections 2 to 4 and AC-1, AC-9 to AC-13; AC-17 is the one dev
 * test at the end. The pages (AC-14 to AC-16) are in nh-463-page.spec.ts, the safety check (AC-2 to AC-8) in nh-463-check.spec.ts. What these tests pin
 * beyond the spec is in cards/nh-463.md (T-463.20 on).
 *
 * The real helpDeskHr and helpDeskMe run in a plain Node process against nh-458's stand-in AWS, which refuses whatever each function's own role would
 * refuse, with the tables and the file store kept between the steps of a story. A checked upload is laid down as spec section 3 says the check leaves
 * it (support/nh-463/desk.ts, `ready`), so these tests hold for any safety check.
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs the functions, with no browser.');
const DAY = 86_400_000;
const later = (ms: number): string => new Date(Date.parse(NOW) + ms).toISOString();
const SECRET_WORDS = ['Leave policy', 'marigold', 'Marigold', 'Twenty one days', 'Zanele', 'help-desk/ten_', 'help-desk-incoming/', 'fil_', 'upl_'];

/** What holds for every answer. `secret`: words that may be in no log line. */
function always(results: Played[], secret: string[] = []): void {
  const bad: string[] = [];
  const look = (r: Played, i: number): void => {
    const code = r.value?.statusCode;
    const text = String(r.value?.body ?? '');
    if (code !== undefined && Object.entries(r.value.headers ?? {}).find(([k]) => k.toLowerCase() === 'cache-control')?.[1] !== 'no-store') bad.push(`${i}: no "no-store" on ${code}`);
    for (const c of r.calls) {
      if ((c as { ai?: boolean }).ai || c.service === 'network') bad.push(`${i}: called ${c.service} ${c.op}`);
      if (c.error === 'AccessDeniedException' && !/link:|GetObject/.test(c.op)) bad.push(`${i}: the role refuses ${c.op} ${JSON.stringify(c.input).slice(0, 300)}`);
      if (/Delete/.test(c.op)) bad.push(`${i}: deletes: ${c.op}`);
    }
    if (code >= 400 && dbWrites(r).some((c) => !c.error)) bad.push(`${i}: a refused call (${code}) wrote`);
    if (/"(key|file_id|maker_sub|used_by|words_bytes|rev)"|help-desk\/ten_|fil_[A-Za-z0-9]/.test(text.replace(/"url":"[^"]*"/g, '""'))) bad.push(`${i}: an answer carries a key or a server-only field: ${text.slice(0, 300)}`);
    if (!/hr\/uploads$/.test(String((r.calls[0] as unknown as { input?: { url?: string } })?.input?.url ?? '')) && /"upload_id":/.test(text) && !/"expires_in":900/.test(text)) bad.push(`${i}: an answer other than the upload link carries the upload id: ${text.slice(0, 300)}`);
    for (const l of r.lines) for (const m of [...SECRET_WORDS, ...secret]) if (l.text.includes(m)) bad.push(`${i}: a log line holds "${m}": ${l.text.slice(0, 200)}`);
    if (r.crossed) look(r.crossed, i);
  };
  results.forEach(look);
  expect([...new Set(bad)], 'what holds for every answer').toEqual([]);
}
const statuses = (r: Played[]): (number | string)[] => r.map(statusOf);
const idOf = (r: Played | undefined): string => String(bodyOf(r!)?.id);
/** The file a story's file store holds now. */
const fileAt = (r: Played, key: string) => r.files[key];
const tag = (r: Played, key: string) => fileAt(r, key)?.tag ?? null;
const uploadRows = (r: Played, tenant = A) => r.rows.filter((x) => x.pk === `TENANT#${tenant}#UPLOADS` && /^UP#[^#]+$/.test(String(x.sk)));
/** The one file a call was given a link to, and how. */
const linked = (r: Played) => { const l = linkCalls(r); return l.length === 1 ? l[0].input : { count: l.length }; };
const fileIn = (want: Ready) => ({ name: want.name ?? (want.type === DOCX ? 'Leave policy 2027.docx' : 'Leave policy 2027.pdf'), type: want.type ?? PDF, size: fileBytes(want.id).length });

// ================================================================================================ AC-1

test.describe('AC-1 Upload link', () => {
  test('HR gets a link for exactly the type and size sent, into the incoming folder of the token\'s company; the row is written as spec section 3 says', () => {
    once();
    const cases = [asked(), asked({ name: 'Leave policy.PDF', size: 1 }), asked({ name: 'Code of conduct.docx', type: DOCX, size: MB10 }), asked({ name: 'Grievance.DocX', type: DOCX, size: 2048 }), asked({ name: `${'x'.repeat(196)}.pdf` })];
    const r = play([...cases.map((b) => upload(b)), upload(asked(), WHO.hrB)]);
    expect(statuses(r)).toEqual([201, 201, 201, 201, 201, 201]);
    cases.forEach((b, i) => {
      const a = bodyOf(r[i]!);
      expect(Object.keys(a).sort(), `${i}: the answer`).toEqual(['expires_in', 'headers', 'upload_id', 'url']);
      expect(a.upload_id, `${i}: the id`).toMatch(/^upl_[A-Za-z0-9_-]{8,60}$/);
      expect(a.expires_in).toBe(900);
      expect(Object.fromEntries(Object.entries(a.headers).map(([k, v]) => [k.toLowerCase(), v])), `${i}: the page sends the file with this type`).toEqual({ 'content-type': b['type'] });
      expect(linked(r[i]!), `${i}: the link`).toMatchObject({ Bucket: 'test-uploads', Key: `help-desk-incoming/${A}/${a.upload_id}`, ContentType: b['type'], ContentLength: b['size'] });
      expect(linkCalls(r[i]!)[0].op).toBe('link:PutObject');
      // Lock check F-1: a type and size bind the upload only when they are signed; unsigned, any type or size could be put through the link.
      expect(linkCalls(r[i]!)[0].options, `${i}: 15 minutes, signing content-type and content-length`).toMatchObject({ expiresIn: 900, signableHeaders: expect.arrayContaining(['content-length', 'content-type']) });
      expect(String(a.url), `${i}: the link names no file name`).not.toContain(String(b['name']).slice(0, 10));
      const row = uploadRow(r[i]!, a.upload_id);
      expect(row, `${i}: the upload's row`).toMatchObject({ tenant_id: A, upload_id: a.upload_id, maker_sub: WHO.hr.sub, for: 'document', name: b['name'], type: b['type'], size: b['size'], state: 'WAITING', created_at: NOW, expires_at: Date.parse(NOW) / 1000 + 86_400 });
      expect(Number.isInteger(row.expires_at), 'whole seconds').toBe(true);
      expect(['file', 'code', 'used_by', 'parts'].filter((k) => row[k] !== undefined), `${i}: nothing more yet`).toEqual([]);
      expect(dbWrites(r[i]!).filter((c) => !c.error), `${i}: one write`).toHaveLength(1);
      expect(s3(r[i]!).filter((c) => !String(c.op).startsWith('link:')), `${i}: nothing is put in the store by the server`).toEqual([]);
    });
    const b = bodyOf(r[5]!);
    expect(linked(r[5]!), "company B's HR: B's folder").toMatchObject({ Key: `help-desk-incoming/${B}/${b.upload_id}` });
    expect(uploadRow(r[5]!, b.upload_id, B)).toMatchObject({ tenant_id: B, maker_sub: WHO.hrB.sub });
    expect(uploadRow(r[5]!, b.upload_id, A), 'nothing in A').toBeUndefined();
    always(r);
  });

  test('every rule of section 4 refused with its field, nothing written', () => {
    once();
    const RULES: [string, Record<string, unknown>, string[]][] = [
      ['no for', { for: undefined }, ['for']], ['for: item', { for: 'item' }, ['for']], ['for: Document', { for: 'Document' }, ['for']], ['for: a number', { for: 3 }, ['for']],
      ['no request id', { request_id: undefined }, ['request_id']], ['a short request id', { request_id: 'abc' }, ['request_id']], ['a request id with a space', { request_id: 'abc def ghi' }, ['request_id']],
      ['no name', { name: undefined }, ['name']], ['an empty name', { name: '' }, ['name']], ['a name of 201', { name: `${'x'.repeat(197)}.pdf` }, ['name']], ['a name with a bell', { name: 'Leave\u0007.pdf' }, ['name']],
      ['a name with a line break', { name: 'Leave\n.pdf' }, ['name']], ['a hidden character', { name: 'Leave\u200b.pdf' }, ['name']], ['a right-to-left mark', { name: 'Leave\u202efdp.pdf' }, ['name']],
      ['no ending', { name: 'Leave policy' }, ['name']], ['.doc', { name: 'Leave.doc', type: DOCX }, ['name']], ['.pdf.exe', { name: 'Leave.pdf.exe' }, ['name']], ['a number', { name: 12 }, ['name']],
      ['.pdf sent as Word', { name: 'Leave.pdf', type: DOCX }, ['name', 'type']], ['.docx sent as PDF', { name: 'Leave.docx', type: PDF }, ['name', 'type']],
      ['no type', { type: undefined }, ['type']], ['old Word', { name: 'Leave.doc', type: 'application/msword' }, ['type']], ['text', { type: 'text/plain' }, ['type']], ['PDF in capitals', { type: 'APPLICATION/PDF' }, ['type']],
      ['no size', { size: undefined }, ['size']], ['size 0', { size: 0 }, ['size']], ['size -1', { size: -1 }, ['size']], ['size 1.5', { size: 1.5 }, ['size']], ['size as text', { size: '1024' }, ['size']],
      ['one byte over 10 MB', { size: MB10 + 1 }, ['size']],
    ];
    const r = play(RULES.map(([, more]) => upload(asked(more))));
    const seen = RULES.map(([what, , fields], i) => {
      const a = bodyOf(r[i]!);
      const ok = statusOf(r[i]!) === 400 && a?.error === 'INVALID_FIELD' && fields.includes(a.field) && Object.keys(a).length === 2;
      return ok && !dbWrites(r[i]!).length && !linkCalls(r[i]!).length ? 'refused' : `${what}: ${statusOf(r[i]!)} ${JSON.stringify(a)}, ${dbWrites(r[i]!).length} writes, ${linkCalls(r[i]!).length} links`;
    });
    expect(seen.filter((s) => s !== 'refused')).toEqual([]);
    expect(r.flatMap((x) => uploadRows(x)), 'no row anywhere').toEqual([]);
    always(r);
  });

  test('sent twice: one row and a fresh link; other content, a used or a day-old request: 409; each person and each company has their own', () => {
    once();
    const first = asked({ request_id: 'req-463-twice-01' });
    const r = play([
      upload(first), upload(first, WHO.hr, { now: later(60_000) }), upload({ ...first, size: 31_745 }), upload({ ...first, name: 'Other.pdf' }), upload({ ...first, name: 'Leave policy 2027.docx', type: DOCX }),
      upload(first, WHO.hr2), upload(first, WHO.hrB), upload(first, WHO.hr, { now: later(DAY) }),
    ]);
    expect(statuses(r)).toEqual([201, 200, 409, 409, 409, 201, 201, 409]);
    const id = bodyOf(r[0]!).upload_id;
    expect(bodyOf(r[1]!), 'the same upload, a link again').toMatchObject({ upload_id: id, expires_in: 900 });
    expect(linked(r[1]!)).toMatchObject({ Key: `help-desk-incoming/${A}/${id}`, ContentType: PDF, ContentLength: 31_744 });
    expect(linkCalls(r[1]!)[0].options, 'the link again is signed the same way').toMatchObject({ expiresIn: 900, signableHeaders: expect.arrayContaining(['content-length', 'content-type']) });
    for (const i of [2, 3, 4, 7]) {
      expect(bodyOf(r[i]!), `${i}`).toEqual({ error: 'REQUEST_USED' });
      expect([dbWrites(r[i]!).filter((c) => !c.error).length, linkCalls(r[i]!).length], `${i}: nothing written, no link`).toEqual([0, 0]);
    }
    expect(uploadRows(r[4]!), 'one row after four sends').toHaveLength(1);
    expect(uploadRow(r[4]!, id), 'the first content stays').toMatchObject({ name: first['name'], size: 31_744, created_at: NOW });
    expect([bodyOf(r[5]!).upload_id, bodyOf(r[6]!).upload_id].filter((x) => x === id), 'another person, another company: another upload').toEqual([]);
    expect(uploadRows(r[7]!, A), 'A: the first and the other person\'s').toHaveLength(2);
    always(r);
  });

  test('a request id whose upload has been checked, or refused, is used', () => {
    once();
    const first = asked({ request_id: 'req-463-used-001' });
    const { upload_id: id } = bodyOf(play([upload(first)])[0]!);
    for (const state of ['READY', 'REFUSED']) {
      const row = { ...ready({ id, state }).rows[0]!, name: first['name'], size: first['size'] };
      const r = play([upload(first)], [...DESK, row]);
      expect([statusOf(r[0]!), bodyOf(r[0]!)], state).toEqual([409, { error: 'REQUEST_USED' }]);
      expect(uploadRow(r[0]!, id).state, state).toBe(state);
      always(r);
    }
  });

  // Child lock nh-463.6 (NH-468, HD-11): a reply upload gets its link now, and leaves one row for "reply" with its question.
  test('a reply gets its link and leaves one upload row with its question', () => {
    once();
    const q = question(A, 'q-1');
    const r = play([upload(asked({ for: 'reply', question_id: 'q-1' }))], [...DESK, ...q]);
    expect(r.map((x) => statusOf(x))).toEqual([201]);
    const mine = r[0]!.rows.filter((x) => x.pk === `TENANT#${A}#UPLOADS` && String(x['upload_id'] ?? '').length === 30);
    expect(mine.map((x) => [x['for'], x['question_id'], x['state']])).toEqual([['reply', 'q-1', 'WAITING']]);
    always(r);
  });

  test('who may ask is unchanged: only HR, of a company with the help desk, not while paused', () => {
    once();
    const r = play([WHO.emp, WHO.manager, WHO.admin, WHO.named, WHO.paused].map((by) => upload(asked(), by)));
    expect(statuses(r)).toEqual([403, 403, 403, 403, 403]);
    expect(r.flatMap((x) => dbWrites(x))).toEqual([]);
    always(r);
  });
});

// ================================================================================================ AC-9

/** The upload's words, as the check left them, in order of part. */
const uploadWordsOf = (r: Played, id: string, tenant = A) => r.rows.filter((x) => x.pk === `TENANT#${tenant}#UPLOADS` && String(x.sk).startsWith(`UP#${id}#`)).sort((a, b) => Number(a['part']) - Number(b['part']));
const draftText = (r: Played, item: string) => itemWordRows(r, item).sort((a, b) => Number(a.part) - Number(b.part)).map((x) => x.words?.gz ?? '').join('');
const at3 = (id: string): Step => at(VERSIONS, WHO.hr, { id });
const LEAVE = { id: 'upl_leave0001', words: ['Twenty one days of leave a year.\fAsk before seven in the morning.', '\fThe marigold rule: one week at a time.'] } satisfies Ready;

test.describe('AC-9 Saving', () => {
  for (const what of ['a draft', 'published'] as const) {
    test(`${what}: the right rows, the file marked kept before the one transaction, and no key or file id in any answer`, () => {
      once();
      const rid = `req-463-ac9-${what === 'a draft' ? 'd' : 'p'}`;
      const id = idOf(story([create(doc(LEAVE.id), WHO.hr, {}, rid)], LEAVE)[0]);
      const steps: Step[] = [create(doc(LEAVE.id), WHO.hr, {}, rid), ...(what === 'published' ? [publish(id, 1)] : []), getOne(id), list(), at3(id)];
      const r = story(steps, LEAVE);
      const made = r[0]!;
      expect(statuses(r)).toEqual(what === 'published' ? [201, 200, 200, 200, 200] : [201, 200, 200, 200]);
      const file = { ...fileIn(LEAVE), pages: 3, has_words: true };
      expect(bodyOf(made), 'the answer').toEqual({ id, kind: 'document', title: 'Leave policy', file, topic_id: 'leave', audience: { kind: 'all' }, review_on: doc(undefined)['review_on'], state: 'DRAFT', version: 1, published_version: null, confirmed_at: null, confirmed_by_name: null, searchable: true });
      const key = keyOf(LEAVE);
      expect(itemRow(made, id), 'the item row').toMatchObject({ kind: 'document', state: 'DRAFT', version: 1, file: { ...file, key, file_id: key.split('/').pop() } });
      const [v1] = versionRows(made, id);
      expect(v1, 'version 1 keeps the file and the upload').toMatchObject({ version: 1, kind: 'document', file: { ...file, key }, upload_id: LEAVE.id });
      expect(['words', 'summary', 'url'].filter((k) => v1[k] !== undefined && v1[k] !== null)).toEqual([]);
      expect(draftText(made, id), 'the draft\'s words, under the item').toBe(LEAVE.words.join(''));
      expect(itemWordRows(made, id).map((x) => [x.part, x.first_page, x.tenant_id]), 'numbered, with the page of their first word').toEqual([[1, 1, A], [2, 3, A]]);
      expect(itemWordRows(made, id).some((x) => x.expires_at !== undefined), 'the item\'s words do not go away by themselves').toBe(false);
      expect(searchRowsOf(made, id), 'a draft is not searched').toEqual([]);
      expect(uploadRow(made, LEAVE.id).used_by, 'the upload is used').toBe(id);
      expect(tag(made, key), 'the file is kept').toBe('helpdesk=kept');
      const order = made.calls.filter((c) => !c.error && (c.op === 'PutObjectTagging' || (c.write && c.service === 'dynamodb'))).map((c) => c.op);
      expect(order, 'the mark first, then one transaction').toEqual(['PutObjectTagging', 'TransactWriteItems']);
      if (what === 'published') {
        expect(bodyOf(r[1]!)).toMatchObject({ state: 'PUBLISHED', file });
        expect(searchedText(r[1]!, id), 'published: its words are searched').toBe(LEAVE.words.join(''));
        expect(searchRowsOf(r[1]!, id).map((x) => [x.part ?? Number(x.sk.split('#').pop()), x.first_page, x.version]), 'in two parts with their page').toEqual([[1, 1, 1], [2, 3, 1]]);
        expect(itemRow(r[1]!, id)).toMatchObject({ search_parts: 2, file: { key } });
      }
      const read = r.at(-3)!;
      expect(bodyOf(read), 'read back').toEqual({ ...bodyOf(made), ...(what === 'published' ? bodyOf(r[1]!) : {}) });
      expect(bodyOf(r.at(-2)!).items[0], 'listed with its file').toMatchObject({ id, kind: 'document', file });
      expect(bodyOf(r.at(-2)!).counts.document, 'counted as a document').toBe(1);
      expect(bodyOf(r.at(-1)!).versions[0], 'its versions carry the file').toMatchObject({ version: 1, kind: 'document', file });
      always(r);
    });
  }

  test('every upload that may not be used: refused on upload_id, nothing saved, nothing marked', () => {
    once();
    const NOT: [string, Ready, string?][] = [
      ['another person\'s', { id: 'upl_hr2_00001', by: WHO.hr2 }], ['another company\'s', { id: 'upl_b_000001', tenant: B }], ['not checked', { id: 'upl_wait_0001', state: 'WAITING' }],
      ['refused', { id: 'upl_refd_0001', state: 'REFUSED' }], ['a day old', { id: 'upl_old_00001', created: later(-DAY) }], ['used', { id: 'upl_used_0001', usedBy: 'itm_other' }],
      ['for a reply', { id: 'upl_reply_001', forWhat: 'reply' }], ['for a sheet', { id: 'upl_sheet_001', forWhat: 'sheet' }], ['not there', { id: 'upl_none_0001' }, 'upl_nothere01'],
    ];
    const u = readies(...NOT.map(([, x]) => x));
    const r = play(NOT.map(([, x, other]) => create(doc(other ?? x.id))), [...DESK, ...u.rows], u.files);
    const seen = NOT.map(([what], i) => (statusOf(r[i]!) === 400 && everything(bodyOf(r[i]!)) === everything({ error: 'INVALID_ITEM', problems: [{ field: 'upload_id', code: 'INVALID' }] }) && !dbWrites(r[i]!).length && !r[i]!.calls.some((c) => c.op === 'PutObjectTagging')
      ? 'refused' : `${what}: ${statusOf(r[i]!)} ${JSON.stringify(bodyOf(r[i]!))}, writes ${dbWrites(r[i]!).map((c) => c.op).join(', ')}`));
    expect(seen.filter((s) => s !== 'refused')).toEqual([]);
    for (const [, x] of NOT) if (!x.noFile && x.state === undefined) expect(tag(r.at(-1)!, keyOf(x)), x.id).toBe('helpdesk=unused');
    expect(r.at(-1)!.rows.filter((x) => String(x.pk).endsWith('#ITEMS'))).toEqual([]);
    const fresh = readies({ id: 'upl_ok_000001' }, { id: 'upl_23h_000001', created: later(-DAY + 60_000) });
    const yes = play([create(doc('upl_ok_000001')), create(doc('upl_23h_000001')), create(doc(undefined)), create(doc(''))], [...DESK, ...fresh.rows], fresh.files);
    expect(statuses(yes), 'under a day old is fine; none is required').toEqual([201, 201, 400, 400]);
    for (const x of yes.slice(2)) expect(bodyOf(x).problems).toContainEqual({ field: 'upload_id', code: 'REQUIRED' });
    always([...r, ...yes]);
  });

  test('a change names a new upload by the same rules; leaving upload_id out keeps the file; words, a summary or an address are refused', () => {
    once();
    const u = readies(LEAVE, { id: 'upl_hr2_00002', by: WHO.hr2 }, { id: 'upl_next_0001', words: ['The new marigold rule.'] });
    const id = idOf(play([create(doc(LEAVE.id), WHO.hr, {}, 'req-463-ac9-chg')], [...DESK, ...u.rows], u.files)[0]);
    const r = play([
      create(doc(LEAVE.id), WHO.hr, {}, 'req-463-ac9-chg'), put(id, 1, doc('upl_hr2_00002')), put(id, 1, doc(undefined, { title: 'Leave policy 2027' })),
      put(id, 2, doc(undefined, { words: 'Some words' })), put(id, 2, doc(undefined, { url: 'https://a.example/' })), create(doc(LEAVE.id, { summary: 'A line' })), put(id, 2, { ...doc(undefined), kind: 'article', words: 'x' }),
    ], [...DESK, ...u.rows], u.files);
    expect(statuses(r)).toEqual([201, 400, 200, 400, 400, 400, 400]);
    expect(bodyOf(r[1]!).problems).toEqual([{ field: 'upload_id', code: 'INVALID' }]);
    expect(bodyOf(r[2]!), 'no upload named: the same file').toMatchObject({ version: 2, title: 'Leave policy 2027', file: { ...fileIn(LEAVE), has_words: true } });
    expect(versionRows(r[2]!, id).map((v) => v.upload_id), 'both versions hold the first upload').toEqual([LEAVE.id, LEAVE.id]);
    for (const [i, field] of [[3, 'words'], [4, 'url'], [5, 'summary'], [6, 'kind']] as const) expect(bodyOf(r[i]!).problems.map((p: { field: string }) => p.field), String(i)).toContain(field);
    always(r);
  });

  test('if marking fails nothing is saved; only a clear "no such file" is a refusal', () => {
    once();
    const gone = { ...LEAVE, id: 'upl_gone_0001', noFile: true };
    for (const [what, more, want] of [['a store fault', { failFile: { op: 'PutObjectTagging', name: 'InternalError' } }, 'threw'], ['access denied', { failFile: { op: 'PutObjectTagging', name: 'AccessDenied' } }, 'threw'], ['no such file', {}, 400]] as const) {
      const x = what === 'no such file' ? gone : LEAVE;
      const r = story([create(doc(x.id), WHO.hr, more as Partial<Step>)], x);
      expect(String(statusOf(r[0]!)).startsWith(String(want)), `${what}: ${statusOf(r[0]!)}`).toBe(true);
      if (want === 400) expect(bodyOf(r[0]!).problems).toEqual([{ field: 'upload_id', code: 'INVALID' }]);
      expect(dbWrites(r[0]!).filter((c) => !c.error), `${what}: nothing saved`).toEqual([]);
      expect(r[0]!.rows.filter((row) => String(row.pk).includes('#ITEM')), `${what}: no item`).toEqual([]);
      expect(uploadRow(r[0]!, x.id).used_by, `${what}: the upload is not used`).toBeUndefined();
    }
  });

  test('the transaction fails: nothing of it is saved, the file stays marked, the upload can be used again', () => {
    once();
    const r = story([create(doc(LEAVE.id), WHO.hr, { fail: { op: 'TransactWriteItems' } }), create(doc(LEAVE.id))], LEAVE);
    expect(String(statusOf(r[0]!))).toMatch(/^threw/);
    expect(r[0]!.rows.filter((row) => String(row.pk).includes('#ITEM'))).toEqual([]);
    expect(uploadRow(r[0]!, LEAVE.id).used_by).toBeUndefined();
    expect(tag(r[0]!, keyOf(LEAVE)), 'the other order could lose a published file').toBe('helpdesk=kept');
    expect(statusOf(r[1]!), 'the next try is saved').toBe(201);
  });

  test('the same request twice: one document, also after the upload\'s row is gone; a PUT naming the upload already on the latest version changes nothing', () => {
    once();
    const rid = 'req-463-ac9-rep1';
    const first = story([create(doc(LEAVE.id), WHO.hr, {}, rid)], LEAVE);
    const id = idOf(first[0]);
    const gone = [{ pk: `TENANT#${A}#UPLOADS`, sk: `UP#${LEAVE.id}` }, ...LEAVE.words.map((_w, i) => ({ pk: `TENANT#${A}#UPLOADS`, sk: `UP#${LEAVE.id}#WORDS#${i + 1}` }))];
    const r = story([
      create(doc(LEAVE.id), WHO.hr, {}, rid), create(doc(LEAVE.id), WHO.hr, { now: later(60_000) }, rid), create(doc(LEAVE.id), WHO.hr, { now: later(3 * DAY), remove: gone }, rid),
      put(id, 1, doc(LEAVE.id), WHO.hr, { now: later(3 * DAY) }), create(doc(LEAVE.id, { title: 'Another title' }), WHO.hr, { now: later(3 * DAY) }, rid), create(doc(LEAVE.id), WHO.hr, { now: later(3 * DAY) }),
    ], LEAVE);
    expect(statuses(r)).toEqual([201, 200, 200, 200, 409, 400]);
    expect([idOf(r[1]), idOf(r[2]), idOf(r[3])], 'one document').toEqual([id, id, id]);
    expect(bodyOf(r[3]!), 'no change').toMatchObject({ version: 1, file: { has_words: true } });
    expect(bodyOf(r[4]!)).toMatchObject({ error: 'REQUEST_USED', id });
    expect(r.at(-1)!.rows.filter((x) => String(x.pk).endsWith('#ITEMS')), 'one item').toHaveLength(1);
    for (const x of r.slice(1, 4)) expect(dbWrites(x).filter((c) => !c.error), 'a repeat writes nothing').toEqual([]);
    always(r);
  });

  test('fewer word rows than the upload says: a fault, nothing saved; rows past one page of reads are all read', () => {
    once();
    const BIG = { id: 'upl_many_0001', words: Array.from({ length: 12 }, (_x, i) => `Part ${i + 1} words.`) } satisfies Ready;
    const half = ready(BIG);
    const lost = half.rows.filter((x) => x.sk !== `UP#${BIG.id}#WORDS#7`);
    const r = play([create(doc(BIG.id))], [...DESK, ...lost], half.files);
    expect(String(statusOf(r[0]!))).toMatch(/^threw/);
    expect(dbWrites(r[0]!).filter((c) => !c.error)).toEqual([]);
    expect(tag(r[0]!, keyOf(BIG)), 'read before marking').toBe('helpdesk=unused');
    const paged = play([{ ...create(doc(BIG.id)), pageSize: 2 }], [...DESK, ...half.rows], half.files);
    expect(statusOf(paged[0]!), 'read to the end, two rows a page').toBe(201);
    expect(draftText(paged[0]!, idOf(paged[0])), 'in the order of their number').toBe(BIG.words.join(''));
  });
  test('a draft that has lost a word row: publishing it is a fault and staff find nothing of it', () => {
    once();
    const THREE = { id: 'upl_three_001', words: ['Part one on the oriole. ', 'Part two on the bunting. ', 'Part three on the wagtail.'] } satisfies Ready;
    const rid = 'req-463-lost-row';
    const made = story([create(doc(THREE.id), WHO.hr, {}, rid)], THREE);
    const id = idOf(made[0]);
    const rows = itemWordRows(made[0]!, id).sort((a, b) => Number(a.part) - Number(b.part));
    expect(rows, 'the draft keeps three word rows').toHaveLength(3);
    const gone = { pk: rows[1].pk, sk: rows[1].sk };
    const r = story([create(doc(THREE.id), WHO.hr, {}, rid), { ...publish(id, 1), remove: [gone] }, search('bunting', WHO.packing), search('oriole', WHO.packing)], THREE);
    expect(String(statusOf(r[1]!))).toMatch(/^threw/);
    expect(searchRowsOf(r[1]!, id), 'no search row written').toEqual([]);
    expect([found(r[2]!), found(r[3]!)], 'staff find nothing').toEqual([[], []]);
    expect(r[3]!.rows.find((x) => x.pk === `TENANT#${A}#ITEMS` && String(x.sk).includes(id)), 'still a draft').toMatchObject({ state: 'DRAFT' });
  });
});

// ================================================================================================ AC-10

/** Makes a document from an upload and publishes it; the story then goes on with the item's id. */
function published(first: Ready, then: (id: string) => Step[], more: Ready[] = [], rid = `req-463-pub-${first.id.slice(-6)}`): { id: string; r: Played[] } {
  const id = idOf(story([create(doc(first.id), WHO.hr, {}, rid)], first, ...more)[0]);
  return { id, r: story([create(doc(first.id), WHO.hr, {}, rid), publish(id, 1), ...then(id)], first, ...more) };
}
const keyIn = (r: Played) => String(linked(r).Key ?? '');
const found = (r: Played) => (bodyOf(r)?.items ?? []).map((x: { id: string }) => x.id);
const OLD = { id: 'upl_v1_000001', words: ['The heron rule for leave.'] } satisfies Ready;
const NEW = { id: 'upl_v2_000001', words: ['The egret rule for leave.'] } satisfies Ready;

test.describe('AC-10 A new version', () => {
  test('staff keep the old file and words until HR publishes the new; then only the new; HR can still open version 1', () => {
    once();
    const p = WHO.packing;
    const { id, r } = published(OLD, (i) => [
      put(i, 1, doc(NEW.id)), search('egret', p), search('heron', p), staffFile(i, p), open(i, p), hrFile(i), hrFile(i, { version: '1' }), getOne(i),
      publish(i, 2), search('egret', p), search('heron', p), staffFile(i, p), open(i, p), hrFile(i, { version: '1' }), hrFile(i, { version: '2' }), hrFile(i),
      hrFile(i, { version: '3' }), hrFile(i, { version: 'one' }), hrFile(i, { version: '0' }), hrFile(i, { version: '-1' }),
    ], [NEW]);
    expect(statuses(r)).toEqual([201, 200, 200, 200, 200, 200, 200, 200, 200, 200, 200, 200, 200, 200, 200, 200, 200, 200, 404, 400, 400, 400]);
    const [, , saved, egret1, heron1, file1, open1, hrLatest, hrOne, read1, , egret2, heron2, file2, open2, hrOne2, hrTwo, hrLatest2] = r as Played[];
    expect(bodyOf(saved!), 'the change waits').toMatchObject({ state: 'PUBLISHED', version: 2, published_version: 1 });
    expect([found(egret1!), found(heron1!)], 'before publishing: only the old words').toEqual([[], [id]]);
    expect(keyIn(file1!), 'staff: the old file').toBe(keyOf(OLD));
    expect(bodyOf(open1!).file, 'staff read the old one').toMatchObject({ has_words: true });
    expect([keyIn(hrLatest!), keyIn(hrOne!)], 'HR: the latest, and version 1 when asked').toEqual([keyOf(NEW), keyOf(OLD)]);
    expect(bodyOf(read1!), 'HR sees the waiting version').toMatchObject({ version: 2, file: { name: fileIn(NEW).name } });
    expect([found(egret2!), found(heron2!)], 'after publishing: only the new words').toEqual([[id], []]);
    expect([keyIn(file2!), keyIn(hrOne2!), keyIn(hrTwo!), keyIn(hrLatest2!)], 'staff: the new file; HR: version 1 is still there').toEqual([keyOf(NEW), keyOf(OLD), keyOf(NEW), keyOf(NEW)]);
    expect(bodyOf(open2!).file).toEqual({ ...fileIn(NEW), pages: 1, has_words: true });
    expect(r.at(-1)!.files[keyOf(OLD)], 'the old file is never thrown away').toMatchObject({ tag: 'helpdesk=kept' });
    expect(r.at(-1)!.rows.filter((x) => x.pk === `TENANT#${A}#ITEMS`), 'the same document').toHaveLength(1);
    for (const x of r.slice(-3)) expect(bodyOf(x)).toEqual({ error: 'BAD_QUERY' });
    always(r);
  });

  test('a version with fewer parts leaves no old words; taking off leaves none', () => {
    once();
    const p = WHO.packing;
    const MANY = { id: 'upl_many_0002', words: ['First part about the kestrel. ', 'Second part about the plover. ', 'Third part about the curlew.'] } satisfies Ready;
    const ONE = { id: 'upl_one_00002', words: ['Only one part about the avocet.'] } satisfies Ready;
    const { id, r } = published(MANY, (i) => [put(i, 1, doc(ONE.id)), publish(i, 2), search('plover', p), search('curlew', p), search('avocet', p), unpublish(i, 2), search('avocet', p), staffFile(i, p), open(i, p)], [ONE]);
    expect(statuses(r)).toEqual([201, 200, 200, 200, 200, 200, 200, 200, 200, 404, 404]);
    expect(searchedText(r[1]!, id), 'three parts published').toBe(MANY.words.join(''));
    expect(searchedText(r[3]!, id), 'the shorter version alone').toBe(ONE.words[0]);
    expect([found(r[4]!), found(r[5]!), found(r[6]!)]).toEqual([[], [], [id]]);
    expect(searchedText(r[7]!, id), 'taken off: no words at all').toBe('');
    expect(found(r[8]!)).toEqual([]);
    always(r);
    const LONG = { id: 'upl_many_0003', words: ['First part about the godwit. ', 'Second part about the dunlin. ', 'Third part about the sanderling.'] } satisfies Ready;
    const off = published(LONG, (i) => [unpublish(i, 1), search('dunlin', p), search('sanderling', p)]);
    expect(statuses(off.r)).toEqual([201, 200, 200, 200, 200]);
    expect(searchedText(off.r[1]!, off.id), 'three parts published').toBe(LONG.words.join(''));
    expect(searchedText(off.r[2]!, off.id), 'taken off with three parts: no words at all').toBe('');
    expect([found(off.r[3]!), found(off.r[4]!)]).toEqual([[], []]);
    always(off.r);
  });

  test('a document that cannot be searched, published: found by its title only, and searchable; publishing it over a document with words empties them', () => {
    once();
    const p = WHO.packing;
    const SCAN = { id: 'upl_scan_0001', words: null, hasWords: false } satisfies Ready;
    const { id, r } = published(OLD, (i) => [put(i, 1, doc(SCAN.id, { title: 'Scanned leave form' })), publish(i, 2), search('heron', p), search('scanned', p), getOne(i)], [SCAN]);
    expect(statuses(r)).toEqual([201, 200, 200, 200, 200, 200, 200]);
    expect(searchedText(r[3]!, id)).toBe('');
    expect([found(r[4]!), found(r[5]!)]).toEqual([[], [id]]);
    expect(bodyOf(r[5]!).items[0].page, 'no page: only the title matched').toBeNull();
    expect(bodyOf(r[6]!)).toMatchObject({ searchable: true, file: { has_words: false } });
    expect(bodyOf(r[6]!).file.pages, 'a PDF still has its pages').toBeGreaterThan(0);
    always(r);
  });
});

// ================================================================================================ AC-11

test.describe('AC-11 Nobody else can open it', () => {
  const ALL = { id: 'upl_all_00001' } satisfies Ready;
  const PACK = { id: 'upl_pack_0001' } satisfies Ready;
  const ONLY_HR = { id: 'upl_ohr_00001' } satisfies Ready;
  const DRAFT = { id: 'upl_draf_0001' } satisfies Ready;
  const OFF = { id: 'upl_off_00001' } satisfies Ready;
  const BS = { id: 'upl_bco_00001', tenant: B } satisfies Ready;
  function library(): { ids: Record<string, string>; u: ReturnType<typeof readies> } {
    const u = readies(ALL, PACK, ONLY_HR, DRAFT, OFF, BS);
    const makes: [string, Step][] = [
      ['all', create(doc(ALL.id), WHO.hr, {}, 'req-463-ac11-all')], ['pack', create(doc(PACK.id, { audience: { kind: 'department', department: 'Packing' } }), WHO.hr, {}, 'req-463-ac11-pak')],
      ['hr', create(doc(ONLY_HR.id, { audience: { kind: 'hr' } }), WHO.hr, {}, 'req-463-ac11-ohr')], ['draft', create(doc(DRAFT.id), WHO.hr, {}, 'req-463-ac11-drf')],
      ['off', create(doc(OFF.id), WHO.hr, {}, 'req-463-ac11-off')], ['b', create(doc(BS.id), WHO.hrB, {}, 'req-463-ac11-bco')],
    ];
    const first = play(makes.map(([, s]) => s), [...DESK, ...u.rows], u.files);
    const ids = Object.fromEntries(makes.map(([k], i) => [k, idOf(first[i])]));
    return { ids, u };
  }
  test('the staff file call: allowed for all and for the right department; otherwise the 404 of a missing item', () => {
    once();
    const { ids, u } = library();
    const setUp: Step[] = [
      create(doc(ALL.id), WHO.hr, {}, 'req-463-ac11-all'), create(doc(PACK.id, { audience: { kind: 'department', department: 'Packing' } }), WHO.hr, {}, 'req-463-ac11-pak'),
      create(doc(ONLY_HR.id, { audience: { kind: 'hr' } }), WHO.hr, {}, 'req-463-ac11-ohr'), create(doc(DRAFT.id), WHO.hr, {}, 'req-463-ac11-drf'), create(doc(OFF.id), WHO.hr, {}, 'req-463-ac11-off'),
      create(doc(BS.id), WHO.hrB, {}, 'req-463-ac11-bco'), publish(ids['all']!, 1), publish(ids['pack']!, 1), publish(ids['hr']!, 1), publish(ids['off']!, 1), unpublish(ids['off']!, 1), publish(ids['b']!, 1, WHO.hrB),
    ];
    const asks: [string, Step, number][] = [
      ['all, Packing', staffFile(ids['all']!, WHO.packing), 200], ['all, no department', staffFile(ids['all']!, WHO.nowhere), 200], ['all, HR', staffFile(ids['all']!, WHO.hr), 200],
      ['Packing, Packing', staffFile(ids['pack']!, WHO.packing), 200], ['Packing, Dispatch', staffFile(ids['pack']!, WHO.dispatch), 404], ['Packing, no department', staffFile(ids['pack']!, WHO.nowhere), 404],
      ['Only HR, Packing', staffFile(ids['hr']!, WHO.packing), 404], ['Only HR, HR', staffFile(ids['hr']!, WHO.hr), 200], ['a draft', staffFile(ids['draft']!, WHO.packing), 404], ['a draft, HR', staffFile(ids['draft']!, WHO.hr), 404],
      ['taken off', staffFile(ids['off']!, WHO.packing), 404], ["company B's, from A", staffFile(ids['b']!, WHO.packing), 404], ["company B's, A's HR", staffFile(ids['b']!, WHO.hr), 404], ['missing', staffFile('itm_missing000000000000000000', WHO.packing), 404],
    ];
    const r = play([...setUp, ...asks.map(([, s]) => s)], [...DESK, ...u.rows], u.files);
    const got = r.slice(setUp.length);
    expect(statuses(r.slice(0, setUp.length)), 'the library').toEqual([201, 201, 201, 201, 201, 201, 200, 200, 200, 200, 200, 200]);
    expect(got.map((x, i) => `${asks[i]![0]}: ${statusOf(x)}`)).toEqual(asks.map(([what, , want]) => `${what}: ${want}`));
    const missing = bodyOf(got.at(-1)!);
    got.forEach((x, i) => {
      if (asks[i]![2] === 404) { expect(bodyOf(x), asks[i]![0]).toEqual(missing); expect(linkCalls(x), asks[i]![0]).toEqual([]); }
      else expect(keyIn(x).startsWith(`help-desk/${A}/`), asks[i]![0]).toBe(true);
    });
    always(r);
  });

  test('the staff file call goes by whether the version has a file, not by its kind', () => {
    once();
    const rows = fileItem(A, 'i-guide');
    const r = play([staffFile('i-guide', WHO.packing), hrFile('i-guide')], [...DESK, ...rows]);
    expect(statuses(r), 'a published item of another kind with a file').toEqual([200, 200]);
    for (const x of r) expect(keyIn(x), 'its own file').toBe(`help-desk/${A}/items/i-guide/f-1`);
    always(r);
  });
  test('the HR file call: 403 for an employee, a manager, a named answerer and an Administrator who is not HR; 404 for company B and a missing item', () => {
    once();
    const { ids, u } = library();
    const callers = [WHO.emp, WHO.manager, WHO.named, WHO.admin, WHO.hrB, WHO.hrTwin, WHO.hr, WHO.hrAdmin];
    const r = play([...callers.map((c) => hrFile(ids['draft']!, {}, c)), hrFile(ids['b']!, {}, WHO.hr), hrFile('itm_missing000000000000000000')], [...DESK, ...u.rows, ...play([create(doc(DRAFT.id), WHO.hr, {}, 'req-463-ac11-drf'), create(doc(BS.id), WHO.hrB, {}, 'req-463-ac11-bco')], [...DESK, ...u.rows], u.files)[1]!.rows.filter((x) => String(x.pk).includes('#ITEM'))], u.files);
    expect(statuses(r)).toEqual([403, 403, 403, 403, 404, 404, 200, 200, 404, 404]);
    for (const x of [...r.slice(0, 6), ...r.slice(8)]) expect(linkCalls(x)).toEqual([]);
    always(r);
  });

  test('a row whose key points into another company\'s folder, or anywhere outside its own: a fault, never a link', () => {
    once();
    const { id, r } = published(ALL, () => []);
    for (const key of [`help-desk/${B}/fil_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbb`, `help-desk-incoming/${A}/upl_x`, `help-desk/${A}`, `other/${A}/fil_x`, `help-desk/${A}x/fil_x`, `/help-desk/${A}/fil_x`]) {
      const bent = r[1]!.rows.map((row) => (row.pk === `TENANT#${A}#ITEMS` || (row.pk === `TENANT#${A}#ITEM#${id}` && String(row.sk).startsWith('V#')) ? { ...row, file: { ...(row['file'] as object), key } } : row));
      const q = play([staffFile(id, WHO.packing), hrFile(id), hrFile(id, { version: '1' })], bent, { ...r[1]!.files as never, [key]: { type: PDF, base64: 'JVBERg==', tag: 'helpdesk=kept' } });
      expect(q.map((y) => String(statusOf(y)).startsWith('threw')), key).toEqual([true, true, true]);
      for (const y of q) expect(linkCalls(y), key).toEqual([]);
    }
  });

  test('the upload check: 404 for anyone but its maker', () => {
    once();
    const u = readies({ id: 'upl_chk_00001', state: 'WAITING' });
    const r = play([check('upl_chk_00001', WHO.hr2), check('upl_chk_00001', WHO.hrB), check('upl_chk_00001', WHO.hrTwin), check('upl_chk_00001', WHO.emp), check('upl_none_00001', WHO.hr)].map((s) => ({ ...s, fn: 'helpDeskReader' })), [...DESK, ...u.rows], u.files);
    expect(statuses(r)).toEqual([404, 404, 404, 404, 404]);
    for (const x of r) expect(s3(x), 'the file is not even read').toEqual([]);
  });

  test('each link fixes the type, opens a PDF in the browser and downloads Word, with a cleaned name; it lasts five minutes', () => {
    once();
    const WORD = { id: 'upl_word_0001', type: DOCX, name: 'Conduct "final"; v2/<b>.docx' } satisfies Ready;
    const P = { id: 'upl_pdf_00001', name: 'Leave\\policy é 2027.pdf' } satisfies Ready;
    const r1 = published(WORD, (i) => [staffFile(i, WHO.packing), hrFile(i)]);
    const r2 = published(P, (i) => [staffFile(i, WHO.packing), hrFile(i)]);
    for (const [x, type, how] of [[r1.r[2]!, DOCX, 'attachment'], [r1.r[3]!, DOCX, 'attachment'], [r2.r[2]!, PDF, 'inline'], [r2.r[3]!, PDF, 'inline']] as const) {
      expect(bodyOf(x), 'five minutes').toMatchObject({ expires_in: 300 });
      expect(Object.keys(bodyOf(x)).sort()).toEqual(['expires_in', 'url']);
      const l = linked(x);
      expect(l.op ?? linkCalls(x)[0].op).toBe('link:GetObject');
      expect(l.ResponseContentType).toBe(type);
      const d = String(l.ResponseContentDisposition);
      expect(d.split(';')[0], 'how it opens').toBe(how);
      const name = /filename="([^"]*)"$/.exec(d)?.[1] ?? '';
      expect(name.length, d).toBeGreaterThan(0);
      expect(name, 'only safe letters in the name').toMatch(/^[A-Za-z0-9._ -]+$/);
    }
    always([...r1.r, ...r2.r]);
  });
});

// ================================================================================================ AC-12

/** Twelve parts of a long PDF, each about 90 KB, with a page break every 15,000 bytes. `inPart` words are put where asked. */
function longPdf(id: string, put: Record<number, { at?: number; word: string }[]> = {}): Ready {
  const filler = 'Annual leave is planned with the manager and written in the leave book. ';
  const parts: string[] = [];
  let pageText = '';
  for (let p = 1; p <= 12; p += 1) {
    let text = '';
    while (Buffer.byteLength(text) < 90_000) {
      pageText += filler;
      text += filler;
      if (pageText.length > 15_000) { text += '\f'; pageText = ''; }
    }
    for (const w of put[p] ?? []) { const at = w.at === undefined ? text.length : text.indexOf(' ', w.at) + 1; text = `${text.slice(0, at)}${w.word} ${text.slice(at)}`; }
    parts.push(text);
  }
  return { id, words: parts };
}
/** The page a part's character is on. */
const pageAt = (r: Ready, part: number, near: number) => { const at = r.words![part - 1]!.indexOf(' ', near) + 1; return pageAt0(r, part, at); };
const pageAt0 = (r: Ready, part: number, at: number) => r.words!.slice(0, part - 1).join('').split('\f').length + r.words![part - 1]!.slice(0, at).split('\f').length - 1;

test.describe('AC-12 Search', () => {
  test('a word on page 7 of a document of twelve parts: found, with page 7 and the piece around it; parts past the ninth in the right order', () => {
    once();
    const base = longPdf('upl_long_0001');
    const at = [...base.words![1]!.matchAll(/\f/g)].map((m) => m.index! + 30).find((i) => pageAt(base, 2, i) === 7)!;
    const LONG = longPdf('upl_long_0001', { 2: [{ at, word: 'kingfisher' }], 10: [{ at: 50, word: 'wagtail' }], 12: [{ at: 50, word: 'nightjar' }] });
    const page = pageAt(LONG, 2, at);
    expect(page, 'the test document: page 7').toBe(7);
    const p = WHO.packing;
    const { id, r } = published(LONG, () => [search('kingfisher', p), search('wagtail', p), search('nightjar', p), search('Kingfishers', p)]);
    expect(searchRowsOf(r[1]!, id).length, 'twelve parts').toBe(12);
    const [k, w, n, ks] = r.slice(2).map(bodyOf);
    expect(k.items, 'found once').toHaveLength(1);
    expect(k.items[0]).toMatchObject({ id, kind: 'document', title: 'Leave policy', page: 7 });
    expect(k.items[0].text, 'the piece around the word').toContain('kingfisher');
    expect(k.items[0].text).not.toMatch(/\f/);
    expect([w.items[0]?.page, n.items[0]?.page], 'the tenth and twelfth parts, after the ninth').toEqual([pageAt(LONG, 10, 50), pageAt(LONG, 12, 50)]);
    expect(pageAt(LONG, 12, 50)).toBeGreaterThan(pageAt(LONG, 10, 50));
    expect(ks.items[0]?.page, 'with a plural').toBe(7);
    always(r);
  });

  test('a word at the join of two parts is found; a line break and a page break both count as spaces', () => {
    once();
    const J = { id: 'upl_join_0001', words: ['Sick days: bring a note from the', ' doctor\fwithin two days.\nNight\fshift workers too.'] } satisfies Ready;
    const p = WHO.packing;
    const { id, r } = published(J, () => [search('the doctor', p), search('within', p), search('night shift', p)]);
    const [a, b, c] = r.slice(2).map(bodyOf);
    expect([a.items[0]?.id, a.items[0]?.page], 'across the join').toEqual([id, 1]);
    expect(b.items[0]?.page, 'after the page break').toBe(2);
    expect(c.items[0]?.text, 'the page break is a space').toContain('Night shift');
    expect(c.items[0]?.text).not.toMatch(/[\f\n]/);
    always(r);
  });

  test('a title match only: no page; a Word file: no page; a topic list: no page', () => {
    once();
    const W = { id: 'upl_wpage_001', type: DOCX, words: ['The swallow rule.'] } satisfies Ready;
    const p = WHO.packing;
    const pdfDoc = published(LEAVE, () => [search('policy', p), search('marigold', p), byTopic('leave', p)]);
    const word = published(W, () => [search('swallow', p)], [], 'req-463-ac12-wrd');
    const [title, word1, topic] = pdfDoc.r.slice(2).map(bodyOf);
    expect(title.items[0], 'the title "Leave policy"').toMatchObject({ id: pdfDoc.id, page: null });
    expect(word1.items[0], 'a word on page 3').toMatchObject({ id: pdfDoc.id, page: 3 });
    expect(topic.items.find((x: { id: string }) => x.id === pdfDoc.id), 'a topic was opened').toMatchObject({ kind: 'document', page: null });
    expect(bodyOf(word.r[2]!).items[0], 'Word has no page numbers').toMatchObject({ id: word.id, kind: 'document', page: null });
    always([...pdfDoc.r, ...word.r]);
  });

  test('a waiting version is not found; HR\'s list search finds words in a draft, staff never do', () => {
    once();
    const p = WHO.packing;
    const D = { id: 'upl_drft_0002', words: ['The pelican rule.'] } satisfies Ready;
    const { id, r } = published(OLD, (i) => [put(i, 1, doc(NEW.id)), search('egret', p), search('heron', p)], [NEW]);
    expect([found(r[3]!), found(r[4]!)], 'the waiting version is not found, the published one is').toEqual([[], [id]]);
    const dr = story([create(doc(D.id)), list({ q: 'pelican' }), search('pelican', p)], D);
    expect([bodyOf(dr[1]!).total, found(dr[2]!)], 'a draft: HR finds it, staff do not').toEqual([1, []]);
    always([...r, ...dr]);
  });

  test('the "Replaces" list: page_size 100 lists up to a hundred; any other size but 8 is refused', () => {
    once();
    const ups = Array.from({ length: 103 }, (_x, i): Ready => ({ id: `upl_many${String(i).padStart(5, '0')}`, words: [`Doc ${i}`] }));
    const u = readies(...ups);
    const made = play(ups.map((x, i) => create(doc(x.id, { title: `Policy ${i}` }))), [...DESK, ...u.rows], u.files);
    const rows = made.at(-1)!.rows.filter((x) => String(x.pk).includes('#ITEM') || String(x.pk).endsWith('#UPLOADS'));
    const r = play([list({ kind: 'document', page_size: '100' }), list({ kind: 'document', page_size: '100', page: '2' }), list({ kind: 'document' }), ...['7', '10', '0', 'x', '1000'].map((n) => list({ page_size: n }))], [...DESK, ...rows]);
    expect(statuses(r)).toEqual([200, 200, 200, 400, 400, 400, 400, 400]);
    expect([bodyOf(r[0]!).items.length, bodyOf(r[0]!).page_size, bodyOf(r[0]!).total], 'a hundred a page').toEqual([100, 100, 103]);
    expect(bodyOf(r[1]!).items.length).toBe(3);
    expect(new Set([...bodyOf(r[0]!).items, ...bodyOf(r[1]!).items].map((x: { id: string }) => x.id)).size, 'all 103, once each').toBe(103);
    expect([bodyOf(r[2]!).items.length, bodyOf(r[2]!).page_size], 'still eight by default').toEqual([8, 8]);
    for (const x of r.slice(3)) expect(bodyOf(x)).toEqual({ error: 'BAD_QUERY' });
  });
});

// ================================================================================================ AC-13

test.describe('AC-13 Faults', () => {
  const lines = (r: Played) => r.lines.filter((l) => /ERROR|error/.test(l.level) || /"level":"ERROR"/.test(l.text));
  test('a failed read, write or mark makes the function fail with one log line and no name, title or word', () => {
    once();
    const p = WHO.packing;
    const FAILS: [string, Partial<Step>][] = [
      ['reading the upload', { fail: { op: 'GetItem', has: 'UP#', secret: 'Leave policy 2027.pdf' } }], ['reading its words', { fail: { op: 'Query', has: '#WORDS#', secret: 'marigold' } }],
      ['saving', { fail: { op: 'TransactWriteItems', secret: 'Twenty one days' } }], ['marking', { failFile: { op: 'PutObjectTagging', name: 'InternalError' } }],
    ];
    for (const [what, more] of FAILS) {
      const r = story([create(doc(LEAVE.id), WHO.hr, more)], LEAVE);
      expect(String(statusOf(r[0]!)), what).toMatch(/^threw/);
      expect(lines(r[0]!).length, `${what}: one line`).toBe(1);
      always(r, ['Leave policy 2027.pdf', 'on purpose']);
    }
    const { id, r } = published(LEAVE, (i) => [
      { ...staffFile(i, p), fail: { op: 'GetItem', has: 'V#', secret: 'Leave policy' } }, { ...hrFile(i), fail: { op: 'GetItem', has: 'V#', secret: 'Leave policy' } },
      { ...publish(i, 1), fail: { op: 'Query', has: 'WORDS', secret: 'marigold' } }, { ...upload(asked()), fail: { op: 'PutItem', secret: 'Leave policy 2027.pdf' } },
      { ...staffFile(i, p), failFile: { op: 'GetObject', name: 'InternalError' } },
    ]);
    expect(id.length).toBeGreaterThan(4);
    for (const x of r.slice(2, 6)) { expect(String(statusOf(x))).toMatch(/^threw/); expect(lines(x).length).toBe(1); }
    always(r.slice(2), ['on purpose']);
  });

  test('a missing incoming file: 409 NO_FILE and its own log line', () => {
    once();
    const u = readies({ id: 'upl_nofile001', state: 'WAITING', noFile: true });
    const r = play([{ ...check('upl_nofile001'), fn: 'helpDeskReader' }], [...DESK, ...u.rows], u.files);
    expect([statusOf(r[0]!), bodyOf(r[0]!)]).toEqual([409, { error: 'NO_FILE' }]);
    expect(r[0]!.lines.filter((l) => l.text.includes('HELP_DESK_FILE_NOT_READ'))).toHaveLength(1);
    const counted = (c: { op: string; input: any }) => c.op === 'UpdateItem' && String(c.input?.Key?.sk?.S).startsWith('COUNT#'); // NH-505: one more file of the day
    expect(dbWrites(r[0]!).filter((c) => !c.error && !counted(c))).toEqual([]);
    expect(dbWrites(r[0]!).filter(counted).length).toBeLessThanOrEqual(1);
  });
});

// ================================================================================================ AC-5, one more rule (the security review's S-1, 30 Dec)

test.describe('AC-5 Refused Word files: a picture drawn in SVG may not fetch anything with url( or @import', () => {
  const svg = (inner: string, attrs = '') => `<svg xmlns="http://www.w3.org/2000/svg"${attrs}>${inner}</svg>`;
  const withSvg = (body: string) => word({ parts: [{ name: 'word/media/a.svg', body, type: 'image/svg+xml' }] });
  const BAD: [string, string][] = [
    ['@import url(https://…) in a style element', svg('<style>@import url(https://evil.example/a.css);</style><rect width="1" height="1"/>')],
    ['@import "https://…" in a style element', svg('<style>@import "https://evil.example/a.css";</style>')],
    ['@IMPORT in capitals', svg('<style>@IMPORT url(//evil.example/a.css);</style>')],
    ['@import written with a character code', svg('<style>&#64;import url(https://evil.example/a.css);</style>')],
    ['fill:url(http://…) in a style attribute', svg('<rect width="1" height="1" style="fill:url(http://evil.example/p.svg#a)"/>')],
    ['url( with spaces and quotes', svg('<rect style="fill: url( \'https://evil.example/p.svg#a\' )"/>')],
    ['URL( in capitals', svg('<rect style="stroke:URL(https://evil.example/p.svg#a)"/>')],
    ['url( to a web address in a style element', svg('<style>rect { fill: url(https://evil.example/p.svg#a) }</style><rect/>')],
    ['background: url(…) in a style element', svg('<style>svg { background: url(//evil.example/a.png) }</style>')],
    ['url( to data that is not a picture', svg('<rect style="fill:url(data:text/html,a)"/>')],
    ['url( to a file', svg('<rect style="fill:url(file:///C:/a.svg#b)"/>')],
    ['@import inside the svg element\'s own style', svg('<rect/>', ' style="@import url(https://evil.example/a.css)"')],
  ];
  const GOOD: [string, string][] = [
    ['url(#…) in a style attribute', svg('<defs><linearGradient id="g"/></defs><rect width="1" height="1" style="fill:url(#g)"/>')],
    ['url( \'#…\' ) with spaces and quotes', svg('<defs><linearGradient id="g"/></defs><rect style="fill: url( \'#g\' )"/>')],
    ['url(data:image/…) in a style element', svg('<style>rect { fill: url(data:image/png;base64,AAAA) }</style><rect/>')],
    ['ordinary styles and the word import', svg('<style>rect { fill: red; stroke-width: 2 } /* import nothing */</style><text>Import rules</text><rect/>')],
  ];
  test('each url( that is not "#…" or "data:image/…", and each @import, in SVG text or a style: RISKY, nothing kept; the ordinary ones are ready', async () => {
    once();
    test.setTimeout(240_000);
    const r = await checkFiles([...BAD, ...GOOD].map(([name, body]) => ({ name, bytes: withSvg(body), type: DOCX })));
    const seen = r.checked.map((c, i) => {
      const want = i < BAD.length ? 'RISKY' : 'READY';
      const got = said(c.answers[0]!);
      const kept = c.files.length;
      return got === want && kept === (want === 'READY' ? 1 : 0) ? 'as it should' : `${c.ask.name}: ${got}, ${kept} files kept (wanted ${want})`;
    });
    expect(seen.filter((x) => x !== 'as it should')).toEqual([]);
  });
});

test.describe('NH-463 on the test system', () => {
  test('AC-17 @pepla-dev Marula Foods: HR uploads a made-up PDF from the real page onto this card\'s own document and publishes it; the Packing employee finds it by its one invented word, sees the page and opens the same bytes; the shop\'s HR gets 404; taken off, the employee gets 404; a PDF with a script is refused', async ({ page, signIn }, testInfo) => {
    test.skip(!ON_DEV, 'Runs on the test system only.');
    test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once: two widths would change one document at the same time.');
    test.setTimeout(8 * 60_000);
    const api = devEmployeesApi();
    type Reply = { status: number; body: any };
    const signInAs = async (prefix: string) => {
      const login = { email: process.env[`${prefix}_EMAIL`] ?? '', password: process.env[`${prefix}_PASSWORD`] ?? '' };
      expect(!!login.email && !!login.password, `the ${prefix} sign-in is loaded (load-e2e-logins.py)`).toBe(true);
      const token = watchIdToken(page);
      await signIn.open();
      await signIn.signInAs(login);
      await expect.poll(token, { message: `${prefix}: the sign-in hands over an ID token`, timeout: 60_000 }).not.toBe('');
      const headers = { Authorization: `Bearer ${token()}`, 'content-type': 'application/json' };
      return async (method: string, path: string, data?: unknown): Promise<Reply> => {
        const r = await page.request.fetch(`${api}/v1/help-desk${path}`, { method, headers, ...(data === undefined ? {} : { data }) });
        return { status: r.status(), body: await r.json().catch(() => null) };
      };
    };
    const away = async () => { await signOutInApp(page); await page.context().clearCookies(); };
    const say = (r: Reply) => `${r.status} ${JSON.stringify(r.body)}`;
    /** An upload by the call, not the page: asked for, sent to the store and checked. */
    const sendFile = async (by: (m: string, p: string, d?: unknown) => Promise<Reply>, name: string, bytes: Buffer, rid: string): Promise<Reply & { id: string }> => {
      const link = await by('POST', '/hr/uploads', { for: 'document', name, type: PDF, size: bytes.length, request_id: rid });
      expect(link.status, `an upload link for ${name}: ${say(link)}`).toBe(201);
      const stored = await page.request.put(String(link.body.url), { headers: link.body.headers, data: bytes });
      expect(stored.status(), `${name} goes to the store`).toBe(200);
      return { ...(await by('POST', `/uploads/${link.body.upload_id}/check`, {})), id: String(link.body.upload_id) };
    };
    const word = 'quorvelante';
    const title = 'NH-463 check on the test system';
    const reviewOn = new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10);
    const bytes = policy({ pages: [['Made by the NH-463 check on the test system.'], [`The word to find is ${word}. It is taken off again at the end.`]], info: 'NH-463 check' });
    const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

    const hr = await signInAs('E2E_HR_FACTORY');
    // This card's own document: made once with a fixed request_id. A later run's POST names another upload and is told the id (REQUEST_USED).
    const content = { kind: 'document', title, topic_id: 'other', audience: { kind: 'all' }, review_on: reviewOn };
    let first = await hr('POST', '/hr/items', { request_id: 'nh-463-ac-17-fixed', ...content, upload_id: 'upl_00000000000000000000000000' });
    if (first.status === 400) {
      const made = await sendFile(hr, 'nh-463-check.pdf', bytes, `nh463-ac17-first-${run}`);
      expect(made.body?.state, `the first upload is checked: ${say(made)}`).toBe('READY');
      first = await hr('POST', '/hr/items', { request_id: 'nh-463-ac-17-fixed', ...content, upload_id: made.id });
      expect(first.status, `made: ${say(first)}`).toBe(201);
    } else expect([first.status, first.body?.error], `there from an earlier run: ${say(first)}`).toEqual([409, 'REQUEST_USED']);
    const id = String(first.body?.id);
    expect(id).toMatch(/^itm_[A-Za-z0-9]{26}$/);

    let broke: unknown;
    try {
      // From the real page: the browser sends the file to the real store, the reader checks it, and "Replaces" makes the next version.
      await page.goto('/help-desk/answers/new/document');
      const main = page.locator('main');
      await expect(main.locator('h1')).toHaveText('Add a document', { timeout: 60_000 });
      const checked = page.waitForResponse((r) => /\/v1\/help-desk\/uploads\/[^/]+\/check$/.test(new URL(r.url()).pathname) && r.request().method() === 'POST', { timeout: 120_000 });
      await main.locator('input[type="file"]').setInputFiles({ name: 'nh-463-check.pdf', mimeType: PDF, buffer: bytes });
      const answer = await checked;
      expect([answer.status(), (await answer.json())?.state], 'the real check').toEqual([200, 'READY']);
      await expect(main.getByText('Checked and ready', { exact: true })).toBeVisible({ timeout: 60_000 });
      await expect(main.getByText('2 pages, ' + `${Math.max(1, Math.round(bytes.length / 1024))} KB`, { exact: true })).toBeVisible();
      await main.getByRole('combobox', { name: /^Replaces/ }).selectOption({ label: title });
      await main.getByRole('textbox', { name: 'Title', exact: true }).fill(title);
      const put = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith(`/v1/help-desk/hr/items/${id}`) && r.request().method() === 'PUT', { timeout: 60_000 });
      const live = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith(`/v1/help-desk/hr/items/${id}/publish`) && r.request().method() === 'POST', { timeout: 60_000 });
      await main.getByRole('button', { name: 'Publish', exact: true }).click();
      expect((await put).status(), 'one PUT on this card\'s document').toBe(200);
      expect((await live).status(), 'published').toBe(200);
      await expect(page).toHaveURL('/help-desk/answers', { timeout: 60_000 });
      const shown = await hr('GET', `/hr/items/${id}`);
      expect([shown.body?.state, shown.body?.file?.name, shown.body?.file?.pages, shown.body?.file?.has_words], say(shown)).toEqual(['PUBLISHED', 'nh-463-check.pdf', 2, true]);
      await away();

      const shop = await signInAs('E2E_HR_SHOP');
      expect((await shop('GET', `/items/${id}`)).status, 'the shop\'s HR opens nothing').toBe(404);
      expect((await shop('GET', `/items/${id}/file`)).status, 'nor its file').toBe(404);
      expect((await shop('GET', `/hr/items/${id}/file`)).status, 'nor as HR').toBe(404);
      // A PDF with a script is refused by the real check.
      const risky = await sendFile(shop, 'nh-463-script.pdf', policy({ catalog: '/OpenAction<</S/JavaScript/JS(app.alert(1))>>' }), `nh463-ac17-risky-${run}`);
      expect([risky.status, risky.body?.state, risky.body?.code], say(risky)).toEqual([200, 'REFUSED', 'RISKY']);
      await away();

      const packer = await signInAs('E2E_EMP_FACTORY');
      await expect(page).toHaveURL('/start', { timeout: 60_000 });
      const card = page.locator('main pp-card').filter({ hasText: title });
      for (let tries = 1; ; tries += 1) {
        await page.goto('/ask-hr');
        const box = page.locator('main').getByRole('searchbox', { name: 'What do you need help with?', exact: true });
        await expect(box).toBeVisible({ timeout: 60_000 });
        await box.fill(word);
        await box.press('Enter');
        await expect(page.locator('main').getByText(/^(No answers|1 answer|\d+ answers)$/)).toBeVisible({ timeout: 30_000 });
        if (await card.count() > 0 || tries >= 3) break;
        await page.waitForTimeout(5_000);
      }
      await expect(card.getByText('Document, page 2', { exact: true }), 'found by the word, with its page').toBeVisible();
      await card.getByRole('link', { name: title }).click();
      await expect(page.locator('main h1')).toHaveText(title, { timeout: 60_000 });
      const link = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith(`/v1/help-desk/items/${id}/file`), { timeout: 60_000 });
      const tab = page.waitForEvent('popup');
      await page.locator('main').getByRole('button', { name: 'Open document', exact: true }).click();
      const got = await link;
      expect(got.status(), 'the file link').toBe(200);
      const url = String((await got.json())?.url);
      expect(url, 'no page code, no key in the page').not.toMatch(/help-desk-incoming/);
      await (await tab).close().catch(() => undefined);
      const file = await page.request.get(url);
      expect(file.status(), 'the file opens').toBe(200);
      expect(Buffer.compare(await file.body(), bytes), 'the same bytes').toBe(0);
      // Taken off: the employee gets 404.
      const v = Number((await hr('GET', `/hr/items/${id}`)).body?.version);
      const off = await hr('POST', `/hr/items/${id}/unpublish`, { version: v });
      expect([off.status, off.body?.state], say(off)).toEqual([200, 'OFF']);
      expect((await packer('GET', `/items/${id}`)).status, 'taken off: the employee opens nothing').toBe(404);
      expect((await packer('GET', `/items/${id}/file`)).status, 'nor its file').toBe(404);
    } catch (e) { broke = e; }
    // Taken off whatever happened above.
    const now = await hr('GET', `/hr/items/${id}`);
    if (now.body?.state === 'PUBLISHED') await hr('POST', `/hr/items/${id}/unpublish`, { version: Number(now.body?.version) });
    if (broke) throw broke;
  });
});
