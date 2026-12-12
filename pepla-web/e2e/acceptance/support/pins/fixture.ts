import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/**
 * LOCK-PINS self-tests: small git repositories shaped like hr-portal (the same paths), on which pins.mjs runs as a program. Every
 * planted fault of specs/LOCK-PINS.md section 8 is a change made in one of these. Nothing here reads the real repository.
 */
export const PINS = join(__dirname, 'pins.mjs');
export const ACC = 'pepla-web/e2e/acceptance';
export const ALLOW = `${ACC}/allow`;
export const CONFIG = `${ACC}/support/pins/watched.json`;

/** The environment without anything that makes the checker think it is in GitHub Actions (each test sets what it needs). */
export function cleanEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^(GITHUB_|PINS_|CI$)/.test(k)) env[k] = v;
  return { ...env, GIT_AUTHOR_NAME: 'f', GIT_AUTHOR_EMAIL: 'f@f', GIT_COMMITTER_NAME: 'f', GIT_COMMITTER_EMAIL: 'f@f', ...extra };
}

export class Repo {
  readonly dir: string;
  constructor() {
    this.dir = mkdtempSync(join(tmpdir(), 'pins-fixture-'));
    this.git('init', '-q', '-b', 'develop');
    this.git('config', 'commit.gpgsign', 'false');
  }
  git(...args: string[]): string {
    const r = spawnSync('git', args, { cwd: this.dir, encoding: 'utf8', env: cleanEnv() });
    if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  }
  write(path: string, text: string): this {
    mkdirSync(dirname(join(this.dir, path)), { recursive: true });
    writeFileSync(join(this.dir, path), text);
    return this;
  }
  read(path: string): string { return readFileSync(join(this.dir, path), 'utf8'); }
  remove(path: string): this { rmSync(join(this.dir, path), { force: true }); return this; }
  /** Replaces exactly one occurrence of `from` in a file; throws when it is not there once. */
  edit(path: string, from: string, to: string): this {
    const t = this.read(path);
    if (t.split(from).length !== 2) throw new Error(`${path}: "${from}" is not there exactly once`);
    return this.write(path, t.replace(from, to));
  }
  commit(msg: string): string { this.git('add', '-A'); this.git('commit', '-q', '--allow-empty', '-m', msg); return this.git('rev-parse', 'HEAD'); }
  branch(name: string, from = 'develop'): this { this.git('checkout', '-q', '-b', name, from); return this; }
  checkout(name: string): this { this.git('checkout', '-q', name); return this; }
  /** Merges a branch into develop with a merge commit (as the GitHub button does). */
  mergeIntoDevelop(branch: string): string { this.checkout('develop'); this.git('merge', '-q', '--no-ff', '--no-edit', branch); return this.git('rev-parse', 'HEAD'); }
  /** Squash-merges a branch into develop (one commit). */
  squashIntoDevelop(branch: string, msg: string): string { this.checkout('develop'); this.git('merge', '-q', '--squash', branch); return this.commit(msg); }
  /** Runs pins.mjs; `json` is the parsed output when --json was given. */
  pins(args: string[], env: Record<string, string> = {}): { status: number | null; out: string; err: string; json?: any } {
    const r = spawnSync('node', [PINS, ...args, '--root', this.dir], { cwd: this.dir, encoding: 'utf8', env: cleanEnv(env), maxBuffer: 64 * 1024 * 1024 });
    let json: any;
    if (args.includes('--json')) { try { json = JSON.parse(r.stdout); } catch { json = undefined; } }
    return { status: r.status, out: r.stdout, err: r.stderr, json };
  }
  /** The pull request check on the working folder (start = merge-base with develop unless given). */
  check(start?: string, env: Record<string, string> = {}) { return this.pins(['check', '--json', ...(start ? ['--start', start] : [])], env); }
  declare(card: string, start?: string) {
    const r = this.pins(['declare', '--card', card, ...(start ? ['--start', start] : [])]);
    if (r.status !== 0) throw new Error(`declare failed: ${r.err}`);
    return JSON.parse(r.out);
  }
  allow(card: string, d: unknown): this { return this.write(`${ALLOW}/${card}.json`, typeof d === 'string' ? d : `${JSON.stringify(d, null, 2)}\n`); }
  cleanup(): void { rmSync(this.dir, { recursive: true, force: true }); }
}

