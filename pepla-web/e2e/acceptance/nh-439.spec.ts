import { ON_DEV, expect, test } from './support/fixtures';
import { A, ME, SUB, TYPES, call, ct, logObjects, person, reqId, request, type Row, type Run } from './support/nh-373/world';

/**
 * NH-439 (leftovers of NH-373 step A, L-1): the employee's own request list and cancel read EVERY page of the store, up to five, and answer
 * the newest 10. Tests only (spec onboarding-cards/specs/NH-439.md). Runs the real lambda/myRequests handler in a fresh Node process
 * against nh-373's stand-ins, read only: nothing in support/nh-373 is changed. No browser, no dev test. Nothing calls Bedrock or any paid AI.
 * Every case keeps fewer than 10 requests on the first page, so a build that never pages would answer a short list and fail.
 */
const once = (t: import('@playwright/test').TestInfo) => test.skip(t.project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at one width, before merge: it runs a handler.');
const asJson = (r: Run) => `${r.status} ${r.raw.slice(0, 300)} ${r.error ? JSON.stringify(r.error).slice(0, 600) : ''}`;
const day = (n: number) => `2026-12-${String(n).padStart(2, '0')}T09:00:00.000Z`;
/** n requests, request k made on day k, so request n is the newest. Request `waiting` (if given) is the one that waits; all others are approved. */
const many = (n: number, waiting?: number): Row[] => Array.from({ length: n }, (_x, i) => request(ME, { n: i + 1, at: day(i + 1), type: waiting === i + 1 ? 'tax_number' : TYPES[i % 5], status: waiting === i + 1 ? 'OPEN' : 'APPROVED', ...(waiting === i + 1 ? {} : { decidedAt: day(i + 1), decidedBy: SUB.hr, decidedByName: 'Naledi Sithole', effective: '2026-12-10' }) }));
/** The list reads of the employee's partition: the paged look-ups with no filter and no index (cancel's look-up has a FilterExpression). */
const listReads = (r: Run) => r.queries.filter((c) => !c.input?.IndexName && !c.input?.FilterExpression);
const capped = (r: Run) => logObjects(r).filter((l) => JSON.stringify(l).includes('MY_REQUESTS_CAPPED'));

test.describe('NH-439 · the employee\'s request list reads every page', () => {
  test('AC-1 (a) 12 requests, 4 to a page: the newest 10, newest first, none twice; three list reads, each starting where the last ended; no cap line', async ({}, testInfo) => {
    once(testInfo);
    const r = call({ route: 'myList' }, { rows: person(ME, many(12)), pageRows: 4 });
    expect(r.status, asJson(r)).toBe(200);
    const ids = (r.body.requests as any[]).map((x) => x.request_id);
    expect.soft(ids, 'the newest 10, newest first').toEqual(Array.from({ length: 10 }, (_x, i) => reqId(12 - i)));
    expect.soft(new Set(ids).size, 'none twice').toBe(10);
    const reads = listReads(r);
    expect.soft(reads.length, 'three list reads (4 + 4 + 4 requests)').toBe(3);
    expect.soft(reads[0]?.input?.ExclusiveStartKey, 'the first read starts at the beginning').toBeUndefined();
    expect.soft(reads[1]?.input?.ExclusiveStartKey, 'the second read starts where the first stopped').toBeTruthy();
    expect.soft(reads[2]?.input?.ExclusiveStartKey, 'the third read starts where the second stopped').toBeTruthy();
    expect.soft(JSON.stringify(reads[2]?.input?.ExclusiveStartKey), 'and that is not where the first stopped').not.toEqual(JSON.stringify(reads[1]?.input?.ExclusiveStartKey));
    expect.soft(capped(r).length, 'nothing was cut, so no MY_REQUESTS_CAPPED line').toBe(0);
  });

  test('AC-1 (b) Cancel with the waiting request on a later page whichever way the store reads (12 requests, 3 to a page, the waiting one is the 6th oldest and the 7th newest): 200, the newest 10 answered, that one cancelled', async ({}, testInfo) => {
    once(testInfo);
    // The cancel look-up reads the person's partition in the store's own order (oldest first), the list newest first. Request 6 is on page two
    // read one way and page three read the other, so a look-up that stops after the first page misses it in either order.
    const rows = person({ ...ME, markers: { tax_number: reqId(6) } }, many(12, 6));
    const r = call({ route: 'myCancel', path: { request_id: reqId(6) } }, { rows, pageRows: 3 });
    expect(r.status, asJson(r)).toBe(200);
    const list = r.body.requests as any[];
    expect.soft(list.map((x) => x.request_id), 'the newest 10').toEqual(Array.from({ length: 10 }, (_x, i) => reqId(12 - i)));
    expect.soft(list.find((x) => x.request_id === reqId(6))?.status, 'the request it found is now cancelled').toBe('cancelled');
    expect.soft(list.filter((x) => x.status === 'waiting').length, 'none is still waiting').toBe(0);
    expect.soft(r.writes.length, 'one write').toBe(1);
  });

  test('AC-1 (c) 12 requests, 1 to a page: exactly five list reads, the newest 5 answered, one MY_REQUESTS_CAPPED line with the company and person ids and no request detail', async ({}, testInfo) => {
    once(testInfo);
    const r = call({ route: 'myList' }, { rows: person(ME, many(12)), pageRows: 1 });
    expect(r.status, asJson(r)).toBe(200);
    expect.soft(listReads(r).length, 'five list reads, not four, not six').toBe(5);
    expect.soft((r.body.requests as any[]).map((x) => x.request_id), 'the newest 5').toEqual(Array.from({ length: 5 }, (_x, i) => reqId(12 - i)));
    const lines = capped(r);
    expect.soft(lines.length, 'one MY_REQUESTS_CAPPED line').toBe(1);
    expect.soft(lines[0]?.tenant_id, 'it holds the company id').toBe(A);
    expect.soft(lines[0]?.person_id, 'it holds the person id').toBe(ME.id);
    expect.soft(Object.keys(lines[0] ?? {}).sort(), 'and nothing else but the level and the message').toEqual(['level', 'message', 'person_id', 'tenant_id']);
    const line = JSON.stringify(lines[0] ?? {});
    for (const bad of ['request_id', 'request_type', 'new_value', 'proof', 'reason', 'Bank letter', 'last4', reqId(12)]) {
      expect.soft(line.includes(bad), `the line holds no request detail (${bad})`).toBe(false);
    }
  });

  test('AC-1 (d) 5 requests, 1 to a page: all 5 answered, no MY_REQUESTS_CAPPED line', async ({}, testInfo) => {
    once(testInfo);
    const r = call({ route: 'myList' }, { rows: person(ME, many(5)), pageRows: 1 });
    expect(r.status, asJson(r)).toBe(200);
    expect.soft((r.body.requests as any[]).map((x) => x.request_id), 'all 5, newest first').toEqual(Array.from({ length: 5 }, (_x, i) => reqId(5 - i)));
    expect.soft(capped(r).length, 'nothing was cut, so no MY_REQUESTS_CAPPED line').toBe(0);
  });
});
