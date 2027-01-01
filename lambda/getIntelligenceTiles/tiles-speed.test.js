'use strict';

/**
 * Tiles speed: the candidates are worked out a few at a time, not one after the other, and the answer stays the same.
 * Each fake read waits 20 ms, like a real round trip. Run with `node --test`. Nothing leaves the machine.
 * The company helper is the real lambda/shared/tenant.mjs.
 */

process.env.STATE_TABLE_NAME = 'talent-flow-state';
process.env.CONFIG_TABLE_NAME = 'talent-flow-config';

// The shared modules (lambda/shared/*.mjs) import the AWS SDK, which in CI is installed only in this folder. Point those imports here,
// so the test runs the real shared code against the same SDK (and the same patched client) as index.js.
require('node:module').registerHooks({
  resolve(specifier, context, nextResolve) {
    // The people-names helper imports the sign-in service client, which is not installed here and is never called in these tests.
    if (specifier === '@aws-sdk/client-cognito-identity-provider') {
      return { url: 'data:text/javascript,export class CognitoIdentityProviderClient {}; export class AdminGetUserCommand {}', shortCircuit: true };
    }
    if (specifier.startsWith('@aws-sdk/')) return nextResolve(require.resolve(specifier), context);
    return nextResolve(specifier, context);
  },
});

const test = require('node:test');
const assert = require('node:assert/strict');
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { marshall } = require('@aws-sdk/util-dynamodb');

const TEN_A = 'ten_' + 'a'.repeat(26);
const TEN_B = 'ten_' + 'b'.repeat(26);
const LATENCY_MS = 20;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const RULE = { id: 'RULE-TEST-001', name: 'Test rule', enabled: true, severity: 'HIGH', conditions: [{ signal: 'DAYS_IN_CURRENT_STAGE', operator: 'greaterThanOrEqual', value: 0 }] };

const snapshot = (n) => ({ entityType: 'CANDIDATE', entityId: `CAND-${n}`, entityName: `Person ${n}`, computedAt: '2026-11-29T10:00:00Z', signals: {} });

/** Stand-in for both tables. Candidate 0 answers last, so a result that came back in "first finished" order would be out of order. */
function fakeTables({ otherCompany = [], counts }) {
  DynamoDBClient.prototype.send = async (command) => {
    const input = command.input;
    const name = command.constructor.name;
    counts.reads++;
    if (input.TableName === 'talent-flow-config') counts.configReads++;
    counts.inFlight++;
    counts.peak = Math.max(counts.peak, counts.inFlight);
    try {
      const id = input.Key?.PK?.S?.replace('CANDIDATE#', '');
      const n = id ? Number(id.replace('CAND-', '')) : 0;
      await wait(LATENCY_MS + (id && n < 4 ? (4 - n) * 15 : 0));
      if (name === 'GetItemCommand' && input.TableName === 'talent-flow-state') {
        if (otherCompany.includes(id)) return { Item: { PK: { S: `CANDIDATE#${id}` }, SK: { S: 'SAGA' }, tenant_id: { S: TEN_B }, stageEnteredAt: { S: '2026-11-01T00:00:00Z' } } };
        return { Item: { PK: { S: `CANDIDATE#${id}` }, SK: { S: 'SAGA' }, tenant_id: { S: TEN_A }, stageEnteredAt: { S: '2026-11-01T00:00:00Z' } } };
      }
      if (name === 'QueryCommand' && input.TableName === 'talent-flow-config') {
        if (input.ExpressionAttributeValues[':sk'].S === 'CONFIG#INTELLIGENCE_RULES') {
          return { Items: [marshall({ version: 1, data: { rules: [RULE] } })] };
        }
        return { Items: [] };
      }
      return { Items: [] };
    } finally {
      counts.inFlight--;
    }
  };
}

async function run(snapshots, opts = {}) {
  const counts = { reads: 0, configReads: 0, inFlight: 0, peak: 0 };
  fakeTables({ counts, ...opts });
  const T = await import('../shared/tenant.mjs');
  const { tilesFromRules } = require('./index.js');
  const started = Date.now();
  const tiles = await tilesFromRules(T, TEN_A, snapshots);
  return { tiles, ms: Date.now() - started, counts };
}

