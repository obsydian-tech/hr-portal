#!/usr/bin/env node
/**
 * NH-390 step B, NH-407: read-only check that every sign-in has exactly one company, counted for each sign-in pool on its own.
 *   node scripts/tenancy/check-sign-ins-have-company.mjs --env dev [--list]
 *   AWS_PROFILE=<profile> node scripts/tenancy/check-sign-ins-have-company.mjs --env prod --naleko-pool <id> --talent-flow-pool <id> [--list]
 * Lists every sign-in of the Naleko pool and the TalentFlow pool (all pages), looks each one up in the company list
 * (naleko-people-<env>-tenants: USER#<sub>, sk starts with TENANT#) and prints three blocks:
 *   Naleko pool: this decides the exit code. Production's switch-off of "no company means the first company" changes only the Naleko
 *     pool's sign-in check, so only this pool must be ready.
 *   TalentFlow pool: for information. People who moved have their company row under their Naleko sign-in id, so here they show as none.
 *   Both pools together: the four total lines (Sign-ins, With one company, With none, With several).
 * A company row counts only when the sign-in check would use it: exactly one row, tenant_id like ten_ + 26 lower-case letters or digits,
 * and sk exactly TENANT#<tenant_id>. One row it cannot use counts as none (its own line says how many); two or more rows are several.
 * A Naleko person with no row at all who has a pending move row (MIGRATE#<email>) the Naleko sign-in check would accept is still
 * counted as none; one line says how many (a false alarm). --list adds the sub ids of those with none or several, for each pool:
 * never an email, name, staff number, company id or company name. Exit 0 only when the Naleko pool has none 0 and several 0.
 * Dev always shows one Naleko sign-in with none: the no-company login (scripts/ci/seed-dev.py), there on purpose.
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
const COMPANY_ID = /^ten_[0-9a-z]{26}$/;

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

const rowsUnder = (db, table, pk) => queryAll(db, {
  TableName: table,
  KeyConditionExpression: 'pk = :pk AND begins_with(sk, :t)',
  ExpressionAttributeValues: { ':pk': { S: pk }, ':t': { S: 'TENANT#' } },
});

/** 'one', 'none', 'unusable' (one row the sign-in check cannot use: counted as none) or 'several', as the sign-in checks judge. */
function judge(rows) {
  if (rows.length > 1) return 'several';
  if (rows.length === 0) return 'none';
  const id = rows[0].tenant_id?.S ?? '';
  return COMPANY_ID.test(id) && rows[0].sk?.S === `TENANT#${id}` ? 'one' : 'unusable';
}

/** True when the Naleko sign-in check would accept this pending move row set (lambda/tenantPreToken pendingOf). */
function pendingAccepted(rows) {
  if (rows.length !== 1) return false;
  const row = rows[0];
  const id = String(row.sk?.S ?? '').replace(/^TENANT#/, '');
  return COMPANY_ID.test(id) && !!row.legacy_user_id?.S && Number(row.expires_at?.N) > Date.now() / 1000;
}

async function countPool(db, table, people, withPending) {
  if (people.some((p) => !p.sub)) throw new Refused('A sign-in has no sub; nothing was counted', 1);
  const verdicts = await inBatches(people, 10, async (p) => judge(await rowsUnder(db, table, `USER#${p.sub}`)));
  const none = people.filter((_, i) => verdicts[i] === 'none' || verdicts[i] === 'unusable');
  const several = people.filter((_, i) => verdicts[i] === 'several');
  const unusable = verdicts.filter((v) => v === 'unusable').length;
  let pending = 0;
  if (withPending) {
    const zero = people.filter((_, i) => verdicts[i] === 'none');
    const flags = await inBatches(zero, 10, async (p) => (p.email ? pendingAccepted(await rowsUnder(db, table, `MIGRATE#${p.email}`)) : false));
    pending = flags.filter(Boolean).length;
  }
  return { people, one: verdicts.filter((v) => v === 'one').length, none, several, unusable, pending };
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
  const [nalekoId, tfId] = flagNaleko ? [flagNaleko, flagTf] : [await findPoolByName(cognito, POOL_NAMES.naleko), await findPoolByName(cognito, POOL_NAMES.talentFlow)];

  const nalekoPeople = await signInsOf(cognito, nalekoId);
  const tfPeople = await signInsOf(cognito, tfId);
  const naleko = await countPool(db, table, nalekoPeople, true);
  const tf = await countPool(db, table, tfPeople, false);

  const unusableLine = (n) => `Of those with none, ${n} have one company row the sign-in check cannot use (it gives them no company).`;
  const out = [];
  out.push('Naleko pool (this decides the exit code)');
  out.push(`Naleko sign-ins: ${naleko.people.length}`);
  out.push(`Naleko with one company: ${naleko.one}`);
  out.push(`Naleko with none: ${naleko.none.length}`);
  out.push(`Naleko with several: ${naleko.several.length}`);
  if (naleko.pending) out.push(`Of those with none, ${naleko.pending} have a pending move row (a false alarm: they get their company when they sign in).`);
  if (naleko.unusable) out.push(unusableLine(naleko.unusable));
  out.push('');
  out.push('TalentFlow pool (for information: people who moved have their company row under their Naleko sign-in, so here they show as none)');
  out.push(`TalentFlow sign-ins: ${tf.people.length}`);
  out.push(`TalentFlow with one company: ${tf.one}`);
  out.push(`TalentFlow with none: ${tf.none.length}`);
  out.push(`TalentFlow with several: ${tf.several.length}`);
  if (tf.unusable) out.push(unusableLine(tf.unusable));
  out.push('');
  out.push('Both pools together');
  out.push(`Sign-ins: ${naleko.people.length + tf.people.length}`);
  out.push(`With one company: ${naleko.one + tf.one}`);
  out.push(`With none: ${naleko.none.length + tf.none.length}`);
  out.push(`With several: ${naleko.several.length + tf.several.length}`);
  if (list) {
    const ids = (heading, ps) => { if (ps.length) out.push('', heading, ...ps.map((p) => `  ${p.sub}`)); };
    ids('Naleko sign-in ids with none:', naleko.none);
    ids('Naleko sign-in ids with several:', naleko.several);
    ids('TalentFlow sign-in ids with none:', tf.none);
    ids('TalentFlow sign-in ids with several:', tf.several);
  }
  console.log(out.join('\n'));
  process.exitCode = naleko.none.length === 0 && naleko.several.length === 0 ? 0 : 1;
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
