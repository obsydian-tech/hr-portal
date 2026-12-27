import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { REPO } from '../infra-harness';

/**
 * NH-436 step B (lock nh-436-b): what the test needs to judge the Deny on the onboarding bus.
 *
 * - `owners()` is pins.mjs `iam` on this tree: every IAM owner with its lines, the way the pins check reads them (the bus policy
 *   too, once pins.mjs knows the type: child lock pins.4 in the same commit). It is read once per test file run.
 * - `writers()` finds every role that may put events on the onboarding bus, from Terraform: an Allow events:PutEvents on the bus
 *   (its resource, the local that holds its ARN, or the literal ARN) on an inline policy whose role is aws_iam_role.<label>. The
 *   list is read, not written down here, so a writer added later is judged too.
 * - `denies()` evaluates one statement the way IAM does for the three condition forms D-436.6 uses, on a request with a principal
 *   and one or more entries (a batch call is one request: its sources and detail types are sets, as in IAM).
 */

export type Entry = { source: string; type: string };
export type Request = { principal: string; entries: Entry[] };
export type Cond = Record<string, Record<string, string | string[]>>;

export const PINS_MJS = join(REPO, 'pepla-web', 'e2e', 'acceptance', 'support', 'pins', 'pins.mjs');

let cached: Record<string, { lines?: string[] }> | undefined;
/** pins.mjs iam on this tree (cached). */
export function owners(): Record<string, { lines?: string[] }> {
  if (cached) return cached;
  const r = spawnSync(process.execPath, [PINS_MJS, 'iam', '--root', REPO], { cwd: REPO, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`pins.mjs iam failed (${r.status}): ${r.stderr}`);
  cached = JSON.parse(r.stdout).owners;
  return cached!;
}

const BUS_RESOURCE = /^(aws_cloudwatch_event_bus\.naleko_onboarding\.(arn|id)|local\.eb_bus_arn|arn:aws:events:[^ ]*:event-bus\/naleko-onboarding)$/;
/** The roles (by Terraform label) with an Allow of events:PutEvents on the onboarding bus, from the inline policies in infra/. */
export function writers(): string[] {
  const out = new Set<string>();
  for (const [key, v] of Object.entries(owners())) {
    if (!key.startsWith('infra/aws_iam_role_policy.')) continue;
    const put = (v.lines ?? []).some((l) => {
      const m = /^Allow events:PutEvents (\S+) /.exec(l);
      return !!m && BUS_RESOURCE.test(m[1]!);
    });
    if (!put) continue;
    for (const l of v.lines ?? []) {
      const m = /^role = aws_iam_role\.([\w-]+)\.(name|id)$/.exec(l);
      if (m) out.add(m[1]!);
    }
  }
  return [...out].sort();
}

/** The symbolic ARN Terraform gives a role (what the policy's condition holds). */
export const arnOf = (label: string): string => `aws_iam_role.${label}.arn`;

/** IAM StringLike: `*` is any run of characters, `?` one character; everything else is literal. */
export const like = (pattern: string, value: string): boolean =>
  new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`).test(value);

const arr = (v: string | string[]): string[] => (Array.isArray(v) ? v : [v]);

/**
 * True when a Deny statement with this condition applies to the request (so the call is refused). Only the three forms of D-436.6
 * are understood; any other operator or key throws, so a policy that changes shape fails here and is not read as "refuses nothing".
 * A multi-valued key (source, detail type) is the set of every entry's value; ForAnyValue is true when any request value matches any
 * policy value; a key the request does not hold makes ForAnyValue false. ArnNotEquals is true when the principal equals none of the values.
 */
export function denies(cond: Cond, req: Request): boolean {
  const ctx: Record<string, string[]> = {
    'events:source': req.entries.map((e) => e.source),
    'events:detail-type': req.entries.map((e) => e.type),
    'aws:PrincipalArn': [req.principal],
  };
  for (const [op, keys] of Object.entries(cond)) {
    for (const [key, want] of Object.entries(keys)) {
      if (!(key in ctx)) throw new Error(`condition key ${key} is not one the test understands`);
      const have = ctx[key]!;
      const values = arr(want);
      let ok: boolean;
      if (op === 'ForAnyValue:StringEquals') ok = have.some((h) => values.some((w) => w === h));
      else if (op === 'ForAnyValue:StringLike') ok = have.some((h) => values.some((w) => like(w, h)));
      else if (op === 'ArnNotEquals') ok = !have.some((h) => values.some((w) => w === h));
      else throw new Error(`condition operator ${op} is not one the test understands`);
      if (!ok) return false;
    }
  }
  return true;
}
