import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { blocks } from '../infra-harness';
import { squash } from '../mod-01/iam';
import { withoutNh403Sender } from '../nh-403-older/pinned';
import { LEGACY_COMPANY } from '../ten-02/legacy-company.mjs';

/**
 * Child locks of NH-395 step A (cards/nh-395.md) that are not IAM lines (those are in ./grants.ts).
 *
 * - The dev seed gains a fourth company, the paused one (PAUSED_TENANT_ID in scripts/ci/seed-dev.py, read from there), with its own card,
 *   two Member rows and one person. Older seed checks that count companies or employee rows leave out exactly that company.
 * - lookupInvite reads the invite's company card a second time (companyActive, before the name): older checks that list the card reads
 *   compare the set of cards read, so a second read of the same card is allowed and any other card still fails.
 */
const REPO = resolve(__dirname, '..', '..', '..', '..', '..');

/** The paused company's id as seed-dev.py names it, or undefined when the seed has none (before NH-395). */
export function nh395PausedCompany(): string | undefined {
  const seed = readFileSync(join(REPO, 'scripts', 'ci', 'seed-dev.py'), 'utf8');
  return /^PAUSED_TENANT_ID\s*=\s*"(ten_[0-9a-z]{26})"/m.exec(seed)?.[1];
}
/** True for the paused company's id (and false for anything else, or when the seed has none). */
export const isNh395PausedCompany = (tenantId: unknown): boolean => {
  const id = nh395PausedCompany();
  return !!id && tenantId === id;
};
/**
 * Files older locks pin byte for byte (or by hash) that NH-395 edits: each edit as [NH-395's text, develop's text], with one line of context
 * (edits.json, made from the practice build's diff). The builder copies these edits exactly (cards/nh-395.md). withoutNh395 turns NH-395's
 * version back into develop's only when every one of the file's edits is there exactly once; anything else is returned unchanged, so the
 * older pin still fails on any other change.
 */
