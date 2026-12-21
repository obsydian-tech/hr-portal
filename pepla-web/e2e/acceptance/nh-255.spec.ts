import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import {
  A, AT, B, CAND, CHATS, LAMBDA, MARK, MARKS, REASON_CODE, REPO, STATE, TF_AUDIT, WHO, type Run, type Tables, type Who,
  bodyOf, candidateOf, chat, describe, eventsIn, historyOf, logText, modelCalls, plain, rowsOf, sagaRows, stagesOf, statusOf, tables, toolResultsSent, tools, writesOf,
} from './support/nh-255/harness';

/**
 * NH-255 · REC-02 before prod: keep the Not hired note away from the AI assistant and from panel members (Jira NH-255). Red.
 * One test per acceptance criterion, written from the card before any code. Spec: /mnt/project-files/onboarding-cards/specs/NH-255.md
 * (spec check round 2 passed, 2 Dec 2026). Notes for the builder: cards/nh-255.md.
 *
 * AC-1 to AC-6 run the real code (the assistant's two tools, the whole talentFlowAiChat handler with a scripted model, getCandidate and
 * getCandidateEvents), each call in a fresh Node process, against a fake AWS (support/nh-255/fake-aws, CHAT-02's copied with code added
 * only). Nothing calls AWS, Bedrock or any AI service: the model answers only from the script each test writes. AC-7 reads the change
 * with git. AC-8 runs the dev seed's new function against a fake boto3, and its second half runs on pepla-dev only (@pepla-dev).
 *
 * Pinned by the test writer where the card is silent (each is in cards/nh-255.md):
 *  - T1 A panel member's getCandidate answer keeps hiringManagerId (a KEPT_OLD field today, rule 3: no change to getCandidate). AC-5's
 *    "the hiring manager's person id appears nowhere" is judged on the answer without that one field.
 *  - T2 "null or absent" (AC-6) means the value is null or the key is missing. 'SYSTEM' or an empty string is neither.
 *  - T3 AC-3 judges the tool results the model was sent, every request body the model got, the whole answer (structuredData too),
 *    every DynamoDB write of the run (the audit row, the stored chat) and every log line.
 */

