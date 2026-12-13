#!/usr/bin/env node
/**
 * NH-390 step B: read-only check that every sign-in of both pools has exactly one company.
 *   node scripts/tenancy/check-sign-ins-have-company.mjs --env dev [--list]
 *   node scripts/tenancy/check-sign-ins-have-company.mjs --env prod --naleko-pool <id> --talent-flow-pool <id> [--list]
 * Lists every sign-in of the Naleko pool and the TalentFlow pool (all pages), looks each one up in the company list
 * (naleko-people-<env>-tenants: USER#<sub>, sk starts with TENANT#) and prints four count lines:
 *   Sign-ins: N / With one company: N / With none: N / With several: N
 * A person with none who has a live pending move row (MIGRATE#<email>) is still counted as none; one extra line says how many
 * of them there are (a false alarm, the safe direction). --list adds the sub ids of those with none or several: never an email,
 * name, staff number, company id or company name. Exit 0 only when none and several are both 0.
 * It only reads: Cognito ListUserPools and ListUsers, DynamoDB Query. A refusal or a failed read prints no count line at all.
 * Dev finds the pools by name; prod needs both pool ids as flags (the prod pool's name is not in the repository).
 */
import { CognitoIdentityProviderClient, ListUserPoolsCommand, ListUsersCommand } from '@aws-sdk/client-cognito-identity-provider';
import { DynamoDBClient, QueryCommand } from '@aws-sdk/client-dynamodb';

class Refused extends Error {
  constructor(message, code = 2) { super(message); this.name = 'Refused'; this.code = code; }
}

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const v = args[i + 1];
  if (v === undefined || v.startsWith('--')) throw new Refused(`${name} needs a value`);
  return v;
};
const region = process.env.AWS_REGION ?? 'af-south-1';
const POOL_NAMES = { naleko: 'naleko-dev-user-pool', talentFlow: 'talent-flow-user-pool' };
const POOL_ID = /^[a-z]{2}-[a-z]+-\d_[A-Za-z0-9]+$/;

async function findPoolByName(cognito, name) {
  const ids = [];
  let token;
  do {
    const out = await cognito.send(new ListUserPoolsCommand({ MaxResults: 60, ...(token ? { NextToken: token } : {}) }));
    for (const p of out.UserPools ?? []) if (p.Name === name) ids.push(p.Id);
    token = out.NextToken;
  } while (token);
  if (ids.length !== 1) throw new Refused(`Expected exactly one pool named ${name} and found ${ids.length}; nothing was counted`);
  return ids[0];
}

async function signInsOf(cognito, poolId) {
  const people = [];
  let token;
  do {
    const out = await cognito.send(new ListUsersCommand({ UserPoolId: poolId, Limit: 60, ...(token ? { PaginationToken: token } : {}) }));
    for (const u of out.Users ?? []) {
      const attr = (n) => (u.Attributes ?? []).find((a) => a.Name === n)?.Value ?? '';
      people.push({ sub: attr('sub'), email: attr('email').trim().toLowerCase() });
    }
    token = out.PaginationToken;
  } while (token);
  return people;
}

async function queryAll(db, input) {
  const items = [];
  let key;
  do {
    const out = await db.send(new QueryCommand({ ...input, ...(key ? { ExclusiveStartKey: key } : {}) }));
    items.push(...(out.Items ?? []));
    key = out.LastEvaluatedKey;
  } while (key);
  return items;
}

async function inBatches(list, size, fn) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(...(await Promise.all(list.slice(i, i + size).map(fn))));
  return out;
}

async function main() {
  const env = opt('--env');
  if (!['dev', 'prod'].includes(env)) throw new Refused('--env must be dev or prod');
  const list = args.includes('--list');
  const flagNaleko = opt('--naleko-pool');
  const flagTf = opt('--talent-flow-pool');
  if (!!flagNaleko !== !!flagTf) throw new Refused('Give both --naleko-pool and --talent-flow-pool, or neither');
  if (env === 'prod' && !flagNaleko) throw new Refused('--env prod needs --naleko-pool <id> and --talent-flow-pool <id> (the prod pool name is not in the repository)');
  if (flagNaleko && !(POOL_ID.test(flagNaleko) && POOL_ID.test(flagTf))) throw new Refused('A pool id looks like af-south-1_AbCdEfGhI');

  const cognito = new CognitoIdentityProviderClient({ region });
  const db = new DynamoDBClient({ region });
  const table = `naleko-people-${env}-tenants`;
  const pools = flagNaleko ? [flagNaleko, flagTf] : [await findPoolByName(cognito, POOL_NAMES.naleko), await findPoolByName(cognito, POOL_NAMES.talentFlow)];

  const people = [];
  for (const id of pools) people.push(...(await signInsOf(cognito, id)));

  const companies = await inBatches(people, 10, async (p) => {
    if (!p.sub) return -1;
    const rows = await queryAll(db, {
      TableName: table,
      KeyConditionExpression: 'pk = :pk AND begins_with(sk, :t)',
      ExpressionAttributeValues: { ':pk': { S: `USER#${p.sub}` }, ':t': { S: 'TENANT#' } },
    });
    return rows.length;
  });
  if (companies.includes(-1)) throw new Refused('A sign-in has no sub; nothing was counted', 1);

  const none = people.filter((_, i) => companies[i] === 0);
  const several = people.filter((_, i) => companies[i] > 1);
  const pendingFlags = await inBatches(none, 10, async (p) => {
    if (!p.email) return false;
    const rows = await queryAll(db, {
      TableName: table,
      KeyConditionExpression: 'pk = :pk AND begins_with(sk, :t)',
      ExpressionAttributeValues: { ':pk': { S: `MIGRATE#${p.email}` }, ':t': { S: 'TENANT#' } },
    });
    return rows.some((r) => Number(r.expires_at?.N) > Date.now() / 1000);
  });
  const pending = pendingFlags.filter(Boolean).length;

  console.log(`Sign-ins: ${people.length}`);
  console.log(`With one company: ${companies.filter((n) => n === 1).length}`);
  console.log(`With none: ${none.length}`);
  console.log(`With several: ${several.length}`);
  if (pending) console.log(`Of those with none, ${pending} have a pending move row (a false alarm: they get their company when they sign in).`);
  if (list) {
    if (none.length) console.log(`\nSign-in ids with none:\n${none.map((p) => `  ${p.sub}`).join('\n')}`);
    if (several.length) console.log(`\nSign-in ids with several:\n${several.map((p) => `  ${p.sub}`).join('\n')}`);
  }
  process.exitCode = none.length === 0 && several.length === 0 ? 0 : 1;
}

main().catch((err) => {
  if (err instanceof Refused) {
    console.error(`Refused: ${err.message}`);
    process.exitCode = err.code ?? 2;
  } else {
    console.error(`Failed: ${err?.name ?? 'Error'}`);
    process.exitCode = 1;
  }
});
