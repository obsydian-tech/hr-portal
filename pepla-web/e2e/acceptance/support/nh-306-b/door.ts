import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { INFRA, REPO, attributes, blocks, stripComments, tfFiles, type Block } from '../infra-harness';

/**
 * NH-306 step B (lock nh-306-b): the onboarding chat door read from Terraform as text. No Terraform runs and nothing calls AWS.
 *
 * The one thing text cannot say by itself is where the route leads, because its target depends on a switch. `evaluate()` works the
 * target out for a value of the switch THE TEST gives (it never reads env/dev.tfvars), for the Terraform a switch needs: a choice
 * (a ? b : c), ! == != && ||, brackets, true and false, text, a local, and the switch itself. Anything else is an error, never a pass.
 */

export const CARD = 'nh-306-b';
export const SWITCH = 'onboarding_chat_on_one_program';
export const ROUTE_KEY = 'POST /agent/v1/ai-chat';
export const NEW_LABEL = 'naleko_ai_chat_one_program';
export const TALENTFLOW = join(REPO, 'talent-flow-infra');
export const BUILD_FILES = ['infra/ai_chat.tf', 'infra/variables.tf', 'infra/env/dev.tfvars'];
const PINS_MJS = join(REPO, 'pepla-web', 'e2e', 'acceptance', 'support', 'pins', 'pins.mjs');

export const squash = (s: string): string => s.replace(/\s+/g, '');
const unquote = (v: string | undefined): string | undefined => (v === undefined ? undefined : /^"([^"]*)"$/.exec(v.trim())?.[1]);
export const attrs = (b: Block): Map<string, string> => attributes(b.body);
export const address = (b: Block): string => b.labels.join('.');

// The files are read once per run: no test changes them.
const read = new Map<string, Block[]>();
const blocksOf = (dir: string, kind: string): Block[] => {
  const key = `${dir} ${kind}`;
  if (!read.has(key)) read.set(key, blocks(tfFiles(dir), kind));
  return read.get(key)!;
};
export const infraBlocks = (kind: string): Block[] => blocksOf(INFRA, kind);
export const bothStacks = (kind: string): Block[] => [...infraBlocks(kind), ...blocksOf(TALENTFLOW, kind)];
export const named = (type: string, label: string, kind = 'resource'): Block[] => infraBlocks(kind).filter((b) => b.labels[0] === type && b.labels[1] === label);

/** The names of the blocks nested straight inside a block (`lifecycle`, `dynamic`, ...). */
export function nested(b: Block): string[] {
  const out: string[] = [];
  let depth = 0;
  for (const line of b.body.split('\n')) {
    if (depth === 0) { const m = /^\s*([a-z_]+)(\s+"[^"]*")*\s*\{/.exec(line); if (m) out.push(m[1]!); }
    const bare = line.replace(/"(?:\\.|[^"\\])*"/g, '');
    for (const c of bare) { if ('{[('.includes(c)) depth++; else if ('}])'.includes(c)) depth--; }
  }
  return out;
}

/** infra/'s `locals`: name -> value text without spaces. */
export function locals(): Map<string, string> {
  const out = new Map<string, string>();
  for (const b of infraBlocks('locals')) for (const [k, v] of attributes(b.body)) out.set(k, v);
  return out;
}

/** Does this text use the switch, directly or through a local? */
export function usesSwitch(text: string): boolean {
  const all = locals();
  const seen = new Set<string>();
  const look = (t: string): boolean => {
    if (new RegExp(`\\bvar\\.${SWITCH}\\b`).test(t)) return true;
    return [...t.matchAll(/\blocal\.([A-Za-z0-9_]+)/g)].some((m) => { if (seen.has(m[1]!)) return false; seen.add(m[1]!); return look(all.get(m[1]!) ?? ''); });
  };
  return look(text);
}