/** The fake permission check: prints perm.txt (the findings) and a counts line worked out from it, like the real one. */
const FAKE_PERM = `#!/usr/bin/env python3
import argparse, pathlib
ap = argparse.ArgumentParser()
ap.add_argument("--root"); ap.add_argument("--mode"); ap.add_argument("--base-ref", default=""); ap.add_argument("--summary", default="")
a = ap.parse_args()
lines = [l for l in pathlib.Path(a.root, "perm.txt").read_text().split("\\n") if l.strip()]
extra = pathlib.Path(a.root, "perm-counts.txt")
kinds = {"MISSING": 0, "KEY MISSING": 0, "could not judge": 0, "warning": 0, "accepted": 0}
for l in lines:
    for k in ("KEY MISSING", "MISSING", "could not judge", "warning", "accepted"):
        if l.startswith(k + " "):
            kinds[k] += 1
            break
    print(l)
allowed = 10 + (int(extra.read_text()) if extra.exists() else 0)
cnj = pathlib.Path(a.root, "perm-cnj-extra.txt")
kinds["could not judge"] += int(cnj.read_text()) if cnj.exists() else 0
print("functions read: 3, workflows read: 0, calls found: %d, allowed: %d, missing: %d, key missing: %d, could not judge: %d, warnings: %d, accepted: %d" % (
    allowed + sum(kinds.values()), allowed, kinds["MISSING"], kinds["KEY MISSING"], kinds["could not judge"], kinds["warning"], kinds["accepted"]))
`;

export const AUTH = `import { requireTenant } from '../shared/tenant.mjs';

export async function handler(event) {
  const tenant = requireTenant(event);
  // step one
  const who = event.userName;
  // step two
  return { tenant, who };
}
`;
/** Two blocks with the same lines (offers.mjs createOffer and convertOffer, F-1). */
export const OFFERS = `export function createOffer(row) {
  const out = { ...row };
  out.state = 'DRAFT';
  return out;
}

export function convertOffer(row) {
  const out = { ...row };
  out.state = 'DRAFT';
  return out;
}
`;
export const IAM_TF = `locals {
  lambda_trust = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "lambda.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}

resource "aws_iam_role" "auth" {
  name               = "auth"
  assume_role_policy = local.lambda_trust
}

resource "aws_iam_role" "offers" {
  name               = "offers"
  assume_role_policy = local.lambda_trust
}

resource "aws_iam_role_policy" "auth" {
  role = aws_iam_role.auth.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = ["dynamodb:GetItem"], Resource = aws_dynamodb_table.people.arn }]
  })
}

resource "aws_iam_role_policy" "offers" {
  role = aws_iam_role.offers.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = ["dynamodb:Query"], Resource = aws_dynamodb_table.offers.arn }]
  })
}

resource "aws_iam_role_policy" "looped" {
  role = aws_iam_role.offers.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = ["s3:GetObject"], Resource = [for b in local.buckets : "arn:aws:s3:::\${b}/*"] }]
  })
}

resource "aws_lambda_function" "auth" {
  function_name = "auth"
  role          = aws_iam_role.auth.arn
  handler       = "index.handler"
}

resource "aws_lambda_permission" "auth_api" {
  statement_id  = "AllowApi"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.auth.function_name
  principal     = "apigateway.amazonaws.com"
}
`;
export const PERM = `could not judge auth dynamodb:Query - name not readable (lambda/auth/index.mjs:3)
warning offers bedrock:InvokeModel - depends on the subscription (lambda/offers.mjs:9)
`;

/**
 * A develop branch with one commit (the cut-over: watched.json is in it), then a feature branch "pr" checked out.
 * Watched: lambda/auth/index.mjs (it imports lambda/shared/tenant.mjs, so that is watched too) and lambda/offers.mjs.
 * Not watched: lambda/shared/other.mjs, lambda/plain.mjs.
 */
export function baseRepo(): { repo: Repo; cut: string } {
  const repo = new Repo();
  repo
    .write(CONFIG, `${JSON.stringify({ note: 'fixture', watched: ['lambda/auth/index.mjs', 'lambda/offers.mjs'], iam_dirs: ['infra'] }, null, 2)}\n`)
    .write(`${ALLOW}/README.md`, 'declarations\n')
    .write('lambda/auth/index.mjs', AUTH)
    .write('lambda/offers.mjs', OFFERS)
    .write('lambda/shared/tenant.mjs', 'export const requireTenant = (e) => e.tenant;\n')
    .write('lambda/shared/other.mjs', 'export const other = 1;\n')
    .write('lambda/plain.mjs', 'export const plain = 1;\n')
    .write('infra/iam.tf', IAM_TF)
    .write('scripts/ci/check-permissions.py', FAKE_PERM)
    .write('perm.txt', PERM);
  const cut = repo.commit('cut-over: pins come in');
  repo.branch('pr');
  return { repo, cut };
}
