#!/usr/bin/env node
/**
 * NH-390 (MT-04): Naleko's guided "create a company". Naleko only; no HTTP route does this.
 *   node scripts/tenancy/create-company.mjs --env dev|prod [--apply]
 *   node scripts/tenancy/create-company.mjs --env dev|prod --resend --tenant <id> [--apply]
 *   node scripts/tenancy/create-company.mjs --env dev|prod --check --tenant <id>
 *   node scripts/tenancy/create-company.mjs --env dev|prod --cleanup --email <address> [--apply]
 * It asks five things (one answer per line, in this order): company name, country, First Administrator (first and last name),
 * email, modules to switch on. It shows what it will do and writes nothing without --apply. With --apply it asks "Go ahead? (yes/no)"
 * (prod: and the word prod). The company is made by the createCompany function (no web address); the modules are switched on with the
 * existing setModules; the link is sent last. Output is ids, keys and plain words: never an email address, link or password in a result line.
 */
import { createInterface } from 'node:readline';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { LambdaClient, InvokeCommand } from '@aws-sdk/client-lambda';
import { STSClient, GetCallerIdentityCommand } from '@aws-sdk/client-sts';
import { MODULE_KEYS, Refused, setModules } from './lib/set-modules.mjs';

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const env = opt('--env');
const apply = args.includes('--apply');
const mode = args.includes('--resend') ? 'resend' : args.includes('--check') ? 'check' : args.includes('--cleanup') ? 'cleanup' : 'create';
const region = process.env.AWS_REGION ?? 'af-south-1';
const COUNTRIES = { 'south africa': ['ZA', 'South Africa'], za: ['ZA', 'South Africa'], zimbabwe: ['ZW', 'Zimbabwe'], zw: ['ZW', 'Zimbabwe'], zambia: ['ZM', 'Zambia'], zm: ['ZM', 'Zambia'] };
const ACCOUNTS = { dev: '424556617428', prod: '937137806477' };
const MODULE_WORDS = { onboarding: 'onboarding', recruitment: 'recruitment' };
const stamp = (d) => `${new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Johannesburg', day: 'numeric', month: 'short', year: 'numeric' }).format(d).replace('Sept', 'Sep')} ${new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Johannesburg', hour: '2-digit', minute: '2-digit', hour12: false }).format(d)}`;

const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
async function ask(question) {
  process.stdout.write(`${question} `);
  const { value, done } = await lines.next();
  if (done) throw new Refused('No answer was given');
  process.stdout.write('\n');
  return String(value).trim();
}

const lambda = new LambdaClient({ region });
async function call(payload) {
  let out;
  try {
    out = await Promise.race([
      lambda.send(new InvokeCommand({ FunctionName: 'createCompany', Payload: Buffer.from(JSON.stringify(payload)) })),
      new Promise((_, reject) => setTimeout(() => reject(Object.assign(new Error('timed out'), { name: 'TimeoutError' })), 75_000).unref()),
    ]);
  } catch (e) {
    if (e?.name === 'ResourceNotFoundException') throw new Refused('The createCompany function is not found in this account; nothing was written', 1);
    console.log(`Unknown result: the call did not answer (${e?.name ?? 'Error'}). Run --check to see what is there, or --cleanup for a stuck sign-in.`);
    process.exit(1);
  }
  let body;
  try { body = JSON.parse(Buffer.from(out.Payload ?? '').toString('utf8') || 'null'); } catch { body = null; }
  if (out.FunctionError || !body) {
    console.log('Unknown result: the function did not answer cleanly. Run --check to see what is there, or --cleanup for a stuck sign-in.');
    process.exit(1);
  }
  return body;
}

const linkWords = (r, name) => (r.mode === 'ADMIN' ? 'Email sent.' : `The link went to the test address only; nothing was sent to ${name}.`);

// NH-405: ask AWS who this sign-in is before anything else, and refuse unless it is the account --env names.
async function checkAccount() {
  const unknown = 'AWS did not say which account this sign-in is in, so --env could not be checked. Nothing was asked or written.';
  let who;
  try { who = await new STSClient({ region }).send(new GetCallerIdentityCommand({})); } catch { throw new Refused(unknown); }
  if (!who?.Account || !who.Arn) throw new Refused(unknown);
  if (who.Account === ACCOUNTS[env]) return who.Arn;
  if (who.Account === ACCOUNTS.prod) throw new Refused(`--env ${env}, but this AWS sign-in is the prod account. Nothing was asked or written.`);
  if (who.Account === ACCOUNTS.dev) throw new Refused(`--env ${env}, but this AWS sign-in is the dev account. Nothing was asked or written.`);
  throw new Refused(`--env ${env}, but this AWS sign-in is neither the dev nor the prod account. Nothing was asked or written.`);
}

