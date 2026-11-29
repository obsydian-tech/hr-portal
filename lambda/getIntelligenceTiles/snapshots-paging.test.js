'use strict';

/**
 * REC-09 follow-up: fetchSnapshots reads every page of a company's snapshots before it sorts and cuts to the limit.
 * Before, one page of 100 (in candidate-id order) was cut first, so a newer snapshot whose id sorts late never showed.
 * Run with `node --test`. The DynamoDB client's send is replaced; nothing leaves the machine.
 * The company helper is the real lambda/shared/tenant.mjs, and fixture rows carry tenant_id like stored rows do.
 */

process.env.STATE_TABLE_NAME = 'talent-flow-state';

const test = require('node:test');
const assert = require('node:assert/strict');
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');

const TEN_A = 'ten_' + 'a'.repeat(26);
const TEN_B = 'ten_' + 'b'.repeat(26);

const row = (id, computedAt, tenantId = TEN_A) => ({
  PK: { S: `TENANT#${tenantId}#SNAP` },
  SK: { S: `CAND#${id}` },
  tenant_id: { S: tenantId },
  candidateId: { S: id },
  computedAt: { S: computedAt },
});

/**
 * Stand-in for the table: rows in sort-key order, one page at most 100 rows (or the Limit asked for, if smaller),
 * a next-page key when more remain. Records every query it is asked.
 */
function fakeTable(rows, calls) {
  DynamoDBClient.prototype.send = async (command) => {
    const input = command.input;
    calls.push(input);
    const own = rows.filter((r) => r.PK.S === input.ExpressionAttributeValues[':pk'].S);
    const from = input.ExclusiveStartKey ? Number(input.ExclusiveStartKey.n.N) : 0;
    const size = Math.min(100, input.Limit ?? 100);
    const page = own.slice(from, from + size);
    const next = from + size;
    return { Items: page, ...(next < own.length ? { LastEvaluatedKey: { n: { N: String(next) } } } : {}) };
  };
}

async function load() {
  const T = await import('../shared/tenant.mjs');
  const { fetchSnapshots } = require('./index.js');
  return { T, fetchSnapshots };
}

test('a snapshot past the first 100 rows is still returned, newest first', async () => {
  const { T, fetchSnapshots } = await load();
  // 150 older rows with early ids, then the quiet candidate whose id sorts last but whose snapshot is the newest.
  const rows = Array.from({ length: 150 }, (_, i) => row(`CAND-01-${String(i).padStart(4, '0')}`, '2026-11-20T00:00:00Z'));
  rows.push(row('CAND-REC17-LATE', '2026-11-29T10:00:00Z'));
  const calls = [];
  fakeTable(rows, calls);

  const out = await fetchSnapshots(T, TEN_A, { limit: 50 });

  assert.ok(out.some((r) => r.candidateId === 'CAND-REC17-LATE'), 'the late candidate is in the result');
  assert.equal(out[0].candidateId, 'CAND-REC17-LATE');
  assert.equal(out.length, 50);
  assert.equal(calls.length, 2, 'both pages were read');
});

test('the query stays in the caller company: partition key from the company, other-company rows dropped', async () => {
  const { T, fetchSnapshots } = await load();
  const rows = [row('CAND-1', '2026-11-28T00:00:00Z'), row('CAND-X', '2026-11-29T00:00:00Z', TEN_B)];
  // A row of company B that sits in company A's partition must still be dropped by the real company check.
  rows.push({ ...row('CAND-STRAY', '2026-11-30T00:00:00Z', TEN_B), PK: { S: `TENANT#${TEN_A}#SNAP` } });
  const calls = [];
  fakeTable(rows, calls);

  const out = await fetchSnapshots(T, TEN_A, { limit: 50 });

  assert.deepEqual(out.map((r) => r.candidateId), ['CAND-1']);
  assert.equal(calls[0].ExpressionAttributeValues[':pk'].S, `TENANT#${TEN_A}#SNAP`);
});

test('paging stops at the safety cap instead of reading forever', async () => {
  const { T, fetchSnapshots } = await load();
  const rows = Array.from({ length: 6000 }, (_, i) => row(`CAND-${i}`, '2026-11-20T00:00:00Z'));
  const calls = [];
  fakeTable(rows, calls);

  await fetchSnapshots(T, TEN_A, { limit: 50 });

  assert.equal(calls.length, 50, '5000 rows is 50 pages of 100');
});
