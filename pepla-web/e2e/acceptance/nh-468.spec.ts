import { ON_DEV, expect, test } from './support/fixtures';
import { devEmployeesApi, watchIdToken } from './support/nh-411/company-name';
import { signOutInApp } from './support/nh-459/world';
import { policy } from './support/nh-463/pdf';
import { details, drawn, place, text, withBlocks } from './support/nh-468/photos';
import * as mine from './support/nh-465/world';
import * as hr from './support/nh-466/world';
import type { Caller, Row } from './support/nh-458/world';
import {
  A, B, DOCX, HOUR, JPG, NOW, PDF, PNG, SECRET, SENDERS, WHO, ago, fileRow, fits, keyOf, kept, lines, links, marks, open, openHr, opened, play, q, rowsOf, said, start, startHr, up, upload, uploads, withFile, type Played, type Sender, type Step, type Up,
} from './support/nh-468/world';

/**
 * NH-468 (HD-11, red): files and photos on a question. Spec onboarding-cards/specs/NH-468.md (round 2 PASS). What these tests pin beyond it is in cards/nh-468.md
 * (T-468.n). This file: the upload link, sending and opening, AC-5 and AC-7 to AC-15, run once, at 1280, before merge, with no browser: the real helpDeskMe and
 * helpDeskHr on the stand-in AWS. The check of a file is in nh-468-photo.spec.ts, the pages in nh-468-page.spec.ts, the test system (AC-21) at the end of this file.
 */
const { statusOf, bodyOf, say } = hr;
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it runs the functions.');

