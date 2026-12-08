import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as ts from 'typescript';
import { readDoc, type Doc } from '../rec-14/schema';
import { REPO } from '../rec-14/lambda-harness';

/**
 * NH-295 step A (INT-UI-05 leftovers): the file helpers of nh-295.spec.ts, AC-A4 and AC-A5.
 * Spec: onboarding-cards/specs/NH-295.md, rule A1 (G-1) and AC-A4/AC-A5. Nothing here pins a file's text or a hash (standing line 14):
 * the API file is compared with rule A1's shape, with the keys rec07.mjs sends (read from its code) and with the file at the base of
 * the pull request (git), never with a copy kept here.
 */

export const OPENAPI_FILE = join(REPO, 'api', 'openapi.yaml');
export const DTS_FILE = join(REPO, 'pepla-web', 'src', 'app', 'core', 'api', 'openapi.d.ts');
export const REC07 = join(REPO, 'lambda', 'submitVote', 'rec07.mjs');
export const SCORING = join(REPO, 'lambda', 'shared', 'scoring.mjs');
export const SCORES_PATH = '/v1/candidates/{id}/scores';

const git = (...a: string[]): string => execFileSync('git', a, { cwd: REPO, encoding: 'utf8', maxBuffer: 64 << 20 }).trim();

/**
 * The base of the pull request: the merge-base of HEAD with origin/develop (else develop); in CI, where the merge commit is checked
 * out with no develop branch, its first parent (fetched at depth 2 when needed), never HEAD itself. The same rule as SITE-10 AC-12.
 */
export function baseCommit(): string {
  let base = '';
  for (const ref of ['origin/develop', 'develop']) { try { base = git('merge-base', 'HEAD', ref); break; } catch { /* next */ } }
  if (!base && process.env['GITHUB_ACTIONS'] === 'true') {
    try { git('rev-parse', '--verify', '-q', 'HEAD^1'); } catch { git('fetch', '--no-tags', '--quiet', '--depth=2', 'origin', process.env['GITHUB_SHA'] ?? git('rev-parse', 'HEAD')); }
    try { base = git('rev-parse', 'HEAD^1'); } catch { /* stays empty */ }
    if (base && base === git('rev-parse', 'HEAD')) base = '';
  }
  if (!base) throw new Error('develop is known (git merge-base HEAD origin/develop): no base');
  return base;
}

/** Every file that differs between the base and the files on disk (repo paths, `--no-renames`, so a move shows both paths). */
export function changedFiles(base: string): string[] {
  return git('diff', '--name-only', '--no-renames', base, '--').split('\n').filter(Boolean);
}