test('40 candidates are worked out together: far faster than one after the other, same tiles in the same order', async () => {
  const snaps = Array.from({ length: 40 }, (_, i) => snapshot(i));
  const { tiles, ms, counts } = await run(snaps);

  assert.deepEqual(tiles.map((t) => t.entityId), snaps.map((s) => s.entityId), 'one tile per candidate, in snapshot order');
  assert.ok(tiles.every((t) => t.ruleId === RULE.id && t.why.rule_id === RULE.id));
  // One after the other each candidate needs 3 steps of 20 ms or more, so 40 candidates would take over 40 x 60 ms = 2400 ms.
  assert.ok(ms < 1200, `took ${ms} ms, expected well under the 2400 ms of one after the other`);
  assert.ok(counts.peak > 1, 'reads ran together');
});

test('a candidate of another company still gets no tile', async () => {
  const snaps = Array.from({ length: 10 }, (_, i) => snapshot(i));
  const { tiles } = await run(snaps, { otherCompany: ['CAND-3', 'CAND-7'] });

  assert.deepEqual(tiles.map((t) => t.entityId), ['CAND-0', 'CAND-1', 'CAND-2', 'CAND-4', 'CAND-5', 'CAND-6', 'CAND-8', 'CAND-9']);
});

test('the number of candidates worked out at the same time stays small', async () => {
  const snaps = Array.from({ length: 60 }, (_, i) => snapshot(i));
  const { counts } = await run(snaps);

  // Each candidate has up to 25 reads in flight at once (12 + 12 settings reads side by side, and its own rows), so 8 candidates is at most 200.
  assert.ok(counts.peak <= 8 * 25, `peak ${counts.peak} reads at once`);
});

test('a snapshot that is not a candidate, or has no signals, makes no reads and no tile', async () => {
  const snaps = [snapshot(1), { ...snapshot(2), signals: undefined }, { ...snapshot(3), entityType: 'OFFER' }];
  const { tiles, counts } = await run(snaps);

  assert.deepEqual(tiles.map((t) => t.entityId), ['CAND-1']);
  assert.ok(counts.reads > 0);
});

test('the safety cap logs a warning when it cuts the read short', async () => {
  const { T, fetchSnapshots } = await (async () => ({ T: await import('../shared/tenant.mjs'), fetchSnapshots: require('./index.js').fetchSnapshots }))();
  const rows = Array.from({ length: 6000 }, (_, i) => ({ PK: { S: `TENANT#${TEN_A}#SNAP` }, SK: { S: `CAND#C${i}` }, tenant_id: { S: TEN_A }, computedAt: { S: '2026-11-20T00:00:00Z' } }));
  DynamoDBClient.prototype.send = async (command) => {
    const from = command.input.ExclusiveStartKey ? Number(command.input.ExclusiveStartKey.n.N) : 0;
    const next = from + 100;
    return { Items: rows.slice(from, next), ...(next < rows.length ? { LastEvaluatedKey: { n: { N: String(next) } } } : {}) };
  };
  const warned = [];
  const original = console.warn;
  console.warn = (...args) => warned.push(args);
  try { await fetchSnapshots(T, TEN_A, { limit: 50 }); } finally { console.warn = original; }

  assert.equal(warned.length, 1);
  assert.match(String(warned[0][0]), /safety cap/);
});

test("the company's settings are read once for the whole request, not again for each candidate", async () => {
  const snaps = Array.from({ length: 40 }, (_, i) => snapshot(i));
  const { tiles, counts } = await run(snaps);

  assert.equal(tiles.length, 40);
  // 12 settings types, read once. Before, each candidate read them twice over: 40 x 24 = 960 reads.
  assert.equal(counts.configReads, 12, `${counts.configReads} settings reads`);
  // What is left per candidate is its own row and its interview rows and its vote rows (NH-570: two narrow reads, not the whole partition): 3 reads each.
  assert.equal(counts.reads, 12 + 40 * 3);
});

test('two requests do not share settings: a changed setting shows on the next request', async () => {
  const first = await run([snapshot(1)]);
  const second = await run([snapshot(1)]);

  assert.equal(first.counts.configReads, 12);
  assert.equal(second.counts.configReads, 12, 'the second request read the settings again');
});
