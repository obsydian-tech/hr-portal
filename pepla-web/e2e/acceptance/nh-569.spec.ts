import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ON_DEV, expect, test } from './support/fixtures';
import { REPO, attributes, blocks, stripComments, tfFiles } from './support/infra-harness';
import { nested } from './support/nh-435/terraform';
import { resourcesOf } from './support/rec-04/iam';

/**
 * NH-569 (COST-1): X-Ray tracing is on in prod and off on dev. Spec: onboarding-cards/specs/NH-569.md. What the tests pin beyond its words: cards/nh-569.md.
 * Every test reads the Terraform files, so each runs once, at 1280, before merge. No dev test: the file text is all there is to see.
 */
const once = (): void => test.skip(test.info().project.name !== 'desktop-1280' || ON_DEV, 'Runs once, at 1280, before merge: it reads files.');
const ROOTS = ['infra', 'talent-flow-infra'] as const;
const dir = (r: string) => join(REPO, r);
const squash = (s: string) => s.replace(/\s+/g, '');
const SHARED = 'local.lambda_tracing_mode';

/** Every Lambda of a folder with the bodies of its own tracing blocks. */
function lambdas(root: string): { label: string; file: string; tracing: string[]; modes: (string | undefined)[] }[] {
  return resourcesOf(root as 'infra' | 'talent-flow-infra', 'aws_lambda_function').map((b) => {
    const tracing = nested(b.body, 'tracing_config');
    return { label: b.labels[1] ?? '?', file: b.file.replace(`${REPO}/`, ''), tracing, modes: tracing.map((t) => attributes(t).get('mode')) };
  });
}
/** The `locals` blocks of a folder that set the shared value. */
function sharedSettings(root: string): string[] {
  return blocks(tfFiles(dir(root)), 'locals').flatMap((b) => [...b.body.matchAll(/^\s*lambda_tracing_mode\s*=(.*)$/gm)].map((m) => squash(m[1]!)));
}
const tfvars = (root: string) => stripComments(readFileSync(join(dir(root), 'env', 'dev.tfvars'), 'utf8').replace(/#.*$/gm, ''));
const envDefault = (root: string): string | undefined => {
  const v = blocks([join(dir(root), 'variables.tf')], 'variable').find((b) => b.labels[0] === 'environment');
  return v ? attributes(v.body).get('default') : undefined;
};

test.describe('NH-569 X-Ray tracing on in prod only', () => {
  test('AC-1 No Lambda says "Active" in its own block: each has at most one tracing block, and its mode is the shared setting or "PassThrough"', () => {
    once();
    const all = ROOTS.flatMap((r) => lambdas(r));
    expect(all.length, 'both folders hold Lambdas (the reader found them)').toBeGreaterThan(100);
    for (const l of all) {
      // A Lambda with no tracing block at all is off already (two were found); one with a block says the shared setting or "PassThrough".
      expect.soft(l.tracing.length, `${l.file} ${l.label}: at most one tracing block`).toBeLessThanOrEqual(1);
      if (l.tracing.length === 1) expect.soft([SHARED, '"PassThrough"'], `${l.file} ${l.label}: mode is ${l.modes[0]}`).toContain(l.modes[0]);
    }
    expect(all.filter((l) => l.modes[0] === SHARED).length, 'most Lambdas use the shared setting').toBeGreaterThan(100);
  });

  test('AC-2 Each folder sets the shared value once: "Active" only when the environment is prod, "PassThrough" otherwise', () => {
    once();
    for (const r of ROOTS) {
      expect.soft(sharedSettings(r), `${r}: one setting`).toEqual(['var.environment=="prod"?"Active":"PassThrough"']);
    }
    // Nothing else may call the same local a different thing: each file that uses it is in the folder that defines it.
    for (const r of ROOTS) {
      const used = tfFiles(dir(r)).filter((f) => stripComments(readFileSync(f, 'utf8')).includes(SHARED));
      expect.soft(used.length, `${r}: used`).toBeGreaterThan(1);
    }
  });

  test('AC-3 Prod stays on: the prod default of the environment is kept, and the dev setting file says "dev" in both folders', () => {
    once();
    // The shared setting decides by the environment, so what the environment says in each place is what turns tracing on.
    for (const r of ROOTS) expect.soft(sharedSettings(r).join('|'), `${r}: the setting reads the environment`).toContain('var.environment');
    for (const r of ROOTS) {
      expect.soft(envDefault(r), `${r}: the environment defaults to prod`).toBe('"prod"');
      expect.soft(attributes(tfvars(r)).get('environment'), `${r}: dev.tfvars says dev`).toBe('"dev"');
    }
    expect.soft(existsSync(join(REPO, 'infra/env/prod.tfvars')) || existsSync(join(REPO, 'talent-flow-infra/env/prod.tfvars')), 'no setting file overrides prod').toBe(false);
  });

  test('AC-4 Nothing else moves: Step Functions still trace, the prod-only config module still says "Active", the X-Ray lines stay in every role that had them', () => {
    once();
    // Only once the card is built: Lambdas use the shared setting while these three things stay as they were.
    expect(ROOTS.flatMap((r) => lambdas(r)).filter((l) => l.modes[0] === SHARED).length, 'the card is built: Lambdas use the shared setting').toBeGreaterThan(100);
    for (const f of ['infra/stepfunctions.tf', 'talent-flow-infra/talent-flow-stepfunctions.tf']) {
      const t = stripComments(readFileSync(join(REPO, f), 'utf8'));
      expect.soft(/tracing_configuration\s*\{\s*enabled\s*=\s*true\s*\}/.test(t), `${f}: the state machine still traces`).toBe(true);
    }
    expect.soft(/tracing_config\s*\{\s*mode\s*=\s*"Active"\s*\}/.test(stripComments(readFileSync(join(REPO, 'infra/modules/config/main.tf'), 'utf8'))), 'the config module is prod only and stays on').toBe(true);
    // Each Lambda on the shared setting runs as a role whose own policy still holds the X-Ray line (rotate_api_key never had it on develop).
    for (const r of ROOTS) {
      const policies = resourcesOf(r, 'aws_iam_role_policy');
      for (const fn of resourcesOf(r, 'aws_lambda_function').filter((b) => squash(b.body).includes(`mode=${SHARED}`) && b.labels[1] !== 'rotate_api_key')) {
        const role = /^aws_iam_role\.([\w-]+)\.arn$/.exec(attributes(fn.body).get('role') ?? '')?.[1];
        const mine = policies.filter((p) => new RegExp(`^aws_iam_role\\.${role}\\.(id|name)$`).test(attributes(p.body).get('role') ?? ''));
        expect.soft(mine.some((p) => p.body.includes('xray:PutTraceSegments')), `${r} ${fn.labels[1]}: its role ${role} keeps the X-Ray line`).toBe(true);
      }
    }
  });
});
