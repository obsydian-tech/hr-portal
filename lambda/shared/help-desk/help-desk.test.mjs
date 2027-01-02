/**
 * NH-458 (HD-01), spec D-458.9: the things that are true only until the later cards fill the calls in. Each later card edits this file.
 * Every call not built yet answers 501 NOT_READY and writes nothing, the three quiet events call nothing, and prod refuses the module.
 * Run by `npm test` in lambda/shared. No AWS: the client's send is replaced.
 */
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';

process.env.HELP_DESK_TABLE = 'help-desk';
process.env.CORE_PEOPLE_TABLE = 'core-people';
process.env.TENANTS_TABLE = 'tenants';

const HERE = dirname(fileURLToPath(import.meta.url));
const T = 'ten_0123456789abcdefghijklmnop';
const sent = [];
const S = (v) => ({ S: v });

/** A company with the module on, one person for each caller, and one row of every kind that is open to staff and not limited. */
mock.method(DynamoDBClient.prototype, 'send', async (command) => {
  const name = command.constructor.name;
  const input = command.input;
  sent.push({ name, table: input.TableName });
  if (input.TableName === 'tenants') return { Item: { pk: S(`TENANT#${T}`), sk: S('PROFILE'), status: S('ACTIVE'), modules: { SS: ['help_desk'] } } };
  if (input.TableName === 'core-people' && input.IndexName === 'by_signin') {
    const sub = input.ExpressionAttributeValues[':s'].S;
    return { Items: [{ pk: S(`TENANT#${T}#PERSON#p-${sub}`), sk: S('PROFILE'), user_sub: S(sub), tenant_id: S(T) }] };
  }
  if (input.TableName === 'core-people') {
    const personId = input.ExpressionAttributeValues[':pk'].S.split('#PERSON#')[1];
    return { Items: [{ pk: S(`TENANT#${T}#PERSON#${personId}`), sk: S('PROFILE'), tenant_id: S(T), person_id: S(personId), status: S('ACTIVE'), department: S('Sales'), user_sub: S(personId.slice(2)) }] };
  }
  return { Item: { tenant_id: S(T), state: S('PUBLISHED'), asker_id: S('p-emp'), maker_sub: S('emp'), audience: { M: { kind: S('all') } }, value: { M: { open: { BOOL: true } } } } };
});

const { isSettingsCall } = await import('./settings-calls.mjs');
const { isItemsCall } = await import('./items-calls.mjs');
const { handler: me } = await import('../../helpDeskMe/index.mjs');
const { handler: hr } = await import('../../helpDeskHr/index.mjs');
const { handler: reader } = await import('../../helpDeskReader/index.mjs');

const event = (routeKey, group, sub) => ({
  routeKey,
  pathParameters: Object.fromEntries([...routeKey.matchAll(/\{(\w+)\}/g)].map(([, n]) => [n, n === 'type' ? 'topics' : 'id-1'])),
  body: '{}',
  requestContext: { authorizer: { jwt: { claims: { token_use: 'id', sub, tenant_id: T, 'cognito:groups': [group] } } } },
});

const routesOf = (file) => [...readFileSync(join(HERE, '..', '..', file), 'utf8').matchAll(/^\s*'((?:GET|POST|PUT) \/v1\/help-desk[^']*)'/gm)].map((m) => m[1]);
const WRITES = /^(Put|Update|Delete|BatchWrite|TransactWrite)/;

const BUILT_BY_NH_463 = ['GET /v1/help-desk/items/{id}/file', 'GET /v1/help-desk/hr/items/{id}/file', 'POST /v1/help-desk/hr/uploads', 'POST /v1/help-desk/uploads/{id}/check']; // documents; a sheet is built by NH-464, a reply upload by NH-468
const BUILT_BY_NH_462 = ['GET /v1/help-desk/home', 'GET /v1/help-desk/search', 'GET /v1/help-desk/items/{id}', 'POST /v1/help-desk/items/{id}/helped'];
const BUILT_BY_NH_465 = ['GET /v1/help-desk/ask-form', 'GET /v1/help-desk/private-contacts', 'POST /v1/help-desk/questions', 'GET /v1/help-desk/questions', 'GET /v1/help-desk/questions/{id}', 'POST /v1/help-desk/questions/{id}/reply', 'POST /v1/help-desk/questions/{id}/outcome'];
const BUILT_BY_NH_466 = ['GET /v1/help-desk/hr/questions', 'GET /v1/help-desk/hr/questions/{id}', 'POST /v1/help-desk/hr/questions/{id}/reply', 'POST /v1/help-desk/hr/questions/{id}/ask-back', 'POST /v1/help-desk/hr/questions/{id}/notes', 'POST /v1/help-desk/hr/questions/{id}/assign', 'POST /v1/help-desk/hr/questions/{id}/limit', 'POST /v1/help-desk/hr/questions/{id}/close'];
const BUILT_BY_NH_468 = ['POST /v1/help-desk/uploads', 'GET /v1/help-desk/questions/{id}/files/{fileId}', 'GET /v1/help-desk/hr/questions/{id}/files/{fileId}']; // files on questions; the reply upload is on a call NH-463 built
const BUILT_BY_NH_469 = ['GET /v1/help-desk/today'];
const BUILT_BY_NH_467 = ['POST /v1/help-desk/hr/questions', 'GET /v1/help-desk/hr/today'];