const EDITS = JSON.parse(readFileSync(join(__dirname, 'edits.json'), 'utf8')) as Record<string, [string, string][]>;
export const NH395_PINNED_FILES = Object.keys(EDITS);
export function withoutNh395(file: string, src: string): string {
  const edits = EDITS[file.replace(/^\.?\//, '')];
  if (!edits) return src;
  if (!edits.every(([mine]) => src.split(mine).length === 2)) return src;
  return edits.reduce((s, [mine, was]) => s.replace(mine, () => was), src);
}

/** The distinct values, in first-seen order (a card read twice counts once). */
export const distinct = <T>(xs: T[]): T[] => [...new Set(xs)];

/**
 * sendNotificationEmail sends only for a company that is ACTIVE with Onboarding on (D-395.9): it reads the company card first. Older harnesses
 * that run it had no company list. withCompanyCard gives the event's company (detail.tenant_id, else LEGACY_TENANT_ID) an ACTIVE card with
 * Onboarding and Recruitment in a table of its own (NH395_TENANTS, named by TENANTS_TABLE), unless the world already has that table. The table
 * is taken out of the world the run hands back, so the older checks see the tables they always saw.
 */
export const NH395_TENANTS = 'nh395-tenants';
/** Child lock nh-403.1: the card has a name, because a company with no name sends no email (NH-403 AC-5). */
export const CARD_NAME = 'Sunbird Bakery';
export function withCompanyCard<W extends { tables: object }>(world: W, event: unknown, env: Record<string, string>): { world: W; env: Record<string, string> } {
  const tables = world.tables as Record<string, unknown[]>;
  if (tables[NH395_TENANTS]) return { world, env };
  // An event with no company: the sender falls back to the legacy company (the harness's LEGACY_TENANT_ID, else TEN-02's founding company), so it gets an ACTIVE card too.
  const legacy = env['LEGACY_TENANT_ID'] ?? LEGACY_COMPANY;
  const tenant = (event as { detail?: { tenant_id?: unknown } })?.detail?.tenant_id ?? legacy;
  const ids = typeof tenant === 'string' && tenant !== legacy ? [tenant, legacy] : [legacy];
  const cards = ids.map((t) => ({ pk: { S: `TENANT#${t}` }, sk: { S: 'PROFILE' }, tenant_id: { S: t }, name: { S: CARD_NAME }, status: { S: 'ACTIVE' }, modules: { SS: ['onboarding', 'recruitment'] } }));
  return { world: { ...world, tables: { ...tables, [NH395_TENANTS]: cards } }, env: { TENANTS_TABLE: NH395_TENANTS, ...env } };
}
/** The tables without the one withCompanyCard added. */
export function withoutCompanyCards<T extends object>(tables: T): T {
  const { [NH395_TENANTS]: _gone, ...rest } = tables as Record<string, unknown>;
  return rest as T;
}

/**
 * The hash an older lock gives a Terraform resource block (sha256 of the squashed block, comments out: support/chat-15 resourceHash),
 * read from the stack's files as they would be without NH-395's exact edits (withoutNh395 per file). For an older lock that pins a block
 * NH-395 edits (sendNotificationEmail's function and role policy): any other change to the block still changes the hash.
 */
export function resourceHashWithoutNh395(stack: 'infra' | 'talent-flow-infra', type: string, label: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'nh-395-tf-'));
  const files = readdirSync(join(REPO, stack)).filter((f) => f.endsWith('.tf')).map((f) => {
    const out = join(dir, basename(f));
    writeFileSync(out, withoutNh403Sender(withoutNh395(`${stack}/${f}`, readFileSync(join(REPO, stack, f), 'utf8')))); // child lock nh-403.1: its sender setting too
    return out;
  });
  const b = blocks(files, 'resource').find((x) => x.labels[0] === type && x.labels[1] === label);
  return b ? createHash('sha256').update(squash(b.raw).replaceAll('local.lambda_tracing_mode', '"Active"')).digest('hex') : 'missing';
}
/** Every file under lambda/<name>/ (no node_modules) hashed as support/chat-15 dirHashes does, each without NH-395's exact edits. */
export function dirHashesWithoutNh395(rel: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const f of readdirSync(join(REPO, d), { withFileTypes: true })) {
      if (f.name === 'node_modules') continue;
      if (f.isDirectory()) walk(`${d}/${f.name}`);
      else {
        const raw = readFileSync(join(REPO, d, f.name));
        const plain = withoutNh395(`${d}/${f.name}`, raw.toString('utf8'));
        out[`${d}/${f.name}`] = createHash('sha256').update(plain === raw.toString('utf8') ? raw : Buffer.from(plain, 'utf8')).digest('hex');
      }
    }
  };
  walk(rel);
  return out;
}

/**
 * The calls of a sign-in trigger run without NH-395's one card read: the LAST DynamoDB call, a GetItem on `table` keyed
 * TENANT#<company>/PROFILE for the company the token names. Any other GetItem (another key, another table, not last, a second one) stays in,
 * so the older check still refuses it.
 */
export function withoutNh395CardRead<C extends { service?: string; op?: string; input?: any }>(calls: C[], table: string, company: string | undefined): C[] {
  if (!company) return calls;
  const db = calls.filter((c) => c.service === 'dynamodb');
  const last = db[db.length - 1];
  if (!last || last.op !== 'GetItem' || last.input?.TableName !== table) return calls;
  const k = last.input?.Key ?? {};
  if (k.pk?.S !== `TENANT#${company}` || k.sk?.S !== 'PROFILE' || Object.keys(k).length !== 2) return calls;
  if (db.filter((c) => c.op === 'GetItem').length !== 1) return calls;
  return calls.filter((c) => c !== last);
}

/**
 * For an older email test whose world has ACTIVE company cards with no `modules` (written before MOD-01 gave cards modules): the same
 * tables with Onboarding and Recruitment on for each such card, so NH-395's sender gate (D-395.9: nothing sent when the module is off)
 * lets the email the older test expects go. Cards that already list modules, and cards that are not ACTIVE, are left as they are.
 */
export function withModulesOnCards<T extends Record<string, any[]>>(tables: T, tenantsTable: string): T {
  const rows = (tables[tenantsTable] ?? []).map((r: any) =>
    r?.sk?.S === 'PROFILE' && r?.status?.S === 'ACTIVE' && r.modules === undefined ? { ...r, modules: { SS: ['onboarding', 'recruitment'] } } : r);
  return { ...tables, [tenantsTable]: rows };
}