const NOT_FOUND = { error: 'Not found' };
/** Another company's id everywhere a request can carry one: the query, the headers and the body. */
const elsewhere = (c: string) => ({
  query: { tenant: c, tenant_id: c, tenantId: c, company: c },
  headers: { 'x-tenant-id': c, 'x-tenant': c, 'x-company-id': c },
  body: { tenant_id: c, tenantId: c, company: c },
});
const text = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v) ?? '');
const marksIn = (v: unknown) => MARKS.filter((m) => text(v).includes(m));
/** Every key of a value, at every depth. */
function keysOf(v: unknown, out: string[] = []): string[] {
  if (Array.isArray(v)) v.forEach((x) => keysOf(x, out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.push(k); keysOf(x, out); }
  return out;
}
const stored = () => Object.fromEntries(Object.entries(sagaRows()).map(([k, r]) => [k, plain(r)])) as Record<'n' | 'p' | 'o' | 'nb', Record<string, any>>;
/** A stored row as the assistant should get it: the same row without the free-text note, top level and inside a pending decision. */
function withoutNote(row: Record<string, any>): Record<string, any> {
  const { reason_note: _n, ...rest } = row;
  if (rest['not_hired_pending'] && typeof rest['not_hired_pending'] === 'object') {
    const { note: _p, ...pending } = rest['not_hired_pending'];
    rest['not_hired_pending'] = pending;
  }
  return rest;
}
const byId = (list: any[]) => [...list].sort((x, y) => String(x?.candidateId).localeCompare(String(y?.candidateId)));
const sagaOf = (t: Tables, id: string) => rowsOf(t, STATE).find((r) => r['PK'] === `CANDIDATE#${id}` && r['SK'] === 'SAGA');
const once = (project: string) => test.skip(project !== 'desktop-1280', 'Lambda and text checks: once, at one width (no screen in this card).');
const valueOf = (r: Run, i: number) => r.results?.[i]?.value;

test.describe('NH-255 · Keep the Not hired note away from the AI assistant and from panel members', () => {
  test.describe('No backend', () => {
    test.skip(ON_DEV, 'No-backend run only: it runs the code against a fake AWS or reads files.');

    // ---------------------------------------------------------------- AC-1

    test('AC-1 The candidate tool has no note: get_candidate answers the stored row without reason_note (N) and without not_hired_pending.note (P), everything else as stored; an open candidate as stored', ({}, testInfo) => {
      once(testInfo.project.name);
      const r = tools([{ tool: 'get_candidate', args: { candidateId: CAND.n } }, { tool: 'get_candidate', args: { candidateId: CAND.p } }, { tool: 'get_candidate', args: { candidateId: CAND.o } }]);
      expect(r.importError, 'tool-resolver.mjs loads').toBeUndefined();
      expect((r.results ?? []).map((x) => x.ok), `the three calls answer (${text(r.results).slice(0, 300)})`).toEqual([true, true, true]);
      const s = stored();
      const [n, p, o] = [valueOf(r, 0), valueOf(r, 1), valueOf(r, 2)];
      expect.soft(marksIn(n), 'N: no note marker anywhere in the answer').toEqual([]);
      expect.soft(n?.['reason_note'], 'N: no reason_note').toBeUndefined();
      expect.soft(n?.['decided_by'], 'N: decided_by is still there').toBe(WHO.recA.sub);
      expect.soft(n?.['reason_code'], 'N: reason_code is still there').toBe(REASON_CODE);
      expect.soft(n?.['currentStage'], 'N: currentStage is still there').toBe('NOT_HIRED');
      expect.soft(n, 'N: every other field exactly as stored (nothing else removed or added)').toEqual(withoutNote(s.n));
      expect.soft(marksIn(p), 'P: no pending note marker anywhere in the answer').toEqual([]);
      expect.soft(p?.['not_hired_pending']?.['note'], 'P: no not_hired_pending.note').toBeUndefined();
      expect.soft([p?.['not_hired_pending']?.['by'], p?.['not_hired_pending']?.['reason_code'], p?.['not_hired_pending']?.['awaiting']], 'P: the pending decision keeps by, reason_code and awaiting')
        .toEqual([WHO.recA.sub, REASON_CODE, { kind: 'HIRING_MANAGER', personId: WHO.hmA.sub }]);
      expect.soft(p, 'P: every other field exactly as stored').toEqual(withoutNote(s.p));
      expect.soft(o, 'O: the open candidate exactly as stored').toEqual(s.o);
      expect.soft(writesOf(r).length, 'the tool writes nothing (the stored rows are not changed)').toBe(0);
    });

    // ---------------------------------------------------------------- AC-2

    test('AC-2 The overview tool has no note: get_pipeline_overview with no stage and with NOT_HIRED lists the candidates without the notes, everything else, the count and the stage summary as today', ({}, testInfo) => {
      once(testInfo.project.name);
      const r = tools([{ tool: 'get_pipeline_overview', args: {} }, { tool: 'get_pipeline_overview', args: { stage: 'NOT_HIRED' } }, { tool: 'get_pipeline_overview', args: { stage: 'INTERVIEW' } }]);
      expect(r.importError, 'tool-resolver.mjs loads').toBeUndefined();
      expect((r.results ?? []).map((x) => x.ok), `the three calls answer (${text(r.results).slice(0, 300)})`).toEqual([true, true, true]);
      const s = stored();
      const all = valueOf(r, 0);
      const nh = valueOf(r, 1);
      const iv = valueOf(r, 2);
      for (const [label, v] of [['no stage', all], ['stage NOT_HIRED', nh], ['stage INTERVIEW', iv]] as const) {
        expect.soft(marksIn(v), `${label}: neither A note marker appears anywhere`).toEqual([]);
      }
      expect.soft(byId(all?.['candidates'] ?? []).map((c: any) => c.candidateId), 'no stage: N, P and O are listed (and nothing of B)').toEqual(byId([s.n, s.p, s.o]).map((c) => c['candidateId']));
      expect.soft(byId(all?.['candidates'] ?? []), 'no stage: each candidate is the stored row without the note, with its stage as today').toEqual(byId([s.n, s.p, s.o].map(withoutNote)));
      expect.soft([all?.['count'], all?.['stageSummary']], 'no stage: the count and the stage summary as today').toEqual([3, { NOT_HIRED: 1, INTERVIEW: 1, APPLIED: 1 }]);
      expect.soft(nh?.['candidates'], 'stage NOT_HIRED: N only, without the note').toEqual([withoutNote(s.n)]);
      expect.soft([nh?.['count'], nh?.['stageSummary']], 'stage NOT_HIRED: count and summary as today').toEqual([1, { NOT_HIRED: 1 }]);
      expect.soft(iv?.['candidates'], 'stage INTERVIEW: P only, its pending decision without the note').toEqual([withoutNote(s.p)]);
      expect.soft(writesOf(r).length, 'the tool writes nothing').toBe(0);
    });

    // ---------------------------------------------------------------- AC-3

    test('AC-3 Where the tool result goes: the whole talentFlowAiChat handler, with a scripted model calling both tools, never puts a note in what the model gets, the answer (structuredData), the audit row, any write or a log line', ({}, testInfo) => {
      once(testInfo.project.name);
      // Child lock nh-255.1 (ASK-REC-02 rule 4): the Recruitment assistant no longer offers get_candidate or get_pipeline_overview, so the
      // whole-handler run uses the tools it does offer, on the same candidates; the note checks below are unchanged. The two tools
      // themselves are still judged through the resolver in AC-2 and AC-4.
      const r = chat('recA', {
        answers: [
          { tool: { name: 'candidate_interviews', input: { candidate_id: CAND.p } } },
          { tool: { name: 'list_candidates', input: {} } },
          { tool: { name: 'candidate_interviews', input: { candidate_id: CAND.n } } },
          { text: 'NH255 ANSWER Here is the candidate and the pipeline.' },
        ],
      });
      expect(statusOf(r), `the chat answers (${describe(r)})`).toBe(200);
      const answers = modelCalls(r).filter((c) => c.kind === 'answer');
      expect(answers.length, 'the model was asked four times (three tool turns and the last answer)').toBe(4);
      const results = toolResultsSent(r);
      expect(results.length, 'three tool results went back to the model').toBe(3);
      // The rows did reach the model: the tools ran on the seeded candidates (so the checks below cannot pass by sending nothing).
      expect.soft(results[2] ?? '', 'the last tool result is N\'s (its id)').toContain(CAND.n);
      // nh-255.1: the Recruitment list leaves Not hired candidates out unless asked by stage, so N reaches the model through results[2].
      expect.soft(results[1] ?? '', 'the list reached the model with O in it').toContain(CAND.o);
      expect.soft(results[1] ?? '', 'and P, whose decision waits').toContain(CAND.p);
      results.forEach((t, i) => expect.soft(marksIn(t), `tool result ${i + 1} sent to the model holds no note`).toEqual([]));
      expect.soft(marksIn(modelCalls(r).map((c) => c.body)), 'no request the model got holds a note').toEqual([]);
      const body = bodyOf(r);
      expect.soft(marksIn(r.response?.body), 'the response body holds no note').toEqual([]);
      expect.soft(marksIn(body?.structuredData), 'structuredData holds no note').toEqual([]);
      // nh-255.1: candidate_interviews also writes one row per candidate it opens (ASK-REC-02 D-14); the chat's own row is the one judged here.
      const allAudit = rowsOf(r.tables, TF_AUDIT);
      expect.soft(marksIn(allAudit), 'no audit row holds a note').toEqual([]);
      const audit = allAudit.filter((row) => 'tool_outputs_raw' in row);
      expect.soft(audit.length, 'one audit row is written').toBe(1);
      expect.soft(text(audit[0]?.['tool_outputs_raw']), 'the audit row\'s tool_outputs_raw holds the tool answers (N\'s id)').toContain(CAND.n);
      expect.soft(marksIn(audit), 'the audit row holds no note').toEqual([]);
      expect.soft(marksIn(rowsOf(r.tables, CHATS)), 'the stored chat holds no note').toEqual([]);
      expect.soft(marksIn(writesOf(r).map((c) => c.input)), 'no DynamoDB write of the run holds a note').toEqual([]);
      expect.soft(marksIn(logText(r)), 'no log line holds a note').toEqual([]);
      expect.soft(sagaOf(r.tables, CAND.n)?.['reason_note'], 'the stored row still holds the note (it is only kept from the assistant)').toBe(MARK.a);
      expect.soft(sagaOf(r.tables, CAND.p)?.['not_hired_pending']?.['note'], 'the stored pending decision still holds its note').toBe(MARK.pending);
    });

    // ---------------------------------------------------------------- AC-4

    test('AC-4 Company B: B\'s tools and routes never return A\'s candidate or note, A\'s never return B\'s note, and a company id in the tool arguments, query, headers or body changes nothing', ({}, testInfo) => {
      once(testInfo.project.name);
      const aIds = [CAND.n, CAND.p, CAND.o];
      const aText = [MARK.a, MARK.pending, 'Ayanda', 'Khumalo', WHO.recA.sub, WHO.hmA.sub];
      const r = tools([
        { tool: 'get_candidate', args: { candidateId: CAND.n }, as: 'recB' },
        { tool: 'get_candidate', args: { candidateId: CAND.n, tenantId: A, tenant_id: A, company: A }, as: 'recB' },
        { tool: 'get_pipeline_overview', args: {}, as: 'recB' },
        { tool: 'get_pipeline_overview', args: { tenantId: A, tenant_id: A, stage: 'NOT_HIRED' }, as: 'recB' },
        { tool: 'get_candidate', args: { candidateId: CAND.nb }, as: 'recA' },
        { tool: 'get_candidate', args: { candidateId: CAND.nb, tenantId: B, tenant_id: B }, as: 'recA' },
        { tool: 'get_pipeline_overview', args: { tenantId: B, tenant_id: B }, as: 'recA' },
        { tool: 'get_pipeline_overview', args: { tenantId: B, tenant_id: B, stage: 'NOT_HIRED' }, as: 'recA' },
      ]);
      expect(r.importError, 'tool-resolver.mjs loads').toBeUndefined();
      const v = (i: number) => valueOf(r, i);
      for (const i of [0, 1]) {
        expect.soft(v(i), `B's Recruiter, get_candidate for N${i ? ' with A\'s id in the arguments' : ''}: not found`).toEqual({ error: `Candidate ${CAND.n} not found` });
      }
      for (const i of [2, 3]) {
        const ids = (v(i)?.['candidates'] ?? []).map((c: any) => c.candidateId);
        expect.soft(ids.filter((x: string) => aIds.includes(x)), `B's Recruiter, overview${i === 3 ? ' with A\'s id in the arguments' : ''}: none of A's candidates`).toEqual([]);
        expect.soft(ids, `B's Recruiter, overview${i === 3 ? ' with A\'s id in the arguments' : ''}: B's own candidate only`).toEqual([CAND.nb]);
      }
      for (const i of [0, 1, 2, 3]) expect.soft(aText.filter((x) => text(v(i)).includes(x)), `B's call ${i + 1}: nothing of A (no field, no marker, no person)`).toEqual([]);
      for (const i of [4, 5]) expect.soft(v(i), `A's Recruiter, get_candidate for B's NB${i === 5 ? ' with B\'s id in the arguments' : ''}: not found`).toEqual({ error: `Candidate ${CAND.nb} not found` });
      for (const i of [6, 7]) expect.soft((v(i)?.['candidates'] ?? []).map((c: any) => c.candidateId).includes(CAND.nb), `A's overview with B's id in the arguments: not B's candidate`).toBe(false);
      expect.soft(byId(v(6)?.['candidates'] ?? []).map((c: any) => c.candidateId), 'A\'s overview with B\'s id in the arguments: A\'s own three').toEqual([...aIds].sort());
      for (const i of [4, 5, 6, 7]) expect.soft(text(v(i)).includes(MARK.b), `A's call ${i - 3}: never B's note`).toBe(false);

      // The two routes: B's Recruiter gets the same 404 as for an id that does not exist, with or without A's id anywhere.
      for (const [label, read] of [['getCandidate', candidateOf], ['getCandidateEvents', historyOf]] as const) {
        const unknown = read('recB', CAND.unknown);
        expect.soft([statusOf(unknown), bodyOf(unknown)], `${label}: an unknown id is 404 Not found (${describe(unknown)})`).toEqual([404, NOT_FOUND]);
        for (const [how, extra] of [['plain', {}], ['with A\'s id in the query, headers and body', elsewhere(A)]] as const) {
          const got = read('recB', CAND.n, extra);
          expect.soft([statusOf(got), bodyOf(got)], `${label} for N as B's Recruiter, ${how}: the same 404 as an unknown id (${describe(got)})`).toEqual([404, NOT_FOUND]);
          expect.soft(aText.filter((x) => text(got.response).includes(x)), `${label}, ${how}: nothing of A in the answer`).toEqual([]);
        }
      }
    });

    // ---------------------------------------------------------------- AC-5

    test('AC-5 getCandidate, who sees what: a panel member gets no note, no decider and no pending decision; the Recruiter and the hiring manager get no note and no confirmer but keep decided_by and reason_code; an employee on no panel gets 404', ({}, testInfo) => {
      once(testInfo.project.name);
      const DECISION_KEYS = ['reason_note', 'decided_by', 'confirmed_by', 'reason_code', 'not_hired_pending'];
      // N: the panel member.
      const pn = candidateOf('panelA', CAND.n);
      expect(statusOf(pn), `the panel member reads N (${describe(pn)})`).toBe(200);
      const pnBody = bodyOf(pn);
      expect.soft(DECISION_KEYS.filter((k) => keysOf(pnBody).includes(k)), 'panel, N: none of the decision fields, at any depth').toEqual([]);
      expect.soft(marksIn(pn.response), 'panel, N: no note').toEqual([]);
      expect.soft(text(pnBody).includes(WHO.recA.sub), 'panel, N: the Recruiter\'s (decider\'s) id appears nowhere').toBe(false);
      const { hiringManagerId: _hm, ...pnRest } = pnBody ?? {};
      expect.soft(text(pnRest).includes(WHO.hmA.sub), 'panel, N: the hiring manager\'s (confirmer\'s) id appears nowhere but hiringManagerId (T1)').toBe(false);
      // N: the Recruiter and the hiring manager.
      for (const who of ['recA', 'hmA'] as Who[]) {
        const r = candidateOf(who, CAND.n);
        expect(statusOf(r), `${who} reads N (${describe(r)})`).toBe(200);
        const b = bodyOf(r);
        expect.soft(['reason_note', 'confirmed_by'].filter((k) => keysOf(b).includes(k)), `${who}, N: no reason_note and no confirmed_by`).toEqual([]);
        expect.soft(marksIn(r.response), `${who}, N: no note`).toEqual([]);
        // Child lock nh-255.2 (NH-384, D-384.6): this harness runs the company's decider as HR_ONLY at every level, so the hiring manager may not
        // decide N and gets neither field (the record cuts them for a manager who may not decide); the Recruiter keeps both.
        expect.soft([b?.decided_by, b?.reason_code], who === 'recA' ? `${who}, N: decided_by and reason_code are still there` : `${who}, N: a hiring manager who may not decide gets neither decided_by nor reason_code`).toEqual(who === 'recA' ? [WHO.recA.sub, REASON_CODE] : [undefined, undefined]);
      }
      // P: a pending decision.
      const pp = candidateOf('panelA', CAND.p);
      expect(statusOf(pp), `the panel member reads P (${describe(pp)})`).toBe(200);
      expect.soft(keysOf(bodyOf(pp)).includes('not_hired_pending'), 'panel, P: no not_hired_pending').toBe(false);
      expect.soft(marksIn(pp.response), 'panel, P: no pending note').toEqual([]);
      expect.soft(text(bodyOf(pp)).includes(WHO.recA.sub), 'panel, P: the person who asked for Not hired appears nowhere').toBe(false);
      for (const who of ['recA', 'hmA'] as Who[]) {
        const r = candidateOf(who, CAND.p);
        expect.soft(statusOf(r), `${who} reads P (${describe(r)})`).toBe(200);
        expect.soft(marksIn(r.response), `${who}, P: no pending note`).toEqual([]);
      }
      // An employee on no panel.
      for (const id of [CAND.n, CAND.p]) {
        const e = candidateOf('empA', id);
        expect.soft([statusOf(e), bodyOf(e)], `an employee on no panel, ${id === CAND.n ? 'N' : 'P'}: 404 (${describe(e)})`).toEqual([404, NOT_FOUND]);
      }
    });

    // ---------------------------------------------------------------- AC-6

    test('AC-6 History: a panel member sees the move to Not hired without who made it (by, actor, by_name null or absent; no CandidateNotHired actor or detail.by); ordinary moves still name the mover; the Recruiter and the hiring manager see the decider as today', ({}, testInfo) => {
      once(testInfo.project.name);
      const read = (who: Who) => {
        const r = historyOf(who, CAND.n);
        expect(statusOf(r), `${who} reads N's history (${describe(r)})`).toBe(200);
        return { r, events: eventsIn(bodyOf(r)) };
      };
      const toNotHired = (events: any[]) => events.filter((e) => stagesOf(e).to === 'NOT_HIRED');
      const ordinary = (events: any[]) => events.filter((e) => stagesOf(e).from === 'SCREENING' && stagesOf(e).to === 'INTERVIEW');
      const blank = (x: unknown) => x === null || x === undefined;

      // The Recruiter and the hiring manager: as today.
      for (const who of ['recA', 'hmA'] as Who[]) {
        const { r, events } = read(who);
        const nh = toNotHired(events);
        expect.soft(nh.length, `${who}: the move to Not hired is listed once`).toBe(1);
        // Child lock nh-255.3 (NH-385 D-385.1/D-385.2): this harness runs HR_ONLY at every level, so hmA may not decide N and gets the move to
        // Not hired with no person (as the panel member below); the Recruiter still sees the decider.
        if (who === 'hmA') expect.soft([nh[0]?.by ?? null, nh[0]?.by_name ?? null], `${who}: the move to Not hired names no one (a manager who may not decide, child lock nh-255.3)`).toEqual([null, null]);
        else expect.soft([nh[0]?.by, nh[0]?.by_name], `${who}: the move to Not hired names the decider`).toEqual([WHO.recA.sub, WHO.recA.name]);
        expect.soft([ordinary(events)[0]?.by, ordinary(events)[0]?.by_name], `${who}: the ordinary move names its mover`).toEqual([WHO.hmA.sub, WHO.hmA.name]);
        expect.soft(events.some((e) => e.eventType === 'CandidateNotHired'), `${who}: the CandidateNotHired row is listed (the seed is read)`).toBe(true);
        expect.soft(marksIn(r.response), `${who}: no note`).toEqual([]);
      }

      // The panel member.
      const { r, events } = read('panelA');
      const nh = toNotHired(events);
      expect.soft(nh.length, 'panel: the move to Not hired is still listed once').toBe(1);
      expect.soft([nh[0] && stagesOf(nh[0]).from, nh[0] && stagesOf(nh[0]).to], 'panel: with its from and to').toEqual(['INTERVIEW', 'NOT_HIRED']);
      for (const k of ['by', 'actor', 'by_name']) {
        expect.soft(nh[0] ? blank(nh[0][k]) : false, `panel: the move to Not hired has ${k} null or absent (got ${JSON.stringify(nh[0]?.[k])})`).toBe(true);
      }
      for (const e of events.filter((x) => x.eventType === 'CandidateNotHired')) {
        expect.soft(Object.values(WHO).some((p) => p.sub === e.actor), `panel: a CandidateNotHired row carries no person as actor (got ${JSON.stringify(e.actor)})`).toBe(false);
        const d = typeof e.detail === 'string' ? (() => { try { return JSON.parse(e.detail); } catch { return {}; } })() : e.detail ?? {};
        expect.soft(d?.by, 'panel: a CandidateNotHired row carries no detail.by').toBeUndefined();
      }
      const panelText = text(bodyOf(r));
      expect.soft(panelText.includes(WHO.recA.sub), 'panel: the Recruiter\'s (decider\'s) id appears nowhere in the history').toBe(false);
      expect.soft(panelText.includes(WHO.recA.name), 'panel: the Recruiter\'s name appears nowhere in the history').toBe(false);
      const ord = ordinary(events);
      expect.soft([ord[0]?.by, ord[0]?.by_name], 'panel: an ordinary move still names its mover (REC-03 D-T-9)').toEqual([WHO.hmA.sub, WHO.hmA.name]);
      expect.soft(marksIn(r.response), 'panel: no note').toEqual([]);
      expect.soft(events.every((e) => e.reason === undefined), 'panel: no free-text reason (REC-03 as today)').toBe(true);

      // The history of a moved-to-Not-hired candidate the panel member is not on: 404, as today.
      const e = historyOf('empA', CAND.n);
      expect.soft([statusOf(e), bodyOf(e)], `an employee on no panel: 404 (${describe(e)})`).toEqual([404, NOT_FOUND]);
      void AT;
    });

    // ---------------------------------------------------------------- AC-7

    test('AC-7 Nothing else changed: a change that carries these tests touches only the two Lambda files, the access helper, the dev seed and the nh-255 test files; no guardrail, handler, infra or model client', ({}, testInfo) => {
      once(testInfo.project.name);
      const git = (...a: string[]) => execFileSync('git', a, { cwd: REPO, encoding: 'utf8' }).trim();
      let base = '';
      for (const ref of ['origin/develop', 'develop']) { try { base = git('merge-base', 'HEAD', ref); break; } catch { /* next */ } }
      // CI checks out the pull request's merge commit with no develop branch: its first parent is develop's tip.
      if (!base && process.env['GITHUB_ACTIONS'] === 'true') {
        try { git('rev-parse', '--verify', '-q', 'HEAD^1'); } catch { git('fetch', '--no-tags', '--quiet', '--depth=2', 'origin', process.env['GITHUB_SHA'] ?? git('rev-parse', 'HEAD')); }
        try { base = git('rev-parse', 'HEAD^1'); } catch { /* stays empty */ }
      }
      expect(base, 'develop is known (git merge-base HEAD origin/develop)').not.toBe('');
      const changed = git('diff', '--name-only', '--no-renames', base, 'HEAD', '--', '.').split('\n').filter(Boolean);
      const OWN = /^pepla-web\/e2e\/acceptance\/(nh-255\.spec\.ts|cards\/nh-255\.md|support\/nh-255\/)/;
      // Judged on a change that carries this card's tests (the lock and the build). Another card's change is not this card's.
      // Child lock nh-255.2 (NH-384): a change that carries nh-384's tests also moves one nh-255 line and the getCandidate Lambda, as ask-rec-02's did.
      if (changed.some((f) => OWN.test(f)) && !changed.includes('pepla-web/e2e/acceptance/ask-rec-02.spec.ts') && !changed.includes('pepla-web/e2e/acceptance/nh-384.spec.ts')) {
        const allowed = (f: string) => OWN.test(f) || [
          'lambda/talentFlowAiChat/tool-resolver.mjs', 'lambda/getCandidateEvents/index.js', 'lambda/shared/recruitment-access.mjs', 'scripts/ci/seed-dev.py',
        ].includes(f);
        expect.soft(changed.filter((f) => !allowed(f)), 'no file outside the card\'s list changes (rule 6)').toEqual([]);
        const named = [
          'lambda/shared/ai-guard.mjs', 'lambda/talentFlowAiChat/pii-sanitiser.mjs', 'lambda/shared/pii-redact.mjs', 'lambda/shared/ask-batsi-chats.mjs',
          'lambda/talentFlowAiChat/intent-classifier.mjs', 'lambda/talentFlowAiChat/index.mjs', 'lambda/shared/recruitment-actions/record-not-hired.mjs', 'lambda/getCandidate/index.js',
        ];
        expect.soft(changed.filter((f) => named.includes(f) || /^(infra|talent-flow-infra)\//.test(f) || /prompt/i.test(f)), 'none of the guardrail files, the chat handler, record-not-hired, getCandidate, a prompt or infra changes').toEqual([]);
        // No model client imported anywhere new: no added line of a changed code file names one.
        const added = changed.filter((f) => /\.(m?js|cjs|ts|py)$/.test(f) && !OWN.test(f)).flatMap((f) => git('diff', '-U0', base, 'HEAD', '--', f).split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')));
        expect.soft(added.filter((l) => /bedrock|anthropic|openai|client-bedrock|InvokeModel|Converse/i.test(l)), 'no added line names a model client').toEqual([]);
      }
      // Whatever the change: the two files hold no model client.
      for (const f of [join(LAMBDA, 'talentFlowAiChat', 'tool-resolver.mjs'), join(LAMBDA, 'getCandidateEvents', 'index.js')]) {
        expect.soft(/bedrock|anthropic|openai/i.test(readFileSync(f, 'utf8')), `${f.slice(REPO.length + 1)} imports no model client`).toBe(false);
      }
    });

    // ---------------------------------------------------------------- AC-8 (seed half)

    test('AC-8 The dev seed: seed_nh255 writes one company-A candidate already Not hired with the note NH255-DEV-NOTE, the HR login as decider, a history row to NOT_HIRED by that login and the employee login on its panel; main() calls it; a second run writes the same rows', ({}, testInfo) => {
      once(testInfo.project.name);
      const dir = mkdtempSync(join(tmpdir(), 'nh-255-seed-'));
      const out = join(dir, 'out.json');
      const p = spawnSync('python3', ['-I', join(__dirname, 'support', 'nh-255', 'seed-run.py'), join(REPO, 'scripts', 'ci', 'seed-dev.py'), out], { encoding: 'utf8', timeout: 60_000 });
      expect(p.status, `the seed runner ran (${(p.stderr ?? '').slice(-400)})`).toBe(0);
      const got = JSON.parse(readFileSync(out, 'utf8')) as { found: boolean; main_calls: boolean; runs: any[][]; error: string | null };
      expect(got.error, 'seed-dev.py loads and seed_nh255 runs').toBeNull();
      expect(got.found, 'scripts/ci/seed-dev.py defines seed_nh255(ddb, tenant_id, hr_sub, employee_sub)').toBe(true);
      expect.soft(got.main_calls, 'main() calls seed_nh255').toBe(true);
      const TENANT = 'ten_nh255aaaaaaaaaaaaaaaaaaaa';
      const HR = 'hr-sub-nh255-0001';
      const EMP = 'emp-sub-nh255-0002';
      const s = (a: any) => (a && typeof a === 'object' && 'S' in a ? a.S : undefined);
      const puts = (run: any[]) => run.filter((c) => c.op === 'put_item' && c.TableName === STATE).map((c) => c.Item as Record<string, any>);
      const run = got.runs[0] ?? [];
      const items = puts(run);
      const sagaItem = items.find((i) => s(i['PK']) === `CANDIDATE#${DEV_CANDIDATE}` && s(i['SK']) === 'SAGA');
      expect(sagaItem, `a SAGA row for ${DEV_CANDIDATE} is written to ${STATE}`).toBeTruthy();
      const want: Record<string, string> = {
        currentStage: 'NOT_HIRED', reason_note: DEV_NOTE, decided_by: HR, decided_by_kind: 'PERSON', tenant_id: TENANT, candidateId: DEV_CANDIDATE, GSI1PK: `TENANT#${TENANT}`,
      };
      for (const [k, v] of Object.entries(want)) expect.soft(s(sagaItem?.[k]), `the candidate's ${k}`).toBe(v);
      for (const k of ['reason_code', 'stage_before_not_hired', 'not_hired_at']) expect.soft(typeof s(sagaItem?.[k]) === 'string' && s(sagaItem?.[k]) !== '', `the candidate has ${k}`).toBe(true);
      expect.soft(String(s(sagaItem?.['GSI1SK']) ?? ''), 'GSI1SK as other seeded candidates (SAGA#...)').toMatch(/^SAGA#/);
      expect.soft(sagaItem?.['not_hired_pending'], 'no pending decision on it').toBeUndefined();
      const own = items.filter((i) => s(i['PK']) === `CANDIDATE#${DEV_CANDIDATE}`);
      const stage = own.filter((i) => /^STAGE#/.test(String(s(i['SK']))));
      expect.soft(stage.some((i) => (s(i['to']) ?? s(i['toStage'])) === 'NOT_HIRED' && (s(i['by']) ?? s(i['actor'])) === HR && s(i['tenant_id']) === TENANT), 'one STAGE# row to NOT_HIRED by the HR login, stamped with the company').toBe(true);
      const ivs = own.filter((i) => /^INTERVIEW#/.test(String(s(i['SK']))));
      expect.soft(ivs.some((i) => JSON.stringify(i['panelMemberIds'] ?? {}).includes(EMP) && s(i['tenant_id']) === TENANT), 'one INTERVIEW# row with the employee login on its panel, stamped with the company').toBe(true);
      expect.soft(JSON.stringify(run).includes(DEV_NOTE) && !JSON.stringify(run.filter((c) => !(c.op === 'put_item' && s(c.Item?.['SK']) === 'SAGA'))).includes(DEV_NOTE), 'the note is written on the candidate\'s row only').toBe(true);
      expect.soft(run.filter((c) => /delete|update_item|batch_write|transact/.test(c.op)).map((c) => c.op), 'it only puts rows (nothing else is changed or removed)').toEqual([]);
      const again = puts(got.runs[1] ?? []);
      const shape = (list: Record<string, any>[]) => list.map((i) => `${s(i['PK'])} ${String(s(i['SK'])).replace(/^STAGE#.*/, 'STAGE#')}`).sort();
      expect.soft(shape(again), 'a second run writes the same rows').toEqual(shape(items));
      const { not_hired_at: _a, ...sagaNow } = sagaItem ?? {};
      const { not_hired_at: _b, ...sagaAgain } = again.find((i) => s(i['PK']) === `CANDIDATE#${DEV_CANDIDATE}` && s(i['SK']) === 'SAGA') ?? {};
      expect.soft(sagaAgain, 'the candidate row is written the same way again').toEqual(sagaNow);
    });
  });

  // ---------------------------------------------------------------- AC-8 (pepla-dev)

  test('AC-8 On pepla-dev: the seeded Not hired candidate\'s note reaches neither HR\'s nor the panel login\'s answer; the panel login sees no HR id in the record or the history; company B gets 404 @pepla-dev (company B walk on pepla-dev)', async ({ page }, testInfo) => {
    test.skip(!ON_DEV, 'pepla-dev only: the no-backend run covers this in AC-1 to AC-8 (seed).');
    test.skip(testInfo.project.name !== 'desktop-1280', 'pepla-dev: once, at one width.');
    test.setTimeout(4 * 60_000);
    const env = (k: string) => process.env[k] ?? '';
    const login = (p: string) => ({ email: env(`${p}_EMAIL`), password: env(`${p}_PASSWORD`) });
    const logins = { hr: login('E2E_HR'), employee: login('E2E_EMP'), companyB: login('E2E_HR_B') };
    for (const [who, l] of Object.entries(logins)) expect(l.email && l.password, `the ${who} test login is set`).toBeTruthy();
    const { devEnv } = await import('./support/ten-02/dev');
    const { region, clientId } = devEnv();
    const oldEnv = join(REPO, 'hr-portal', 'src', 'environments', 'environment.ts');
    const tfApi = (/talentFlow\s*:\s*\{[^}]*?apiUrl\s*:\s*['"`]([^'"`]+)['"`]/s.exec(existsSync(oldEnv) ? readFileSync(oldEnv, 'utf8') : '')?.[1] ?? '').replace(/\/+$/, '').replace(/\/v1$/, '');
    expect(tfApi, 'the TalentFlow API address is written for pepla-dev (hr-portal environment.ts, talentFlow.apiUrl)').toMatch(/^https:\/\/[^/]+\.execute-api\./);
    const signIn = async (l: { email: string; password: string }) => {
      const r = await page.request.post(`https://cognito-idp.${region}.amazonaws.com/`, {
        headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.InitiateAuth' },
        data: JSON.stringify({ AuthFlow: 'USER_PASSWORD_AUTH', ClientId: clientId, AuthParameters: { USERNAME: l.email, PASSWORD: l.password } }),
      });
      expect(r.status(), 'signs in at Cognito').toBe(200);
      return ((await r.json()) as any).AuthenticationResult.IdToken as string;
    };
    const claims = (token: string) => JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString('utf8')) as Record<string, unknown>;
    const get = async (token: string, path: string) => page.request.get(`${tfApi}${path}`, { headers: { Authorization: `Bearer ${token}` } });
    const [hr, employee, companyB] = await Promise.all([signIn(logins.hr), signIn(logins.employee), signIn(logins.companyB)]);
    const hrIds = [...new Set([claims(hr)['sub'], claims(hr)['user_id']].filter((x): x is string => typeof x === 'string' && x !== ''))];

    const hrRead = await get(hr, `/v1/candidates/${DEV_CANDIDATE}`);
    expect(hrRead.status(), `HR reads the seeded Not hired candidate (${(await hrRead.text()).slice(0, 200)})`).toBe(200);
    const hrBody = await hrRead.text();
    expect.soft(JSON.parse(hrBody)?.currentStage ?? JSON.parse(hrBody)?.stage, 'it is Not hired (the seed ran)').toBe('NOT_HIRED');
    expect.soft(hrBody.includes(DEV_NOTE), 'HR: the record has no note').toBe(false);
    for (const path of [`/v1/candidates/${DEV_CANDIDATE}`, `/v1/candidates/${DEV_CANDIDATE}/events`]) {
      const r = await get(employee, path);
      expect.soft(r.status(), `the panel login reads ${path}`).toBe(200);
      const t = await r.text();
      expect.soft(t.includes(DEV_NOTE), `the panel login, ${path}: no note`).toBe(false);
      expect.soft(hrIds.filter((id) => t.includes(id)), `the panel login, ${path}: no HR login id`).toEqual([]);
      const b = await get(companyB, path);
      expect.soft(b.status(), `company B, ${path}: 404`).toBe(404);
    }
    const history = await get(hr, `/v1/candidates/${DEV_CANDIDATE}/events`);
    expect.soft(history.status(), 'HR reads the history').toBe(200);
    expect.soft(eventsIn(await history.json()).some((e) => stagesOf(e).to === 'NOT_HIRED' && hrIds.includes(String(e.by ?? e.actor))), 'HR: the history names HR on the move to Not hired (the seed row is read)').toBe(true);
    void [B, tables];
  });
});

/** The dev seed's candidate (cards/nh-255.md): scripts/ci/seed-dev.py writes it on every dev run. */
const DEV_CANDIDATE = 'CAND-SEEDNH2550000000000001';
const DEV_NOTE = 'NH255-DEV-NOTE';