test('every call of the three functions not built yet answers 501 NOT_READY to a caller who is allowed, and none writes', async () => {
  const cases = [
    [me, 'helpDeskMe/index.mjs', 'employee', 'emp', 15],
    [hr, 'helpDeskHr/index.mjs', 'hr_staff', 'hr', 33],
    [reader, 'helpDeskReader/index.mjs', 'employee', 'emp', 1],
  ];
  for (const [fn, file, group, sub, count] of cases) {
    const routes = routesOf(file);
    assert.equal(routes.length, count, `${file}: number of calls`);
    for (const routeKey of routes) {
      if (isSettingsCall(routeKey)) continue; // NH-460 and NH-470 built these
      if (isItemsCall(routeKey)) continue; // NH-461 built these seven
      if (fn === me && BUILT_BY_NH_462.includes(routeKey)) continue;
      if (BUILT_BY_NH_463.includes(routeKey)) continue;
      if (fn === me && BUILT_BY_NH_465.includes(routeKey)) continue;
      if (fn === hr && BUILT_BY_NH_466.includes(routeKey)) continue; // NH-466 built these eight
      if (BUILT_BY_NH_468.includes(routeKey)) continue; // NH-468 built these three
      if (fn === hr && BUILT_BY_NH_467.includes(routeKey)) continue; // NH-467 built these two
      if (fn === me && BUILT_BY_NH_469.includes(routeKey)) continue; // NH-469 built what "today" says about answering a topic
      const ev = event(routeKey, routeKey.includes('/settings') ? 'admin' : group, sub);
      if (routeKey.includes('/hr/uploads')) ev.body = JSON.stringify({ for: 'document' });
      if (routeKey.endsWith('/limit')) ev.requestContext.authorizer.jwt.claims['cognito:groups'] = ['hr_staff'];
      const answer = await fn(ev);
      assert.equal(answer.statusCode, 501, `${routeKey}: ${answer.statusCode} ${answer.body}`);
      assert.deepEqual(JSON.parse(answer.body), { error: 'NOT_READY' });
      assert.equal(answer.headers['Cache-Control'], 'no-store');
    }
  }
  assert.equal(sent.filter((c) => WRITES.test(c.name)).length, 0, 'no call writes');
});

test('the three quiet events (change feed, person.left, daily timer) call nothing', async () => {
  const before = sent.length;
  assert.deepEqual(await hr({ Records: [{ eventSource: 'aws:dynamodb', eventName: 'INSERT' }] }), { batchItemFailures: [] });
  assert.equal(await hr({ source: 'naleko.people', 'detail-type': 'person.left', detail: {} }), undefined);
  assert.equal(await hr({ source: 'aws.events', 'detail-type': 'Scheduled Event' }), undefined);
  assert.equal(sent.length, before, 'no AWS call');
});

test('anything else without a route is a fault, thrown again', async () => {
  const quiet = mock.method(console, 'error', () => {});
  await assert.rejects(() => hr({ routeKey: 'GET /v1/help-desk/nothing' }), /Unknown event/);
  quiet.mock.restore();
});

// ten-01 AC-6 runs this file on a copy of lambda/ alone, with no scripts/ beside it: there the check has nothing to read and is skipped.
const SCRIPTS = join(HERE, '..', '..', '..', 'scripts', 'tenancy');
test('set-modules refuses help_desk in prod until its seed is available', { skip: !existsSync(SCRIPTS) }, async () => {
  const seed = await import('../../../scripts/tenancy/module-seeds/help_desk.mjs');
  assert.equal(seed.available, false);
  assert.match(readFileSync(join(SCRIPTS, 'lib', 'set-modules.mjs'), 'utf8'), /seed\.available === false/);
});

test('NH-470 6.2: everyone mayRead lets in is named by readersOf, and the mark and the dates change who is named', async () => {
  const { readersOf } = await import('./questions.mjs');
  const { mayRead } = await import('./access.mjs');
  const people = { valid: async (ids) => ids.map((id) => ({ id, p: { given_name: id, first_name: id, last_name: 'X', user_sub: `sub-${id}` } })) };
  const head = { asker_id: 'asker', topic_id: '', topic_since: '2027-01-10T08:00:00.000Z' };
  const entry = { away_id: 'hr-away', person_id: 'standin', from: '2027-01-05', to: '2027-01-20', since: '2027-01-04T08:00:00.000Z', away_in_hr: true };
  const named = (more = {}, today = '2027-01-10') => ({ topics: [], groups: [], standIns: [{ ...entry, ...more }], today });
  const live = (n) => ({ ...n, hrAway: new Map([['standin', n.standIns.filter((s) => s.away_in_hr === true && n.today >= s.from && n.today <= s.to)]]) });
  const idsOf = async (n) => (await readersOf(head, n, people)).ids;
  // Marked, inside the dates: HR's stand-in reads, and is named.
  assert.equal(mayRead(head, live(named()), { personId: 'standin', isHr: false }), true);
  assert.deepEqual(await idsOf(named()), ['person standin']);
  // The day before and the day after: not named, and not let in.
  for (const day of ['2027-01-04', '2027-01-21']) {
    assert.equal(mayRead(head, live(named({}, day)), { personId: 'standin', isHr: false }), false, day);
    assert.deepEqual(await idsOf(named({}, day)), [], day);
  }
  // No mark: not named. A topic with an answerer of its own: HR's stand-in is not named for it.
  assert.deepEqual(await idsOf(named({ away_in_hr: false })), []);
  const own = { ...named(), topics: [{ id: 't1', answerers: [{ kind: 'person', id: 'nomsa', since: '2027-01-01T00:00:00.000Z' }] }] };
  assert.equal((await readersOf({ ...head, topic_id: 't1' }, own, people)).ids.includes('person standin'), false);
  // `seen` follows: the readers' ids differ before, during and after the dates.
  assert.notDeepEqual(await idsOf(named()), await idsOf(named({}, '2027-01-21')));
});
