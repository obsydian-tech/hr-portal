'use strict';

/**
 * REC-09 follow-up: fetchSnapshots reads every page of a company's snapshots before it sorts and cuts to the limit.
 * Before, one page of 100 (in candidate-id order) was cut first, so a newer snapshot whose id sorts late never showed.
 * Run with `node --test`. The DynamoDB client's send is replaced; nothing leaves the machine.
 */

process.env.STATE_TABLE_NAME = 'talent-flow-state';

const test = require('node:test');
const assert = require('node:assert/strict');
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');

const TEN_A = 'ten_aaaaaaaaaaaaaaaaaaaaaaaaaa';
const TEN_B = 'ten_bbbbbbbbbbbbbbbbbbbbbbbbbb';

// Stand-in for the shared tenant helper: the partition key carries the company, and a row is owned only by its own company.
const T = {
  tenantKey: (tenantId, part) => `TENANT#${tenantId}#${part}`,
  ownsRow: (row, tenantId) => row.tenantId === tenantId,
};

const row = (id, computedAt, tenantId = TEN_A) => ({
  PK: { S: `TENANT#${tenantId}#SNAP` },
  SK: { S: `CAND#${id}` },
  tenantId: { S: tenantId },
  candidateId: { S: id },
  computedAt: { S: computedAt },
});

/** Replace send with a fake that serves `rows` 100 at a time and records every query it is asked. */
function fakeTable(rows, calls) {
  DynamoDBClient.prototype.send = async (command) => {
    const input = command.input;
    calls.push(input);
    const from = input.ExclusiveStartKey ? Number(input.ExclusiveStartKey.n.N) : 0;
    const page = rows.slice(from, from + 100);
    const next = from + 100;
    return { Items: page, ...(next < rows.length ? { LastEvaluatedKey: { n: { N: String(next) } } } : {}) };
  };
}

const { fetchSnapshots } = require('./index.js');

test('a snapshot past the first 100 rows is still returned, newest first', async () => {
  // 150 older rows with early ids, then the quiet candidate whose id sorts last but whose snapshot is the newest.
  const rows = Array.from({ length: 150 }, (_, i) => row(`CAND-01-${String(i).padStart(4, '0')}`, '2026-11-20T00:00:00Z'));
  rows.push(row('CAND-REC17-LATE', '2026-11-29T10:00:00Z'));
  const calls = [];
  fakeTable(rows, calls);

  const out = await fetchSnapshots(T, TEN_A, { limit: 50 });

  assert.equal(out.length, 50);
  assert.equal(out[0].candidateId, 'CAND-REC17-LATE');
  assert.equal(calls.length, 2, 'both pages were read');
  assert.equal(calls[1].ExclusiveStartKey.n.N, '100');
});

test('the query stays in the caller company: partition key from the company, other-company rows dropped', async () => {
  const rows = [row('CAND-1', '2026-11-28T00:00:00Z'), row('CAND-X', '2026-11-29T00:00:00Z', TEN_B)];
  const calls = [];
  fakeTable(rows, calls);

  const out = await fetchSnapshots(T, TEN_A, { limit: 50 });

  assert.deepEqual(out.map((r) => r.candidateId), ['CAND-1']);
  assert.equal(calls[0].ExpressionAttributeValues[':pk'].S, `TENANT#${TEN_A}#SNAP`);
});

test('paging stops at the safety cap instead of reading forever', async () => {
  const rows = Array.from({ length: 6000 }, (_, i) => row(`CAND-${i}`, '2026-11-20T00:00:00Z'));
  const calls = [];
  fakeTable(rows, calls);

  await fetchSnapshots(T, TEN_A, { limit: 50 });

  assert.equal(calls.length, 50, '5000 rows is 50 pages of 100');
});