/** api/openapi.yaml as written at the base, parsed the same way as the file on disk. */
export function docAt(base: string): Doc {
  const dir = mkdtempSync(join(tmpdir(), 'nh-295-'));
  try {
    const f = join(dir, 'openapi.yaml');
    writeFileSync(f, git('show', `${base}:api/openapi.yaml`) + '\n');
    return readDoc(f);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
export const docNow = (): Doc => readDoc(OPENAPI_FILE);

/** The 200 answer schema of the scores read, and its entry (the `interviews` item). */
export const scores200 = (doc: Doc): any => doc.paths?.[SCORES_PATH]?.get?.responses?.['200']?.content?.['application/json']?.schema;
export const entrySchema = (doc: Doc): any => scores200(doc)?.properties?.interviews?.items;

/** The whole document with the scores 200 entry schema taken out, to compare everything else. */
export function withoutEntry(doc: Doc): unknown {
  const copy = JSON.parse(JSON.stringify(doc));
  const s = copy.paths?.[SCORES_PATH]?.get?.responses?.['200']?.content?.['application/json']?.schema;
  if (s?.properties?.interviews) delete s.properties.interviews.items;
  return copy;
}

/** Where two parsed values differ, as paths ("paths./v1/x.get.summary"), at most `max` of them. */
export function differences(a: unknown, b: unknown, at = '', out: string[] = [], max = 20): string[] {
  if (out.length >= max) return out;
  if (a && b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)) {
    const keys = new Set([...Object.keys(a as object), ...Object.keys(b as object)]);
    for (const k of keys) differences((a as any)[k], (b as any)[k], at ? `${at}.${k}` : k, out, max);
  } else if (JSON.stringify(a) !== JSON.stringify(b)) out.push(at || '(document)');
  return out;
}

// ---------------------------------------------------------------- the keys the server sends (rec07.mjs, read from its code)

const source = (file: string): ts.SourceFile => ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
const keysOf = (o: ts.ObjectLiteralExpression): string[] => o.properties.map((p) => (p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? p.name.text : `?${p.kind}`));
const unwrap = (e: ts.Expression): ts.Expression => (ts.isParenthesizedExpression(e) ? unwrap(e.expression) : e);
/** The object literals an arrow function gives back: its body, or both sides of a `?:` body. */
function returned(fn: ts.Node): ts.ObjectLiteralExpression[] {
  if (!ts.isArrowFunction(fn) || !ts.isExpression(fn.body)) return [];
  const b = unwrap(fn.body);
  if (ts.isObjectLiteralExpression(b)) return [b];
  if (ts.isConditionalExpression(b)) return [unwrap(b.whenTrue), unwrap(b.whenFalse)].filter(ts.isObjectLiteralExpression);
  return [];
}
function find<T extends ts.Node>(root: ts.Node, pick: (n: ts.Node) => n is T): T[] {
  const out: T[] = [];
  const walk = (n: ts.Node) => { if (pick(n)) out.push(n); ts.forEachChild(n, walk); };
  walk(root);
  return out;
}
const varNamed = (root: ts.Node, name: string): ts.VariableDeclaration | undefined =>
  find(root, ts.isVariableDeclaration).find((d) => ts.isIdentifier(d.name) && d.name.text === name);
/** The arrow function handed to the first `.map(...)` call inside a node. */
const mapArrow = (n: ts.Node): ts.ArrowFunction | undefined =>
  find(n, ts.isCallExpression).map((c) => (ts.isPropertyAccessExpression(c.expression) && c.expression.name.text === 'map' ? c.arguments[0] : undefined)).find((a): a is ts.ArrowFunction => !!a && ts.isArrowFunction(a));

export type SentKeys = { entry: string[]; criterion: string[]; vote: string[] };
/** The keys `sheet()` sends for one interview to a Recruiter, for one criterion of it, and for one vote (`voteOut`, both shapes). */
export function sentKeys(file = REC07): SentKeys {
  const sf = source(file);
  const voteOut = varNamed(sf, 'voteOut');
  const vote = [...new Set((voteOut?.initializer ? returned(voteOut.initializer) : []).flatMap(keysOf))];
  const sheet = find(sf, ts.isFunctionDeclaration).find((f) => f.name?.text === 'sheet');
  const outVar = sheet ? varNamed(sheet, 'out') : undefined;
  const arrow = outVar?.initializer ? mapArrow(outVar.initializer) : undefined;
  const entryObj = arrow ? returned(arrow)[0] : undefined;
  const crit = entryObj?.properties.find((p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && p.name.text === 'criteria');
  const critArrow = crit ? mapArrow(crit.initializer) : undefined;
  return { entry: entryObj ? keysOf(entryObj) : [], criterion: critArrow ? returned(critArrow).flatMap(keysOf) : [], vote };
}

/** `RATINGS` of lambda/shared/scoring.mjs, read from its code. */
export function ratings(file = SCORING): string[] {
  const d = varNamed(source(file), 'RATINGS');
  const init = d?.initializer && unwrap(d.initializer);
  return init && ts.isArrayLiteralExpression(init) ? init.elements.filter(ts.isStringLiteral).map((e) => e.text) : [];
}

// ---------------------------------------------------------------- rule A1

const isNullable = (s: any): boolean => s?.nullable === true;
const typeIs = (s: any, t: string): boolean => s?.type === t;
type Want = { type: string; nullable?: boolean };
const sameSet = (a: string[] = [], b: string[] = []): boolean => a.length === b.length && [...a].sort().join('|') === [...b].sort().join('|');

/**
 * What is wrong with the scores 200 entry schema against rule A1 (empty when it matches): the keys, their types, nullability and
 * `required` lists, `rating` with no enum and a description naming every value of `RATINGS`, a description on each shape, and no
 * `additionalProperties: false` on the entry or its items.
 */
export function ruleA1Problems(doc: Doc, sent: SentKeys = sentKeys(), codes: string[] = ratings()): string[] {
  const p: string[] = [];
  const e = entrySchema(doc);
  if (!e) return ['the scores 200 answer has no interviews item schema'];
  const props = (s: any, where: string, want: Record<string, Want>, required: string[] | null) => {
    if (!typeIs(s, 'object')) p.push(`${where}: type object`);
    if (s?.additionalProperties === false) p.push(`${where}: no additionalProperties: false (the answer may gain keys)`);
    const have = Object.keys(s?.properties ?? {});
    for (const k of Object.keys(want)) if (!have.includes(k)) p.push(`${where}: missing ${k}`);
    for (const k of have) if (!(k in want)) p.push(`${where}: ${k} is not in rule A1`);
    for (const [k, w] of Object.entries(want)) {
      const x = s?.properties?.[k];
      if (!x) continue;
      if (!typeIs(x, w.type)) p.push(`${where}.${k}: type ${w.type} (is ${JSON.stringify(x.type)})`);
      if (isNullable(x) !== !!w.nullable) p.push(`${where}.${k}: ${w.nullable ? 'nullable: true' : 'not nullable'}`);
    }
    if (required && !sameSet(s?.required, required)) p.push(`${where}: required ${JSON.stringify(required)} (is ${JSON.stringify(s?.required ?? [])})`);
  };
  const ENTRY: Record<string, Want> = {
    interview_id: { type: 'string' }, interview_type: { type: 'string', nullable: true }, scheduled_at: { type: 'string', nullable: true },
    criteria: { type: 'array' }, overall: { type: 'number', nullable: true }, vote_count: { type: 'integer' }, pending_count: { type: 'integer' },
    split: { type: 'boolean' }, consensus: { type: 'number', nullable: true }, votes: { type: 'array' },
  };
  props(e, 'entry', ENTRY, ['interview_id']);
  const crit = e.properties?.criteria?.items;
  props(crit, 'criteria.items', { key: { type: 'string' }, label: { type: 'string' }, mean: { type: 'number', nullable: true } }, ['key', 'label']);
  if (!(typeof crit?.description === 'string' && crit.description.trim())) p.push('criteria.items: a description');
  if (!(typeof crit?.properties?.mean?.description === 'string' && crit.properties.mean.description.trim())) p.push('criteria.items.mean: a description (left out of the own-only answer)');
  const vote = e.properties?.votes?.items;
  props(vote, 'votes.items', {
    voter_id: { type: 'string' }, scores: { type: 'object' }, rating: { type: 'string', nullable: true }, comment: { type: 'string', nullable: true },
    on_behalf: { type: 'boolean' }, entered_by: { type: 'string', nullable: true }, legacy: { type: 'boolean' }, scale: { type: 'object' },
    submitted_at: { type: 'string', nullable: true },
  }, ['voter_id', 'rating']);
  if (!(typeof vote?.description === 'string' && vote.description.trim())) p.push('votes.items: a description');
  const sc = vote?.properties?.scores;
  if (!(sc?.additionalProperties && typeIs(sc.additionalProperties, 'number'))) p.push('votes.items.scores: additionalProperties {type: number}');
  const scale = vote?.properties?.scale;
  for (const k of ['min', 'max']) if (!typeIs(scale?.properties?.[k], 'integer')) p.push(`votes.items.scale.${k}: type integer`);
  for (const k of Object.keys(scale?.properties ?? {})) if (!['min', 'max'].includes(k)) p.push(`votes.items.scale: ${k} is not in rule A1`);
  const rating = vote?.properties?.rating;
  if (rating && 'enum' in rating) p.push('votes.items.rating: no enum (legacy values are not promised)');
  if (codes.length !== 4) p.push(`scoring.mjs RATINGS read as ${JSON.stringify(codes)}`);
  const words = typeof rating?.description === 'string' ? rating.description : '';
  for (const c of codes) if (!new RegExp(`(^|[^A-Z_])${c}([^A-Z_]|$)`).test(words)) p.push(`votes.items.rating: the description names ${c} (scoring.mjs RATINGS)`);
  // Every key the server sends is described, and no other.
  const described = (s: any) => Object.keys(s?.properties ?? {});
  if (!sameSet(described(e), sent.entry)) p.push(`entry keys ${JSON.stringify(described(e).sort())} are not the keys sheet() sends ${JSON.stringify([...sent.entry].sort())}`);
  if (!sameSet(described(crit), sent.criterion)) p.push(`criteria.items keys ${JSON.stringify(described(crit).sort())} are not the keys sheet() sends ${JSON.stringify([...sent.criterion].sort())}`);
  if (!sameSet(described(vote), sent.vote)) p.push(`votes.items keys ${JSON.stringify(described(vote).sort())} are not the keys voteOut sends ${JSON.stringify([...sent.vote].sort())}`);
  return p;
}

/** openapi.d.ts as `npm run api:types` writes it from the file on disk (generated into a temporary folder). */
export function generatedTypes(): string {
  const dir = mkdtempSync(join(tmpdir(), 'nh-295-types-'));
  try {
    const out = join(dir, 'openapi.d.ts');
    execFileSync('npx', ['--no-install', 'openapi-typescript', OPENAPI_FILE, '-o', out], { cwd: join(REPO, 'pepla-web'), stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000 });
    return readFileSync(out, 'utf8');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