async function main() {
  if (!['dev', 'prod'].includes(env)) throw new Refused('--env must be dev or prod');
  const tenant = opt('--tenant');
  if (mode === 'check' || mode === 'resend') {
    if (!/^ten_[0-9a-z]{26}$/.test(tenant ?? '')) throw new Refused('--tenant must be a company id (ten_ and 26 letters or digits)');
  }
  if (mode === 'cleanup' && !opt('--email')) throw new Refused('--cleanup needs --email <address>');
  const by = await checkAccount();
  if (mode === 'check') {
    const r = await call({ action: 'check', tenantId: tenant });
    if (!r.ok) { console.log(`Refused: ${r.message}`); process.exitCode = 1; return; }
    const p = r.parts;
    console.log(`Company ${tenant}: card ${p.card ? 'present' : 'MISSING'}, member row ${p.member ? 'present' : 'MISSING'}, history ${p.history ? 'present' : 'MISSING'}, departments ${p.departments ? 'present' : 'MISSING'}, sign-in ${p.signIn}, modules ${p.modules.join(', ') || 'none'}`);
    process.exitCode = r.complete ? 0 : 1;
    return;
  }
  if (mode === 'cleanup') {
    const email = opt('--email');
    if (!apply) { console.log('Dry run: nothing deleted. Add --apply to delete a stuck sign-in.'); return; }
    const r = await call({ action: 'cleanup', email });
    console.log(r.ok ? 'Done. The stuck sign-in was deleted.' : `Refused, nothing deleted: ${r.message}`);
    process.exitCode = r.ok ? 0 : 1;
    return;
  }
  if (mode === 'resend') {
    if (!apply) { console.log('Dry run: no link sent. Add --apply to send a new link.'); return; }
    const r = await call({ action: 'send', tenantId: tenant });
    if (!r.ok) { console.log(`Not sent: ${r.message}`); process.exitCode = 1; return; }
    console.log(`Done. A new link was made. ${linkWords(r, 'the Administrator')}`);
    return;
  }
  const name = await ask('Company name:');
  const country = COUNTRIES[(await ask('Country:')).toLowerCase()];
  const admin = await ask('First Administrator:');
  const email = await ask('Email:');
  const wanted = (await ask('Modules to switch on:')).toLowerCase().split(/[\s,]+/).filter((w) => w && w !== 'none');
  if (!country) throw new Refused('Country must be South Africa, Zimbabwe or Zambia');
  const [firstName, ...rest] = admin.split(/\s+/);
  if (!firstName || !rest.length) throw new Refused('Give the First Administrator\'s first and last name');
  const modules = wanted.map((w) => MODULE_WORDS[w] ?? '');
  if (modules.some((m) => !m || !MODULE_KEYS.includes(m))) throw new Refused('Modules must be none, Onboarding, Recruitment or both');
  const withModules = ['Employee Records', ...modules.map((m) => ({ onboarding: 'Onboarding', recruitment: 'Recruitment' })[m])];
  console.log(`\nThis will:\n- create ${name} with ${withModules.join(' and ')}\n- make ${admin} its Administrator, with HR access\n- email ${firstName} a link to set a password\n  (works once, 7 days)\n- write this in the company history\n`);
  if (!apply) { console.log('Dry run: nothing written. Add --apply to write.'); return; }
  if ((await ask('Go ahead? (yes/no)')).toLowerCase() !== 'yes') { console.log('Stopped. Nothing was written.'); return; }
  if (env === 'prod' && (await ask('Type prod to confirm:')) !== 'prod') { console.log('Stopped. Nothing was written.'); return; }

  const made = await call({ action: 'create', name, country: country[0], firstName, lastName: rest.join(' '), email, createdBy: by });
  if (!made.ok) { console.log(`Refused, nothing was made: ${made.message}`); process.exitCode = 1; return; }
  const tenantId = made.tenantId;
  console.log(`Company made: ${tenantId}`);
  if (modules.length) {
    try {
      await setModules({ ddb: new DynamoDBClient({ region }), env, tenantId, on: modules, reason: 'create-company', mode: 'apply', by, log: (l) => console.log(l) });
    } catch (e) {
      console.log(`The modules were not switched on (${e?.message ?? e}). The company stays with Employee Records only and no link was sent.`);
      console.log(`Finish with: set-modules.mjs --env ${env} --tenant ${tenantId} --on ${modules.join(',')} --reason create-company --apply, then create-company.mjs --env ${env} --resend --tenant ${tenantId} --apply`);
      process.exitCode = 1;
      return;
    }
  }
  const sent = await call({ action: 'send', tenantId });
  if (!sent.ok) {
    console.log(`Company made, link not sent. Run: create-company.mjs --env ${env} --resend --tenant ${tenantId} --apply`);
    process.exitCode = 1;
    return;
  }
  console.log(`Done. Created ${stamp(new Date())}. ${linkWords(sent, firstName)}`);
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