/** The value of a Terraform expression with the switch at `on`. Text comes back as written between its quotes. */
export function evaluate(expression: string, on: boolean): string | boolean {
  const all = locals();
  const run = (src: string, depth: number): string | boolean => {
    if (depth > 10) throw new Error(`locals go round in a circle: ${src}`);
    const tokens = src.match(/"(?:\\.|[^"\\])*"|==|!=|&&|\|\||[()?:!]|[A-Za-z_][A-Za-z0-9_.-]*|\s+|./g)?.filter((t) => t.trim()) ?? [];
    let i = 0;
    const eat = (t: string) => { if (tokens[i] !== t) throw new Error(`expected ${t} at ${tokens[i] ?? 'the end'} in ${src}`); i++; };
    const bool = (v: string | boolean): boolean => { if (typeof v !== 'boolean') throw new Error(`not true or false: ${String(v)} in ${src}`); return v; };
    const choice = (): string | boolean => { const c = or(); if (tokens[i] !== '?') return c; i++; const a = choice(); eat(':'); const b = choice(); return bool(c) ? a : b; };
    const or = (): string | boolean => { let v = and(); while (tokens[i] === '||') { i++; const r = and(); v = bool(v) || bool(r); } return v; };
    const and = (): string | boolean => { let v = same(); while (tokens[i] === '&&') { i++; const r = same(); v = bool(v) && bool(r); } return v; };
    const same = (): string | boolean => { let v = not(); while (tokens[i] === '==' || tokens[i] === '!=') { const t = tokens[i++]; const r = not(); v = t === '==' ? v === r : v !== r; } return v; };
    const not = (): string | boolean => { if (tokens[i] !== '!') return one(); i++; return !bool(not()); };
    const one = (): string | boolean => {
      const t = tokens[i++];
      if (t === '(') { const v = choice(); eat(')'); return v; }
      if (t === 'true' || t === 'false') return t === 'true';
      if (t === `var.${SWITCH}`) return on;
      if (t?.startsWith('"')) return t.slice(1, -1);
      const l = /^local\.([A-Za-z0-9_]+)$/.exec(t ?? '');
      if (l && all.has(l[1]!)) return run(all.get(l[1]!)!, depth + 1);
      throw new Error(`cannot read "${t ?? 'the end'}" in ${src}`);
    };
    const v = choice();
    if (i !== tokens.length) throw new Error(`cannot read "${tokens.slice(i).join('')}" in ${src}`);
    return v;
  };
  return run(expression, 0);
}

/** Every route with this card's key, in both Terraform folders. */
export const doors = (): Block[] => bothStacks('resource').filter((b) => b.labels[0] === 'aws_apigatewayv2_route' && /route_key\s*=\s*"([^"]*)"/.exec(b.body)?.[1] === ROUTE_KEY);

export type Program = { name: string | undefined; ref: string };
/** The program a reference leads to: `aws_lambda_function.x.<attr>` or `data.aws_lambda_function.x.<attr>`, by its function_name. */
export function programOf(value: string | undefined, wanted: string[]): Program {
  const ref = value ?? '';
  const m = /^(data\.)?aws_lambda_function\.([A-Za-z0-9_-]+)\.([a-z_]+)$/.exec(ref);
  if (!m || !wanted.includes(m[3]!)) return { name: undefined, ref };
  const found = named('aws_lambda_function', m[2]!, m[1] ? 'data' : 'resource');
  if (found.length !== 1 || attrs(found[0]!).has('qualifier')) return { name: undefined, ref };
  return { name: unquote(attrs(found[0]!).get('function_name')), ref };
}

export type Door = { route: Block; target: string; integration: Block; program: Program };
/** Where the door leads with the switch at `on`: route -> integration -> program. Throws when a step cannot be followed. */
export function doorWith(on: boolean): Door {
  const all = doors();
  if (all.length !== 1) throw new Error(`${all.length} routes have the key ${ROUTE_KEY}`);
  const route = all[0]!;
  const target = String(evaluate(attrs(route).get('target') ?? '', on));
  const label = /^integrations\/\$\{aws_apigatewayv2_integration\.([A-Za-z0-9_-]+)\.id\}$/.exec(target)?.[1];
  if (!label) throw new Error(`the target is not one integration: ${target}`);
  const found = named('aws_apigatewayv2_integration', label);
  if (found.length !== 1) throw new Error(`${found.length} integrations are called ${label}`);
  return { route, target, integration: found[0]!, program: programOf(attrs(found[0]!).get('integration_uri'), ['invoke_arn']) };
}