// ---------------------------------------------------------------- what holds for every answer
const BROKEN = /^(InternalServerError|AccessDenied)$/;
/** An upload's state is a word the question has too: only the names of its fields are looked for. */
const HIDDEN = /"(key|file_id|maker_sub|used_by|message_id|question_id|created_at|expires_at|tenant_id|(hr_|person_|day_)?(pk|sk))"\s*:|help-desk\/|help-desk-incoming|helpdesk|ten_[ab]458|TENANT#|sub-[a-z]|test-uploads/;
function always(results: Played[]): void {
  const bad: string[] = [];
  for (const r of results.flatMap((x) => (x.crossed ? [x, x.crossed] : [x]))) {
    if (!r.value && !r.threw) continue;
    if (r.threw && !BROKEN.test(r.threw.name) && !/^Error$/.test(r.threw.name)) bad.push(`threw ${r.threw.name}: ${r.threw.message}`);
    if (!r.threw && r.value?.headers?.['Cache-Control'] !== 'no-store') bad.push(`no "no-store" on ${r.value?.statusCode}`);
    for (const c of r.calls) {
      if (c.ai || !['dynamodb', 's3', 'cognito-identity-provider'].includes(c.service)) bad.push(`called ${c.service} ${c.op}`);
      if (/^AccessDeniedException$/.test(c.error ?? '')) bad.push(`the role refuses ${c.op} ${JSON.stringify(c.input).slice(0, 300)}`);
      if (/#MAIL"|MAIL#/.test(JSON.stringify(c.input))) bad.push('wrote an email row');
      if (/Tagging$/.test(c.op) && JSON.stringify(c.input.Tagging) !== '{"TagSet":[{"Key":"helpdesk","Value":"kept"}]}') bad.push(`marked as ${JSON.stringify(c.input.Tagging)}`);
    }
    const answer = bodyOf(r); const text = JSON.stringify(answer && typeof answer === 'object' ? { ...answer, url: undefined } : answer ?? '');
    if (HIDDEN.test(text)) bad.push(`an answer holds ${HIDDEN.exec(text)![0]}`);
    for (const l of r.lines) for (const s of [SECRET, 'help-desk/ten', 'help-desk-incoming', 'TENANT#', 'sub-', 'fil_', 'Khumalo', 'sipho', '.jpg', '.pdf', '.docx']) if (l.text.toLowerCase().includes(s.toLowerCase())) bad.push(`a log line holds "${s}": ${l.text.slice(0, 200)}`);
  }
  expect([...new Set(bad)], 'what holds for every answer').toEqual([]);
}
/** Runs a story; each step answers what is asked for (200 when nothing is; null: read below). */
function run(steps: [Step, (number | 'threw' | null)?][], desk: Row[] = []): Played[] {
  const r = play(steps.map(([s]) => s), desk);
  r.forEach((x, i) => { const [s, want] = steps[i]!; if (s.event && want !== null && statusOf(x) !== (want ?? 200)) throw new Error(`step ${i + 1} should answer ${want ?? 200}: ${say(x)}\n${x.lines.map((l) => l.text).join('\n').slice(0, 800)}`); });
  always(r);
  return r;
}
const wrote = (r: Played) => r.calls.filter((c) => c.write && !c.error);
const INVALID = (upload_id: string, code = 'INVALID') => ({ error: 'INVALID_FIELD', field: 'files', upload_id, code });
/** One sender on its own question: what the page read first, then the call. */
const DESK = (state: 'WAITING' | 'EMPLOYEE' | 'CLOSED' = 'EMPLOYEE') => q('q1', { state });
const deskFor = (s: Sender) => DESK(s.hr ? 'WAITING' : 'EMPLOYEE');
const idOf = (s: Sender, r: Played) => (s.name === 'a new question' ? (bodyOf(r)?.id as string) : 'q1');
const questionsOf = (r: Played) => (r.rows ?? []).filter((x) => x.sk === 'HEAD').length;

test.describe('NH-468 The server calls (helpDeskMe and helpDeskHr, once, at 1280)', () => {
  test.describe.configure({ timeout: 300_000 });

  // ================================================================================================ AC-5

  test('AC-5 The link to send a file: for a question by an employee, for a reply by whoever may answer it; signed for that kind and size, 15 minutes; one row', async () => {
    once();
    const kinds: [string, string][] = [['a.pdf', PDF], ['a b.PDF', PDF], ['Brief é.docx', DOCX], ['a.jpg', JPG], ['a.jpeg', JPG], ['a.JPEG', JPG], ['a.png', PNG], [`${'x'.repeat(196)}.pdf`, PDF]];
    const me = kinds.map(([name, type], i): [Step, number] => [start(WHO.sipho, { name, type, size: i === 0 ? 1 : 10_485_760, request_id: `upload-000${i}` }), 201]);
    const theirs = kinds.map(([name, type], i): [Step, number] => [startHr(WHO.hr, { name, type, size: i === 0 ? 1 : 10_485_760, request_id: `upload-000${i}` }), 201]);
    const others = [WHO.named, WHO.handed].map((w): [Step, number] => [startHr(w), 201]);
    const r = run([...me, ...theirs, ...others], [...hr.answered({ pay: [hr.by.name('named-a')] }), ...q('q1', { handed: 'handed-a' })]);
    r.forEach((x, i) => {
      const reply = i >= kinds.length; const [name, type] = kinds[i % kinds.length]!; const by = i < kinds.length ? WHO.sipho : i < kinds.length * 2 ? WHO.hr : i === kinds.length * 2 ? WHO.named : WHO.handed; const last = i >= kinds.length * 2;
      const b = bodyOf(x); const what = `${i} ${name}`; const size = last ? 5000 : i % kinds.length === 0 ? 1 : 10_485_760; const kind = last ? PDF : type;
      expect.soft(b, what).toEqual({ upload_id: expect.stringMatching(/^[A-Za-z0-9_-]{8,64}$/), url: expect.any(String), headers: { 'Content-Type': kind }, expires_in: 900 });
      const row = upload(x, b.upload_id);
      expect.soft(row, what).toMatchObject({ tenant_id: A, upload_id: b.upload_id, maker_sub: by.sub, for: reply ? 'reply' : 'question', name: last ? `${SECRET}.pdf` : name, type: kind, size, state: 'WAITING', created_at: NOW, expires_at: Math.floor(Date.parse(NOW) / 1000) + 86_400, ...(reply ? { question_id: 'q1' } : {}) });
      if (!reply) expect.soft(row.question_id, `${what}: no question yet`).toBeUndefined();
      expect.soft(uploads(x).length, `${what}: one row for one request`).toBe(i + 1);
      const link = links(x); expect.soft(link.length).toBe(1);
      expect.soft(link[0]!.input, `${what}: the link`).toMatchObject({ Key: `help-desk-incoming/${A}/${b.upload_id}`, ContentType: kind, ContentLength: size, good_for: 900 });
      expect.soft(link[0]!.input.signed, `${what}: kind and size are signed`).toEqual(expect.arrayContaining(['content-length', 'content-type']));
    });
  });

  test('AC-5 Anything else is refused with its field, and nothing is written', async () => {
    once();
    const both: [Record<string, unknown>, string | string[]][] = [
      [{ name: undefined }, 'name'], [{ name: '' }, 'name'], [{ name: 7 }, 'name'], [{ name: `${'x'.repeat(197)}.pdf`, type: PDF }, 'name'], [{ name: 'a\u0007.pdf', type: PDF }, 'name'], [{ name: 'a\nb.pdf', type: PDF }, 'name'], [{ name: 'gpj\u202e.pdf', type: PDF }, 'name'], [{ name: 'a\u200b.pdf', type: PDF }, 'name'],
      [{ name: 'a.exe', type: PDF }, 'name'], [{ name: 'a', type: PDF }, 'name'], [{ name: 'a.pdf.exe', type: PDF }, 'name'], [{ name: 'a.heic', type: JPG }, 'name'], [{ name: 'a.pdf', type: JPG }, ['name', 'type']], [{ name: 'a.png', type: JPG }, ['name', 'type']], [{ name: 'a.jpg', type: PNG }, ['name', 'type']], [{ name: 'a.docx', type: PDF }, ['name', 'type']],
      [{ name: 'a.pdf', type: undefined }, 'type'], [{ name: 'a.pdf', type: 'image/heic' }, 'type'], [{ name: 'a.pdf', type: 'text/html' }, 'type'], [{ name: 'a.pdf', type: ['application/pdf'] }, 'type'], [{ name: 'a.pdf', type: 'constructor' }, 'type'],
      ...[0, -1, 1.5, '5000', undefined, null, 10_485_761].map((size): [Record<string, unknown>, string] => [{ size }, 'size']), ...['short', undefined, 7, 'has space 1', 'x'.repeat(65)].map((request_id): [Record<string, unknown>, string] => [{ request_id }, 'request_id']),
    ];
    const forMe = ['reply', 'document', 'sheet', 'Question', '', undefined, null, ['question'], 'toString']; const forHr = ['question', 'other', 'Reply', '', undefined, ['reply'], 'toString'];
    const steps: [Step, string | string[], string][] = [
      ...both.map(([b, f]): [Step, string | string[], string] => [start(WHO.sipho, b), f, `employee ${JSON.stringify(b).slice(0, 90)}`]), ...both.map(([b, f]): [Step, string | string[], string] => [startHr(WHO.hr, b), f, `HR ${JSON.stringify(b).slice(0, 90)}`]),
      ...forMe.map((x): [Step, string, string] => [start(WHO.sipho, { for: x, question_id: 'q1' }), 'for', `employee, for ${String(x)}`]), ...forHr.map((x): [Step, string, string] => [startHr(WHO.hr, { for: x }), 'for', `HR, for ${String(x)}`]),
    ];
    const r = run(steps.map(([s]) => [s, 400]), q('q1'));
    r.forEach((x, i) => {
      const [, field, what] = steps[i]!; const b = bodyOf(x);
      expect.soft(b.error, what).toBe('INVALID_FIELD'); expect.soft([field].flat(), what).toContain(b.field);
      expect.soft([wrote(x), links(x)], `${what}: nothing written, no link`).toEqual([[], []]);
    });
  });

  test('AC-5 Who may not: a reply for a question the caller may not answer is refused, and nothing is written', async () => {
    once();
    const steps: [Step, number, string][] = [
      [startHr(WHO.hr, { question_id: 'none' }), 404, 'no such question'], [startHr(WHO.hr, { question_id: 'own' }), 404, "HR's own question"], [startHr(WHO.hr, { question_id: 'shut' }), 404, 'limited to others'], [startHr(WHO.zodwa), 403, 'a colleague'], [startHr(WHO.sipho), 403, 'the asker'], [startHr(WHO.admin), 403, 'an Administrator'], [startHr(WHO.hrB, { question_id: 'q1' }), 404, 'company B'],
    ];
    const r = run(steps.map(([s, want]) => [s, want]), [...q('q1'), ...q('own', { asker: 'hr-a' }), ...q('shut', { limit: ['hrtwo-a'] })]);
    r.forEach((x, i) => expect.soft([wrote(x), links(x)], steps[i]![2]).toEqual([[], []]));
  });

  test('AC-5 The same request twice is one row; another content, a checked one or an old one is refused; another question, person, company or purpose is another row', async () => {
    once();
    const at = (id: string, more: Record<string, unknown>): Step['put'] => ({ help_desk: [more as Row].map((m) => ({ ...m, sk: `UP#${id}` }) as Row) });
    for (const [what, make, w] of [['employee', start, WHO.sipho], ['HR', startHr, WHO.hr]] as const) {
      const [first, again, name, size, type, crossed] = run([[make(w)], [make(w)], [make(w, { name: `other.${what === 'HR' ? 'pdf' : 'jpg'}` })], [make(w, { size: 5001 })], [make(w, { name: 'a.docx', type: DOCX })], [make(w, { request_id: 'upload-0009' }, { cross: make(w, { request_id: 'upload-0009' }) })]].map(([s], i) => [s as Step, i === 0 ? 201 : i > 1 && i < 5 ? 409 : i === 5 ? null : 200]), q('q1')) as [Played, Played, Played, Played, Played, Played];
      const id = bodyOf(first).upload_id;
      expect(bodyOf(again).upload_id, `${what}: the same upload`).toBe(id); expect(links(again).length, 'with a fresh link').toBe(1); expect(uploads(again).length).toBe(1);
      for (const x of [name, size, type]) { expect(bodyOf(x)).toEqual({ error: 'REQUEST_USED' }); expect([wrote(x), links(x)]).toEqual([[], []]); }
      expect([statusOf(crossed), statusOf(crossed.crossed!)].sort(), `${what}: two at the same moment`).toEqual([200, 201]); expect(bodyOf(crossed).upload_id).toBe(bodyOf(crossed.crossed!).upload_id); expect(uploads(crossed).length).toBe(2);
      const row = upload(first, id);
      for (const [how, m] of [['READY', { state: 'READY' }], ['REFUSED', { state: 'REFUSED', code: 'BROKEN' }], ['a day and a minute old', { created_at: ago(24 * HOUR + 60_000) }]] as const) {
        const [x] = run([[make(w, {}, { put: at(id, { ...row, ...m }) }), 409]], q('q1')); expect(bodyOf(x!), `${what}: ${how}`).toEqual({ error: 'REQUEST_USED' }); expect([wrote(x!), links(x!)]).toEqual([[], []]);
      }
    }
    // the same request_id, eight times something else
    const r = run([start(WHO.sipho), start(WHO.zodwa), start(WHO.siphoB), startHr(WHO.hr), startHr(WHO.hr, { question_id: 'q2' }), startHr(WHO.hr2), startHr(WHO.hrB), start(WHO.hr, { name: 'a.pdf', type: PDF })].map((s) => [s, 201]), [...q('q1'), ...q('q2'), ...q('q1', { tenant: B })]);
    expect(new Set(r.map((x) => bodyOf(x).upload_id)).size, 'each its own').toBe(8);
    expect([uploads(r.at(-1)!).length, uploads(r.at(-1)!, B).length]).toEqual([6, 2]);
    expect(links(r[2]!)[0]!.input.Key).toBe(`help-desk-incoming/${B}/${bodyOf(r[2]!).upload_id}`);
  });

  // ================================================================================================ AC-7

  const FILE_FIELDS = ['pk', 'sk', 'tenant_id', 'file_id', 'message_id', 'name', 'type', 'size', 'key', 'at'];
  for (const s of SENDERS) {
    test(`AC-7 ${s.name}: the message, its files and "used" are saved together, the files marked as kept first`, async () => {
      once();
      const ups = [fits(s, 'u3', { type: PDF, pages: 3 }), fits(s, 'u1'), fits(s, 'u2', { type: DOCX, at: ago(24 * HOUR - 60_000) }), fits(s, 'u5', { name: `<b>${SECRET}</b> "é".jpg` }), fits(s, 'u4')];
      const ids = ups.map((u) => u['upload_id'] as string);
      const [, r] = run([[s.before], [s.make({ files: ids }), s.first]], [...deskFor(s), ...ups]) as [Played, Played];
      const id = idOf(s, r); const [message] = rowsOf(r, 'MSG#', id).slice(-1);
      expect(message, 'the message').toMatchObject({ words: s.words, side: s.hr ? 'hr' : 'asker', files: ups.map(said) });
      const files = rowsOf(r, 'FILE#', id); expect(files.map((f) => f.file_id).sort()).toEqual([...ids].sort());
      for (const u of ups) {
        const f = files.find((x) => x.file_id === u['upload_id']); const from = u['file'] as any;
        expect(f, `the row of ${from.name}`).toEqual({ pk: message.pk, sk: `FILE#${f.file_id}`, tenant_id: A, file_id: u['upload_id'], message_id: message.message_id, name: from.name, type: from.type, size: from.size, key: from.key, at: message.at, ...(from.pages ? { pages: from.pages } : {}) });
        expect(Object.keys(f).filter((k) => k !== 'pages').sort(), 'exactly these fields').toEqual([...FILE_FIELDS].sort());
        expect(upload(r, f.file_id), 'the upload is used, and is otherwise as it was').toEqual({ ...u, used_by: id });
      }
      const saves = wrote(r).filter((c) => c.op === 'TransactWriteItems'); expect(saves.length, 'one save').toBe(1);
      const text = JSON.stringify(saves[0]!.input); for (const part of ['"MSG#', ...ids.flatMap((x) => [`"FILE#${x}"`, `"UP#${x}"`]), '"HEAD"']) expect(text, 'all in it').toContain(part);
      expect(marks(r).map((c) => c.input.Key).sort(), 'each file marked once').toEqual(ups.map((u) => (u['file'] as any).key).sort());
      expect(Math.max(...marks(r).map((c) => r.calls.indexOf(c))), 'before the save').toBeLessThan(r.calls.indexOf(saves[0]!));
      expect(bodyOf(r).messages.at(-1).files, 'and in the answer').toEqual(ups.map(said));
      expect(lines(r).filter((l) => /LEFT_OVER/.test(l.message ?? '')), 'nothing was left over').toEqual([]);
    });

    test(`AC-7 ${s.name}: each kind of wrong file is refused, naming the file, and nothing is saved or marked`, async () => {
      once();
      const other = s.hr ? WHO.hr2 : WHO.zodwa; const theirs = s.hr ? { q: 'q1' } : {};
      const wrong: [string, Row[], string?][] = [
        ['unknown', []], ["another person's", [up('bad', { by: other, ...theirs })]], ["another person's, and old", [up('bad', { by: other, ...theirs, at: ago(48 * HOUR) })]], ["company B's", [up('bad', { tenant: B, by: { ...s.by }, ...theirs })]], ['not checked yet', [fits(s, 'bad', { state: 'WAITING' })]], ['refused', [fits(s, 'bad', { state: 'REFUSED' })]],
        ['used on another question', [fits(s, 'bad', { used: 'q9' })]], ['used on this question', [fits(s, 'bad', { used: 'q1' })]], ['too old', [fits(s, 'bad', { at: ago(24 * HOUR + 60_000) })], 'UPLOAD_GONE'], ['too old and never checked', [fits(s, 'bad', { at: ago(30 * HOUR), state: 'WAITING' })], 'UPLOAD_GONE'], ['with no file in the store', [fits(s, 'bad', { key: `help-desk/${A}/gone` })]],
        ['for the library', [fits(s, 'bad', { for: 'document' })]], ['for a sheet', [fits(s, 'bad', { for: 'sheet' })]], ...(s.hr ? [['for another question', [fits(s, 'bad', { q: 'q2' })]], ['for a question, not a reply', [fits(s, 'bad', { for: 'question' })]]] as [string, Row[]][] : [['for a reply, not a question', [fits(s, 'bad', { for: 'reply', q: 'q1' })]]] as [string, Row[]][]),
      ];
      for (const [what, rows, code] of wrong) {
        const [before, r] = run([[s.before], [s.make({ files: ['ok1', 'bad', 'ok2'] }), 400]], [...deskFor(s), ...q('q2'), fits(s, 'ok1'), fits(s, 'ok2'), ...rows]) as [Played, Played];
        expect.soft(bodyOf(r), what).toEqual(INVALID('bad', code)); expect.soft(kept(r), `${what}: nothing saved`).toBe(kept(before));
        if (what !== 'with no file in the store') expect.soft(marks(r), `${what}: nothing marked`).toEqual([]);
      }
      const lists: [string, unknown][] = [['six', ['a1', 'a2', 'a3', 'a4', 'a5', 'a6']], ['the same twice', ['a1', 'a2', 'a1']], ['a word', 'a1'], ['a thing', { 0: 'a1' }], ['a number in it', ['a1', 7]], ['nothing in it', ['a1', null]], ['an empty one', ['']], ['a piece of a key', ['a1#WORDS#1']], ['a list in it', [['a1']]]];
      const r = run([[s.before], ...lists.map(([, files]): [Step, number] => [s.make({ files }), 400])], [...deskFor(s), ...['a1', 'a2', 'a3', 'a4', 'a5', 'a6'].map((x) => fits(s, x))]);
      lists.forEach(([what], i) => { const x = r[i + 1]!; expect.soft(bodyOf(x), what).toMatchObject({ error: 'INVALID_FIELD', field: 'files' }); expect.soft([kept(x) === kept(r[0]!), marks(x)], `${what}: nothing saved or marked`).toEqual([true, []]); });
    });
  }

  test('AC-7 No files, or none named, is a message without files', async () => {
    once();
    for (const s of SENDERS) for (const b of [{}, { files: [] }]) {
      const [, r] = run([[s.before], [s.make(b), s.first]], deskFor(s)) as [Played, Played];
      expect(rowsOf(r, 'MSG#', idOf(s, r)).at(-1).files, s.name).toEqual([]); expect([rowsOf(r, 'FILE#', idOf(s, r)), marks(r)]).toEqual([[], []]);
    }
  });

  test('AC-7 What was judged before still comes first: an old form, an old version, a closed question and wrong words, not the file', async () => {
    once();
    const bad = { files: ['none'] };
    for (const s of SENDERS) {
      const cases: [string, Record<string, unknown>, number, string, Row[]?][] = [
        ...(s.filesOnly || s.hr ? [] : [['no words', { words: ' ' }, 400, 'INVALID_FIELD']] as [string, Record<string, unknown>, number, string][]), ['a bad request', { request_id: 'x' }, 400, 'INVALID_FIELD'], ['too many words', { words: 'x'.repeat(4001) }, 400, 'INVALID_FIELD'],
        ...(s.hr ? [['an old version', { version: 7 }, 409, 'STALE_VERSION'], ['closed', {}, 409, 'QUESTION_CLOSED', DESK('CLOSED')]] as [string, Record<string, unknown>, number, string, Row[]?][] : [['an old form', { seen: 'old' }, 409, 'FORM_CHANGED']] as [string, Record<string, unknown>, number, string][]),
        ...(s.name === 'sorted' ? [['an old version', { version: 7 }, 409, 'STALE_VERSION']] as [string, Record<string, unknown>, number, string][] : []),
      ];
      for (const [what, b, status, error, desk] of cases) {
        const [, r] = run([[s.before], [s.make({ ...bad, ...b }), status]], desk ?? deskFor(s)) as [Played, Played];
        expect.soft(bodyOf(r).error, `${s.name}, ${what}`).toBe(error); if (status === 400) expect.soft(bodyOf(r).field, `${s.name}, ${what}`).not.toBe('files');
        expect.soft(marks(r)).toEqual([]);
      }
    }
  });

  // ================================================================================================ AC-8

  for (const s of SENDERS) {
    test(`AC-8 ${s.name}, twice: one message and one set of files, one after the other, at the same moment and a day later; another file with the same request is refused`, async () => {
      once();
      const ups = [fits(s, 'u1'), fits(s, 'u2', { type: PDF, pages: 1 }), fits(s, 'u3')]; const desk = [...deskFor(s), ...ups]; const b = { files: ['u1', 'u2'] };
      const count = (r: Played, id: string) => [questionsOf(r), rowsOf(r, 'MSG#', id).length, rowsOf(r, 'FILE#', id).length];
      const [, first, again, more, fewer, none] = run([[s.before], [s.make(b), s.first], [s.make(b), 200], [s.make({ files: ['u1', 'u3'] }), 409], [s.make({ files: ['u1'] }), 409], [s.make({}), 409]], desk) as [Played, Played, Played, Played, Played, Played];
      const id = idOf(s, first); const one = count(first, id);
      expect(one.slice(1), 'saved once').toEqual([s.name === 'a new question' ? 1 : 2, 2]);
      expect([count(again, id), bodyOf(again).messages.at(-1).files.length, marks(again)], 'again').toEqual([one, 2, []]);
      for (const x of [more, fewer, none]) { expect(bodyOf(x)).toMatchObject({ error: 'REQUEST_USED' }); expect([kept(x) === kept(first), marks(x)], 'nothing saved').toEqual([true, []]); }
      const [, both] = run([[s.before], [s.make(b, { cross: s.make(b) }), null]], desk) as [Played, Played];
      expect([statusOf(both.crossed!), statusOf(both), count(both, id), upload(both, 'u1').used_by], 'at the same moment').toEqual([s.first, 200, one, id]);
      const [, late] = run([[s.before], [s.make(b, { cross: s.make(b), fail: { op: 'cross early', has: '#UPLOADS' } }), null]], desk) as [Played, Played];
      expect([statusOf(late.crossed!), statusOf(late), count(late, id), marks(late)], 'the other one was saved just before this one looked at its files').toEqual([s.first, 200, one, []]);
      // A day later the clean-up has taken the "sent already" row and, a little later, the uploads.
      const now = new Date(Date.parse(NOW) + 25 * HOUR).toISOString(); const gone = rowsOf(first, 'ONCE#', id).map(({ pk, sk }) => ({ pk, sk })); const upRows = ups.map(({ pk, sk }) => ({ pk, sk }));
      for (const [what, remove] of [['the row is gone', gone], ['the uploads too', [...gone, ...upRows]]] as const) {
        const last = s.name === 'a new question' ? s.make(b, { now, remove: { help_desk: [...remove] } }) : s.make({ ...b, ...(s.hr || s.name === 'sorted' ? { version: 2 } : {}) }, { now, remove: { help_desk: [...remove] } });
        const [, saved, , last_] = run([[s.before], [s.make(b), s.first], [s.make(b, { now, remove: { help_desk: [...remove] } }), null], [last, null]], desk) as [Played, Played, Played, Played];
        if (s.name === 'a new question') expect(statusOf(last_), `${what}: the question is still answered`).toBe(200); else expect([400, 409], `${what}: refused`).toContain(statusOf(last_));
        expect([count(last_, id), marks(last_)], `${what}: no second message, no second file`).toEqual([count(saved, id), []]);
      }
    });
  }

  test('AC-8 One upload in two questions at the same moment: one gets it, the other is refused and saves nothing', async () => {
    once();
    const form = SENDERS[0]!; const back = SENDERS[1]!; const desk = [...DESK(), ...q('q2', { state: 'EMPLOYEE' }), up('u1'), up('u2')];
    const [, asked] = run([[form.before], [form.make({ files: ['u2', 'u1'], request_id: 'request-000A' }, { cross: form.make({ files: ['u1'], request_id: 'request-000B' }) }), 400]], desk) as [Played, Played];
    expect(statusOf(asked.crossed!)).toBe(201); expect(bodyOf(asked)).toEqual(INVALID('u1')); expect(questionsOf(asked), 'one new question').toBe(3); expect(upload(asked, 'u1').used_by).toBe(bodyOf(asked.crossed!).id); expect(upload(asked, 'u2').used_by).toBeUndefined();
    const other = mine.reply(WHO.sipho, { files: ['u1'], seen: '{{q:seen}}', request_id: 'reply-0002' }, { fn: 'helpDeskMe' }, 'q2');
    const [, replied] = run([[back.before], [back.make({ files: ['u1'] }, { cross: other }), 400]], desk) as [Played, Played];
    expect(statusOf(replied.crossed!)).toBe(200); expect(bodyOf(replied)).toEqual(INVALID('u1')); expect([rowsOf(replied, 'MSG#', 'q1').length, rowsOf(replied, 'FILE#', 'q1').length, rowsOf(replied, 'MSG#', 'q2').length, rowsOf(replied, 'FILE#', 'q2').length]).toEqual([1, 0, 2, 1]);
    expect(hr.saved(replied, 'q1').version, 'the other question did not move').toBe(1);
  });

  // ================================================================================================ AC-9

  test('AC-9 Files alone count as words do: writing back and both outcomes are saved, move the question as words would, and need the latest "who can read this"', async () => {
    once();
    for (const s of SENDERS.filter((x) => x.filesOnly)) for (const state of ['WAITING', 'EMPLOYEE', 'CLOSED'] as const) {
      const at = `${s.name}, ${state}`; const desk = [...DESK(state), up('u1')]; const head = (r: Played) => hr.saved(r);
      const [, words] = run([[s.before], [s.make({}), null]], desk) as [Played, Played];
      for (const w of ['', '  ', undefined, null]) {
        const [, r] = run([[s.before], [s.make({ words: w, files: ['u1'] }), null]], desk) as [Played, Played];
        expect.soft([statusOf(r), head(r)], `${at}: as with words`).toEqual([statusOf(words), head(words)]);
        if (statusOf(r) === 200) expect.soft([rowsOf(r, 'MSG#', 'q1').at(-1), rowsOf(r, 'FILE#', 'q1').length], at).toMatchObject([{ words: '', side: 'asker', files: [{ id: 'u1' }] }, 1]);
      }
      const [, old] = run([[s.before], [s.make({ words: '', files: ['u1'], seen: 'old' }), 409]], desk) as [Played, Played];
      expect.soft([bodyOf(old).error, rowsOf(old, 'MSG#', 'q1').length, marks(old)], `${at}: an old form`).toEqual(['FORM_CHANGED', 1, []]);
      const [, no] = run([[s.before], [s.make({ words: '', files: [] }), null]], desk) as [Played, Played];
      if (s.name === 'writing back') expect.soft([statusOf(no), bodyOf(no)], `${at}: neither words nor files`).toEqual([400, { error: 'INVALID_FIELD', field: 'words' }]);
      expect.soft(rowsOf(no, 'MSG#', 'q1').length, `${at}: no empty message`).toBe(1);
    }
    for (const s of SENDERS.filter((x) => !x.filesOnly)) for (const w of ['', ' \n ', undefined]) {
      const [before, r] = run([[s.before], [s.make({ words: w, files: ['u1'] }), 400]], [...deskFor(s), fits(s, 'u1')]) as [Played, Played];
      expect.soft([bodyOf(r), kept(r) === kept(before), marks(r)], `${s.name} without words`).toEqual([{ error: 'INVALID_FIELD', field: 'words' }, true, []]);
    }
  });

  // ================================================================================================ AC-10 and AC-11

  const FOLK: [string, Caller][] = [['the asker', WHO.sipho], ['a colleague', WHO.zodwa], ['the manager', WHO.manager], ['HR', WHO.hr], ['HR, second', WHO.hr2], ['HR and Administrator', WHO.hrAdmin], ['HR with no record', WHO.paperless], ['an Administrator', WHO.admin], ['the named person', WHO.named], ['the stand-in', WHO.standin], ['a member of the group', WHO.member], ['somebody handed it', WHO.handed], ['one who left', WHO.left], ['B, same name as the asker', WHO.siphoB], ['HR of B', WHO.hrB], ['named in B', WHO.namedB]];
  const NAMED = [...hr.answered({ pay: [hr.by.name('named-a'), hr.by.name('away-a')], letters: [hr.by.group('g1')] }), ...hr.crew({ g1: [['member-a']] }), ...hr.standIns([{ away_id: 'away-a', person_id: 'standin-a', from: '2027-01-01', to: '2027-01-31', since: hr.LONG_AGO }])];

  test('AC-10 Only who may read the question: for everybody, on both sides, the file call answers as the question call does', async () => {
    once();
    const kinds: [string, Row[]][] = [
      ['plain', withFile('plain')], ['handed over', withFile('handed', 'f1', { handed: 'handed-a' })], ['of the group', withFile('group', 'f1', { topic: hr.LETTERS })], ['without a topic', withFile('none', 'f1', { topic: null })], ['asked before anybody was named', withFile('older', 'f1', { more: { topic_since: '2026-01-01T08:00:00.000Z' } })],
      ["HR's own", withFile('own', 'f1', { asker: 'hr-a' })], ["the named person's own", withFile('namedown', 'f1', { asker: 'named-a' })], ['limited to two of HR', withFile('limited', 'f1', { limit: ['hrtwo-a'], handed: 'handed-a' })], ['limited to nobody left', withFile('stuck', 'f1', { limit: ['left-a'] })], ['closed', withFile('closed', 'f1', { state: 'CLOSED' })],
    ];
    const desk = [...NAMED, ...kinds.flatMap(([, rows]) => rows)]; const list = kinds.flatMap(([kind, rows]) => FOLK.map(([who, w]) => ({ kind, who, w, id: String(rows[0]!['question_id']) })));
    const r = play(list.flatMap((x) => [{ ...mine.one(x.w, x.id), fn: 'helpDeskMe' as const, quiet: true }, open(x.w, x.id, 'f1', { quiet: true }), { ...hr.one(x.w, x.id), quiet: true }, openHr(x.w, x.id, 'f1', { quiet: true })]), desk);
    always(r);
    const yes: string[] = [];
    list.forEach((x, i) => {
      const [q1, f1, q2, f2] = r.slice(i * 4, i * 4 + 4) as [Played, Played, Played, Played]; const at = `${x.kind}, ${x.who}`;
      expect.soft([statusOf(f1), statusOf(f1) === 200 ? '' : bodyOf(f1)], `${at}: the employee's side`).toEqual([statusOf(q1), statusOf(q1) === 200 ? '' : bodyOf(q1)]);
      expect.soft([statusOf(f2), statusOf(f2) === 200 ? '' : bodyOf(f2)], `${at}: HR's side`).toEqual([statusOf(q2), statusOf(q2) === 200 ? '' : bodyOf(q2)]);
      for (const f of [f1, f2]) if (statusOf(f) !== 200) expect.soft([links(f), wrote(f)], `${at}: no link`).toEqual([[], []]);
      if (statusOf(f1) === 200) yes.push(`${at}, own`); if (statusOf(f2) === 200) yes.push(at);
    });
    for (const must of ['plain, the asker, own', 'plain, HR', 'plain, the named person', 'plain, the stand-in', 'of the group, a member of the group', 'handed over, somebody handed it', 'limited to two of HR, HR, second', "HR's own, HR, own"]) expect(yes, 'may open it').toContain(must);
    for (const never of ["HR's own, HR", 'plain, the manager', 'plain, an Administrator', 'plain, a colleague', 'plain, HR of B', 'limited to two of HR, HR', 'limited to two of HR, the named person', 'limited to two of HR, somebody handed it', 'limited to nobody left, an Administrator', "the named person's own, the named person"]) expect(yes, 'may not').not.toContain(never);
  });

  test('AC-11 Limited means its files too, from before and after; lifted, they open again. The same for a handover taken back, a moved topic and an answerer taken away', async () => {
    once();
    const three = [WHO.hr2, WHO.named, WHO.handed]; const read = (w: Caller, fid = 'f1') => openHr(w, 'q1', fid);
    const desk = [...NAMED, ...withFile('q1', 'f1', { handed: 'handed-a' }), up('u1', { q: 'q1' })];
    const files = (n: (number | null)[]): [Step, number | null][] => three.map((w, i) => [read(w), n[i]!]);
    const r = run([
      ...files([200, 200, 200]), [hr.limit(WHO.hr, { people: ['hr-a'] })], [hr.reply(WHO.hr, { version: 2, files: ['u1'] })], ...files([null, null, null]), ...three.map((w): [Step, null] => [read(w, 'u1'), null]), [read(WHO.hr)], [read(WHO.hr, 'u1')], [open(WHO.sipho, 'q1', 'u1')],
      [hr.limit(WHO.hr, { version: 3, people: null })], [read(WHO.hr2)], [read(WHO.hr2, 'u1')], [read(WHO.named, 'u1')],
      [hr.assign(WHO.hr, { version: 4, person_id: 'handed-a' })], [read(WHO.handed)], [hr.assign(WHO.hr, { version: 5, person_id: null })], [read(WHO.handed), null],
      [hr.assign(WHO.hr, { version: 6, topic_id: 'leave' })], [read(WHO.named), null], [read(WHO.hr2)], [hr.assign(WHO.hr, { version: 7, topic_id: 'pay' })], [read(WHO.named), null],
    ], desk);
    r.slice(5, 11).forEach((x, i) => { expect.soft([403, 404], `limited: ${three[i % 3]!.name}, a file sent ${i < 3 ? 'before' : 'after'}`).toContain(statusOf(x)); expect.soft([links(x), wrote(x)]).toEqual([[], []]); });
    for (const [i, what] of [[21, 'a handover taken back'], [23, 'a moved topic']] as const) { expect.soft([403, 404], what).toContain(statusOf(r[i]!)); expect.soft(links(r[i]!), what).toEqual([]); }
    const [ok, no] = run([[read(WHO.named)], [openHr(WHO.named, 'q1', 'f1', { put: { help_desk: hr.answered({ pay: [] }) } }), null]], [...NAMED, ...withFile('q1')]) as [Played, Played];
    expect(statusOf(ok)).toBe(200); expect([403, 404], 'an answerer taken away').toContain(statusOf(no)); expect(links(no)).toEqual([]);
  });

  // ================================================================================================ AC-12

  test('AC-12 The right question and the right company: a file of another question, of company B or with a wrong company on its row is not found; a key into another company is a fault', async () => {
    once();
    const desk = [...withFile('q1', 'f1'), ...withFile('q2', 'f2'), up('f1', { used: 'q1' }), up('f2', { used: 'q2' }), ...withFile('q1', 'f1', { tenant: B }), fileRow('q1', 'odd', { more: { tenant_id: B } }), ...[`help-desk/${B}/x`, `help-desk/${A}x/x`, `help-desk-incoming/${A}/x`, 'uploads/x', ''].map((key, i) => fileRow('q1', `key${i}`, { key }))];
    const steps: [Step, number | 'threw'][] = [
      ...[(id: string, f: string) => open(WHO.sipho, id, f), (id: string, f: string) => openHr(WHO.hr, id, f)].flatMap((go): [Step, number | 'threw'][] => [
        [go('q1', 'f1'), 200], [go('q2', 'f2'), 200], [go('q1', 'f2'), 404], [go('q2', 'f1'), 404], [go('q1', 'odd'), 404], [go('q1', 'none'), 404], [go('q1', 'x'.repeat(65)), 404], [go('q1', 'f1#'), 404], [go('none', 'f1'), 404], ...[0, 1, 2, 3, 4].map((i): [Step, 'threw'] => [go('q1', `key${i}`), 'threw']),
      ]),
      [open(WHO.siphoB), 200], [openHr(WHO.hrB), 200], [open(WHO.siphoB, 'q2', 'f2'), 404], [openHr(WHO.hrB, 'q2', 'f2'), 404],
    ];
    const r = run(steps, desk);
    r.forEach((x, i) => { if (steps[i]![1] === 200) expect.soft(links(x).length).toBe(1); else expect.soft([links(x), steps[i]![1] === 404 ? wrote(x) : []], `step ${i}: no link, and nothing written for one that is not there`).toEqual([[], []]); });
    expect([0, 14, 28, 29].map((i) => links(r[i]!)[0]!.input.Key), 'each company its own').toEqual([keyOf('f1'), keyOf('f1'), keyOf('f1', B), keyOf('f1', B)]);
    for (const s of SENDERS) for (const key of [`help-desk/${B}/fil_x`, `help-desk/${A}x/fil_x`, `help-desk-incoming/${A}/x`]) {
      const [before, x] = run([[s.before], [s.make({ files: ['ok', 'far'] }), 'threw']], [...deskFor(s), fits(s, 'ok'), fits(s, 'far', { key })]) as [Played, Played];
      expect.soft([marks(x), kept(x) === kept(before)], `${s.name}, ${key}: a fault, nothing marked or saved`).toEqual([[], true]);
    }
  });

  // ================================================================================================ AC-13

  test('AC-13 Opening a file on HR\'s side stands under "Who opened this" before the link is made; the second time adds nothing; with no row there is no link', async () => {
    once();
    const desk = withFile('q1'); const next = '2027-01-12T07:00:00.000Z';
    const [none, wrong, first, second, look, tomorrow] = run([[openHr(WHO.hr, 'q1', 'none'), 404], [openHr(WHO.hrB, 'q1'), 404], [openHr(WHO.hr)], [openHr(WHO.hr)], [hr.one(WHO.hr)], [openHr(WHO.hr, 'q1', 'f1', { now: next })]], desk) as [Played, Played, Played, Played, Played, Played];
    for (const x of [none, wrong]) expect([wrote(x), opened(x)], 'nothing written').toEqual([[], []]);
    expect(opened(first), 'their row').toEqual([expect.objectContaining({ sk: 'OPEN#hr-a#2027-01-11', tenant_id: A, person_id: 'hr-a', name: hr.nameOf('hr-a'), at: NOW })]);
    const put = first.calls.findIndex((c) => c.write && !c.error && JSON.stringify(c.input).includes('OPEN#')); const link = first.calls.findIndex((c) => c.op === 'link:GetObject');
    expect(put, 'the row first').toBeGreaterThan(-1); expect(put, 'then the link').toBeLessThan(link);
    expect([opened(second), statusOf(second)], 'a second time').toEqual([opened(first), 200]); expect(bodyOf(look).opened).toEqual([{ name: hr.nameOf('hr-a'), at: NOW }]); expect(opened(tomorrow).length).toBe(2);
    const [x] = run([[openHr(WHO.hr, 'q1', 'f1', { fail: { op: 'PutItem', has: 'OPEN#' } }), 'threw']], desk) as [Played]; expect([links(x), lines(x).length], 'a failed row gives no link').toEqual([[], 1]);
    const [own] = run([[open(WHO.sipho)]], desk) as [Played]; expect([wrote(own), opened(own)], 'the asker leaves none').toEqual([[], []]);
  });

  test('AC-13 The link: five minutes, the kind on the row, PDF and photos in the browser and Word as a download, a clean name, and never kept by the browser', async () => {
    once();
    const files: [string, string, string, 'inline' | 'attachment'][] = [['pdf', PDF, `${SECRET}.pdf`, 'inline'], ['jpg', JPG, `${SECRET}.jpg`, 'inline'], ['doc', DOCX, `${SECRET}.docx`, 'attachment'], ['odd', PDF, `a"; filename="x.html\r\nSet-Cookie: é\\.pdf`, 'inline'], ['html', 'text/html', 'a.html', 'attachment']];
    const desk = [...q('q1'), ...files.map(([id, type, name]) => fileRow('q1', id, { type, name }))];
    const r = run(files.flatMap(([id]) => [[open(WHO.sipho, 'q1', id)], [openHr(WHO.hr, 'q1', id)]] as [Step][]), desk);
    r.forEach((x, i) => {
      const [id, type, name, how] = files[Math.floor(i / 2)]!; const [l] = links(x); const side = i % 2 ? 'hr' : 'asker';
      expect.soft(bodyOf(x), id).toEqual({ url: `https://files.test/${keyOf(id)}?signed=GetObject`, expires_in: 300 });
      expect.soft(l!.input, id).toMatchObject({ Key: keyOf(id), ResponseContentType: type, ResponseCacheControl: 'private, no-store', good_for: 300 });
      const d = String(l!.input.ResponseContentDisposition); expect.soft(d, `${id}: ${how}`).toMatch(new RegExp(`^${how}; ?filename="[A-Za-z0-9._ -]+"$`)); if (id !== 'odd') expect.soft(d).toContain(`"${name}"`);
      const said = lines(x); expect.soft(said.length, 'one line').toBe(1);
      expect.soft(said[0], 'who is not in it').toMatchObject({ message: 'QUESTION_FILE_OPENED', tenant_id: A, question_id: 'q1' });
      expect.soft(Object.entries(said[0]).filter(([k]) => !['level', 'message', 'tenant_id', 'question_id'].includes(k)).length, 'and the side, nothing more').toBe(1); if (side === 'hr') expect.soft(JSON.stringify(said[0])).not.toBe(JSON.stringify(lines(r[i - 1]!)[0]));
    });
  });

  // ================================================================================================ AC-14

  test('AC-14 Each message shows its own files with name, kind, size and pages; old messages and damaged entries are read without a crash; the lists say nothing of files', async () => {
    once();
    const good = [{ id: 'f1', name: `${SECRET}.pdf`, type: PDF, size: 10, pages: 2 }, { id: 'f2', name: `<img src=x>${SECRET}.jpg`, type: JPG, size: 20 }]; const at = '2027-01-09T08:00:00.000Z';
    const [head, m] = q('q1', { state: 'EMPLOYEE' }) as [Row, Row]; const bare = { ...m }; delete bare['files'];
    const desk = [head, { ...m, files: ['f-word', null, 7, {}, { id: 'x' }, [good[0]], { ...good[0], key: `help-desk/${A}/planted`, used_by: 'q1' }, good[1]] }, hr.hrSaid('q1', at, 'Here it is.', A, { files: [good[1]] }), ...q('q2').map((x) => (x.sk === 'HEAD' ? x : { ...x, files: 'f1' })), q('q3')[0]!, { ...bare, pk: bare.pk.replace('q1', 'q3') }];
    const r = run([[{ ...mine.one(WHO.sipho, 'q1'), fn: 'helpDeskMe' }], [hr.one(WHO.hr)], ...['q2', 'q3'].flatMap((id): [Step][] => [[{ ...mine.one(WHO.sipho, id), fn: 'helpDeskMe' }], [hr.one(WHO.hr, id)]]), [{ ...mine.list(WHO.sipho), fn: 'helpDeskMe' }], [hr.list(WHO.hr)], [hr.list(WHO.hr, { q: SECRET })]], desk);
    for (const x of r.slice(0, 2)) expect(bodyOf(x).messages.map((y: any) => y.files), 'each under its message').toEqual([good, [good[1]]]);
    for (const x of r.slice(2, 6)) expect(bodyOf(x).messages.map((y: any) => y.files)).toEqual([[]]);
    for (const x of r.slice(6)) expect(x.value.body, 'the lists').not.toContain(SECRET); expect(bodyOf(r[8]!).questions, 'a file name is not searched').toEqual([]);
  });

  // ================================================================================================ AC-15

  test('AC-15 A failed read, mark or save is a fault with one line; nothing is saved', async () => {
    once();
    for (const s of SENDERS) {
      const cases: [string, Step['fail']][] = [['reading the upload', { op: 'GetItem', has: 'UP#u1' }], ['marking', { op: 'PutObjectTagging' }], ['marking, not allowed', { op: 'PutObjectTagging', name: 'AccessDenied' }], ['marking the second', { op: 'PutObjectTagging', has: 'fil_u2' }], ['saving', { op: 'TransactWriteItems' }]];
      for (const [what, fail] of cases) {
        const [before, r] = run([[s.before], [s.make({ files: ['u1', 'u2'] }, { fail }), 'threw']], [...deskFor(s), fits(s, 'u1'), fits(s, 'u2')]) as [Played, Played]; const at = `${s.name}, ${what}`;
        expect.soft(kept(r), `${at}: nothing saved`).toBe(kept(before));
        expect.soft(lines(r).filter((l) => l.message === 'HELP_DESK_FAILED').length, `${at}: one line`).toBe(1);
        if (what === 'saving') expect.soft(lines(r).filter((l) => l.message === 'HELP_DESK_FILE_LEFT_OVER').map((l) => [l.tenant_id, l.upload_id]), at).toEqual([[A, 'u1'], [A, 'u2']]);
      }
    }
    for (const [what, step] of [['the employee', open(WHO.sipho, 'q1', 'f1', { fail: { op: 'GetItem', has: 'FILE#f1' } })], ['HR', openHr(WHO.hr, 'q1', 'f1', { fail: { op: 'GetItem', has: 'FILE#f1' } })], ['no link', openHr(WHO.hr, 'q1', 'f1', { fail: { op: 'link:GetObject' } })]] as const) { const [x] = run([[step, 'threw']], withFile('q1')) as [Played]; expect.soft([links(x).filter((l) => !l.error), lines(x).length], what).toEqual([[], 1]); }
    for (const make of [start(WHO.sipho, {}, { fail: { op: 'GetItem', has: 'UP#' } }), startHr(WHO.hr, {}, { fail: { op: 'GetItem', has: 'UP#' } })]) { const [x] = run([[make, 'threw']], q('q1')) as [Played]; expect.soft([wrote(x), links(x), lines(x).length]).toEqual([[], [], 1]); }
  });

  test('AC-15 A save that is refused after the marking leaves the mark and writes one line for each file; a call that tries again marks once and looks at the files again', async () => {
    once();
    for (const s of SENDERS.filter((x) => x.hr || x.name === 'sorted')) {
      const desk = [...deskFor(s), fits(s, 'u1'), fits(s, 'u2')]; const head = { ...desk[0]!, version: 2 };
      const [, r] = run([[s.before], [s.make({ files: ['u1', 'u2'] }, { land: { help_desk: [head] } }), 409]], desk) as [Played, Played];
      expect.soft([bodyOf(r).error, rowsOf(r, 'MSG#', 'q1').length, rowsOf(r, 'FILE#', 'q1').length, upload(r, 'u1').used_by], s.name).toEqual(['STALE_VERSION', 1, 0, undefined]);
      expect.soft(marks(r).length, `${s.name}: marked once, never put back`).toBe(2);
      expect.soft(lines(r).filter((l) => l.message === 'HELP_DESK_FILE_LEFT_OVER').map((l) => [l.tenant_id, l.upload_id]).sort(), s.name).toEqual([[A, 'u1'], [A, 'u2']]);
    }
    for (const s of SENDERS.filter((x) => ['writing back', 'not sorted'].includes(x.name))) {
      const desk = [...deskFor(s), fits(s, 'u1')]; const head = { ...desk[0]!, version: 2 };
      const [, r] = run([[s.before], [s.make({ files: ['u1'] }, { land: { help_desk: [head] } })]], desk) as [Played, Played];
      expect.soft([marks(r).length, rowsOf(r, 'MSG#', 'q1').length, rowsOf(r, 'FILE#', 'q1').length, hr.saved(r).version, lines(r).filter((l) => /LEFT_OVER/.test(l.message)).length], `${s.name}: saved at the second try`).toEqual([1, 2, 1, 3, 0]);
      const [, used] = run([[s.before], [s.make({ files: ['u1'] }, { land: { help_desk: [head, { ...desk.at(-1)!, used_by: 'q9' }] } }), 400]], desk) as [Played, Played];
      expect.soft([bodyOf(used), rowsOf(used, 'MSG#', 'q1').length, upload(used, 'u1').used_by], `${s.name}: used meanwhile`).toEqual([INVALID('u1'), 1, 'q9']);
    }
  });

  test('AC-14 The description of the calls: the four calls for files say what they really answer, and the five that send a message, and both questions, know of files', async () => {
    once();
    const { load } = await import('js-yaml');
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const api = load(readFileSync(join(process.cwd(), '..', 'api', 'openapi.yaml'), 'utf8')) as any;
    /** Everything a schema holds, its references followed. */
    const all = (x: any, seen: string[] = []): string => (x?.$ref ? (seen.includes(x.$ref) ? '' : all(String(x.$ref).slice(2).split('/').reduce((o, k) => o[k], api), [...seen, x.$ref])) : x && typeof x === 'object' ? Object.entries(x).map(([k, v]) => `${k} ${all(v, seen)}`).join(' ') : String(x));
    const HD = '/v1/help-desk';
    for (const [path, method, codes, holds] of [
      ['/uploads', 'post', ['201', '400', '409'], ['upload_id', 'url', 'headers']], ['/uploads/{id}/check', 'post', ['200', '409'], ['READY', 'REFUSED', 'code', 'file']],
      ['/questions/{id}/files/{fileId}', 'get', ['200', '404'], ['url', 'expires_in']], ['/hr/questions/{id}/files/{fileId}', 'get', ['200', '404'], ['url', 'expires_in']],
    ] as [string, string, string[], string[]][]) {
      const op = api.paths[`${HD}${path}`][method]; const has = Object.keys(op.responses);
      expect.soft(codes.filter((c) => !has.includes(c)), `${path}: answers that are not written down`).toEqual([]);
      expect.soft(has, `${path}: it is built`).not.toContain('501');
      const said_ = all(op.responses[codes[0]!]);
      expect.soft(holds.filter((h) => !new RegExp(`\\b${h}\\b`).test(said_)), `${path}: what it answers`).toEqual([]);
    }
    for (const path of ['/questions', '/questions/{id}/reply', '/questions/{id}/outcome', '/hr/questions/{id}/reply', '/hr/questions/{id}/ask-back']) expect.soft(all(api.paths[`${HD}${path}`].post.requestBody), `${path}: what may be sent`).toMatch(/\bfiles\b/);
    for (const path of ['/questions/{id}', '/hr/questions/{id}']) expect.soft(all(api.paths[`${HD}${path}`].get.responses['200']), `${path}: what a message shows`).toMatch(/\bfiles\b/);
  });
});

// ================================================================================================ AC-21 (after merge, on the test system)

test.describe('NH-468 On the test system (after merge, once, at 1280)', () => {
  // Three sign-ins through the app, one question from the real page, then some fifteen short calls.
  test.describe.configure({ timeout: 600_000 });

  test("AC-21 @pepla-dev Marula Foods: the Packing employee asks with a photo from the page; Marula's HR opens it and its place and its word are gone; HR answers with a PDF, which the employee opens; the shop's HR gets 404; HR closes it", async ({ page, signIn }, testInfo) => {
    test.skip(!ON_DEV, 'Runs on pepla-dev, after merge.');
    test.skip(testInfo.project.name !== 'desktop-1280', 'Runs once, at 1280.');
    const api = devEmployeesApi();
    type Reply = { status: number; body: any };
    const signInAs = async (prefix: string) => {
      const login = { email: process.env[`${prefix}_EMAIL`] ?? '', password: process.env[`${prefix}_PASSWORD`] ?? '' };
      expect(!!login.email && !!login.password, `the ${prefix} sign-in is loaded (load-e2e-logins.py)`).toBe(true);
      const token = watchIdToken(page);
      await signIn.open();
      await signIn.signInAs(login);
      await expect.poll(token, { message: `${prefix}: the sign-in hands over an ID token`, timeout: 60_000 }).not.toBe('');
      const headers = { Authorization: `Bearer ${token()}`, 'content-type': 'application/json' }; // still works for its hour after signing out
      return async (method: string, path: string, data?: unknown): Promise<Reply> => {
        const r = await page.request.fetch(`${api}/v1/help-desk${path}`, { method, headers, ...(data === undefined ? {} : { data }) });
        return { status: r.status(), body: await r.json().catch(() => null) };
      };
    };
    const away = async () => { await signOutInApp(page); await page.context().clearCookies(); };
    /** A link opens the file, so it is never printed. */
    const tell = (r: Reply) => `${r.status} ${JSON.stringify(r.body, (k, v) => (k === 'url' ? '(a link)' : v))}`;
    const shop = await signInAs('E2E_HR_SHOP');
    await away();
    const hrs = await signInAs('E2E_HR_FACTORY');
    await away();
    const packer = await signInAs('E2E_EMP_FACTORY');

    const stamp = Date.now().toString(36);
    const word = `Marigold${stamp}`; const spot = place(33, 55, 31_416);
    const photo = withBlocks(drawn('small'), [details({ gps: [{ tag: 1, type: 2, value: Buffer.from('S\0') }, { tag: 2, type: 5, value: spot }], first: [text(0x010e, word)] })]);
    expect([photo.includes(word), photo.includes(spot)], 'the photo holds them when it leaves').toEqual([true, true]);
    await page.goto('/ask-hr/new');
    await page.getByRole('textbox', { name: /^\s*Your question/ }).fill(`NH-468 check ${stamp}\nMade by the check on the test system. It is closed again at the end.`);
    await page.getByRole('radio', { name: /^No, send it to HR/ }).check();
    await page.locator('pp-file-upload input[type="file"]').setInputFiles({ name: `check ${stamp}.jpg`, mimeType: JPG, buffer: photo });
    await expect(page.locator('pp-file').filter({ hasText: stamp }), 'it went up and was checked').toContainText('Ready to send', { timeout: 90_000 });
    await page.getByRole('button', { name: 'Send to HR', exact: true }).click();
    await expect(page).toHaveURL(/\/ask-hr\/questions\/[\w-]+$/, { timeout: 60_000 });
    const id = new URL(page.url()).pathname.split('/').at(-1)!;
    const at = `/hr/questions/${id}`;

    let broke: unknown;
    try {
      const fetched = async (call: typeof hrs, path: string): Promise<Buffer> => {
        const r = await call('GET', path);
        expect([r.status, r.body?.expires_in], tell(r)).toEqual([200, 300]);
        const file = await page.request.get(r.body.url);
        expect(file.status(), 'the link gives the file').toBe(200);
        return file.body();
      };
      const seen = await hrs('GET', at);
      expect(seen.status, tell(seen)).toBe(200);
      const [shown] = seen.body.messages[0].files;
      expect(shown, tell(seen)).toMatchObject({ name: `check ${stamp}.jpg`, type: JPG });
      const kept_ = await fetched(hrs, `${at}/files/${shown.id}`);
      expect([kept_.subarray(0, 3).toString('hex'), kept_.length], 'a JPG, of the size that is shown').toEqual(['ffd8ff', shown.size]);
      expect([kept_.includes(word), kept_.includes(spot), kept_.includes('Exif')], 'neither the word, nor the place, nor any such details').toEqual([false, false, false]);

      const pdf = policy(); const name = `answer ${stamp}.pdf`;
      const link = await hrs('POST', '/hr/uploads', { for: 'reply', question_id: id, name, type: PDF, size: pdf.length, request_id: `nh468-${stamp}-up` });
      expect(link.status, tell(link)).toBe(201);
      expect((await page.request.put(link.body.url, { headers: link.body.headers, data: pdf })).status(), 'the file goes up').toBe(200);
      const checked = await hrs('POST', `/uploads/${link.body.upload_id}/check`, {});
      expect([checked.status, checked.body?.state], tell(checked)).toEqual([200, 'READY']);
      const back = await hrs('POST', `${at}/reply`, { request_id: `nh468-${stamp}-reply`, version: seen.body.version, words: `An answer of the check ${stamp}`, files: [link.body.upload_id] });
      expect([back.status, back.body?.state], tell(back)).toEqual([200, 'EMPLOYEE']);

      const his = await packer('GET', `/questions/${id}`);
      expect(his.body?.messages?.map((m: any) => m.files?.map((x: any) => x.name)), tell(his)).toEqual([[`check ${stamp}.jpg`], [name]]);
      expect((await fetched(packer, `/questions/${id}/files/${his.body.messages[1].files[0].id}`)).equals(pdf), "the employee opens HR's PDF").toBe(true);

      const missing = await shop('GET', '/hr/questions/q-nothing-here/files/nothing');
      expect(missing.status, tell(missing)).toBe(404);
      const theirs = await shop('GET', `${at}/files/${shown.id}`);
      expect([theirs.status, theirs.body], `the shop's HR: ${tell(theirs)}`).toEqual([404, missing.body]);
    } catch (e) { broke = e; }
    // Closed whatever happened above. HR can close it once HR has answered; else the employee does. The first thing that went wrong is the one reported.
    const now = await hrs('GET', at);
    const done = broke ? await packer('POST', `/questions/${id}/outcome`, { request_id: `nh468-${stamp}-done`, outcome: 'sorted', version: now.body?.version }) : await hrs('POST', `${at}/close`, { version: now.body?.version });
    if (broke) throw broke;
    expect([done.status, done.body?.state], tell(done)).toEqual([200, 'CLOSED']);
  });
});