/** infra/'s invoke permissions on talentFlowAiChat, however the program is named. */
export function onboardingPermissions(): Block[] {
  return infraBlocks('resource').filter((b) => b.labels[0] === 'aws_lambda_permission' && (/talentFlowAiChat/.test(b.body) || programOf(attrs(b).get('function_name'), ['function_name', 'arn', 'qualified_arn']).name === 'talentFlowAiChat' || /data\.aws_lambda_function\.talentflow_ai_chat\b/.test(b.body)));
}

/** Every settings file Terraform could read in the two folders (`*.tfvars`, `*.tfvars.json`), at any depth. */
export function settingsFiles(): string[] {
  const walk = (d: string): string[] => readdirSync(d).filter((e) => !['.terraform', 'node_modules'].includes(e)).flatMap((e) => { const p = join(d, e); return statSync(p).isDirectory() ? walk(p) : /\.tfvars(\.json)?$/.test(e) ? [p] : []; });
  return [INFRA, TALENTFLOW].flatMap(walk).map((f) => relative(REPO, f)).sort();
}
export const settingsText = (file: string): string => { const t = readFileSync(join(REPO, file), 'utf8'); return file.endsWith('.json') ? t : stripComments(t); };

// ---------------------------------------------------------------- this card's own pull request

const git = (...a: string[]) => spawnSync('git', a, { cwd: REPO, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });

/** Is this the pull request that brings the build? (pins.mjs own-pr-only: true until the build has merged. The rollback comes after that, so it is not judged.) */
export function ownPullRequest(): boolean {
  const r = spawnSync(process.execPath, [PINS_MJS, 'own-pr-only', '--card', CARD, '--paths', `infra/ai_chat.tf,pepla-web/e2e/acceptance/${CARD}.spec.ts`, '--root', REPO], { cwd: REPO, encoding: 'utf8' });
  let judge: unknown;
  try { judge = JSON.parse(r.stdout).judge; } catch { /* below */ }
  if (typeof judge !== 'boolean') throw new Error(`own-pr-only did not answer (exit ${r.status}): ${r.stdout}${r.stderr}`);
  return judge;
}

/** The commit this change starts from: the merge checkout's first parent in a pull request run, else the merge base with develop. */
export function startCommit(): string {
  if (process.env['GITHUB_ACTIONS'] === 'true' && process.env['GITHUB_EVENT_NAME'] === 'pull_request') {
    const p = git('rev-parse', '--verify', '-q', 'HEAD^1');
    if (p.status === 0) return p.stdout.trim();
  }
  for (const ref of ['origin/develop', 'develop']) { const b = git('merge-base', 'HEAD', ref); if (b.status === 0 && b.stdout.trim()) return b.stdout.trim(); }
  throw new Error('no start commit: develop is not known');
}
/** Files that differ from the start (committed or edited; a new file counts once git knows it). */
export function changedFiles(start: string): string[] {
  const d = git('diff', '--name-only', '--no-renames', '-z', start);
  if (d.status !== 0) throw new Error(`git diff: ${d.stderr}`);
  return d.stdout.split('\0').filter(Boolean).sort();
}
export function textAt(start: string, path: string): string {
  const r = git('show', `${start}:${path}`);
  if (r.status !== 0) throw new Error(`git show ${start}:${path}: ${r.stderr}`);
  return r.stdout;
}

const KINDS = ['resource', 'data', 'variable', 'locals', 'output', 'module', 'moved', 'removed', 'import', 'provider', 'terraform', 'check'];
/** "kind type.label" -> the block's text without comments and spaces, for one Terraform file's text. */
export function blockMap(text: string): Map<string, string> {
  const dir = mkdtempSync(join(tmpdir(), 'nh-306-b-'));
  const f = join(dir, 'x.tf');
  writeFileSync(f, text);
  const out = new Map<string, string>();
  for (const k of KINDS) for (const b of blocks([f], k)) { let key = `${k} ${address(b)}`.trim(); while (out.has(key)) key += ' (again)'; out.set(key, squash(b.raw)); }
  return out;
}
export const diskText = (path: string): string => (existsSync(join(REPO, path)) ? readFileSync(join(REPO, path), 'utf8') : '');
